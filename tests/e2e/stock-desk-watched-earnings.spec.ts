import { expect, test } from '@playwright/test';

// Watched earnings (F-331). SYNTHETIC watchlist and provider dates; every API is mocked and no model runs.
test('the calendar shows each watched company\'s own next earnings date, estimates marked and gaps named', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const watchedReads: string[] = [], retained: string[] = [];
  await page.addInitScript(() => localStorage.setItem('alco_watchlist', JSON.stringify(['XOM', 'CVX', 'OLD', 'DOWN'])));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    // Source modules can sit in a folder named api; only server routes are answered here.
    if (!url.pathname.startsWith('/api/')) return route.fallback();
    if (/\/api\/(research|codex|intel-search|ask)/.test(url.pathname)) throw Error('Opening the calendar must not run a model: ' + url.pathname);
    if (url.pathname === '/api/alco/market/retain-read') retained.push(JSON.parse(route.request().postData() || '{}').endpoint);
    if (url.pathname === '/api/calendar/earnings/watched') {
      watchedReads.push(url.search);
      return route.fulfill({ json: { rows: [
        { symbol: 'CVX', name: 'Chevron Example', isoDate: '2027-01-29', endIsoDate: '2027-02-05', estimated: true, source: 'Yahoo Finance company calendar', retrievedAt: '2026-12-07T15:00:00Z' },
        { symbol: 'XOM', name: 'Exxon Example', isoDate: '2027-01-30', estimated: false, epsForecast: 1.62, source: 'Yahoo Finance company calendar', retrievedAt: '2026-12-07T15:00:00Z' },
      ], noDate: ['OLD'], unavailable: ['DOWN'] } });
    }
    if (url.pathname === '/api/calendar/earnings') return route.fulfill({ json: [] });
    return route.fulfill({ status: 200, json: {} });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=dashboard');
  await page.getByRole('navigation', { name: 'Market detail' }).getByRole('button', { name: 'Calendar', exact: true }).click();
  const calendar = page.getByRole('region', { name: 'Market calendar' });
  await calendar.getByRole('button', { name: 'Watchlist', exact: true }).click();
  await expect(calendar.getByText('2 of 4 watched with a date')).toBeVisible();
  const rows = calendar.locator('.stock-calendar-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Jan 29, 2027 to Feb 5, 2027');
  await expect(rows.nth(0)).toContainText('Estimated date');
  await expect(rows.nth(0)).toContainText('EPS forecast Not supplied');
  await expect(rows.nth(1)).toContainText('Jan 30, 2027');
  await expect(rows.nth(1)).toContainText('Provider date');
  await expect(rows.nth(1)).toContainText('1.62 · currency unavailable');
  await expect(rows.nth(1)).not.toContainText('$1.62');
  await expect(calendar).toContainText('No upcoming date from the provider: OLD.');
  await expect(calendar).toContainText('Could not be read; retry to check: DOWN.');
  expect(watchedReads).toEqual(['?symbols=XOM%2CCVX%2COLD%2CDOWN']);
  // The read is kept in Unified Memory by the market-read owner, without the refresh flag (gap 7, 18 Dec 2026).
  await expect.poll(() => retained.filter((endpoint) => endpoint.startsWith('/calendar/'))).toContain('/calendar/earnings/watched?symbols=XOM,CVX,OLD,DOWN');
  await calendar.getByRole('button', { name: 'Refresh calendar' }).click();
  await expect.poll(() => watchedReads.at(-1)).toBe('?symbols=XOM%2CCVX%2COLD%2CDOWN&refresh=1');
  await expect(rows.nth(1)).toBeEnabled();
  await calendar.screenshot({ path: info.outputPath('stock-desk-watched-earnings-actual-synthetic.png') });
  expect(errors).toEqual([]);
});
