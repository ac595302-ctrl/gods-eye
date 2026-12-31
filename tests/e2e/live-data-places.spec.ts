import { expect, test, type Page } from '@playwright/test';

// Places from a reference dataset (F-407 B2) on the isolated fixture server, with SYNTHETIC files: the port template
// with its Port locations table, so daily port calls that name ports only by the source's own port ID take their World
// Map points from the ports list; the dataset's Columns tab shows the match and lets the operator stop and choose it
// again; World Map lists the dataset, draws only the rows with a point and names the codes the list does not have.
// Neural Map (B2b): the template suggests port nodes keyed by the list's UN/LOCODE, so a port-ID file joins the records a
// UN/LOCODE file makes; while the graph reads the list, the list cannot be changed or stopped. Nothing here runs a model.
const day = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 86_400_000).toISOString().slice(0, 10);
const callsFile = () => {
  const lines = ['date,portid,portname,n_total'];
  // port9005 is not in the ports list: its rows stay off the map and are named.
  for (let n = 0; n < 3; n++) for (const [id, calls] of [['port9001', 40], ['port9002', 50], ['port9005', 7]] as const) lines.push(`${day(n)},${id},Example ${id},${calls + n}`);
  return { name: 'daily-port-calls.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n') + '\n') };
};
const portsFile = { name: 'ports.csv', mimeType: 'text/csv', buffer: Buffer.from(['portid,LOCODE,portname,country,lat,lon',
  'port9001,TLHRA,Example Harbour A,Testland,10.5,20.25',
  'port9002,TLHRB,Example Harbour B,Testland,-12.75,45.5',
  'port9003,TLHRC,Example Harbour C,Testland,30,60'].join('\n') + '\n') };
const CALLS = 'Daily port calls (places, synthetic)', PORTS = 'Port locations (synthetic)';

// The fixture server is shared with the other dataset specs: withdraw what this spec makes, before and after it.
async function withdrawOwn(page: Page) {
  const { datasets } = await (await page.request.get('/api/datasets')).json() as { datasets: Array<{ id: string; name: string; status: string }> };
  for (const item of datasets.filter(entry => (entry.name === CALLS || entry.name === PORTS) && entry.status !== 'withdrawn')) {
    const response = await page.request.delete(`/api/datasets/${item.id}`);
    expect(response.ok(), await response.text()).toBeTruthy();
  }
}
test.afterEach(async ({ page }) => withdrawOwn(page));

const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(600); await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: false }); };

test('port calls named by port ID take their World Map points from the template’s Port locations table', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/analytics');
  await withdrawOwn(page);
  await page.getByRole('navigation', { name: 'Analytics workspace' }).getByRole('button', { name: 'Live data' }).click();
  const live = page.getByRole('main', { name: 'Live data' });
  await live.getByRole('button', { name: 'Start from a template' }).or(live.getByRole('button', { name: 'Templates' })).click();
  await live.getByRole('button', { name: 'Use the Port activity monitor template' }).click();

  const calls = live.getByRole('article', { name: /Daily port calls/ });
  const places = live.getByRole('article', { name: /Port locations/ });
  const form = live.getByRole('complementary', { name: 'What it sets up' });
  await calls.locator('input[type=file]').first().setInputFiles(callsFile());
  await expect(calls.getByText('daily-port-calls.csv · 9 rows · 4 columns')).toBeVisible({ timeout: 20_000 });
  await calls.getByLabel('Dataset name').fill(CALLS);
  // Without a ports list, the form says what World Map still needs.
  await expect(form.getByText('Needs a latitude and a longitude column, or a Port locations table that gives them.')).toBeVisible();
  await expect(form.getByText('Needs a Port code column, or a Port locations table that gives it.')).toBeVisible();

  await places.getByRole('button', { name: 'Add this table' }).click();
  await places.locator('input[type=file]').first().setInputFiles(portsFile);
  await expect(places.getByText('ports.csv · 3 rows · 6 columns')).toBeVisible({ timeout: 20_000 });
  await places.getByLabel('Dataset name').fill(PORTS);
  await expect(form.getByText('Daily port calls: each row takes its point from Port locations by Port ID; a code it does not have stays off the map.')).toBeVisible();
  await expect(form.getByText('Port locations: each row has a latitude and a longitude, so it can open as a layer.')).toBeVisible();
  await expect(form.getByText('Daily port calls: suggested as nodes, with Port code from Port locations. You preview it in the dataset before anything is added.')).toBeVisible();
  // Only the datasets: no report, no alerts.
  const checked = form.getByRole('checkbox', { checked: true });
  while (await checked.count()) await checked.first().uncheck();
  await shot(page, info, '01-template-places');

  await live.locator('.live-data-template-bar').getByRole('button', { name: 'Set up 2 datasets' }).click();
  await expect(live.getByRole('heading', { name: 'Port activity monitor is set up' })).toBeVisible({ timeout: 30_000 });
  const callsDone = live.getByRole('listitem').filter({ hasText: `Dataset “${CALLS}” created` });
  await expect(live.getByText(`Dataset “${PORTS}” created`)).toBeVisible();
  await expect(callsDone.getByRole('button', { name: 'Open on World Map' })).toBeVisible();
  await expect(callsDone.getByText(/World Map needs|Neural Map needs/)).toHaveCount(0);
  await shot(page, info, '02-template-done');

  // The ports list records the use, with the columns it reads.
  const listed = await (await page.request.get('/api/datasets')).json() as { datasets: Array<{ id: string; name: string; mapReady: boolean; hasPoint: boolean }> };
  const callsId = listed.datasets.find(item => item.name === CALLS)!.id, portsId = listed.datasets.find(item => item.name === PORTS)!.id;
  await expect.poll(async () => ((await (await page.request.get(`/api/datasets/${portsId}`)).json()) as { bindings: Array<{ consumer: { feature: string; label: string }; columns?: string[] }> }).bindings
    .map(binding => [binding.consumer.feature, binding.consumer.label, binding.columns?.length])).toEqual([['world-map', `Places for “${CALLS}”`, 3]]);

  // ---------- Neural Map: port nodes from the list's UN/LOCODE ----------
  const fromPorts = `(from “${PORTS}”)`;
  await callsDone.getByRole('button', { name: 'Preview on Neural Map' }).click();
  const nodes = live.getByRole('region', { name: 'Nodes' });
  await expect(nodes.getByRole('checkbox', { name: new RegExp(`^Port code ${fromPorts.replace(/[()]/g, '\\$&')}`) })).toBeChecked({ timeout: 20_000 });
  await expect(nodes.getByLabel(`Column that names each Port code ${fromPorts} node`).locator('option:checked')).toHaveText(`Port name ${fromPorts}`);
  await expect(live.getByText('The Port activity monitor template suggests these columns.', { exact: false })).toBeVisible();
  // The first rows may still be saving: preview until the latest version is read.
  const preview = live.getByRole('region', { name: 'Preview' });
  await expect(async () => {
    await live.getByRole('button', { name: /^Preview( again)?$/ }).click();
    await expect(preview.getByText(`Port code ${fromPorts}: 2 nodes`)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(preview.getByText(`3 rows have no Port code ${fromPorts}.`)).toBeVisible();
  await expect(preview.getByText('For example: Example Harbour A, Example Harbour B')).toBeVisible();
  await shot(page, info, '03-neural-map-preview');
  await live.getByRole('button', { name: 'Add to Neural Map' }).click();
  await expect(live.getByRole('status').filter({ hasText: 'On Neural Map · version 1' })).toBeVisible({ timeout: 20_000 });
  await expect(live.getByText(/^2 nodes \(/)).toBeVisible();
  const useLabels = async () => ((await (await page.request.get(`/api/datasets/${portsId}`)).json()) as { bindings: Array<{ consumer: { label: string } }> }).bindings.map(binding => binding.consumer.label);
  await expect.poll(useLabels).toEqual([`Places and Neural Map nodes for “${CALLS}”`]);
  await shot(page, info, '04-neural-map-written');

  // ---------- the dataset's Columns tab ----------
  const sections = live.getByRole('navigation', { name: `${CALLS} sections` });
  await sections.getByRole('button', { name: 'Columns' }).click();
  const section = live.getByRole('region', { name: 'Places', exact: true });
  // While the graph reads the list, the list cannot be changed or stopped, and the section says why.
  await expect(section.getByText(`Its Neural Map nodes also take Port code and Port name from this list.`, { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(section.getByRole('button', { name: 'Stop using it' })).toBeDisabled();
  await expect(section.getByRole('button', { name: 'Change' })).toBeDisabled();
  await section.scrollIntoViewIfNeeded();
  await shot(page, info, '05-columns-held-by-graph');
  await sections.getByRole('button', { name: 'Neural Map' }).click();
  await live.getByRole('button', { name: 'Take off Neural Map' }).click();
  await live.getByRole('button', { name: 'Take off', exact: true }).click();
  await expect(live.getByRole('button', { name: 'Add to Neural Map' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(useLabels).toEqual([`Places for “${CALLS}”`]);
  await sections.getByRole('button', { name: 'Columns' }).click();
  await expect(section.getByText(`World Map points come from “${PORTS}”`, { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(section.getByText('each row’s Port ID is looked up in its Port ID column', { exact: false })).toBeVisible();
  // The first rows of both files may still be saving: check until both versions are in.
  await expect(async () => {
    await section.getByRole('button', { name: 'Check the match' }).click();
    await expect(section.getByRole('status')).toHaveText('6 of 9 rows have a point. 3 have none, such as port9005, which the list does not have.', { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await section.scrollIntoViewIfNeeded();
  await shot(page, info, '06-columns-places');

  // Stop, then choose it again: the code column of the list is suggested from the same header.
  await section.getByRole('button', { name: 'Stop using it' }).click();
  await expect(section.getByRole('button', { name: 'Choose a places list' })).toBeVisible();
  await expect.poll(async () => ((await (await page.request.get(`/api/datasets/${portsId}`)).json()) as { bindings: unknown[] }).bindings.length).toBe(0);
  await section.getByRole('button', { name: 'Choose a places list' }).click();
  await expect(section.getByLabel('Code in this dataset').locator('option:checked')).toHaveText('Port ID');
  // A place name is never offered as a code.
  await expect(section.getByLabel('Code in this dataset').locator('option', { hasText: 'Port name' })).toHaveCount(0);
  await section.getByLabel('Places list').selectOption({ label: PORTS });
  await expect(section.getByLabel('Its code column').locator('option:checked')).toHaveText('Port ID', { timeout: 10_000 });
  await shot(page, info, '07-choose-places');
  await section.getByRole('button', { name: 'Use this list' }).click();
  await expect(section.getByRole('status')).toHaveText('6 of 9 rows have a point. 3 have none, such as port9005, which the list does not have.', { timeout: 20_000 });

  // ---------- World Map ----------
  await page.goto('/tests/e2e/fixtures/world-view.html');
  await page.getByRole('button', { name: 'Your data', exact: true }).click({ timeout: 30_000 });
  const panel = page.getByRole('region', { name: 'Your data on the map' });
  await panel.getByRole('button', { name: CALLS }).click();
  await expect(panel.getByText(`Points from “${PORTS}” (version 1), matched by Port ID: 6 rows have a point. 3 rows have no point, such as port9005, which the list does not have.`, { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('computed-drawn')).not.toHaveText('0');
  await shot(page, info, '08-world-map-placed');

  // Withdrawn list: the layer says why it has no points.
  await page.request.delete(`/api/datasets/${portsId}`);
  await expect(panel.getByRole('alert')).toContainText(`Its places list “${PORTS}” was withdrawn`, { timeout: 15_000 });
  await shot(page, info, '09-world-map-list-withdrawn');
  expect(errors).toEqual([]);

  await withdrawOwn(page);
  const after = await (await page.request.get('/api/datasets')).json() as { datasets: Array<{ id: string; status: string }> };
  expect(after.datasets.filter(item => (item.id === callsId || item.id === portsId) && item.status !== 'withdrawn')).toEqual([]);
});
