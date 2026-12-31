import { expect, test } from '@playwright/test';

// SYNTHETIC: invented curve and bars; no network, no model run.
const points = (value: number) => ['1M', '3M', '6M', '1Y', '2Y', '5Y', '10Y', '30Y'].map((tenor, index) => ({ tenor, years: [1 / 12, .25, .5, 1, 2, 5, 10, 30][index], value }));
test('the options model prices a strategy from the real-time price, the dated curve and stated volatility', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/alt/yield-curve') return route.fulfill({ json: { curves: [{ label: 'Latest', date: '2026-11-20', points: points(4) }], spreads: [], source: 'Federal Reserve H.15 via FRED', sourceUrl: 'https://fred.stlouisfed.org/', note: 'Synthetic.', retrievedAt: new Date().toISOString(), licence: 'public-domain' } });
    if (url.pathname === '/api/chart') { const t: number[] = [], c: number[] = []; let close = 180; for (let index = 0; index < 300; index += 1) { close *= index % 2 ? 1.02 : 0.98; t.push(1_760_000_000 + index * 86400); c.push(close); } return route.fulfill({ json: { s: 'ok', symbol:'NWND',retrievedAt:new Date().toISOString(),exchangeTimezone:'America/New_York', t, o: c, h: c.map((v) => v * 1.01), l: c.map((v) => v * 0.99), c, v: c.map(() => 1) } }); }
    return route.fulfill({ status: 503, json: { error: 'Outside the isolated fixture' } });
  });
  await page.setViewportSize({ width: 1120, height: 1100 });
  await page.goto('/tests/e2e/fixtures/options-model.html');
  const panel = page.getByRole('region', { name: 'NWND options model' });
  await expect(panel).toContainText('not market quotes');
  await expect(panel.getByText('Using 1-year realized')).toBeVisible();
  await expect(panel.getByRole('button', { name: /^1M \d/ })).toBeVisible();
  await expect(panel.getByText('Max profit')).toBeVisible();
  await expect(panel.locator('.stock-options-results')).toContainText('Unlimited');
  await panel.getByLabel('Volatility, % a year').fill('35');
  await panel.getByRole('button', { name: 'Bull call spread' }).click();
  await expect(panel.getByRole('row')).toHaveCount(3);
  await expect(panel.locator('.stock-options-results')).not.toContainText('Unlimited');
  await expect(panel.getByRole('img', { name: /Profit and loss of the position/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('options-spread.png'), fullPage: true });
  await panel.getByRole('button', { name: 'Iron condor' }).click();
  await expect(panel.locator('.stock-options-results')).toContainText('Net credit');
  await panel.getByRole('textbox', { name: 'Underlying price' }).fill('150');
  await expect(panel.getByRole('button', { name: /use real-time \$182\.40/ })).toBeVisible();
  await panel.getByLabel('Scenario name').fill('Condor into earnings');
  await panel.getByRole('button', { name: 'Save to Memory' }).click();
  await expect(panel.getByRole('status')).toContainText('Saved “Condor into earnings”');
  await expect(panel.getByRole('combobox', { name: 'Open a saved scenario' })).toContainText('Condor into earnings');
  await panel.getByRole('button', { name: 'Ask AI about it' }).click();
  expect(await page.evaluate(() => (window as any).asked.length)).toBe(1);
  await page.screenshot({ path: info.outputPath('options-condor.png'), fullPage: true });
  // An expiry entered on a market holiday is kept, and the day options actually expire is named (Juneteenth 2026).
  await panel.getByLabel('Expiry, leg 1').fill('2026-06-19');
  await expect(panel.getByText('Jun 19, 2026 is a US market holiday: listed options for that week expire on Jun 18, 2026.')).toBeVisible();
  expect(errors).toEqual([]);
});
