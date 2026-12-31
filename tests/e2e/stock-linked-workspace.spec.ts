import { expect, test, type Page } from '@playwright/test';

// SYNTHETIC: invented quotes and profiles; no network. Two desks on one page stand in for two docked Stock Desk windows.
const quote = (symbol: string) => ({ symbol, name: `${symbol} fixture`, c: 100 + symbol.length, d: 1, dp: 1, h: 106, l: 99, o: 100, pc: 100, v: 1_000_000, source: 'Fixture last sale', attribution: 'Fixture', licence: 'personal-use', sourceQuality: 'live', marketTimestamp: Math.floor(Date.now() / 1000), receivedAt: Date.now() });
async function mock(page: Page) {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/alco/market/quote') return route.fulfill({ json: quote(url.searchParams.get('symbol') || 'SPY') });
    if (url.pathname === '/api/alco/market/quotes') return route.fulfill({ json: Object.fromEntries((url.searchParams.get('symbols') || '').split(',').filter(Boolean).map((symbol) => [symbol, quote(symbol)])) });
    if (url.pathname === '/api/profile') { const symbol = url.searchParams.get('symbol') || 'X'; return route.fulfill({ json: { country: 'US', currency: 'USD', exchange: 'NMS', ipo: '', marketCapitalization: 1e12, name: `${symbol} Fixture Corp`, phone: '', shareOutstanding: 1e9, ticker: symbol, instrumentType: 'EQUITY', weburl: '', logo: '', finnhubIndustry: 'Semiconductors', source: 'Fixture company profile', retrievedAt: new Date().toISOString() } }); }
    return route.fulfill({ status: 503, json: { error: 'Outside the isolated fixture' } });
  });
}
const palette = (page: Page) => page.getByRole('dialog', { name: 'Stock Desk search and commands' });

test('⌘K jumps to a section, linked desks follow one symbol, and links and views survive a reload', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await mock(page);
  await page.setViewportSize({ width: 1680, height: 980 });
  await page.goto('/tests/e2e/fixtures/linked-desks.html');
  const deskA = page.getByRole('region', { name: 'Desk A' }), deskB = page.getByRole('region', { name: 'Desk B' });
  await expect(deskA.getByRole('button', { name: 'Overview', exact: true })).toBeVisible();

  // Keyboard only: focus inside desk A, ⌘K, a symbol and a function, Enter.
  await deskA.getByRole('button', { name: 'Overview', exact: true }).focus();
  await page.keyboard.press('Meta+k');
  await expect(palette(page)).toBeVisible();
  await expect(palette(page).getByRole('combobox', { name: 'Search instruments and commands' })).toBeFocused();
  await page.keyboard.type('NVDA fin');
  await expect(palette(page).getByRole('option').first()).toContainText('NVDA · Financial statements');
  await page.screenshot({ path: info.outputPath('palette.png') });
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
  await expect(deskA.locator('[data-stock-section="financials"]')).toBeFocused({ timeout: 15_000 });
  await expect(deskA.getByRole('region', { name: 'NVDA financial statements as filed' })).toBeVisible();

  // Link both desks to Red: B joins the group and follows NVDA; then A moves the group to AMD and B follows.
  await deskA.getByRole('button', { name: 'Desk tools', exact: true }).click();
  await deskA.getByRole('radio', { name: 'Red' }).click(); await page.keyboard.press('Escape');
  await expect(deskA.getByRole('button', { name: /Linked to Red, following NVDA/ })).toBeVisible();
  await deskB.getByRole('button', { name: 'Desk tools', exact: true }).click();
  await deskB.getByRole('radio', { name: 'Red' }).click(); await page.keyboard.press('Escape');
  await expect(deskB.getByRole('button', { name: /Linked to Red, following NVDA/ })).toBeVisible();
  await deskA.getByRole('button', { name: 'Overview', exact: true }).focus();
  await page.keyboard.press('Meta+k');
  await page.keyboard.type('AMD');
  await page.keyboard.press('Enter');
  await expect(deskB.getByRole('button', { name: /Linked to Red, following AMD/ })).toBeVisible();
  await expect(deskA.getByRole('button', { name: /Linked to Red, following AMD/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('linked.png') });

  // Save desk A's view by command, then reload: the link and the view are back.
  await deskA.getByRole('button', { name: 'Overview', exact: true }).focus();
  await page.keyboard.press('Meta+k');
  await page.keyboard.type('save view Earnings prep');
  await page.keyboard.press('Enter');
  await deskA.getByRole('button', { name: /^Desk tools/ }).click();
  await expect(deskA.getByRole('list', { name: 'Saved views' })).toContainText('Earnings prep');
  await page.keyboard.press('Escape');
  await page.reload();
  await deskA.getByRole('button', { name: /^Desk tools/ }).click();
  await deskA.getByRole('list', { name: 'Saved views' }).getByRole('button', { name: /^Earnings prep/ }).click();
  await expect(deskA.getByRole('button', { name: /Linked to Red, following AMD/ })).toBeVisible();
  await expect(deskA.getByRole('region', { name: 'AMD financial statements as filed' })).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

// Fable review (24 Nov 2026): a linked desk that opened Watchlist or Terminal reported its mount focus, the link pushed
// the group's symbol back, and the two swapped until React stopped ("Maximum update depth exceeded").
test('a linked desk opens Watchlist and Terminal without moving its group or looping', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const quoteRequests: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/alco/market/quote')) quoteRequests.push(request.url()); });
  await mock(page);
  await page.setViewportSize({ width: 1680, height: 980 });
  await page.goto('/tests/e2e/fixtures/linked-desks.html');
  const deskA = page.getByRole('region', { name: 'Desk A' }), deskB = page.getByRole('region', { name: 'Desk B' });
  await deskA.getByRole('button', { name: 'Overview', exact: true }).focus();
  await page.keyboard.press('Meta+k');
  await expect(palette(page).getByRole('combobox', { name: 'Search instruments and commands' })).toBeFocused();
  await page.keyboard.type('NVDA fin');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
  for (const desk of [deskA, deskB]) {
    await desk.getByRole('button', { name: 'Desk tools', exact: true }).click();
    await desk.getByRole('radio', { name: 'Red' }).click(); await page.keyboard.press('Escape');
  }
  await expect(deskB.getByRole('button', { name: /Linked to Red, following NVDA/ })).toBeVisible();
  const before = quoteRequests.length;
  await deskA.getByRole('button', { name: 'Watchlist', exact: true }).click();
  await expect(deskA.getByRole('heading', { name: 'Watchlist', exact: true })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(deskB.getByRole('button', { name: /Linked to Red, following NVDA/ })).toBeVisible();
  await deskA.getByRole('button', { name: 'Terminal', exact: true }).click();
  await expect(deskA.getByRole('heading', { name: 'Market terminal' })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(deskA.getByRole('button', { name: /Linked to Red, following NVDA/ })).toBeVisible();
  await expect(deskB.getByRole('button', { name: /Linked to Red, following NVDA/ })).toBeVisible();
  expect(quoteRequests.length - before, 'a bounded number of quote reads, not a loop').toBeLessThan(15);
  // The operator's own choice in Terminal leads the group.
  await deskA.locator('[aria-label="Terminal watchlist"]').getByRole('button', { name: /SPY/ }).first().click();
  await expect(deskB.getByRole('button', { name: /Linked to Red, following SPY/ })).toBeVisible();
  expect(errors).toEqual([]);
});
