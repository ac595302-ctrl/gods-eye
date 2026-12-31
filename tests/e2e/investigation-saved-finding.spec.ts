import { expect, test } from '@playwright/test';

// A Tactical Tools finding saved to Unified Memory opens again in its tool as it was saved, with its visuals (18 Dec
// 2026: saved findings could not be reopened, and their visual data was not drawn anywhere). A SYNTHETIC wallet result
// is saved through the app's own route on the isolated test server. Opening it runs no look-up.
const ADDRESS = 'bc1qsyntheticsavedfinding0000000000';
const TITLE = 'Wallet bc1qsynthetic (synthetic)';

test('a saved finding opens again in Tactical Tools from its record, with its money flows, and runs no look-up', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const lookups: string[] = [];
  page.on('request', request => { const path = new URL(request.url()).pathname; if (/^\/api\/tools\/investigate\/(?!save$)/.test(path)) lookups.push(path); });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/dashboard/files');
  const at = '2026-12-18T09:00:00.000Z';
  const result = {
    tool: 'wallet', subject: ADDRESS, title: TITLE, summary: 'Synthetic wallet: two senders and one receiver in the sample.', retrievedAt: at,
    sections: [{ id: 'totals', title: 'Totals', facts: [{ label: 'Balance', value: '0.5 BTC' }] }],
    sources: [{ name: 'Synthetic chain reader', url: 'https://example.org/chain', retrievedAt: at }], failed: [], entities: [], links: [],
    extra: { chain: 'bitcoin', unit: 'BTC', balance: 0.5, received: 2, sent: 1.5, transactions: 3, sampled: 3,
      flows: [{ address: 'bc1qsyntheticsenderone', inAmount: 1.2, outAmount: 0, transactions: 1, label: 'Synthetic sender one' },
        { address: 'bc1qsyntheticsendertwo', inAmount: 0.8, outAmount: 0, transactions: 1, label: 'Synthetic sender two' },
        { address: 'bc1qsyntheticreceiver', inAmount: 0, outAmount: 1.5, transactions: 1, label: 'Synthetic receiver' }],
      series: [{ time: '2026-12-01T10:00:00Z', amount: 1.2, direction: 'in', tx: 'tx1' }, { time: '2026-12-05T10:00:00Z', amount: 0.8, direction: 'in', tx: 'tx2' },
        { time: '2026-12-10T10:00:00Z', amount: 1.5, direction: 'out', tx: 'tx3' }] },
  };
  const saved = await page.request.post('/api/tools/investigate/save', { data: result });
  expect(saved.ok(), await saved.text()).toBe(true);
  const { recordId } = await saved.json() as { recordId: string };
  await expect.poll(async () => ((await (await page.request.get('/api/world-memory/objects?' + new URLSearchParams({ query: 'Wallet bc1qsynthetic', limit: '10' }))).json()).objects || []).some((object: { id: string }) => object.id === recordId), { timeout: 20000 }).toBe(true);

  await page.getByRole('button', { name: 'All records', exact: true }).click();
  await page.getByLabel('Search your library').fill('Wallet bc1qsynthetic');
  const library = page.getByTestId('canonical-library');
  await library.getByRole('button', { name: /Wallet bc1qsynthetic/ }).first().click({ timeout: 25000 });
  await library.getByRole('button', { name: 'Open in Tactical Tools', exact: true }).click();

  // The finding opens in the wallet tool as it was saved: its facts, its money flows and the date it was read.
  const finding = page.locator('.inv-result').filter({ has: page.getByRole('heading', { name: TITLE }) });
  await expect(finding).toBeVisible({ timeout: 20000 });
  await expect(finding.getByText(/^Opened from Unified Memory as it was saved\./)).toBeVisible();
  await expect(finding.getByRole('img', { name: /^Payments into and out of Wallet bc1qsynthetic/ })).toBeVisible();
  await expect(finding.getByText('Synthetic sender one').first()).toBeVisible();
  await expect(finding.getByRole('heading', { name: 'Recent money in and out' })).toBeVisible();
  await expect(finding.getByRole('button', { name: 'Open saved record' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('synthetic-saved-finding-reopened.png') });
  expect(lookups, 'opening a saved finding runs no look-up').toEqual([]);
  expect(errors).toEqual([]);
});
