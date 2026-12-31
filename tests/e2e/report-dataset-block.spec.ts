import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { shareFile } from './reportStudioActions';
import { findZipEntry, listZipEntries, readZipEntry } from '../../src/features/world-map/server/datasets/zipEntries';

// Live dataset blocks in a report (F-407 A4) on the isolated fixture server, with SYNTHETIC port rows and no model run:
// a report imported from JSON names a live dataset in three blocks (a chart, a sorted table, a table pinned to version 1).
// The blocks read the rows from the real dataset store, follow a new version, keep the pinned one, register the report
// under the dataset's "Used in", open the dataset in Analytics and go into the Word export as captioned tables.
const header = 'Port code,Date,Calls,Operator,Volume (t)';
const v1 = [header, 'NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,39,Synthetic Terminals,1150', 'SGSIN,2026-12-01,88,Example Port Group,3400', 'SGSIN,2026-12-02,90,Example Port Group,3500', 'DEHAM,2026-12-01,11,Example Port Group,800', 'DEHAM,2026-12-02,12,Example Port Group,810'].join('\n') + '\n';
// Rotterdam 12-02 changes to 44 and every port gets a 12-03 row.
const v2 = [header, 'NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,44,Synthetic Terminals,1150', 'SGSIN,2026-12-01,88,Example Port Group,3400', 'SGSIN,2026-12-02,90,Example Port Group,3500', 'DEHAM,2026-12-01,11,Example Port Group,800', 'DEHAM,2026-12-02,12,Example Port Group,810', 'NLRTM,2026-12-03,40,Synthetic Terminals,1190', 'SGSIN,2026-12-03,91,Example Port Group,3520', 'DEHAM,2026-12-03,13,Example Port Group,820'].join('\n') + '\n';

const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(600); await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: false }); };
const ok = async (response: { ok(): boolean; text(): Promise<string>; json(): Promise<any> }) => { expect(response.ok(), await response.text()).toBeTruthy(); return response.json(); };
const block = (value: unknown) => '```godseye-dataset\n' + JSON.stringify(value) + '\n```';

test('a report shows a live dataset as a chart and tables that follow new versions, stay pinned when asked and export', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/report-studio');

  // The dataset, set up through the same routes the Live data screen uses.
  const staged = await ok(await page.request.post('/api/datasets/originals?name=ports.csv', { headers: { 'Content-Type': 'application/octet-stream' }, data: Buffer.from(v1) }));
  const preview = await ok(await page.request.post('/api/datasets/preview', { data: { original: staged.original.sha256 } }));
  const created = await ok(await page.request.post('/api/datasets', { data: { name: 'Port calls (synthetic)', original: staged.original.sha256, read: preview.preview.read, columns: preview.preview.columns, key: ['c1', 'c2'] } }));
  const id = created.dataset.id as string;

  const now = Date.now();
  const report = {
    version: 1, id: randomUUID(), title: 'Port calls brief (synthetic)', question: 'Qualify live dataset blocks with synthetic rows.', citations: [], createdAt: now, updatedAt: now,
    answer: ['# Port calls brief (synthetic)', 'A synthetic fixture: these rows are not real port activity.', '',
      '## Calls by port', 'The chart reads the live dataset each time it is opened.', '', block({ version: 1, dataset: id, view: 'chart', chart: { kind: 'line', x: 'Date', y: 'Calls', series: 'Port code' } }), '',
      '## Latest rows', block({ version: 1, dataset: id, title: 'Latest calls', columns: ['Port code', 'Date', 'Calls'], sort: { column: 'Date', order: 'desc' }, rows: 5 }), '',
      '## As first received', block({ version: 1, dataset: id, title: 'Rotterdam as first received', columns: ['Port code', 'Date', 'Calls'], where: { column: 'Port code', equals: ['NLRTM'] }, pin: 1 }),
    ].join('\n'),
  };
  await page.getByLabel('Import report JSON').setInputFiles({ name: 'port-calls-brief.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(report)) });

  const document = page.locator('.studio-tab-panel:not([hidden]) .studio-document');
  const chart = document.getByRole('figure', { name: 'Calls by Date and Port code' });
  const latest = document.getByRole('figure', { name: 'Latest calls' });
  const pinned = document.getByRole('figure', { name: 'Rotterdam as first received' });
  await expect(chart).toBeVisible({ timeout: 20_000 });
  await expect(chart.getByText(/^Port calls \(synthetic\) · Live · version 1/)).toBeVisible();
  await expect(chart.getByRole('list', { name: 'Series' }).getByRole('listitem')).toHaveText(['SGSIN', 'NLRTM', 'DEHAM']);
  await expect(chart.getByRole('group', { name: /Use the arrow keys/ })).toBeVisible();
  await expect(chart.locator('figcaption')).toHaveText('6 of 6 rows');
  await expect(latest.locator('tbody tr')).toHaveCount(5);
  await expect(latest.locator('tbody tr').first()).toContainText('2026-12-02');
  await expect(latest.locator('figcaption')).toHaveText('5 of 6 rows');
  await expect(pinned.getByText(/Pinned to version 1$/)).toBeVisible();
  await expect(pinned.locator('tbody tr')).toHaveCount(2);
  await expect(pinned.locator('figcaption')).toHaveText('2 rows match the filter · 6 in the dataset');
  await chart.scrollIntoViewIfNeeded();
  await shot(page, info, '01-report-live-chart');

  // Arrow keys read the values at one date; Show values lists every plotted value.
  await chart.getByRole('group', { name: /Use the arrow keys/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(chart.getByRole('status')).toContainText('88');
  await shot(page, info, '02-chart-keyboard-values');
  await chart.getByRole('button', { name: 'Show values' }).click();
  await expect(chart.getByRole('table')).toContainText('SGSIN');
  await chart.getByRole('button', { name: 'Hide values' }).click();

  // The save that came with the import registered the report as a use of the dataset.
  await expect.poll(async () => (await ok(await page.request.get(`/api/datasets/${id}`))).bindings.map((binding: { consumer: { feature: string; label: string } }) => `${binding.consumer.feature}:${binding.consumer.label}`), { timeout: 10_000 })
    .toEqual(['report-studio:Port calls brief (synthetic)']);

  // A new version: the live blocks redraw from it; the pinned one stays on version 1 and says a newer one exists.
  await ok(await page.request.post(`/api/datasets/${id}/revisions?name=ports.csv`, { headers: { 'Content-Type': 'application/octet-stream' }, data: Buffer.from(v2) }));
  await expect(chart.getByText(/Live · version 2/)).toBeVisible({ timeout: 15_000 });
  await expect(chart.locator('figcaption')).toHaveText('9 of 9 rows');
  await expect(latest.locator('tbody tr').first()).toContainText('2026-12-03');
  await expect(latest.locator('figcaption')).toHaveText('5 of 9 rows');
  await expect(pinned.getByText('Pinned to version 1 · version 2 is newer', { exact: false })).toBeVisible();
  await expect(pinned.locator('tbody')).toContainText('39');
  await expect(pinned.locator('tbody')).not.toContainText('44');
  await latest.scrollIntoViewIfNeeded();
  await shot(page, info, '03-report-after-new-version');

  // The Word export writes each block as a captioned table of the values it shows.
  const download = page.waitForEvent('download');
  await shareFile(page, 'Word');
  const file = await (await download).path();
  const bytes = Buffer.from(await import('node:fs').then(fs => fs.promises.readFile(file!)));
  const entries = listZipEntries(bytes);
  const xml = readZipEntry(bytes, findZipEntry(entries, 'word/document.xml')!).toString('utf8');
  const text = xml.replace(/<w:p[ >]/g, '\n$&').replace(/<[^>]+>/g, '');
  expect(text).toContain('Live dataset “Port calls (synthetic)”, version 2');
  expect(text).toContain('pinned to version 1');
  expect(text).toContain('Chart from the live dataset “Port calls (synthetic)”');
  expect(xml).toContain('<w:tbl>');
  expect(text).not.toContain('godseye-dataset');

  // Open in Analytics shows the dataset, and its Used in tab lists the report.
  await chart.getByRole('button', { name: 'Open in Analytics' }).click();
  const heading = page.getByRole('heading', { name: 'Port calls (synthetic)', level: 2 });
  await expect(heading).toBeVisible({ timeout: 20_000 });
  const live = page.getByRole('main', { name: 'Live data' });
  await live.getByRole('navigation', { name: 'Port calls (synthetic) sections' }).getByRole('button', { name: /^Used in/ }).click();
  await expect(live.getByText('Port calls brief (synthetic)')).toBeVisible();
  await shot(page, info, '04-analytics-used-in');

  // A narrow window: the blocks stay readable, the table scrolls inside its own box.
  await page.goto('/dashboard/report-studio');
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(chart).toBeVisible({ timeout: 20_000 });
  await chart.scrollIntoViewIfNeeded();
  await shot(page, info, '05-narrow-chart');
  await latest.scrollIntoViewIfNeeded();
  const box = await latest.boundingBox();
  const panel = await document.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(panel!.x + panel!.width + 1);
  await shot(page, info, '06-narrow-table');

  // Withdrawn: the blocks show nothing from it.
  await ok(await page.request.delete(`/api/datasets/${id}`));
  await expect(latest.getByText('This dataset was withdrawn.')).toBeVisible({ timeout: 15_000 });
  await expect(latest.locator('tbody tr')).toHaveCount(0);
  await expect(latest.getByText(/· Withdrawn$/)).toBeVisible();
  await shot(page, info, '07-withdrawn');
  expect(errors).toEqual([]);
});
