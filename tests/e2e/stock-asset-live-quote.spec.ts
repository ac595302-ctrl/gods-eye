import { expect, test } from '@playwright/test';

// SYNTHETIC: a live regular-session last sale with no opening price, as the exchange publishes it during trading hours.
// Found natively 24 Nov 2026: this quote crashed the asset view ("This feature couldn't load").
const quote = { symbol: 'NWND', name: 'Northwind', c: 151.8, d: -13.25, dp: -8.03, pc: 165.05, h: 158.2, l: 145.1, session: 'regular', marketState: 'REGULAR',
  source: 'Nasdaq Last Sale (real-time)', attribution: 'Nasdaq', licence: 'personal-use', sourceQuality: 'live', provider: 'nasdaq-last-sale',
  marketTimestamp: Date.now() - 60_000, receivedAt: Date.now() };

test('a live quote without an opening price shows the day without inventing one', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/alco/market/quote') return route.fulfill({ json: quote });
    if (url.pathname === '/api/alco/market/quotes') return route.fulfill({ json: { NWND: quote } });
    if (url.pathname === '/api/profile') return route.fulfill({ json: { name: 'Northwind Semiconductor', ticker: 'NWND', exchange: 'NASDAQ', currency: 'USD', marketCapitalization: 3_700_000, shareOutstanding: 24_100 } });
    return route.fulfill({ status: 503, json: { error: 'Outside the isolated fixture' } });
  });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=asset&symbol=NWND');
  // The header carries the day since 18 Dec 2026: the change, the day's range and the figures the source published.
  const header = page.locator('.stock-asset-header');
  await expect(header).toContainText('8.03%');
  await expect(header.getByRole('img', { name: "Today's range from $145.10 to $158.20; the price is 51% of the way up" })).toBeVisible();
  await expect(header.locator('dl')).toContainText('Previous close');
  await expect(header.locator('dl')).toContainText('$165.05');
  await expect(header.locator('dt', { hasText: 'Open' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
