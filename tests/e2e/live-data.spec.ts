import { expect, test, type Page } from '@playwright/test';

// Live data in Analytics (F-407 Phase A) on the isolated fixture server, with SYNTHETIC port files: set up from an
// upload (column meaning, key), rows, a new version with its changes, a check that holds the next version and the
// operator's decision, the Memory record behind "Use in", withdrawal, and a narrow window. The rows are saved by the
// real dataset store and worker in the fixture's temporary data folder.
const header = 'Port code,Date,Calls,Operator,Volume (t)';
const csv = (rows: string[]) => ({ name: 'ports.csv', mimeType: 'text/csv', buffer: Buffer.from([header, ...rows].join('\n') + '\n') });
const v1 = csv(['NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,39,Synthetic Terminals,1150', 'SGSIN,2026-12-01,88,Example Port Group,3400', 'SGSIN,2026-12-02,90,Example Port Group,3500']);
// Rotterdam 12-02 changed, Singapore 12-01 removed, Rotterdam 12-03 added.
const v2 = csv(['NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,44,Synthetic Terminals,1150', 'SGSIN,2026-12-02,90,Example Port Group,3500', 'NLRTM,2026-12-03,40,Synthetic Terminals,1190']);
// Rotterdam 12-03 drops to 8 calls: below the check's lowest value.
const v3 = csv(['NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,44,Synthetic Terminals,1150', 'SGSIN,2026-12-02,90,Example Port Group,3500', 'NLRTM,2026-12-03,8,Synthetic Terminals,1190']);

// Captures wait for transitions (tab fills, the sidebar folding at a narrow width) to settle, so they show the resting view.
const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(600); await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: false }); };

test('a live dataset is set up from a file, follows new versions, holds one for the operator and reaches Memory', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/analytics');
  await page.getByRole('navigation', { name: 'Analytics workspace' }).getByRole('button', { name: 'Live data' }).click();
  const live = page.getByRole('main', { name: 'Live data' });
  // The fixture server is shared: a spec that ran before may have left withdrawn datasets, and then the list shows
  // (with the same Add button) instead of the empty start screen.
  await expect(live.getByRole('heading', { name: 'No live data yet' }).or(live.getByText('No live data yet.'))).toBeVisible();
  await shot(page, info, '01-live-data-empty');
  await live.getByRole('button', { name: 'Add live data' }).click();
  await expect(live.getByRole('heading', { name: 'Add live data' })).toBeVisible();
  // A browser window cannot watch a file; it says so instead of offering a dead button.
  await expect(live.getByRole('button', { name: 'Choose the file to watch' })).toBeDisabled();
  await expect(live.getByText('Available in the desktop app.')).toBeVisible();
  await shot(page, info, '02-live-data-sources');

  await live.locator('.live-data-source-choice').first().locator('input[type=file]').setInputFiles(v1);
  await expect(live.getByRole('heading', { name: 'Each row is identified by' })).toBeVisible({ timeout: 20_000 });
  await expect(live.getByRole('button', { name: 'Remove Port code from the key' })).toBeVisible();
  await expect(live.getByRole('button', { name: 'Remove Date from the key' })).toBeVisible();
  await expect(live.getByText('All 4 rows have a different key.')).toBeVisible();
  const sample = live.getByRole('table', { name: 'First rows of ports.csv' });
  await expect(sample.locator('tbody tr')).toHaveCount(4);

  // The column menu: Operator names a company.
  await sample.getByRole('button', { name: /^Operator:/ }).click();
  const menu = page.getByRole('dialog', { name: 'Column Operator' });
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: /Company or organization/ }).click();
  await shot(page, info, '03-column-menu');
  await menu.getByRole('button', { name: 'Save' }).click();
  await expect(menu).toBeHidden();
  await expect(sample.getByRole('button', { name: /^Operator: Company or organization/ })).toBeVisible();
  await expect(sample.getByRole('button', { name: /^Operator:/ })).toBeFocused();

  await live.getByLabel('Dataset name').fill('Port calls (synthetic)');
  await live.getByLabel('What it holds (optional)').fill('Daily vessel calls at two synthetic ports.');
  await shot(page, info, '04-setup');
  await live.getByRole('button', { name: 'Create dataset' }).click();

  await expect(live.getByRole('heading', { name: 'Port calls (synthetic)', level: 2 })).toBeVisible({ timeout: 20_000 });
  const rows = live.getByRole('table', { name: 'Port calls (synthetic), version 1' });
  await expect(rows.locator('tbody tr')).toHaveCount(4);
  await expect(live.locator('.live-data-detail-title .live-data-status')).toHaveText('Up to date');
  await expect(live.getByText(/4 rows · version 1 · Updated by upload/)).toBeVisible();
  // The dataset's Memory record arrives a moment later and the view shows "Use in" without a reload.
  await expect(live.getByRole('button', { name: 'Use in' })).toBeVisible({ timeout: 15_000 });
  await shot(page, info, '05-detail-rows');

  // A new version by hand: what changed is counted and shown.
  await live.locator('.live-data-detail-actions input[type=file]').setInputFiles(v2);
  await expect(live.getByRole('status').filter({ hasText: 'Version 2 accepted: 1 added · 1 changed · 1 removed.' })).toBeVisible({ timeout: 20_000 });
  await expect(live.getByRole('table', { name: 'Port calls (synthetic), version 2' }).locator('tbody tr')).toHaveCount(4);
  await live.getByRole('navigation', { name: 'Port calls (synthetic) sections' }).getByRole('button', { name: 'Changes' }).click();
  const version2 = live.getByRole('article', { name: 'Version 2' });
  await expect(version2.getByRole('heading', { name: /Version 2 · Accepted/ })).toBeVisible();
  const changedRows = version2.getByRole('table', { name: 'Rows changed by version 2' });
  await expect(changedRows.locator('tbody tr')).toHaveCount(3);
  // The changed cell shows its old value under the new one.
  await expect(changedRows.locator('td.is-changed')).toHaveText(['44 was 39']);
  await shot(page, info, '06-changes');

  // Time travel: version 1 still reads its own rows.
  await live.getByRole('navigation', { name: 'Port calls (synthetic) sections' }).getByRole('button', { name: 'Rows' }).click();
  await live.getByLabel('Showing').selectOption('1');
  await expect(live.getByRole('table', { name: 'Port calls (synthetic), version 1' }).getByRole('cell', { name: '39' })).toBeVisible();
  // The version shown downloads as an Excel file of its own rows.
  const excel = live.getByRole('link', { name: 'Excel file of version 1' });
  await expect(excel).toBeVisible();
  const download = await page.request.get(String(await excel.getAttribute('href')));
  expect(download.ok()).toBeTruthy();
  expect(download.headers()['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  expect(download.headers()['content-disposition']).toContain('version%201.xlsx');
  expect((await download.body()).subarray(0, 4).toString('hex')).toBe('504b0304');
  await shot(page, info, '05b-rows-excel-link');
  await live.getByLabel('Showing').selectOption('latest');

  // A check that holds: Calls at least 20.
  await live.getByRole('navigation', { name: 'Port calls (synthetic) sections' }).getByRole('button', { name: 'Checks' }).click();
  await live.getByRole('button', { name: 'Add a check' }).click();
  const editor = live.getByRole('form', { name: 'New check' });
  await editor.getByLabel('Check that').selectOption('range');
  await editor.getByLabel('Column', { exact: true }).selectOption({ label: 'Calls' });
  await editor.getByLabel('At least').fill('20');
  await editor.getByRole('button', { name: 'Add check' }).click();
  await expect(live.getByText('Calls at least 20')).toBeVisible();

  await live.locator('.live-data-detail-actions input[type=file]').setInputFiles(v3);
  const banner = live.locator('.live-data-banner.is-wait');
  await expect(banner).toContainText('Version 3 waits for you.', { timeout: 20_000 });
  await expect(banner).toContainText('Check failed: Calls');
  await expect(live.locator('.live-data-detail-title .live-data-status')).toHaveText('A new version waits for you');
  await shot(page, info, '07-held');
  await banner.getByRole('button', { name: 'Review it' }).click();
  const version3 = live.getByRole('article', { name: 'Version 3' });
  await version3.getByLabel('Note (optional, kept with the version)').fill('The terminal closed for a synthetic storm.');
  await shot(page, info, '08-decision');
  await version3.getByRole('button', { name: 'Accept version 3' }).click();
  await expect(live.getByRole('status').filter({ hasText: 'Version 3 accepted' })).toBeVisible({ timeout: 20_000 });
  await expect(live.locator('.live-data-banner.is-wait')).toHaveCount(0);
  await expect(live.locator('.live-data-detail-title .live-data-status')).toHaveText('Up to date');

  // The Memory record names the dataset and its latest version.
  const listed = await page.evaluate(async () => (await (await fetch('/api/datasets', { credentials: 'same-origin' })).json()) as { datasets: Array<{ id: string; name: string; acceptedRevision: number }> });
  const id = listed.datasets.find(item => item.name === 'Port calls (synthetic)')!.id;
  await expect.poll(async () => page.evaluate(async datasetId => ((await (await fetch(`/api/datasets/${datasetId}`, { credentials: 'same-origin' })).json()) as { memory: { displayLabel: string } | null }).memory?.displayLabel ?? null, id), { timeout: 15_000 }).toBe('Port calls (synthetic)');

  // The list shows it, and a narrow window keeps every part reachable.
  await live.getByRole('button', { name: 'All live data' }).click();
  await expect(live.getByRole('button', { name: 'Open Port calls (synthetic)' })).toContainText('4 rows · 5 columns · version 3');
  await page.setViewportSize({ width: 760, height: 900 });
  await shot(page, info, '09-list-narrow');
  const overflow = await page.evaluate(() => { const main = document.querySelector('.live-data') as HTMLElement; return main.scrollWidth - main.clientWidth; });
  expect(overflow).toBeLessThanOrEqual(1);
  await live.getByRole('button', { name: 'Open Port calls (synthetic)' }).click();
  await expect(live.getByRole('heading', { name: 'Port calls (synthetic)', level: 2 })).toBeVisible();
  const dateCell = live.getByRole('table', { name: 'Port calls (synthetic), version 3' }).getByRole('cell', { name: '2026-12-03' });
  expect(await dateCell.evaluate(cell => Math.round(cell.getBoundingClientRect().height))).toBeLessThan(40);
  await shot(page, info, '10-detail-narrow');

  // Withdraw: confirmed, then listed as withdrawn.
  await page.setViewportSize({ width: 1440, height: 900 });
  await live.getByRole('navigation', { name: 'Port calls (synthetic) sections' }).getByRole('button', { name: 'Settings' }).click();
  await live.getByRole('region', { name: 'Withdraw' }).getByRole('button', { name: 'Withdraw', exact: true }).click();
  await live.getByRole('button', { name: 'Withdraw Port calls (synthetic)' }).click();
  await expect(live.locator('.live-data-banner.is-off')).toContainText('Withdrawn.');
  await expect.poll(async () => page.evaluate(async datasetId => ((await (await fetch(`/api/datasets/${datasetId}`, { credentials: 'same-origin' })).json()) as { memory: unknown }).memory, id), { timeout: 15_000 }).toBeNull();
  expect(errors).toEqual([]);
});
