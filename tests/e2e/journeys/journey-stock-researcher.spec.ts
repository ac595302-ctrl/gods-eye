import {expect,test,type Page} from '@playwright/test';

// Scenario 2, whole journey on the real app: a company report -> exchange-qualified price
// comparison around publication and an entered event time -> a different currency refused
// -> an alternative explanation kept on a saved investigation with the source and the
// observation window. Market data is synthetic at the network edge (no provider call);
// the investigation is stored by the real server. No model or paid call.
const HOUR=3600;
const profiles:Record<string,{currency:string;exchange:string}>={TSLA:{currency:'USD',exchange:'NASDAQ'},SPY:{currency:'USD',exchange:'NYSEARCA'},VOD:{currency:'GBP',exchange:'LSE'}};
const MARKET=['/api/chart','/api/profile','/api/news','/api/alco/','/api/analysis','/api/flow','/api/alt-data','/api/quote','/api/search','/api/stock','/api/market','/api/opensecrets','/api/alt/'];
async function syntheticMarket(page:Page){
 const now=Math.floor(Date.now()/1000),start=now-100*HOUR,publishedAt=start+50.5*HOUR;
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(!['127.0.0.1','localhost'].includes(url.hostname))return route.abort();
  if(!MARKET.some(prefix=>url.pathname.startsWith(prefix)))return route.fallback();
  const symbol=url.searchParams.get('symbol')||'';
  if(url.pathname==='/api/chart'){const t=Array.from({length:100},(_,index)=>start+index*HOUR),base=symbol==='TSLA'?100:50;return route.fulfill({json:{s:'ok',source:'Synthetic price history',t,c:t.map((_,index)=>base+index),o:t.map(()=>base),h:t.map(()=>base),l:t.map(()=>base),v:t.map(()=>1)}});}
  if(url.pathname==='/api/profile')return route.fulfill({json:{ticker:symbol,name:symbol,weburl:'',logo:'',finnhubIndustry:'Synthetic',marketCapitalization:1,shareOutstanding:1,ipo:'',country:'',phone:'',...(profiles[symbol]||{currency:'',exchange:''})}});
  if(url.pathname==='/api/news')return route.fulfill({json:[{id:1,category:'company',datetime:publishedAt,headline:'Synthetic report on a plant closure',image:'',related:'TSLA',source:'Synthetic Wire',summary:'Synthetic.',url:'https://example.test/report'}]});
  if(url.pathname==='/api/alco/market/quote')return route.fulfill({json:{symbol:'TSLA',name:'Tesla, Inc.',c:123.45,dp:.98,d:1.2,h:126,l:120,o:121,pc:122.25,v:123456,sourceQuality:'delayed',delayed:true,receivedAt:Date.now()}});
  return route.fulfill({status:503,json:{error:'No other market data in this journey'}});
 });
}

test('journey: stock researcher measures a report in one currency and keeps an alternative explanation',async({page,request})=>{
 await syntheticMarket(page);
 await page.setViewportSize({width:1500,height:1100});
 const project=await(await request.post('/api/connectors/research/conversations/projects',{data:{name:'Journey markets',workspace:'Intel Search'}})).json();
 const chat=await(await request.post('/api/connectors/research/conversations',{data:{projectId:project.id,title:'Plant closure check'}})).json();

 // 1. The catalyst, measured against prices without look-ahead.
 await page.goto('/dashboard/alco?view=asset&symbol=TSLA');
 const sourcePanel=page.getByRole('complementary',{name:'Company and data sources'});
 await expect(sourcePanel.getByRole('heading',{name:'Where this data comes from'})).toBeVisible();
 await expect(sourcePanel.getByRole('listitem').filter({hasText:'Real-time quotes'})).toContainText('Unavailable');// no real-time source in this journey
 await expect(sourcePanel.getByRole('listitem').filter({hasText:'Price chart'})).toContainText('Received');
 // Nothing in the right column is cut off (29 Nov 2026: it was 60 px too wide at this size).
 expect(await sourcePanel.evaluate(node=>{const edge=node.getBoundingClientRect().right;return [...node.querySelectorAll('*')].filter(item=>{const box=item.getBoundingClientRect();return box.width>0&&box.right>edge+1;}).length;})).toBe(0);
 await sourcePanel.getByText(/more sources/).click();
 await expect(sourcePanel.getByRole('list',{name:'Additional sources'})).toBeVisible();
 await sourcePanel.getByText(/more sources/).click();
 await page.getByRole('region',{name:'TSLA price and volume chart'}).scrollIntoViewIfNeeded();
 await page.screenshot({path:test.info().outputPath('stock-asset-wide.png')});
 await page.setViewportSize({width:930,height:950});
 const chartBox=await page.getByRole('region',{name:'TSLA price and volume chart'}).boundingBox();
 const contextBox=await sourcePanel.boundingBox();
 expect(contextBox!.y).toBeGreaterThanOrEqual(chartBox!.y+chartBox!.height);
 await page.screenshot({path:test.info().outputPath('stock-asset-narrow.png')});
 await page.setViewportSize({width:1500,height:1100});

 const open=page.getByRole('button',{name:/^Price around this report: /});
 await page.getByRole('button',{name:/^Every report, 1/}).click({timeout:20_000});
 await expect(open).toBeVisible({timeout:20_000});await open.scrollIntoViewIfNeeded();await open.click();
 const panel=page.getByTestId('catalyst-timing');
 const next=panel.getByRole('row',{name:/To the next close/});
 await expect(next.getByRole('cell').nth(0)).toContainText('149.00 to 150.00');
 await expect(panel).toContainText('latest quote is unavailable');

 // 2. Event time entered separately from publication time.
 const eventAt=new Date((Math.floor(Date.now()/1000)-80*HOUR)*1000),local=new Date(eventAt.getTime()-eventAt.getTimezoneOffset()*60000).toISOString();
 await panel.getByLabel('Event date').fill(local.slice(0,10));
 await panel.getByLabel('Event time, optional').fill(local.slice(11,16));
 await expect(panel.getByRole('row',{name:/Event to publication/})).toBeVisible();

 // 3. Exchange-qualified comparison: same currency compares, another currency is refused.
 await panel.getByLabel('Compare with symbol').fill('vod');
 await panel.getByRole('button',{name:'Compare',exact:true}).click();
 await expect(panel).toContainText('TSLA is priced in USD and VOD in GBP. No conversion is applied');
 await expect(next.getByRole('cell').nth(1)).toHaveText('Not compared');

 // 4. Alternative explanation kept with its source and observation window.
 const pin=panel.locator('.investigation-pin-add').first();
 await pin.click();await page.getByRole('button',{name:/Pin to a research chat/}).click();
 await page.getByRole('combobox',{name:'Saved investigation'}).selectOption({label:'Plant closure check'});
 await page.getByRole('button',{name:'Competing claim'}).click();
 await page.getByRole('textbox',{name:'The competing claim'}).fill('The plant closure moved the price.');
 await page.getByRole('textbox',{name:'Why this source challenges it'}).fill('The same-hour move matches the benchmark; the report did not clearly move TSLA on its own.');
 await page.getByRole('textbox',{name:'Other explanation'}).fill('A market-wide move the same day.');
 const add=page.getByRole('button',{name:'Add claim',exact:true});
 // The menu must keep its action reachable inside the window (it scrolls internally).
 await add.click();
 const investigation=async()=>JSON.stringify((await(await request.get('/api/connectors/research/conversations/'+chat.id)).json()).investigation);
 await expect.poll(investigation,{timeout:20_000}).toContain('A market-wide move the same day.');
 const saved=await investigation();
 expect(saved,'the claim keeps the instrument').toContain('TSLA');
 expect(saved,'and its observation window').toMatch(/timeRange|start/);
});
