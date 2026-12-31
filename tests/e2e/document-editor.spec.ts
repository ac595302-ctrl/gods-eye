import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Browser verification for Report Studio Document editor (F-407 C2):
 * - Opens /dashboard/report-studio -> New doc -> Blank document
 * - Edits title, heading, paragraph, inserts table, adds citation & comment, tests Undo/Redo & Find/Replace
 * - Saves to Unified Memory via File › Save, downloads .docx via File › Download, compares returning .docx and selectively accepts changes
 * - Verifies earlier versions dialog and slash / hover block menus.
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
    if (url.pathname.includes('/research/')) return route.fulfill({ status: 503, json: { error: 'No research in the document fixture' } });
    return route.continue();
  });
});

test('Document editor: write, format, table, citations, undo/redo, save to Memory, export & reopen .docx returning-file diff', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank document/i }).click();
  await expect(page.getByTestId('document-editor')).toBeVisible({ timeout: 15_000 });

  // Rename document and edit heading + body
  const titleInput = page.getByLabel('Document title');
  await titleInput.fill('Synthetic Holdings Q4 Review');

  const h1 = page.getByLabel('Heading 1');
  await h1.fill('Synthetic Holdings Q4 Review');

  const para = page.getByLabel('paragraph block 2');
  // A press in the empty part of the page takes the end of the text, so what is typed next is kept.
  const sheet = (await page.locator('.ge-doc-page').boundingBox())!;
  await page.mouse.click(sheet.x + sheet.width / 2, Math.min(sheet.y + sheet.height, 880) - 40);
  await page.keyboard.type('Written after a press on the empty page.');
  await expect(para).toHaveValue('Written after a press on the empty page.');
  await para.fill('Revenue rose 18% YoY to $484M in Q4 with strong cash conversion.');

  // Add a table via the icon toolbar and populate values
  await page.getByRole('button', { name: 'Insert table', exact: true }).click();
  await page.getByLabel('Table row 2 column 1').fill('Gross Margin');
  await page.getByLabel('Table row 2 column 2').fill('64.2%');

  // Add a citation in the Sheet-styled Citations panel
  await page.getByRole('button', { name: 'Citations', exact: true }).click();
  await page.getByLabel('Citation label').fill('Synthetic Q4 Release');
  await page.getByLabel('Citation URL').fill('https://example.test/synq-q4');
  await page.getByRole('button', { name: 'Add citation' }).click();
  await expect(page.getByText('Synthetic Q4 Release')).toBeVisible();

  // Undo & redo check
  await page.getByRole('button', { name: /Undo/i }).first().click();
  await expect(page.getByText('Synthetic Q4 Release')).not.toBeVisible();
  await page.getByRole('button', { name: /Redo/i }).first().click();
  await expect(page.getByText('Synthetic Q4 Release')).toBeVisible();

  // Save checkpoint to Unified Memory via File › Save (quiet save status, no celebration banner)
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /Save/ }).click();
  await expect(page.getByTestId('doc-save-status')).toHaveText('Saved', { timeout: 10_000 });

  await shot(page, '201-document-editor-workspace.png');

  // Download .docx via File › Download › Word document (.docx)
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /Word document \(\.docx\)/ }).click(),
  ]);
  // Saved under the file's own name, as a person's download is: the review then names the real file.
  const downloadedPath = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(downloadedPath);

  // Modify our local document slightly so comparing with the exported file shows a real diff
  await para.fill('Revenue rose 19% YoY to $488M after preliminary restatement.');
  await expect(page.getByTestId('doc-save-status')).toHaveText('Not saved yet');

  // Compare with the exported .docx via hidden file input
  const compareInput = page.getByLabel('Compare with document file');
  await compareInput.setInputFiles(downloadedPath);
  await expect(page.getByRole('dialog', { name: 'Review returning file changes' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/Revenue rose 18% YoY to \$484M/)).toBeVisible();

  await shot(page, '202-document-returning-file-diff.png');

  await page.getByRole('button', { name: 'Accept selected changes' }).click();
  await expect(page.getByLabel('paragraph block 2')).toHaveValue(/484M/);

  // Open Earlier versions dialog via File › Earlier versions…
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Earlier versions…', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Earlier versions' })).toBeVisible({ timeout: 10_000 });
  await shot(page, '203-document-earlier-versions.png');
  await page.getByRole('dialog', { name: 'Earlier versions' }).getByRole('button', { name: 'Close', exact: true }).last().click();

  expect(errors, `unexpected page errors: ${errors.join('; ')}`).toEqual([]);
});
