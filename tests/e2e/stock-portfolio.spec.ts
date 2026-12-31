import { expect, test, type Page } from '@playwright/test';

// SYNTHETIC: invented prices and daily bars; no network. XYZ reports a closing (not real-time) price.
const PRICES: Record<string, number> = { NVDA: 180, AMD: 150, XYZ: 20, SPY: 600 };
const now = Date.parse("2026-12-28T15:03:00Z");
const quote = (symbol: string) => ({ symbol, currency:'USD', name: `${symbol} fixture`, c: PRICES[symbol] ?? 50, d: 2, dp: 200 / ((PRICES[symbol] ?? 50) - 2), pc: (PRICES[symbol] ?? 50) - 2, v: 1, source: 'Fixture last sale', attribution: 'Fixture', licence: 'personal-use',
  sourceQuality: symbol === 'XYZ' ? 'final' : 'live', session: symbol === 'PRE' ? 'pre' : symbol === 'XYZ' ? 'closed' : 'regular', marketTimestamp: symbol === 'XYZ' ? Date.parse('2026-12-24T18:00:00Z') : now - 10_000, receivedAt: now });
function bars(symbol: string) {
  let seed = [...symbol].reduce((sum, char) => sum + char.charCodeAt(0), 0), close = PRICES[symbol] ?? 50;
  const t: number[] = [], o: number[] = [], h: number[] = [], l: number[] = [], c: number[] = [], v: number[] = [];
  const start = Math.floor(Date.UTC(2026, 2, 2, 14, 30) / 1000);
  for (let index = 0; index < 300; index += 1) {
    seed = (seed * 9301 + 49297) % 233280;
    close = Math.max(1, close * (1 + (seed / 233280 - 0.5) * 0.04));
    t.push(start + index * 86400); o.push(close); h.push(close * 1.01); l.push(close * 0.99); c.push(close); v.push(1000);
  }
  return { s: 'ok', t, o, h, l, c, v, symbol, retrievedAt:new Date(now).toISOString(),exchangeTimezone:'America/New_York' };
}
async function mock(page: Page, useMemory=false) {
  await page.clock.setFixedTime(new Date(now));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (useMemory && (url.pathname.startsWith('/api/world-memory/') || url.pathname==='/api/memory/adapter')) return route.continue();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/alco/market/quote') return route.fulfill({ json: quote(url.searchParams.get('symbol') || 'SPY') });
    if (url.pathname === '/api/alco/market/quotes') return route.fulfill({ json: Object.fromEntries((url.searchParams.get('symbols') || '').split(',').filter(Boolean).map((symbol) => [symbol, quote(symbol)])) });
    if (url.pathname === '/api/chart') return route.fulfill({ json: bars(url.searchParams.get('symbol') || 'SPY') });
    return route.fulfill({ status: 503, json: { error: 'Outside the isolated fixture' } });
  });
}

test('holdings import, real-time marks, risk from daily closes and paper orders that fill only at real-time prices', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await mock(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=portfolio');
  await expect(page.getByRole('heading', { name: 'Portfolio', exact: true })).toBeVisible();
  await expect(page.getByText(/No holdings yet/)).toBeVisible();

  await page.locator('input[type=file]').first().setInputFiles({ name: 'positions.csv', mimeType: 'text/csv', buffer: Buffer.from('Account,Synthetic\n\nSymbol,Quantity,Average Cost\nNVDA,10,$120.00\nAMD,"20",100\nCash,,\n') });
  const preview = page.getByRole('group', { name: 'Import preview' });
  await expect(preview).toContainText('2 holdings');
  await expect(preview).toContainText('1 row skipped');
  await preview.getByRole('button', { name: 'Replace holdings' }).click();
  const holdings = page.getByRole('region', { name: 'Holdings' });
  const held = (symbol: string) => holdings.getByRole('list', { name: 'Positions' }).getByRole('listitem').filter({ has: page.getByRole('button', { name: new RegExp(`^${symbol}, `) }) });
  await expect(held('NVDA')).toContainText('$1,800.00');
  await expect(held('AMD')).toContainText('$3,000.00');
  await held('NVDA').getByRole('button', { name: /^NVDA, / }).click();
  await expect(held('NVDA')).toContainText('+$600.00');
  // The panel opens past the card's edge and its button still takes the press.
  await held('NVDA').getByRole('button', { name: 'Change NVDA' }).click();
  await page.getByRole('dialog', { name: 'Change NVDA' }).locator('button[type=submit]').click({ trial: true });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Totals' })).toContainText('$4,800.00');
  const risk = page.getByRole('region', { name: 'Risk', exact: true });
  await expect(risk.getByText('1-day VaR 95%')).toBeVisible({ timeout: 15_000 });
  await expect(risk.getByRole('figure', { name: 'Correlation of daily returns' })).toBeVisible();
  await expect(risk).toContainText('Largest 62.5%');
  await page.screenshot({ path: info.outputPath('portfolio-holdings.png'), fullPage: true });
  // At a narrower desk (the native 1402-point window with the sidebar), every column, Remove included, stays in view.
  await page.setViewportSize({ width: 1180, height: 1000 });
  const table = holdings, remove = page.getByRole('button', { name: 'Remove NVDA' });
  await expect(remove).toBeVisible();
  const [box, frame] = [await remove.boundingBox(), await table.boundingBox()];
  expect(box!.x + box!.width).toBeLessThanOrEqual(frame!.x + frame!.width + 0.5);
  await page.screenshot({ path: info.outputPath('portfolio-holdings-1180.png') });
  await page.setViewportSize({ width: 1440, height: 1000 });

  await page.getByRole('button', { name: 'Paper account' }).click();
  const ticket = page.getByRole('form', { name: 'Paper order' });
  await ticket.getByRole('textbox', { name: 'Ticker' }).fill('NVDA');
  await ticket.getByRole('textbox', { name: 'Shares' }).fill('10');
  await ticket.getByRole('button', { name: 'Place paper order' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Paper buy filled' })).toContainText('at $180.00 (Fixture last sale).');
  await expect(page.getByRole('region', { name: 'Paper orders' })).toContainText('no order is sent to any broker or market');
  await expect(page.getByRole('region', { name: 'Totals' })).toContainText('$98,200.00');
  await ticket.getByRole('textbox', { name: 'Ticker' }).fill('XYZ');
  await ticket.getByRole('textbox', { name: 'Shares' }).fill('5');
  await ticket.getByRole('button', { name: 'Place paper order' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'XYZ is not in its regular trading session now' })).toBeVisible();
  // A live pre-market quote shows the last regular close: an equity paper order waits for the regular session.
  await ticket.getByRole('textbox', { name: 'Ticker' }).fill('PRE');
  await ticket.getByRole('textbox', { name: 'Shares' }).fill('2');
  await ticket.getByRole('button', { name: 'Place paper order' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'PRE is not in its regular trading session now' })).toBeVisible();
  const orders = page.getByRole('region', { name: 'Paper orders' });
  await expect(orders.getByRole('listitem').filter({ hasText: 'XYZ' })).toContainText('Pending');
  await expect(orders.getByRole('listitem').filter({ hasText: 'PRE' })).toContainText('Pending');
  await ticket.getByRole('textbox', { name: 'Ticker' }).fill('NVDA');
  await ticket.getByRole('radio', { name: 'Sell' }).click();
  await ticket.getByRole('textbox', { name: 'Shares' }).fill('11');
  await ticket.getByRole('button', { name: 'Place paper order' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'do not sell short' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('portfolio-paper.png'), fullPage: true });

  await page.reload();
  await expect(page.getByRole('region', { name: 'Holdings' }).getByRole('button', { name: /^AMD, 20 shares/ })).toBeVisible();
  await page.getByRole('button', { name: 'Paper account' }).click();
  await expect(page.getByRole('region', { name: 'Paper orders' }).getByRole('listitem').filter({ hasText: 'XYZ' })).toContainText('Pending');
  expect(errors).toEqual([]);
});

test('a missing mark leaves a subtotal and withholds weights, risk and the day total', async ({page},info) => {
  await mock(page);
  await page.route('**/api/alco/market/quotes?*', route => route.fulfill({json:{
    AMD: quote('AMD'), NVDA: {...quote('NVDA'), stale:true},
  }}));
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.addInitScript(() => localStorage.setItem('alco_portfolio_holdings', JSON.stringify([
    {symbol:'AMD',quantity:2}, {symbol:'NVDA',quantity:5},
  ])));
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=portfolio');
  const totals = page.getByRole('region', {name:'Totals'});
  await expect(totals).toContainText('1 of 2 priced');
  await expect(totals).toContainText('Priced subtotal $300.00');
  await expect(totals.getByRole('heading', {name:'Portfolio total unavailable'})).toBeVisible();
  await expect(page.getByRole('region', {name:'Risk', exact:true})).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Price coverage'})).toContainText('NVDAUnavailable');
  await expect(page.getByRole('region',{name:'Price coverage'})).toContainText('Stale price');
  await page.getByRole('button', {name:/^AMD, 2 shares/}).click();
  await expect(page.getByText('Of the portfolio').locator('..')).toContainText('—');
  await page.screenshot({path:info.outputPath('portfolio-partial.png'), fullPage:true});
});

test('a pending quote cannot place a trade into a replacement account', async ({page}) => {
  await mock(page);
  let release!: () => void, observed!: () => void;
  const paused = new Promise<void>(resolve => release = resolve);
  const started = new Promise<void>(resolve => observed = resolve);
  await page.route('**/api/alco/market/quote?*', async route => {
    observed();
    await paused;
    await route.fulfill({json:quote('NVDA')}).catch(()=>undefined);
  });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=portfolio');
  await page.getByRole('button',{name:'Paper account'}).click();
  const ticket = page.getByRole('form',{name:'Paper order'});
  await ticket.getByRole('textbox',{name:'Ticker'}).fill('NVDA');
  await ticket.getByRole('textbox',{name:'Shares'}).fill('2');
  await ticket.getByRole('button',{name:'Place paper order'}).click();
  await started;
  const cancelled = page.waitForEvent('requestfailed',request => request.url().includes('/market/quote?'));
  await page.getByRole('button',{name:'New account',exact:true}).click();
  await page.getByRole('textbox',{name:'Starting cash for the new account'}).fill('55000');
  await page.getByRole('button',{name:'Start new account'}).click();
  await cancelled;
  release();
  await expect(page.getByRole('region',{name:'Totals'})).toContainText('$55,000.00');
  await expect(page.getByText('No paper orders yet.')).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:'Paper account'}).click();
  await expect(page.getByText('No paper orders yet.')).toBeVisible();
  await expect(page.getByRole('region',{name:'Totals'})).toContainText('$55,000.00');
});

test('400 holdings have a bounded first pass and earlier paper orders remain reachable', async({page},info)=>{
  await mock(page);
  await page.setViewportSize({width:1260,height:785});
  const groups:string[][]=[];
  page.on('request',req=>{
    const url=new URL(req.url());
    if (url.pathname==='/api/alco/market/quotes') groups.push(url.searchParams.get('symbols')!.split(','));
  });
  await page.addInitScript((time) => {
    if (localStorage.getItem('alco_paper_account')) return;
    const names = Array.from({length:400},(_,i)=>({symbol:'T'+String.fromCharCode(65+Math.floor(i/26),65+i%26),quantity:i+1}));
    localStorage.setItem('alco_portfolio_holdings',JSON.stringify(names));
    localStorage.setItem('alco_paper_account',JSON.stringify({startingCash:1000,createdAt:time-1_000_000,
      trades:Array.from({length:240},(_,i)=>({
        id:'order-'+i,placedAt:time-800_000+i,symbol:'XYZ',side:'buy',quantity:i+1,fee:0,status:i?'cancelled':'pending'
      }))}));
  },now);
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=portfolio');
  const totals=page.getByRole('region',{name:'Totals'});
  await expect(totals).toContainText('31 of 400 priced');
  expect(groups).toHaveLength(1); expect(groups[0]).toHaveLength(32);
  expect(groups[0]).toContain('XYZ');
  const list=page.getByRole('list',{name:'Positions'});
  await expect(list.getByRole('listitem')).toHaveCount(24);
  await page.getByRole('button',{name:'Next positions'}).click();
  await page.getByRole('searchbox',{name:'Find a position'}).fill('TPJ');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('button',{name:/^TPJ, 400 shares/})).toBeVisible();
  await page.screenshot({path:info.outputPath('portfolio-400.png')});
  await page.getByRole('button',{name:'Paper account'}).click();
  await page.getByRole('button',{name:'Pending only'}).click();
  const active=page.getByRole('list',{name:'Orders'}).getByRole('listitem');
  await expect(active).toHaveCount(1);
  await active.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(page.getByText('No pending orders.')).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('alco_paper_account')!).trades[0].status)).toBe('cancelled');
  await page.reload();
  await page.getByRole('button',{name:'Paper account'}).click();
  await page.getByRole('button',{name:'Pending only'}).click();
  await expect(page.getByText('No pending orders.')).toBeVisible();
});

// Real isolated Memory, synthetic instruments. Taking away the browser copy
// and its marker distinguishes an actual receipt from queued acceptance.
test('a private list reopens from Memory without promoting the holdings group as public research',async({page})=>{
 await mock(page,true);
 const writes:string[]=[],privateReads:string[]=[],ingress:string[]=[];
 page.on('request',req=>{
  if(req.url().includes('/market/retain-read'))writes.push(req.postData()||'');
  if(req.url().includes('source-data?') && req.url().includes('stock-desk-lists_holdings'))privateReads.push(req.url());
  if(req.url().includes('/ingest-v2') && (req.postData()||'').includes('stock-desk-lists_holdings'))ingress.push(req.postData()||'');
 });
 await page.goto('/tests/e2e/fixtures/portfolio.html?view=portfolio');
 const upload=page.locator('input[type=file]').first();
 await upload.setInputFiles({name:'positions.csv',mimeType:'text/csv',buffer:Buffer.from('Symbol,Quantity,Average Cost\nNVDA,12,120\nAMD,14,100\n')});
 await page.getByRole('group',{name:'Import preview'}).getByRole('button',{name:'Replace holdings'}).click();
 await expect(page.getByRole('button',{name:/^NVDA, /})).toBeVisible();
 const settled=()=>page.evaluate(()=>{
  const marker=JSON.parse(localStorage.getItem('gods-eye:stock-desk:memory-retained:v1')||'{}');
  const pending=JSON.parse(localStorage.getItem('gods-eye:stock-desk:memory-pending:v1')||'{}');
  return Boolean(marker.holdings&&!pending.holdings);
 });
 await expect.poll(settled,{timeout:12000}).toBe(true);
 expect(ingress).toHaveLength(1);
 expect(ingress[0]).toContain('local_only');
 expect(privateReads).toHaveLength(1);
 await page.evaluate(()=>{
  localStorage.removeItem('alco_portfolio_holdings');
  localStorage.removeItem('gods-eye:stock-desk:memory-retained:v1');
 });
 await page.reload();
 await expect(page.getByRole('button',{name:/^AMD, /})).toBeVisible();
 await expect.poll(settled).toBe(true);
 expect(privateReads.length).toBeGreaterThanOrEqual(2);
 await upload.setInputFiles({name:'invalid.csv',mimeType:'text/csv',buffer:Buffer.from('Symbol,Quantity,Average Cost\nNVDA,-5,100\n')});
 await expect(page.getByText(/No valid long positions/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Replace holdings'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:/^AMD, /})).toBeVisible();
 expect(ingress).toHaveLength(1);
 expect(writes.filter(body=>body.includes('NVDA') && body.includes('AMD'))).toEqual([]);
});
