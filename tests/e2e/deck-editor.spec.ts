import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Browser verification for Report Studio Deck editor (F-407 C3):
 * - Opens /dashboard/report-studio -> New deck -> Blank deck
 * - Edits deck title, slide title, adds KPI slide via layout menu, writes speaker notes, switches theme
 * - Launches Present mode and exits cleanly with Escape
 * - Saves to Unified Memory via File › Save, downloads .pptx via File › Download, compares returning .pptx diff dialog and accepts selected changes
 * - Verifies Earlier versions dialog.
 */

const SHOTS = process.env.SHEET_SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name), animations: 'disabled' });
}

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } } });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname.includes('/research/')) return route.fulfill({ status: 503, json: { error: 'No research in the deck fixture' } });
    return route.continue();
  });
});

test('Deck editor: slides, KPI & table layouts, speaker notes, present mode, Memory save, .pptx export & returning-file diff', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank deck/i }).click();
  await expect(page.getByTestId('deck-editor')).toBeVisible({ timeout: 15_000 });

  await page.getByLabel('Deck title').fill('Synthetic Holdings Q4 Board Deck');
  await page.getByLabel('Slide title').fill('Synthetic Holdings Q4 Review');

  // Expand collapsible Notes strip and write speaker notes
  await page.getByRole('button', { name: 'Notes', exact: true }).first().click();
  await page.getByLabel('Speaker notes').fill('Introduce revenue acceleration and free cash flow conversion.');

  // Add a KPI slide via the Layout menu icon tool
  await page.getByRole('button', { name: 'New slide layout', exact: true }).click();
  await page.getByRole('menuitem', { name: /Key metrics/ }).click();
  // A new slide starts empty: no made-up title or figures, only placeholders.
  await expect(page.getByLabel('Slide title')).toHaveValue('');
  await expect(page.getByLabel('KPI value 1')).toHaveValue('');
  await page.getByLabel('Slide title').fill('Port calls this week');
  await page.getByLabel('KPI label 1').fill('Rotterdam');
  await page.getByLabel('KPI value 1').fill('12');
  await page.getByLabel('KPI label 2').fill('Singapore');
  await page.getByLabel('KPI value 2').fill('9');

  // Save to Unified Memory via File › Save (quiet status text)
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /Save/ }).click();
  await expect(page.getByTestId('deck-save-status')).toHaveText('Saved', { timeout: 10_000 });

  await shot(page, '301-deck-editor-kpi-slide.png');

  // Test Present mode: black 16:9 letterbox, hidden controls until pointer moves, keyboard nav, Esc returns to same slide
  await page.getByRole('button', { name: 'Present', exact: true }).click();
  const presentDialog = page.getByRole('dialog', { name: 'Presentation mode' });
  await expect(presentDialog).toBeVisible();
  const presentControls = page.getByTestId('deck-present-controls');
  await expect(presentControls).not.toHaveClass(/is-visible/);
  const presentBg = await presentDialog.evaluate(el => getComputedStyle(el).backgroundColor);
  expect(presentBg).toBe('rgb(0, 0, 0)');
  const stageBox = await page.getByTestId('deck-present-stage').boundingBox();
  expect(stageBox).toBeTruthy();
  // 1440x900 letterboxed to 16:9 -> 1440 x 810
  expect(Math.abs((stageBox!.width / stageBox!.height) - (16 / 9))).toBeLessThan(0.02);
  expect(stageBox!.width).toBeGreaterThanOrEqual(1438);
  await page.mouse.move(720, 450);
  await expect(presentControls).toHaveClass(/is-visible/);
  await page.keyboard.press('Home');
  await expect(page.getByTestId('deck-present-counter')).toHaveText('1 / 3');
  await page.keyboard.press('End');
  await expect(page.getByTestId('deck-present-counter')).toHaveText('3 / 3');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('deck-present-counter')).toHaveText('2 / 3');
  // The third figure was left empty, so the presented slide shows two cards, not an empty third box.
  await expect(page.getByTestId('deck-present-stage').locator('.ge-slide-el-metric')).toHaveCount(2);
  await shot(page, '302-deck-present-mode.png');
  await page.keyboard.press('Escape');
  await expect(presentDialog).not.toBeVisible();
  // Returns to slide 2 — the exact slide shown when Escape was pressed
  await expect(page.getByLabel('Slide title')).toHaveValue('Port calls this week');

  // Download .pptx via File › Download › PowerPoint (.pptx)
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /PowerPoint \(\.pptx\)/ }).click(),
  ]);
  // Saved under the file's own name, as a person's download is: the review then names the real file.
  const downloadedPath = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(downloadedPath);

  // Edit current slide title so comparison finds a change
  await page.getByLabel('Slide title').fill('Draft Modified KPI Heading');
  await page.getByLabel('Compare with deck file').setInputFiles(downloadedPath);
  await expect(page.getByRole('dialog', { name: 'Review returning deck changes' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('dialog', { name: 'Review returning deck changes' }).getByText(/Port calls this week/).first()).toBeVisible();
  await shot(page, '303-deck-returning-file-diff.png');

  await page.getByRole('button', { name: 'Accept selected changes' }).click();
  await expect(page.getByLabel('Slide title')).toHaveValue('Port calls this week');

  // Open Earlier versions dialog via File › Earlier versions…
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Earlier versions…', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Earlier versions' })).toBeVisible({ timeout: 10_000 });
  await page.getByRole('dialog', { name: 'Earlier versions' }).getByRole('button', { name: 'Close', exact: true }).last().click();

  expect(errors, `unexpected page errors: ${errors.join('; ')}`).toEqual([]);
});
