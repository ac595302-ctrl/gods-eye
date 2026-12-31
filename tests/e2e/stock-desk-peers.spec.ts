import { expect, test } from '@playwright/test';

// Company peers (F-331). SYNTHETIC quotes and profile; every API is mocked and no model runs.
test('the asset page shows peers in their own currencies, keeps added peers and opens a peer', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const peerReads: string[] = [], retained: string[] = [];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()), asked = url.searchParams.get('symbol') || '';
    // Source modules can sit in a folder named api; only server routes are answered here.
    if (!url.pathname.startsWith('/api/') || url.pathname.includes('/world-memory/')) return route.fallback();
    if (/\/api\/(research|codex|intel-search|ask)/.test(url.pathname)) throw Error('Opening an asset must not run a model: ' + url.pathname);
    if (url.pathname === '/api/alco/market/retain-read') retained.push(JSON.parse(route.request().postData() || '{}').endpoint);
    const peers = url.pathname.match(/^\/api\/stock-desk\/peers\/([A-Z.]+)$/);
    if (peers) {
      peerReads.push(peers[1] + url.search);
      const added = (url.searchParams.get('with') || '').split(',').filter(Boolean);
      const known: Record<string, object> = {
        XOM: { symbol: 'XOM', name: 'Exxon Example Corporation', currency: 'USD', exchange: 'NYSE', price: 110.25, changePercent: 0.84, marketCap: 4.6e11, trailingPE: 13.6, forwardPE: 12.1, priceToBook: 1.9 },
        CVX: { symbol: 'CVX', name: 'Chevron Example', currency: 'USD', exchange: 'NYSE', price: 150.1, changePercent: -0.42, marketCap: 2.7e11, trailingPE: 15.2 },
        'SHEL.L': { symbol: 'SHEL.L', name: 'Shell Example plc', currency: 'GBP', exchange: 'LSE', price: 2650.5, changePercent: 0.1, marketCap: 1.6e11, trailingPE: 12.4, forwardPE: 8.9, priceToBook: 1.2 },
      };
      const related = peers[1] === 'CVX' ? ['XOM'] : ['CVX'], symbols = [...new Set([peers[1], ...related, ...added])];
      return route.fulfill({ json: { symbol: peers[1], related, added, rows: symbols.filter(symbol => known[symbol]).map(symbol => known[symbol]), missing: symbols.filter(symbol => !known[symbol]),
        profile: { industry: 'Oil & Gas Integrated', sector: 'Energy', officers: [{ name: 'Example Officer', title: 'Chair and Chief Executive' }, { name: 'Second Example', title: 'Chief Financial Officer' }] }, source: 'Yahoo Finance', retrievedAt: '2026-12-07T15:00:00Z' } });
    }
    if (url.pathname === '/api/profile') return route.fulfill({ json: { ticker: asked, name: asked, exchange: 'NYSE', currency: 'USD', finnhubIndustry: 'Synthetic', instrumentType: 'EQUITY' } });
    if (url.pathname === '/api/alco/market/quote') return route.fulfill({ json: { symbol: asked, name: asked, c: 110.25, dp: 0.84, d: 0.92, h: 111, l: 109, o: 109.5, pc: 109.33, v: 123456, sourceQuality: 'delayed', receivedAt: Date.now() } });
    if (['/api/alco/market/flow', '/api/alco/market/alt-data', '/api/flow', '/api/alt-data'].some(path => url.pathname.startsWith(path))) return route.fulfill({ status: 503, json: { error: 'No secondary data in this fixture' } });
    // Every other route, the analysis reply included, answers with a body that is not its shape: the page must still draw.
    return route.fulfill({ json: { items: [], articles: [], sources: [], engines: [], providers: [], keys: [], conversations: [] } });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/dashboard/alco?view=asset&symbol=XOM');
  const card = page.getByLabel('Peers', { exact: true });
  const table = card.getByRole('table');
  await expect(table.getByRole('row')).toHaveCount(3);
  await expect(card).toContainText('Oil & Gas Integrated, in Energy.');
  await expect(table.getByRole('row').nth(1)).toContainText('This company');
  await expect(table.getByRole('row').nth(2)).toContainText('Related');
  await expect(table.getByRole('row').nth(2)).toContainText('−0.42%'.replace('−', '-'));
  // The officers come in the same answer and have a card of their own beside the peers (20 Dec 2026).
  await expect(page.getByLabel('Who runs XOM', { exact: true }).getByText('Example Officer')).toBeVisible();
  await card.getByRole('textbox', { name: 'Add a peer symbol' }).fill('shel.l');
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table.getByRole('row').nth(3)).toContainText('2,650.50 GBP');
  await expect(table.getByRole('row').nth(3)).toContainText('Added by you');
  expect(peerReads.at(-1)).toBe('XOM?with=SHEL.L');
  // Each peer table read is kept in Unified Memory by the market-read owner, as it came (gap 7, 18 Dec 2026).
  await expect.poll(() => retained.filter((endpoint) => endpoint.startsWith('/stock-desk/peers/'))).toEqual(['/stock-desk/peers/XOM', '/stock-desk/peers/XOM?with=SHEL.L']);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('alco_peer_lists'))).toBe(JSON.stringify([{ symbol: 'XOM', peers: ['SHEL.L'] }]));
  await card.getByRole('textbox', { name: 'Add a peer symbol' }).fill('NOPE');
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(card).toContainText('No quote from the provider for NOPE. Check the symbol, or remove it.');
  await card.getByRole('button', { name: 'Remove NOPE' }).click();
  await expect(card).not.toContainText('NOPE');
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({ path: info.outputPath('stock-desk-peers-actual-synthetic.png') });
  // The asset page around the card, for the left/right column balance (F-148: the gap beside the data stack). The page
  // scrolls inside the feature host, so this is the visible part only.
  await page.screenshot({ path: info.outputPath('stock-desk-asset-page-synthetic.png') });
  // A much longer price column (a style stands in for a long chart and news list): for the next symbol the officers card moves
  // to the context column, where it leaves the two columns ending closer together, and it keeps its reads.
  await page.addStyleTag({ content: '.stock-asset-price > :first-child{min-height:1900px}' });
  await table.getByRole('button', { name: 'CVX', exact: true }).click();
  await expect.poll(() => peerReads.at(-1)).toBe('CVX');
  // The operator reads the new symbol from its top; the card moves only while it is out of view.
  await page.getByRole('region', { name: 'CVX price and volume chart' }).scrollIntoViewIfNeeded();
  const column = () => page.evaluate(() => { const host = document.querySelector('[aria-label="Who runs CVX"]'); return host?.closest('aside') ? 'context' : host?.closest('.stock-asset-price') ? 'price' : 'none'; });
  await expect.poll(column, { timeout: 12_000 }).toBe('context');
  await expect(card.getByRole('table').getByRole('row').first()).toBeVisible();
  const officers = page.getByLabel('Who runs CVX', { exact: true });
  await expect(officers.getByText('Second Example')).toBeVisible();
  await officers.scrollIntoViewIfNeeded();
  await officers.screenshot({ path: info.outputPath('stock-desk-officers-context-column-synthetic.png') });
  expect(peerReads.filter(read => read === 'CVX')).toHaveLength(1);
  expect(errors).toEqual([]);
});
