import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURE_DATASET_ID, previewStudioAi, scriptStudioAi, serveFixtureDataset, type StudioAiScript } from './helpers/studioAiFixture';

/**
 * AI Assist over the whole Report Studio workspace (F-407 C4): it reads the other open items the person chooses, the
 * values of live tables and charts, and reports; it adds live charts to Documents, charts to Sheets and rewrites report
 * sections, and every change is drawn where it lands. The model is a scripted stand-in and the dataset is synthetic.
 */

const SHOTS = process.env.SHEET_SHOTS_DIR || '';
async function snap(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: 'disabled' });
}

const panel = (page: Page) => page.locator('.studio-tab-panel:not([hidden])');
const drawer = (page: Page) => page.getByRole('complementary', { name: 'AI Assist preview' });
const nameBox = (page: Page) => panel(page).getByLabel('Name box: the selected cell, or a cell or name to go to');
const goTo = async (page: Page, address: string) => { await nameBox(page).click(); await nameBox(page).fill(address); await nameBox(page).press('Enter'); };

async function setUp(page: Page, script: StudioAiScript) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addLocatorHandler(page.locator('.app-notification-stack .app-notification-dismiss').first(), async button => {
    await button.click({ timeout: 2_000 }).catch(() => undefined);
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: 'operator' } });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname.includes('/research/')) return route.fulfill({ status: 503, json: { error: 'No research in this fixture' } });
    return route.continue();
  });
  await serveFixtureDataset(page);
  await scriptStudioAi(page, script);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  return errors;
}

test('a Document reads an open Sheet the person chooses and gets a live chart drawn from the dataset', async ({ page }) => {
  test.setTimeout(90_000);
  const sent: Array<Record<string, unknown>> = [];
  const errors = await setUp(page, {
    sent,
    answers: { document: { summary: 'Adds a live chart of calls by month.', changes: [{ kind: 'live', dataset: 'S1', title: 'Calls by month', view: 'chart', chart: { type: 'line', x: 'Month', y: 'Calls' } }] } },
  });

  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await expect(panel(page).getByRole('button', { name: 'AI Assist' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank document/i }).click();
  await expect(page.getByTestId('document-editor')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'AI Assist' }).click();
  const reads = drawer(page).getByRole('region', { name: 'Also read' });
  const sheetChip = reads.getByRole('button', { name: 'Untitled sheet' });
  await expect(sheetChip).toHaveAttribute('aria-pressed', 'false');
  await sheetChip.click();
  await expect(sheetChip).toHaveAttribute('aria-pressed', 'true');
  await snap(page, '501-doc-ai-also-read');

  await previewStudioAi(page, 'document', 'Add a live chart of calls by month');
  await expect(page.getByTestId('ai-change-row')).toHaveCount(1, { timeout: 10_000 });
  await expect(page.getByTestId('ai-change-row').first()).toContainText('Calls by month');
  await expect(page.getByTestId('ai-reads')).toContainText('sheet “Untitled sheet”');
  // The request carried the chosen Sheet in full. Other open items (a report a person left open, say) go as titles only.
  expect(sent).toHaveLength(1);
  expect((sent[0].also as Array<{ kind: string }>).map(item => item.kind)).toEqual(['sheet']);
  expect(((sent[0].index ?? []) as Array<{ kind: string }>).some(item => item.kind === 'sheet')).toBe(false);

  await page.getByRole('button', { name: 'Apply 1 change', exact: true }).click();
  const live = page.getByTestId('document-editor').locator('.ge-doc-live .research-dataset');
  await expect(live).toBeVisible({ timeout: 10_000 });
  await expect(live).toHaveAttribute('aria-label', 'Calls by month');
  await expect(live.locator('.research-dataset-plot svg path').first()).toBeAttached();
  await expect(live).toContainText('Live · version 3');
  await snap(page, '502-doc-live-chart');
  expect(errors).toEqual([]);
});

test('a Sheet: AI Assist adds a chart that draws its cells over the grid; Insert › Chart adds another; one moves and one is removed', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = await setUp(page, {
    answers: { sheet: { summary: 'Adds port calls and a bar chart of them.', changes: [
      { sheet: 'Sheet1', cells: { A1: { v: 'Port' }, B1: { v: 'Calls' }, A2: { v: 'Rotterdam' }, B2: { v: 12 }, A3: { v: 'Singapore' }, B3: { v: 9 } } },
      { kind: 'chart', sheet: 'Sheet1', title: 'Calls by port', type: 'bar', source: 'A1:B3' },
    ] } },
  });
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/ }).click();
  await panel(page).getByRole('button', { name: 'AI Assist' }).click();
  await previewStudioAi(page, 'sheet');
  await expect(page.getByTestId('ai-change-row')).toHaveCount(2, { timeout: 10_000 });
  await expect(page.getByTestId('ai-change-row').nth(1)).toContainText('Add a bar chart “Calls by port”');
  await page.getByRole('button', { name: 'Apply 2 changes', exact: true }).click();
  // The banner counts what the list showed: a block of cells is one change.
  await expect(panel(page).locator('.ge-sheet-message')).toContainText('Applied 2 changes.');

  const chart = panel(page).locator('.ge-sheet-chart', { hasText: 'Calls by port' });
  await expect(chart).toBeVisible({ timeout: 10_000 });
  // Two bars: one per port, from the cells (12 and 9).
  await expect(chart.locator('.research-dataset-plot svg path')).toHaveCount(2);
  await snap(page, '503-sheet-chart');

  // The keyboard moves it one column right.
  const before = await chart.boundingBox();
  await chart.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await chart.boundingBox())!.x).toBeGreaterThan(before!.x + 20);

  // Insert › Chart › Line chart: a second chart of the selected cells, named by its series.
  await goTo(page, 'A1:B3');
  await panel(page).getByRole('menuitem', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Chart' }).click();
  await page.getByRole('menuitem', { name: 'Line chart' }).click();
  await expect(panel(page).locator('.ge-sheet-chart')).toHaveCount(2);
  await expect(panel(page).locator('.ge-sheet-chart', { hasText: 'Calls' }).last()).toBeVisible();

  // Remove: the button removes that chart only.
  await chart.getByRole('button', { name: 'Remove the chart “Calls by port”' }).click();
  await expect(panel(page).locator('.ge-sheet-chart')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a Deck: AI Assist adds a slide with a live chart, drawn on the slide from the dataset', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = await setUp(page, {
    answers: { deck: { summary: 'Adds a slide with the live chart.', changes: [
      { layout: 'live', title: 'Calls by month', live: { dataset: 'S1', title: 'Calls by month', view: 'chart', chart: { type: 'line', x: 'Month', y: 'Calls' } } },
    ] } },
  });
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank deck/i }).click();
  await expect(page.getByTestId('deck-editor')).toBeVisible({ timeout: 15_000 });
  const slides = await page.locator('.ge-deck-thumb').count();
  await page.getByRole('button', { name: 'AI Assist' }).click();
  await previewStudioAi(page, 'deck', 'Add a slide with the live chart of calls by month');
  await expect(page.getByTestId('ai-change-row')).toHaveCount(1, { timeout: 10_000 });
  await page.getByRole('button', { name: 'Apply 1 change', exact: true }).click();
  await expect(page.locator('.ge-deck-thumb')).toHaveCount(slides + 1, { timeout: 10_000 });
  await page.locator('.ge-deck-thumb').last().click();
  const live = page.locator('.ge-slide-live-data .research-dataset[aria-label="Calls by month"]').first();
  await expect(live).toBeVisible({ timeout: 10_000 });
  await expect(live.locator('.research-dataset-plot svg path').first()).toBeAttached();
  await snap(page, '506-deck-live-chart');
  expect(errors).toEqual([]);
});

test('a report: AI Assist reads its live chart values, rewrites a section and keeps the chart; Undo restores the text', async ({ page }) => {
  test.setTimeout(90_000);
  const sent: Array<Record<string, unknown>> = [];
  const errors = await setUp(page, {
    sent,
    answers: { report: { summary: 'Puts the figures in the Numbers section.', changes: [
      { kind: 'revise', section: 2, text: 'Calls rose from 38 in September to 53 in December.\n\n[visual V1]' },
    ] } },
  });
  const now = Date.now();
  const report = {
    version: 1, id: '3f9a6c2e-5b1d-4e8a-9c7f-2a4b6d8e0f13', title: 'Port outlook (synthetic)', question: 'How did port calls change?',
    answer: ['# Port outlook', '', 'Calls rose through the autumn.', '', '## Numbers', '', 'The chart shows the monthly calls.', '',
      '```godseye-dataset', JSON.stringify({ version: 1, dataset: FIXTURE_DATASET_ID, title: 'Calls by month', view: 'chart', chart: { kind: 'line', x: 'Month', y: 'Calls' } }), '```', '',
      '## Risks', '', 'Weather may slow December.', ''].join('\n'),
    citations: [], createdAt: now, updatedAt: now,
  };
  await page.getByLabel('Import report JSON').setInputFiles({ name: 'report.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(report)) });
  const shown = panel(page).locator('.studio-document');
  await expect(shown.locator('.research-dataset[aria-label="Calls by month"]')).toBeVisible({ timeout: 15_000 });

  await page.locator('.studio-read-bar').getByRole('button', { name: 'AI Assist' }).click();
  await expect(drawer(page)).toBeVisible({ timeout: 10_000 });
  await previewStudioAi(page, 'report', 'Put the figures from the chart in the Numbers section');
  await expect(page.getByTestId('ai-change-row')).toHaveCount(1, { timeout: 10_000 });
  await expect(page.getByTestId('ai-change-row').first()).toContainText('Revise');
  // 38 and 53 came from the chart's values, read by the app: the number check passes.
  await expect(page.getByTestId('ai-checks-status')).toHaveText('Checks passed');
  const context = JSON.stringify(sent[0]);
  expect(context).toContain('"target":"report"');
  await snap(page, '504-report-ai-preview');

  await page.getByRole('button', { name: 'Apply 1 change', exact: true }).click();
  await expect(shown).toContainText('Calls rose from 38 in September to 53 in December.');
  await expect(shown).not.toContainText('The chart shows the monthly calls.');
  await expect(shown.locator('.research-dataset[aria-label="Calls by month"]')).toBeVisible();
  await snap(page, '505-report-ai-applied');

  await panel(page).getByRole('button', { name: 'Undo' }).click();
  await expect(shown).toContainText('The chart shows the monthly calls.');
  await expect(shown).not.toContainText('Calls rose from 38');
  expect(errors).toEqual([]);
});
