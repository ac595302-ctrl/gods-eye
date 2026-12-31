import { expect, test, type Page } from '@playwright/test';

// A live dataset on Neural Map (F-407 A4) on the isolated fixture server with SYNTHETIC ports: the operator chooses the
// node columns, a link and its words, and the numbers each node carries; a preview says what joins Memory and what
// stays with the dataset before anything is written; "Add to Neural Map" writes the nodes, links and numbers through
// the real Memory owners; a new version updates the same nodes; the graph opens on Neural Map from its Memory record;
// taking it off removes its own links and numbers and the use. A narrow window is checked at the end.
const header = 'Port code,Date,Calls,Operator';
const csv = (rows: string[]) => Buffer.from([header, ...rows].join('\n') + '\n');
const v1 = csv(['NLRTM,2026-12-01,41,Synthetic Terminals', 'NLRTM,2026-12-02,39,Synthetic Terminals', 'SGSIN,2026-12-01,88,Example Port Group', 'SGSIN,2026-12-02,90,Example Port Group']);
const v2 = csv(['NLRTM,2026-12-01,41,Synthetic Terminals', 'NLRTM,2026-12-02,44,Synthetic Terminals', 'SGSIN,2026-12-01,88,Example Port Group', 'SGSIN,2026-12-02,90,Example Port Group']);

const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(600); await page.screenshot({ path: info.outputPath(`${name}.png`) }); };
const ok = async (response: { ok(): boolean; text(): Promise<string>; json(): Promise<any> }) => { expect(response.ok(), await response.text()).toBeTruthy(); return response.json(); };
// The fixture server is shared with the other live-data specs: each dataset made here is withdrawn when its test ends.
const made: string[] = [];
test.afterEach(async ({ request }) => { for (const id of made.splice(0)) await request.delete(`/api/datasets/${id}`).catch(() => undefined); });

async function createDataset(page: Page, name: string) {
  const staged = await ok(await page.request.post('/api/datasets/originals?name=ports.csv', { headers: { 'Content-Type': 'application/octet-stream' }, data: v1 }));
  const preview = await ok(await page.request.post('/api/datasets/preview', { data: { original: staged.original.sha256 } }));
  // The operator names Operator a company in the column menu; the port code column is recognised on its own.
  const columns = preview.preview.columns.map((column: { sourceHeader: string }) => column.sourceHeader === 'Operator' ? { ...column, role: 'entity', entity: { kind: 'organization', scheme: 'name' } } : column);
  const port = columns.find((column: { sourceHeader: string }) => column.sourceHeader === 'Port code');
  expect(port.role, 'Port code is recognised as a port code').toBe('place');
  const key = columns.filter((column: { sourceHeader: string }) => column.sourceHeader === 'Port code' || column.sourceHeader === 'Date').map((column: { id: string }) => column.id);
  const id = (await ok(await page.request.post('/api/datasets', { data: { name, original: staged.original.sha256, read: preview.preview.read, columns, key } }))).dataset.id as string;
  made.push(id);
  return id;
}

test('a live dataset goes on Neural Map from a preview, follows new versions, opens there and comes off', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/analytics');
  const id = await createDataset(page, 'Port calls for the graph (synthetic)');
  let record = '';
  await expect.poll(async () => { record = (await ok(await page.request.get(`/api/datasets/${id}`))).memory?.id ?? ''; return record; }, { timeout: 25_000 }).not.toBe('');

  await page.getByRole('navigation', { name: 'Analytics workspace' }).getByRole('button', { name: 'Live data' }).click();
  const live = page.getByRole('main', { name: 'Live data' });
  await live.getByRole('button', { name: 'Open Port calls for the graph (synthetic)' }).click();
  await live.getByRole('navigation', { name: 'Port calls for the graph (synthetic) sections' }).getByRole('button', { name: 'Neural Map' }).click();
  await expect(live.getByRole('heading', { name: 'Nodes' })).toBeVisible();
  await shot(page, info, '01-graph-empty');

  // Nothing can be added before a preview.
  await live.getByRole('checkbox', { name: /Port code/ }).check();
  await live.getByRole('checkbox', { name: /Operator/ }).check();
  await expect(live.getByRole('button', { name: 'Add to Neural Map' })).toBeDisabled();
  await expect(live.getByText('Preview first: it shows what goes into Memory before anything is written.')).toBeVisible();
  await live.getByRole('button', { name: 'Add a link' }).click();
  await live.getByLabel('Link 1 from').selectOption({ label: 'Operator' });
  await live.getByLabel('Link 1 to').selectOption({ label: 'Port code' });
  await expect(live.getByRole('button', { name: 'Preview', exact: true })).toBeDisabled();
  await expect(live.getByText('Write the words for each link, for example “operates at”.')).toBeVisible();
  await live.getByLabel('Link 1 words').fill('operates at');
  await live.getByRole('checkbox', { name: /Calls/ }).check();
  await expect(live.getByText('Each node shows these from its latest row by Date.')).toBeVisible();
  await live.getByRole('button', { name: 'Preview', exact: true }).click();

  const preview = live.getByRole('region', { name: 'Preview' });
  await expect(preview).toContainText('Preview · version 1 · 4 rows');
  await expect(preview).toContainText('Port code: 2 nodes');
  await expect(preview).toContainText('2 new, keyed by port or location code');
  await expect(preview).toContainText('Operator: 2 nodes');
  await expect(preview).toContainText('2 kept to this dataset');
  await expect(preview).toContainText('Operator operates at Port code');
  await expect(preview).toContainText('2 links');
  await expect(preview).toContainText('Calls on 4 nodes, from each node’s latest row by Date');
  await shot(page, info, '02-graph-preview');

  // A changed draft needs a new preview; going back to the previewed draft shows that preview again.
  await live.getByRole('checkbox', { name: /Calls/ }).uncheck();
  await expect(preview).toHaveCount(0);
  await expect(live.getByRole('button', { name: 'Add to Neural Map' })).toBeDisabled();
  await live.getByRole('checkbox', { name: /Calls/ }).check();
  await expect(preview).toContainText('Calls on 4 nodes');
  await expect(live.getByRole('button', { name: 'Preview again' })).toBeEnabled();
  await live.getByRole('button', { name: 'Add to Neural Map' }).click();

  const status = live.locator('.live-data-graph-status');
  await expect(status).toContainText('On Neural Map · version 1', { timeout: 30_000 });
  await expect(status).toContainText('4 nodes (2 made by this dataset, keyed by code · 2 kept to this dataset), 2 links, Calls on 4 nodes.');
  await expect(live.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
  await shot(page, info, '03-graph-written');
  const detail = await ok(await page.request.get(`/api/datasets/${id}`));
  expect(detail.bindings.map((binding: { consumer: { feature: string; label: string }; mode: string }) => [binding.consumer.feature, binding.consumer.label, binding.mode])).toContainEqual(['neural-map', 'Neural Map graph', 'latest']);
  const relations = await ok(await page.request.get(`/api/world-memory/relations?query=${encodeURIComponent('operates at')}&limit=50`));
  expect(relations.relations.filter((relation: { metadata?: { liveDataset?: { datasetId?: string } } }) => relation.metadata?.liveDataset?.datasetId === id)).toHaveLength(2);

  // A new version updates the same nodes and their numbers.
  await ok(await page.request.post(`/api/datasets/${id}/revisions?name=ports.csv`, { headers: { 'Content-Type': 'application/octet-stream' }, data: v2 }));
  await expect(status).toContainText('On Neural Map · version 2', { timeout: 30_000 });
  await expect(status).toContainText('4 nodes (2 made by this dataset, keyed by code · 2 kept to this dataset), 2 links, Calls on 4 nodes.');

  // New words are a change: a new preview and a save; the old link leaves Memory and the new one takes its place.
  const linksSaying = async (words: string) => (await ok(await page.request.get(`/api/world-memory/relations?query=${encodeURIComponent(words)}&limit=50`))).relations.filter((relation: { label?: string; metadata?: { liveDataset?: { datasetId?: string } } }) => relation.metadata?.liveDataset?.datasetId === id && relation.label === words).length;
  await live.getByLabel('Link 1 words').fill('runs terminals at');
  await expect(live.getByRole('button', { name: 'Undo changes' })).toBeVisible();
  await expect(live.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await live.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(preview).toContainText('Operator runs terminals at Port code');
  await shot(page, info, '03b-graph-edited-preview');
  await live.getByRole('button', { name: 'Save changes' }).click();
  await expect(live.getByRole('button', { name: 'Save changes' })).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => linksSaying('runs terminals at'), { timeout: 20_000 }).toBe(2);
  await expect.poll(() => linksSaying('operates at'), { timeout: 20_000 }).toBe(0);

  // It opens on Neural Map from the dataset's Memory record.
  const handoff = page.waitForResponse(response => response.url().endsWith('/api/world-memory/handoff') && response.request().method() === 'POST');
  await status.getByRole('button', { name: 'Open on Neural Map' }).click();
  expect((await handoff).status()).toBe(200);
  const neural = page.locator('[role=dialog][data-window-app=neural-map]');
  await expect(neural).toBeVisible({ timeout: 20_000 });
  // The dataset's record, its two ports and two operators; two links and four figure relations from the record.
  await expect(neural.locator('.neural-header-stats')).toContainText(/Nodes\s*5/, { timeout: 30_000 });
  await expect(neural.getByTestId('neural-renderer-status')).toContainText('ready', { timeout: 30_000 });
  await shot(page, info, '04-graph-opened-on-neural-map');
  await neural.getByRole('button', { name: /^Close/ }).first().click();
  await expect(neural).toHaveCount(0);

  // Taking it off asks first, then removes the dataset's own links and the use.
  await status.getByRole('button', { name: 'Take off Neural Map' }).click();
  await expect(status).toContainText('This dataset’s nodes, links and numbers leave Memory; a record another source also holds stays.');
  await status.getByRole('button', { name: 'Take off', exact: true }).click();
  await expect(status).toHaveCount(0);
  await expect(live.getByRole('button', { name: 'Add to Neural Map' })).toBeDisabled();
  await expect.poll(async () => (await ok(await page.request.get(`/api/datasets/${id}`))).bindings.filter((binding: { consumer: { feature: string } }) => binding.consumer.feature === 'neural-map').length).toBe(0);
  await expect.poll(() => linksSaying('runs terminals at'), { timeout: 20_000 }).toBe(0);

  await page.setViewportSize({ width: 700, height: 900 });
  await live.getByRole('checkbox', { name: /Port code/ }).check();
  await live.getByRole('checkbox', { name: /Operator/ }).check();
  await live.getByRole('button', { name: 'Add a link' }).click();
  await live.getByLabel('Link 1 words').fill('handles calls for');
  await shot(page, info, '05-graph-narrow');
  expect(errors).toEqual([]);
});

test('Neural Map asks for a Thing or Place column first', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/dashboard/analytics');
  const staged = await ok(await page.request.post('/api/datasets/originals?name=counts.csv', { headers: { 'Content-Type': 'application/octet-stream' }, data: Buffer.from('Day,Count\n2026-12-01,4\n2026-12-02,6\n') }));
  const preview = await ok(await page.request.post('/api/datasets/preview', { data: { original: staged.original.sha256 } }));
  const key = [preview.preview.columns[0].id];
  made.push((await ok(await page.request.post('/api/datasets', { data: { name: 'Daily counts (synthetic)', original: staged.original.sha256, read: preview.preview.read, columns: preview.preview.columns, key } }))).dataset.id);
  await page.getByRole('navigation', { name: 'Analytics workspace' }).getByRole('button', { name: 'Live data' }).click();
  const live = page.getByRole('main', { name: 'Live data' });
  await live.getByRole('button', { name: 'Open Daily counts (synthetic)' }).click();
  await live.getByRole('navigation', { name: 'Daily counts (synthetic) sections' }).getByRole('button', { name: 'Neural Map' }).click();
  await expect(live.getByText(/Neural Map needs at least one column marked as a Thing/)).toBeVisible();
  await live.getByRole('button', { name: 'Open Columns' }).click();
  await expect(live.getByRole('navigation', { name: 'Daily counts (synthetic) sections' }).getByRole('button', { name: 'Columns' })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, info, '06-graph-needs-a-column');
});
