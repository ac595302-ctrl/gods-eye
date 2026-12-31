import { expect, test } from '@playwright/test';

test('ALCO paints quotes without canonical admission writes', async ({ page }) => {
  const canonicalMutations: string[] = [];

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
      await route.abort();
      return;
    }

    if (request.method() !== 'GET' && (
      /^\/api\/alco\/market\/(?:instruments|observations|packets|source-health)(?:\/|$)/.test(url.pathname)
      || url.pathname === '/api/neural-context/alco-market'
    )) {
      canonicalMutations.push(`${request.method()} ${url.pathname}`);
    }

    if (url.pathname === '/api/alco/market/quotes') {
      const symbols = (url.searchParams.get('symbols') || '').split(',').filter(Boolean);
      const quotes = Object.fromEntries(symbols.map((symbol) => [symbol, {
        c: 123.45,
        d: 1.25,
        dp: 1.02,
        h: 124,
        l: 121,
        o: 122,
        pc: 122.2,
        v: 1_000_000,
        provider: 'isolated-browser-fixture',
        sourceQuality: 'delayed',
        delayed: true,
        receivedAt: Date.parse('2026-09-12T12:00:00.000Z'),
        caveat: 'Deterministic browser fixture.',
      }]));
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(quotes) });
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Outside isolated ALCO fixture.' }) });
      return;
    }
    await route.continue();
  });

  await page.goto('/dashboard/alco');
  await expect(page.getByRole('heading', { name: 'Stock Desk overview' })).toBeVisible();
  const quoteCard = page.getByRole('button', { name: /S&P 500/ });
  await expect(quoteCard).toContainText('123.45');
  await page.waitForTimeout(250);
  expect(canonicalMutations).toEqual([]);
});
