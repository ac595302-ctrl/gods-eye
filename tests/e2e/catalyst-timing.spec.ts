import {test,expect,type Page} from '@playwright/test';

const HOUR=3600;
const profiles:Record<string,{currency:string;exchange:string}>={TSLA:{currency:'USD',exchange:'NASDAQ'},SPY:{currency:'USD',exchange:'NYSEARCA'},VOD:{currency:'GBP',exchange:'LSE'}};
async function fixture(page:Page){
 const now=Math.floor(Date.now()/1000),start=now-100*HOUR,publishedAt=start+50.5*HOUR;
 const chartReads:string[]=[];
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url()),symbol=url.searchParams.get('symbol')||'';
  if(!url.pathname.startsWith('/api/'))return route.fallback();
  if(['/api/alco/market/analysis','/api/alco/market/flow','/api/alco/market/alt-data','/api/analysis','/api/flow','/api/alt-data'].some(path=>url.pathname.startsWith(path)))return route.fulfill({status:503,json:{error:'No secondary data in this fixture'}});
  if(url.pathname==='/api/chart'){
   chartReads.push(symbol+':'+url.searchParams.get('resolution'));
   const t=Array.from({length:100},(_,index)=>start+index*HOUR),base=symbol==='TSLA'?100:50;
   return route.fulfill({json:{s:'ok',source:'Synthetic price history',t,c:t.map((_,index)=>base+index),o:t.map(()=>base),h:t.map(()=>base),l:t.map(()=>base),v:t.map(()=>1)}});
  }
  if(url.pathname==='/api/profile')return route.fulfill({json:{ticker:symbol,name:symbol,weburl:'',logo:'',finnhubIndustry:'Synthetic',marketCapitalization:1,shareOutstanding:1,ipo:'',country:'',phone:'',...(profiles[symbol]||{currency:'',exchange:''})}});
  if(url.pathname==='/api/news')return route.fulfill({json:[{id:1,category:'company',datetime:publishedAt,headline:'Synthetic report on a plant closure',image:'',related:'TSLA',source:'Synthetic Wire',summary:'Synthetic.',url:'https://example.test/report'}]});
  if(url.pathname==='/api/alco/market/quote')return route.fulfill({json:{symbol:'TSLA',name:'Tesla, Inc.',c:123.45,dp:.98,d:1.2,h:126,l:120,o:121,pc:122.25,v:123456,sourceQuality:'delayed',delayed:true,receivedAt:Date.now()}});
  return route.fulfill({json:{items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[]}});
 });
 return {publishedAt,chartReads};
}
test('a report is measured against prices without looking ahead, and only in one currency',async({page},info)=>{
 await page.setViewportSize({width:1500,height:1000});
 const {chartReads}=await fixture(page);
 await page.goto('/dashboard/alco?view=asset&symbol=TSLA');
 // Each report's own timing is in the list of every report.
 await page.getByRole('button',{name:'Every report, 1'}).click({timeout:12000});
 const open=page.getByRole('button',{name:/^Price around this report: /});
 await expect(open).toBeVisible({timeout:12000});await open.scrollIntoViewIfNeeded();
 expect(chartReads.filter(read=>read.endsWith(':60'))).toEqual([]);
 await open.click();
 const panel=page.getByTestId('catalyst-timing');
 await expect(panel.getByRole('heading',{name:'Price around this report'})).toBeFocused();
 const next=panel.getByRole('row',{name:/To the next close/});
 // 50.5 h in, bar 49 is the last closed: TSLA 149 to 150, SPY 99 to 100.
 await expect(next.getByRole('cell').nth(0)).toContainText('+0.67%');
 await expect(next.getByRole('cell').nth(0)).toContainText('149.00 to 150.00');
 await expect(next.getByRole('cell').nth(1)).toContainText('+1.01%');
 await expect(next.getByRole('cell').nth(2)).toContainText('-0.34 pts');
 await expect(panel).toContainText('latest quote is unavailable');
 await expect(panel).toContainText("They don't show the report caused them");
 expect(chartReads).toContain('TSLA:60');
 await expect(panel.getByRole('row',{name:/Event to publication/})).toHaveCount(0);
 // An entered event time adds its window with no new reading of history inside the same range.
 const eventAt=new Date((Math.floor(Date.now()/1000)-80*HOUR)*1000),local=new Date(eventAt.getTime()-eventAt.getTimezoneOffset()*60000).toISOString();
 await panel.getByLabel('Event date').fill(local.slice(0,10));
 await expect(panel).toContainText('No event time entered');
 await panel.getByLabel('Event time, optional').fill(local.slice(11,16));
 await expect(panel).not.toContainText('No event time entered');
 await expect(panel.getByRole('row',{name:/Event to publication/})).toBeVisible();
 await page.setViewportSize({width:1500,height:1400});await panel.scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('synthetic-report-timing.png')});
 // A different currency is refused rather than converted.
 await panel.getByLabel('Compare with symbol').fill('vod');
 await panel.getByRole('button',{name:'Compare',exact:true}).click();
 await expect(panel).toContainText('TSLA is priced in USD and VOD in GBP. No conversion is applied');
 await expect(next.getByRole('cell').nth(1)).toHaveText('Not compared');
 await expect(next.getByRole('cell').nth(2)).toHaveText('—');
 await panel.getByRole('button',{name:'Close price timing'}).click();
 await expect(panel).toHaveCount(0);
});
