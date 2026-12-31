import {screenRunSource} from '../../src/features/stock-desk/shared/marketSnapshotIdentity';
import { expect, test } from '@playwright/test';

// SYNTHETIC: one screen result set and quotes are mocked; no network. Chosen rows join the watchlist (kept in Memory).
for (const mixed of [false, true]) test(mixed ? 'watchlist distinguishes stale and current prices in one list' : 'screen results chosen in the screener join the watchlist once', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/alco/screener') { const body = route.request().postDataJSON(); return route.fulfill({ json: { mode: 'normal', filters: body.filters,
      results: [{ symbol: 'KSTL', name: 'Kestrel Systems', quote: { c: 42, dp: 1.2, v: 1000 }, score: 70, matchedFilters: ['Momentum'], reason: 'Synthetic' },
        { symbol: 'NWND', name: 'Northwind', quote: { c: 18, dp: -0.4, v: 900 }, score: 64, matchedFilters: ['Momentum'], reason: 'Synthetic' }],
      diagnostics: { universeSize: 90, prefilteredSize: 40, evaluatedSize: 40, matchedSize: 2, enrichedSize: 40, limited: false, caveats: [], guardrails: [], requiredModules: [] }, generatedAt: Date.now() } }); }
    if (url.pathname === '/api/alco/market/quotes') return route.fulfill({ json: mixed ? {
      KSTL: { symbol:'KSTL', c:42, pc:40, dp:5, d:2, sourceQuality:'live', receivedAt:Date.now()-600000 },
      NWND: { symbol:'NWND', c:18, pc:18, dp:0, d:0, sourceQuality:'live', receivedAt:Date.now() },
    } : {} });
    return route.fulfill({ status: 503, json: { error: 'Outside the isolated fixture' } });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=screener');
  // Every rule is tested at once; there is no Run button (20 Dec 2026).
  // Missing values (no live quote, sector or P/E in this fixture) use one mark, never "--".
  const kestrel = page.locator('tr', { hasText: 'KSTL' });
  await expect(kestrel).toContainText('—');
  await expect(kestrel).not.toContainText('--');
  await page.getByRole('checkbox', { name: 'Select KSTL' }).click();
  await page.getByRole('checkbox', { name: 'Select NWND' }).click();
  await page.getByRole('button', { name: 'Add to watchlist' }).click();
  await expect(page.getByText('2 symbols added to the watchlist.')).toBeVisible();
  await page.locator('.stock-desk-header').getByRole('button', { name: 'Watchlist', exact: true }).click();
  await expect(page.locator(":text-is(\"KSTL\"):visible").first()).toBeVisible();
  await expect(page.locator(":text-is(\"NWND\"):visible").first()).toBeVisible();
  if (mixed) {
    await expect(page.locator('.desk-watch-row').filter({hasText:'KSTL'})).toContainText('Stale');
    await expect(page.locator('.desk-watch-row').filter({hasText:'NWND'})).toContainText('Real-time');
    await expect(page.locator('.desk-counts').filter({hasText:'Stale 1'})).toContainText('Real-time 1');
  } else await expect(page.getByText(/No source gave a current price\./)).toBeVisible();
  await page.locator('.stock-desk-header').getByRole('button', { name: 'Screener', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select KSTL' }).click();
  await page.getByRole('button', { name: 'Add to watchlist' }).click();
  await expect(page.getByText('Those symbols are already on the watchlist.')).toBeVisible();
  expect(errors).toEqual([]);
});

// SYNTHETIC: the completed screen's criteria become one server screen alert; the request carries them and a readable name.
test('a completed screen becomes a screen alert with its criteria', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  let posted: any = null;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/alco/screener') { const body = route.request().postDataJSON(); return route.fulfill({ json: { mode: 'normal', filters: body.filters,
      results: [{ symbol: 'KSTL', name: 'Kestrel Systems', quote: { c: 42, dp: 1.2, v: 1000 }, score: 70, matchedFilters: ['Momentum'], reason: 'Synthetic' }],
      diagnostics: { universeSize: 90, prefilteredSize: 40, evaluatedSize: 40, matchedSize: 1, enrichedSize: 40, limited: false, caveats: [], guardrails: [], requiredModules: [] }, generatedAt: Date.now() } }); }
    if (url.pathname === '/api/market/rules' && route.request().method() === 'POST') { posted = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: { rule: { id: 'mr_1', version: 1, kind: 'screen', symbol: '', enabled: true, origin: 'operator', params: { name: posted.name, filters: posted.filters }, createdAt: '', activeSince: '', updatedAt: '', state: {} } } }); }
    if (url.pathname === '/api/alco/market/quotes') return route.fulfill({ json: {} });
    return route.fulfill({ status: 503, json: { error: 'Outside the isolated fixture' } });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=screener');
  await page.getByRole('button', { name: 'Saved and ready-made screens' }).click();
  await page.getByRole('button', { name: /^Active Nasdaq gainers/ }).click();
  await page.getByRole('button', { name: 'Alert me', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Alert set for' })).toContainText('A stock that enters this screen appears in Needs attention.');
  expect(posted.kind).toBe('screen');
  expect(posted.name).toContain('Nasdaq');
  expect(posted.filters).toMatchObject({ rules: { version: 1, groups: [{ match: 'all', rules: expect.arrayContaining([expect.objectContaining({ field: 'exchange', is: 'nasdaq' }), expect.objectContaining({ field: 'change', min: 0 })]) }] } });
  expect(errors).toEqual([]);
});


test('only a finished screen can be saved or used for an alert, and the draft stays local', async ({page})=>{
  const observed: string[]=[];
  let calls=0;
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(!['localhost','127.0.0.1'].includes(url.hostname))return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    observed.push(route.request().postData()||'');
    if(url.pathname==='/api/alco/screener'){
      const {filters}=route.request().postDataJSON();
      calls++;
      return route.fulfill({json:{
        ok:true,mode:'normal',prompt:'',generatedAt:Date.now(),filters:{sector:'any',technical:'any',marketCap:'any',...filters,...(calls===1?{}:{rules:undefined})},
        results:[{symbol:calls===1?'ORIG':'DIFF',name:'Fixture',quote:{c:22},score:70,matchedFilters:[],reason:'Synthetic'}],
        diagnostics:{provider:'Fixture',universeSize:1,prefilteredSize:1,matchedSize:1,guardrails:[],caveats:[],requiredModules:[]}
      }});
    }
    if(url.pathname==='/api/alco/market/quotes')return route.fulfill({json:{}});
    return route.fulfill({status:503,json:{error:'Outside fixture'}});
  });
  await page.setViewportSize({width:1440,height:1000});
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=screener');
  const desk=page.locator('.desk-screener');
  await expect(desk.locator('tr',{hasText:'ORIG'})).toHaveCount(1);
  const save=desk.getByRole('button',{name:'Save',exact:true});
  await expect(save).toBeEnabled();
  await desk.getByLabel('Describe the companies that you want',{exact:true}).fill('UNSUBMITTED_FIXTURE');
  await save.click();
  await expect(desk.getByRole('status').filter({hasText:'Saved “'})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('saved_screeners_v2'))).not.toContain('UNSUBMITTED_FIXTURE');
  await desk.getByRole('button',{name:'Saved and ready-made screens'}).click();
  await page.getByRole('button',{name:/^Active Nasdaq gainers/}).click();
  await expect(desk.getByRole('alert')).toContainText('does not match');
  await expect(desk.locator('tr',{hasText:'ORIG'})).toHaveCount(1);
  await expect(desk.locator('tr',{hasText:'DIFF'})).toHaveCount(0);
  await expect(save).toBeDisabled();
  await expect(desk.getByRole('button',{name:'Alert me',exact:true})).toBeDisabled();
  expect(observed.join('')).not.toContain('UNSUBMITTED_FIXTURE');
});

test('a failed or mismatched receipt can only retry the exact settled screen',async({page})=>{
  const writes:string[]=[],errors:string[]=[];
  let reads=0,contextQueries=0;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(!['localhost','127.0.0.1'].includes(url.hostname))return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/alco/screener'){
      const {filters}=route.request().postDataJSON();
      reads++;
      return route.fulfill({json:{
        ok:true,mode:'normal',prompt:'',generatedAt:Date.now(),filters,
        results:[{symbol:'KSTL',name:'Kestrel Systems',quote:{c:.00001804},score:70,matchedFilters:[],reason:'Synthetic'}],
        diagnostics:{provider:'Fixture',universeSize:1,prefilteredSize:1,matchedSize:1,guardrails:[],caveats:[],requiredModules:[]}
      }});
    }
    if(url.pathname==='/api/alco/market/retain-read'){
      const {endpoint,data}=route.request().postDataJSON();
      if(endpoint!=='/alco/screener')return route.fulfill({status:503,json:{}});
      writes.push(JSON.stringify(data));
      if(writes.length===1)return route.fulfill({status:503,json:{}});
      const sourceId=writes.length===2?'market-source:other':await screenRunSource(data);
      return route.fulfill({json:{sourceId,complete:true,current:true,snapshotId:'screen',snapshotRevision:2,
        sourceVersion:'b'.repeat(64),sourceGeneration:1,policyRevision:'d'.repeat(64)}});
    }
    if(url.pathname==='/api/neural-context/alco-market'){
      contextQueries++;
      return route.fulfill({json:{packet:{id:'ctx',graphRevision:1,marketRevision:2}}});
    }
    if(url.pathname==='/api/alco/market/quotes')return route.fulfill({json:{}});
    return route.fulfill({status:503,json:{error:'Outside fixture'}});
  });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=screener');
  const desk=page.locator('.desk-screener'), retry=desk.getByRole('button',{name:'Retry save'});
  await expect(desk.locator('tr',{hasText:'KSTL'})).toHaveCount(1);
  await desk.getByLabel('Describe the companies that you want',{exact:true}).fill('UNSUBMITTED_FIXTURE');
  await expect(retry).toBeVisible();
  expect(writes.length).toBe(1);
  await retry.click();
  await expect.poll(()=>writes.length).toBe(2);
  await expect(retry).toBeVisible();
  expect(contextQueries).toBe(0);
  await retry.click();
  await expect(desk.locator('.desk-screen-retention')).toHaveText('Saved to Memory');
  expect(contextQueries).toBe(1);
  expect(reads).toBe(1);
  expect(writes).toHaveLength(3);
  expect(new Set(writes).size).toBe(1);
  expect(writes[0]).not.toContain('UNSUBMITTED_FIXTURE');
  expect(errors).toEqual([]);
});
