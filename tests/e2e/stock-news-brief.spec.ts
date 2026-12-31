import { expect, test } from '@playwright/test';

// SYNTHETIC: an invented company, quote and three Memory articles from the past two days; no network, no model.
const quote = { symbol: 'NWND', name: 'Northwind', c: 151.8, d: -13.25, dp: -8.03, pc: 165.05, h: 158.2, l: 145.1, session: 'regular', marketState: 'REGULAR',
  source: 'Nasdaq Last Sale (real-time)', attribution: 'Nasdaq', licence: 'personal-use', sourceQuality: 'live', provider: 'nasdaq-last-sale',
  marketTimestamp: Date.now() - 60_000, receivedAt: Date.now() };
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const items = [
  { objectId: 'obj-1', title: 'Northwind wins Navy radar contract worth $2 billion', summary: 'Northwind Semiconductor won a $2 billion radar contract from the US Navy, the company said on Monday. Deliveries start in 2027.',
    url: 'https://example.test/1', image: '', publisher: 'Wire A', publishedAt: hoursAgo(30), match: 'recorded', basis: 'Linked in Memory (about instrument)' },
  { objectId: 'obj-2', title: 'Navy radar contract lifts Northwind shares', summary: 'Shares rose after the award.', url: 'https://example.test/2', image: '',
    publisher: 'Paper B', publishedAt: hoursAgo(20), match: 'named', basis: 'Names the company' },
  { objectId: 'obj-3', title: 'Northwind CFO to step down in March', summary: 'Chief financial officer Dana Reyes will leave the company in March, according to a filing on Tuesday afternoon.',
    url: 'https://example.test/3', image: '', publisher: 'Wire A', publishedAt: hoursAgo(5), match: 'recorded', basis: 'Linked in Memory (about instrument)' },
];

for(const pricing of ['missing units','fresh','stale'] as const)test('price handoff from a news brief · '+pricing,async({page})=>{
  const now=Date.parse('2026-12-18T16:45:00Z');
  await page.clock.setFixedTime(new Date(now));
  const receivedAt=pricing==='stale'?now-600000:now;
  const observed={...quote,receivedAt,marketTimestamp:receivedAt-15000,c:151.80073,...(pricing==='missing units'?{}:{currency:'USD'})};
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(!['localhost','127.0.0.1'].includes(url.hostname))return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    const json=({
      '/api/alco/market/quote':observed,'/api/alco/market/quotes':{NWND:observed},
      '/api/market/issuer/news':{items:items.map((item,i)=>({...item,publishedAt:new Date(now-(i+1)*3600000).toISOString()}))},
      '/api/profile':{name:'Northwind Semiconductor',ticker:'NWND',exchange:'NASDAQ',currency:'USD'},
      '/api/news':[],
    } as Record<string,unknown>)[url.pathname];
    return json?route.fulfill({json}):route.fulfill({status:503,json:{error:'Outside the isolated fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=asset&symbol=NWND');
  await page.getByRole('button',{name:'What could happen next'}).click();
  const draft=await page.evaluate(async()=>{
    const path='/src/store/useAppStore.ts';
    const {useAppStore}=await import(/* @vite-ignore */path);
    return useAppStore.getState().windows.find((win:{type:string})=>win.type==='predictions')?.data;
  });
  expect(draft.relatedQuery).toBe('NWND');
  if(pricing==='fresh'){
    expect(draft.price).toMatchObject({symbol:'NWND',thresholdVersion:1,level:151.80073,currency:'USD'});
    expect(draft.draftQuestion).toContain('$151.80073');
    expect(draft.draftOutcomes.map((outcome:{criterion:string})=>outcome.criterion)).toEqual([expect.stringContaining('$151.80073'),expect.stringContaining('$151.80073')]);
  } else {
    expect(draft.price).toBeUndefined();expect(draft.draftOutcomes).toBeUndefined();
    expect(draft.draftQuestion).not.toContain('$151.8');
  }
});

test('the asset view shows a cited news brief built from the publishers\' own words', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/alco/market/quote') return route.fulfill({ json: quote });
    if (url.pathname === '/api/alco/market/quotes') return route.fulfill({ json: { NWND: quote } });
    if (url.pathname === '/api/market/issuer/news') return route.fulfill({ json: { items } });
    if (url.pathname === '/api/news') return route.fulfill({ json: [] });
    if (url.pathname === '/api/profile') return route.fulfill({ json: { name: 'Northwind Semiconductor', ticker: 'NWND', exchange: 'NASDAQ', currency: 'USD', marketCapitalization: 3_700_000, shareOutstanding: 24_100 } });
    return route.fulfill({ status: 503, json: { error: 'Outside the isolated fixture' } });
  });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=asset&symbol=NWND');
  const brief = page.getByRole('region', { name: 'NWND news brief' });
  await expect(brief).toContainText('News about Northwind Semiconductor');
  await expect(brief).toContainText('Northwind CFO to step down in March');
  // One row a story, with its publisher, its day and how many more publishers have it. The whole row opens the article here.
  const story = brief.getByRole('listitem').filter({ hasText: 'Northwind wins Navy radar contract worth $2 billion' });
  await expect(story).toContainText('Wire A'); await expect(story).toContainText('and 1 more');
  await expect(story.getByRole('button', { name: /Northwind wins Navy radar contract/ }).or(story.getByRole('link', { name: /Northwind wins Navy radar contract/ })).first()).toBeVisible();
  await expect(brief.getByRole('button', { name: /^Ask/ }).first()).toBeEnabled();
  await brief.scrollIntoViewIfNeeded();
  await brief.screenshot({ path: info.outputPath('news-brief.png') });
  expect(errors).toEqual([]);
});
