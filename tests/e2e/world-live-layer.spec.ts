import { expect, test, type Page } from '@playwright/test';

// A live dataset on World Map (F-407 A4) on the isolated fixture server with SYNTHETIC ports: listed on the start
// screen when it has a latitude and a longitude column, drawn from the dataset's own meanings, redrawn when a new
// version is accepted with the operator's rule kept, pinned and followed again, recorded under the dataset's Used in,
// taken off the map when withdrawn, and opened from its Memory record. The globe itself is a stand-in here; the panel,
// the count drawn and the requests are real.
const header = 'Port code,Lat,Lon,Calls,Updated';
const csv = (rows: string[]) => Buffer.from([header, ...rows].join('\n') + '\n');
const v1 = csv(['NLRTM,51.95,4.14,41,2026-12-01', 'SGSIN,1.26,103.84,88,2026-12-01', 'DEHAM,53.54,9.98,12,2026-12-01']);
const v2 = csv(['NLRTM,51.95,4.14,44,2026-12-02', 'SGSIN,1.26,103.84,30,2026-12-02', 'DEHAM,53.54,9.98,46,2026-12-02']);
const v3 = csv(['NLRTM,51.95,4.14,50,2026-12-03', 'SGSIN,1.26,103.84,95,2026-12-03', 'DEHAM,53.54,9.98,47,2026-12-03']);

const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(500); await page.screenshot({ path: info.outputPath(`${name}.png`) }); };
const ok = async (response: { ok(): boolean; text(): Promise<string>; json(): Promise<any> }) => { expect(response.ok(), await response.text()).toBeTruthy(); return response.json(); };
async function createDataset(page: Page, name: string, body: Buffer, key: string[]) {
  const staged = await ok(await page.request.post('/api/datasets/originals?name=ports.csv', { headers: { 'Content-Type': 'application/octet-stream' }, data: body }));
  const preview = await ok(await page.request.post('/api/datasets/preview', { data: { original: staged.original.sha256 } }));
  return (await ok(await page.request.post('/api/datasets', { data: { name, original: staged.original.sha256, read: preview.preview.read, columns: preview.preview.columns, key } }))).dataset.id as string;
}
const upload = async (page: Page, id: string, body: Buffer) => ok(await page.request.post(`/api/datasets/${id}/revisions?name=ports.csv`, { headers: { 'Content-Type': 'application/octet-stream' }, data: body }));

test('a live dataset draws on World Map, follows new versions with the rule kept, pins, and leaves when withdrawn', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/e2e/fixtures/world-view.html');
  const id = await createDataset(page, 'Port calls map (synthetic)', v1, ['c1']);
  await createDataset(page, 'Port calls without places (synthetic)', Buffer.from('Port code,Calls\nNLRTM,41\n'), ['c1']);

  await page.getByRole('button', { name: 'Your data', exact: true }).click({ timeout: 30_000 });
  const panel = page.getByRole('region', { name: 'Your data on the map' });
  await expect(panel.getByRole('heading', { name: 'Live data' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Port calls without places (synthetic)' })).toHaveCount(0);
  await expect(panel.getByText('1 dataset needs a latitude and a longitude column, or a places list for its codes, before it goes on the map: choose them in Analytics, Live data, Columns.')).toBeVisible();
  await shot(page, info, '01-start-live-data');

  await panel.getByRole('button', { name: 'Port calls map (synthetic)' }).click();
  await expect(panel.locator('.computed-layer-answer strong')).toHaveText('3', { timeout: 20_000 });
  await expect(page.getByTestId('computed-drawn')).toHaveText('3');
  await expect(panel.getByText(/^Live dataset · version 1 · accepted .* · follows new versions\./)).toBeVisible();
  await expect(panel.locator('.computed-layer-list li').first()).toContainText('SGSIN');
  const box = panel.getByLabel('Change the rule in plain words');
  await box.fill('at least 40');
  await box.press('Enter');
  await expect(panel.locator('.computed-layer-answer strong')).toHaveText('2');
  await shot(page, info, '02-live-layer');

  // The use is recorded with the place and measure columns, so a version that removes them is held.
  await expect.poll(async () => (await ok(await page.request.get(`/api/datasets/${id}`))).bindings.map((binding: { consumer: { feature: string; label: string }; mode: string; columns?: string[] }) => [binding.consumer.feature, binding.consumer.label, binding.mode, binding.columns?.length]))
    .toEqual([['world-map', 'World Map layer', 'latest', 3]]);

  // A new version: the layer redraws from it and keeps "at least 40" (Singapore drops out, Hamburg comes in).
  await upload(page, id, v2);
  await expect(panel.getByText(/^Live dataset · version 2 ·/)).toBeVisible({ timeout: 15_000 });
  await expect(panel.locator('.computed-layer-rule')).toContainText('at least 40');
  await expect(panel.locator('.computed-layer-list li')).toHaveText([/DEHAM\s*46/, /NLRTM\s*44/]);

  // Pinned: version 3 arrives, the layer stays on version 2 and says a newer one exists.
  await panel.getByRole('button', { name: 'Keep this version' }).click();
  await expect(panel.getByText(/^Pinned to version 2\./)).toBeVisible();
  await expect.poll(async () => (await ok(await page.request.get(`/api/datasets/${id}`))).bindings[0]?.mode).toBe('pinned');
  await upload(page, id, v3);
  await expect(panel.getByText(/^Pinned to version 2 · version 3 is newer\./)).toBeVisible({ timeout: 15_000 });
  await expect(panel.locator('.computed-layer-list li')).toHaveText([/DEHAM\s*46/, /NLRTM\s*44/]);
  await shot(page, info, '03-pinned-newer');
  await panel.getByRole('button', { name: 'Follow new versions' }).click();
  await expect(panel.getByText(/^Live dataset · version 3 ·/)).toBeVisible({ timeout: 15_000 });
  await expect(panel.locator('.computed-layer-answer strong')).toHaveText('3');

  // A row's detail names the version it came from.
  await panel.locator('.computed-layer-list button').first().click();
  await expect(panel.getByText(/^Row [1-3] of version 3 of Port calls map \(synthetic\)\.$/)).toBeVisible();
  await panel.getByRole('button', { name: 'Back to the list' }).click();

  // Withdrawn: the layer leaves the map with the reason, and the use is removed.
  await ok(await page.request.delete(`/api/datasets/${id}`));
  await expect(panel.getByRole('alert')).toHaveText('Port calls map (synthetic): This dataset was withdrawn, so it is not shown on the map.', { timeout: 15_000 });
  await expect(page.getByTestId('computed-drawn')).toHaveText('0');
  await expect.poll(async () => (await ok(await page.request.get(`/api/datasets/${id}`))).bindings.length).toBe(0);
  await shot(page, info, '04-withdrawn');
  expect(errors).toEqual([]);
});

test('a live dataset opens on World Map from its Memory record, and taking it off removes the use', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tests/e2e/fixtures/world-view.html');
  const id = await createDataset(page, 'Port calls by record (synthetic)', v1, ['c1']);
  let record = '';
  await expect.poll(async () => { record = (await ok(await page.request.get(`/api/datasets/${id}`))).memory?.id ?? ''; return record; }, { timeout: 20_000 }).not.toBe('');
  await page.goto(`/tests/e2e/fixtures/world-view.html?liveDatasetRecord=${encodeURIComponent(record)}&name=${encodeURIComponent('Port calls by record (synthetic)')}`);
  const panel = page.getByRole('region', { name: 'Your data on the map' });
  await expect(panel.locator('.computed-layer-answer strong')).toHaveText('3', { timeout: 20_000 });
  await expect(panel.getByRole('heading', { name: 'Port calls by record (synthetic)' })).toBeVisible();
  await expect.poll(async () => (await ok(await page.request.get(`/api/datasets/${id}`))).bindings.length).toBe(1);
  await shot(page, info, '05-from-record');
  await panel.getByRole('button', { name: 'New table' }).click();
  await expect.poll(async () => (await ok(await page.request.get(`/api/datasets/${id}`))).bindings.length).toBe(0);
  // A record that is not a live dataset changes nothing and says so.
  await page.goto('/tests/e2e/fixtures/world-view.html?liveDatasetRecord=obj-not-a-dataset');
  await expect(panel.getByRole('alert')).toHaveText('That live dataset is not on this device, or it was withdrawn.', { timeout: 15_000 });
});
