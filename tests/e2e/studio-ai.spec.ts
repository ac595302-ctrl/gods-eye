import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { previewStudioAi, scriptStudioAi } from './helpers/studioAiFixture';

const SHOTS = process.env.SHEET_SHOTS_DIR || '';

async function snap(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: 'disabled' });
}

test.beforeEach(async ({ page }) => {
  await page.addLocatorHandler(page.locator('.app-notification-stack .app-notification-dismiss').first(), async btn => {
    await btn.click({ timeout: 2_000 }).catch(() => undefined);
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } } });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname.includes('/research/')) return route.fulfill({ status: 503, json: { error: 'No research in studio-ai fixture' } });
    return route.continue();
  });
  await scriptStudioAi(page);
});

async function dismissAnyNotification(page: Page) {
  const dismiss = page.locator('.app-notification-dismiss, button[aria-label^="Dismiss"], .app-notification-stack button:has-text("Hide for now")');
  const count = await dismiss.count();
  for (let i = 0; i < count; i += 1) {
    await dismiss.first().click({ timeout: 2_000 }).catch(() => undefined);
  }
}

test('Studio AI Assist previews changes inline, supports partial reject, and applies with 1-step Undo across Document, Deck, and Sheet', async ({ page }) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await dismissAnyNotification(page);

  // 1. Document AI Assist: shared model picker + inline preview -> partial reject -> apply -> 1-step Undo
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank document/i }).click();
  await expect(page.getByTestId('document-editor')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'AI Assist' }).click();
  const drawer = page.getByRole('complementary', { name: 'AI Assist preview' });
  await expect(drawer).toBeVisible({ timeout: 10_000 });
  await expect(drawer.getByRole('button', { name: 'Model and reasoning' })).toBeVisible();

  await previewStudioAi(page, 'document');

  const docChecks = page.locator('[data-testid="ai-change-row"] input[type="checkbox"]');
  await expect(docChecks.first()).toBeVisible({ timeout: 10_000 });
  expect(await docChecks.count()).toBeGreaterThanOrEqual(2);
  // Inline preview appears directly in the document page before apply
  await expect(page.locator('.ge-doc-ai-new-block').first()).toBeVisible();
  await snap(page, '401-doc-ai-preview');

  // Uncheck the second item (partial reject) and verify the Apply button reflects 1 selected change
  await docChecks.nth(1).uncheck();
  await expect(page.getByRole('button', { name: 'Apply 1 change', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Apply 1 change', exact: true }).click();

  const docAfter = await page.locator('[data-testid="document-editor"]').evaluate(el =>
    Array.from(el.querySelectorAll('textarea, input')).map(i => (i as HTMLInputElement).value).join(' | '),
  );
  expect(docAfter).toContain('Summary');
  expect(docAfter).not.toContain('To check');
  await snap(page, '402-doc-ai-applied');

  // Undo in one step via the quiet banner link
  await page.locator('.ge-sheet-message-link', { hasText: 'Undo' }).click();
  const afterDocUndo = await page.locator('[data-testid="document-editor"]').evaluate(el =>
    Array.from(el.querySelectorAll('textarea, input')).map(i => (i as HTMLInputElement).value).join(' | '),
  );
  expect(afterDocUndo).not.toContain('Calls at Rotterdam');

  // 2. Deck AI Assist: inline preview -> apply -> verify slide added -> 1-step Undo
  await page.goto('/dashboard/report-studio');
  await dismissAnyNotification(page);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank deck/i }).click();
  await expect(page.getByTestId('deck-editor')).toBeVisible({ timeout: 15_000 });

  const initialSlides = await page.locator('.ge-deck-thumb').count();
  await page.getByRole('button', { name: 'AI Assist' }).click();
  await expect(page.getByRole('complementary', { name: 'AI Assist preview' })).toBeVisible({ timeout: 10_000 });
  await previewStudioAi(page, 'deck');
  await expect(page.getByTestId('ai-change-row').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.ge-deck-thumb-proposed')).toHaveCount(1);
  await snap(page, '403-deck-ai-preview');

  await page.getByRole('button', { name: /^Apply \d+ changes?$/ }).click();
  await expect(page.locator('.ge-deck-thumb')).toHaveCount(initialSlides + 1, { timeout: 10_000 });

  await page.locator('.ge-sheet-message-link', { hasText: 'Undo' }).click();
  await expect(page.locator('.ge-deck-thumb')).toHaveCount(initialSlides);

  // 3. Sheet AI Assist: the proposed cells group into 1 range row (not 8 cards), pass the checks, apply and undo
  await page.goto('/dashboard/report-studio');
  await dismissAnyNotification(page);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/i }).click();
  await expect(page.getByRole('button', { name: 'AI Assist' })).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'AI Assist' }).click();
  await expect(page.getByRole('complementary', { name: 'AI Assist preview' })).toBeVisible({ timeout: 10_000 });
  await previewStudioAi(page, 'sheet');
  await expect(page.getByTestId('ai-change-row')).toHaveCount(1, { timeout: 10_000 });
  await expect(page.getByTestId('ai-change-row').first()).toContainText(/Sheet1 · A1:/);
  await expect(page.getByTestId('ai-checks-status')).toHaveText('Checks passed');
  await snap(page, '404-sheet-ai-preview');

  await page.getByRole('button', { name: /^Apply \d+ changes?$/ }).click();
  await expect(page.getByRole('complementary', { name: 'AI Assist preview' })).toHaveCount(0);
  await expect(page.locator('.ge-sheet-message-link', { hasText: 'Undo' })).toBeVisible();

  expect(pageErrors).toEqual([]);
});
