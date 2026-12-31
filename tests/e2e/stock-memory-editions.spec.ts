import {test,expect} from '@playwright/test';

for(const width of [390,1040]) test('Stock Desk exact editions at '+width+'px',async({page},info)=>{
  await page.setViewportSize({width,height:1300});
  const items=['SABLE','GLEN','MICA','RUSH','WIND','TIDE','UMBER','CIRRUS','MOON'];
  const data=(keys:string[],price:number)=>Object.fromEntries(keys.map((symbol,i)=>[symbol,{
    symbol,c:price+i,dp:i%2===0?1.247:-0.372,attribution:'Synthetic exchange',currency:'USD',marketTimestamp:1764538111000+i*1000,sourceQuality:'delayed',
  }]));
  const source=(id:string,keys:string[],price:number)=>({id,title:'Board '+id,sourceApp:'stock-desk',chunkCount:1,
    contentHash:'version-'+id,metadata:{marketSummary:id+' quote summary',view:'dashboard',symbols:keys,
      payload:{marketPacketId:'packet-'+id,endpoint:'/alco/market/quotes',
        marketView:{title:'Saved quotes',quoteCount:keys.length,quotes:keys.slice(0,8).map((symbol,i)=>({
          symbol,price:price+i,changePercent:1.2,quality:'delayed',currency:'USD',provider:'Demo exchange',observedAt:1764538111000+i*1000,
        }))}}}});
  const now=source('current',items,102),prior=source('prior',['EARLY'],91);
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/private-originals'))return route.fulfill({json:{originals:[]}});
    if(url.pathname.endsWith('/packets/packet-current'))return route.fulfill({json:{packet:{payload:data(items,102)}}});
    if(!url.pathname.includes('/world-memory/records/'))return route.fulfill({status:503,json:{error:'Outside isolated qualification'}});
    const selected=url.searchParams.get('sourceId')==='prior'?prior:now;
    return route.fulfill({json:{schema:'gods-eye.memory-record/v1',object:{
      id:'fixture-article',kind:'evidence',subtype:'market_workspace_snapshot',displayLabel:'Saved quote board',description:'Current quote summary',
      aliases:[],identifiers:{},epistemicClass:'application_snapshot',reviewStatus:'unreviewed',sensitivity:'internal',updatedAt:'2026-10-23T12:00:00Z',
      metadata:{sourceApp:'stock-desk',symbols:items,marketHeadSourceId:now.id,marketSnapshot:now.metadata.payload}},
      sources:[now,prior].map(source=>({source,role:'promoted_from',provenance:{}})),selectedSource:selected.id,
      selectedSourceRecord:selected,sourceHasMore:false,chunks:[],chunkHasMore:false,relations:[],neighbours:[],payloads:[],relationHasMore:false,graphRevision:31}});
  });
  await page.goto('/tests/e2e/fixtures/memory-record.html');
  const panel=page.getByRole('region',{name:'Retained market context'});
  await expect(panel).toContainText('102 USD');
  await panel.getByRole('button',{name:'Read all 9 quotes'}).click();
  await expect(panel.getByRole('button',{name:'Next'})).toBeVisible();
  expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await panel.screenshot({path:info.outputPath('quote-history-'+width+'.png')});
  await panel.getByRole('button',{name:'Next'}).click();
  await expect(panel).toContainText('110 USD');
  await page.getByRole('button',{name:/Board prior/}).click();
  await expect(panel).toContainText('91 USD');
  await expect(panel).not.toContainText('SABLE');
  await expect(page.getByText('prior quote summary',{exact:true})).toBeVisible();
  await expect(page.getByText('Current quote summary',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:/Board current/}).click();
  await expect(panel).toContainText('102 USD');
  expect(await page.locator('main').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});
