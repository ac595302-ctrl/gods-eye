import {test,expect} from '@playwright/test';

// SYNTHETIC: daily candles and the Memory timeline are mocked (instrument "NWND"); no network.
const DAY=86_400;
test('daily chart marks Memory earnings, 8-K events, reports and news, lists a day on hover and toggles off',async({page},info)=>{
 const end=Math.floor(Date.parse('2026-11-23T14:30:00Z')/1000),t:number[]=[],o:number[]=[],h:number[]=[],l:number[]=[],c:number[]=[],v:number[]=[];
 for(let day=180;day>=0;day--){const time=end-day*DAY,weekday=new Date(time*1000).getUTCDay();if(weekday===0||weekday===6)continue;const base=150+20*Math.sin(day/14);t.push(time);o.push(base);c.push(base+(day%3?1.2:-1.4));h.push(base+3);l.push(base-3);v.push(1e6+day*1000);}
 const timeline:string[]=[];
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());
  if(url.pathname==='/api/chart')return route.fulfill({json:{s:'ok',t,o,h,l,c,v,source:'Fixture daily bars',note:'synthetic',volumeAvailable:true}});
  if(url.pathname==='/api/market/issuer/timeline'){timeline.push(url.search);return route.fulfill({json:{symbol:'NWND',markers:[
   {date:'2026-11-17',kind:'earnings',label:'Results of operations (earnings release)',detail:'8-K item 2.02',objectId:'wm-e'},
   {date:'2026-11-22',kind:'event',label:'Director or officer change',detail:'8-K item 5.02',objectId:'wm-k'},
   {date:'2026-08-27',kind:'report',label:'Quarterly report (10-Q)',objectId:'wm-q'},
   {date:'2026-11-21',kind:'news',label:'Northwind names a new chief executive',objectId:'wm-n1'},
   {date:'2026-11-22',kind:'news',label:'Northwind shares rise',objectId:'wm-n2'},
  ]}});}
  return route.fulfill({status:503,json:{error:'Isolated fixture'}});});
 await page.setViewportSize({width:760,height:560});
 await page.clock.setFixedTime(new Date('2026-11-23T21:00:00Z'));
 await page.goto('/tests/e2e/fixtures/market-chart-events.html');
 const chart=page.getByRole('region',{name:'NWND price and volume chart'});
 await expect(chart.getByLabel('Marker legend')).toContainText('Earnings');
 // Verify that the event read is scoped to this chart and its requested dates.
 await expect.poll(()=>timeline[0]??'').toMatch(/symbol=NWND&from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d/);
 const events=chart.getByRole('button',{name:'Events'});
 await expect(events).toHaveAttribute('aria-pressed','true');
 await page.screenshot({path:info.outputPath('chart-markers.png')});
 // Hover across the last weeks until a marked bar answers: the box lists that day's records.
 const box=await chart.locator('.native-market-chart-canvas').boundingBox();
 let shown=false;
 for(let x=box!.x+box!.width-70;x>box!.x+box!.width-200&&!shown;x-=2){await page.mouse.move(x,box!.y+box!.height/2);shown=await chart.locator('.native-market-chart-events').isVisible();}
 expect(shown,'a marked bar lists its records').toBe(true);
 await expect(chart.locator('.native-market-chart-events')).toContainText('Click to open in Unified Files');
 await page.screenshot({path:info.outputPath('chart-marker-hover.png')});
 await page.mouse.move(0,0);
 await page.setViewportSize({width:320,height:540});
 await expect.poll(()=>chart.locator('.native-market-chart-canvas').evaluate(el=>Math.abs(el.firstElementChild!.clientWidth-el.clientWidth))).toBeLessThanOrEqual(1);
 const narrow=(await chart.locator('.native-market-chart-canvas').boundingBox())!;
 const callout=chart.locator('.native-market-chart-events');
 for(let x=narrow.x+narrow.width-30;x>narrow.x+narrow.width-150&&!await callout.isVisible();x-=1)
   await page.mouse.move(x,narrow.y+narrow.height/2);
 await expect(callout).toBeVisible();
 const marker=(await callout.boundingBox())!;
 expect(marker.y).toBeGreaterThan(narrow.y);
 expect(marker.y+marker.height).toBeLessThan(narrow.y+narrow.height);
 expect(marker.x+marker.width).toBeLessThan(narrow.x+narrow.width);
 await page.screenshot({path:info.outputPath('chart-marker-narrow.png')});
 await events.click();
 await expect(events).toHaveAttribute('aria-pressed','false');
 await expect(chart.getByLabel('Marker legend')).toHaveCount(0);
 await page.waitForTimeout(120);
 expect(timeline.length).toBe(1);
 await events.click();
 await expect.poll(()=>timeline.length).toBe(2);
});

test('compare draws the asset and SPY as % change from the first shared day, and turns off cleanly',async({page},info)=>{
 // SYNTHETIC: NWND rises 50 → 60 (+20%) and SPY 100 → 110 (+10%) over the same weekdays.
 const end=Math.floor(Date.parse('2026-11-23T14:30:00Z')/1000),days:number[]=[];
 for(let day=180;day>=0;day--){const time=end-day*DAY,weekday=new Date(time*1000).getUTCDay();if(weekday!==0&&weekday!==6)days.push(time);}
 const bars=(start:number)=>{const c=days.map((_,index)=>start+start*0.2*(start===100?0.5:1)*index/(days.length-1));return {s:'ok',t:days,o:c,h:c.map(v=>v+1),l:c.map(v=>v-1),c,v:days.map(()=>1000),source:'Fixture daily bars',currency:'USD',retrievedAt:'2026-11-23T21:00:00Z',exchangeTimezone:'America/New_York',volumeAvailable:true};};
 const symbols:string[]=[];
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());
  if(url.pathname==='/api/chart'){const symbol=url.searchParams.get('symbol')||'';symbols.push(symbol);return route.fulfill({json:bars(symbol==='SPY'?100:50)});}
  if(url.pathname==='/api/market/issuer/timeline')return route.fulfill({json:{symbol:'NWND',markers:[]}});
  return route.fulfill({status:503,json:{error:'Isolated fixture'}});});
 await page.setViewportSize({width:760,height:560});
 await page.clock.setFixedTime(new Date('2026-11-23T21:00:00Z'));
 await page.goto('/tests/e2e/fixtures/market-chart-events.html');
 const chart=page.getByRole('region',{name:'NWND price and volume chart'});
 const spy=chart.getByRole('button',{name:'vs SPY'});
 await expect(spy).toHaveAttribute('aria-pressed','false');
 await spy.click();
 await expect(chart.getByRole('status')).toContainText('NWND +20.0% · SPY +10.0% since');
 expect(symbols).toContain('SPY');
 await page.screenshot({path:info.outputPath('chart-compare.png')});
 const sources=chart.getByRole('button',{name:'NWND chart sources and dates'});
 await sources.click();
 const details=page.getByRole('dialog');
 await expect(details).toContainText('2026-11-23 21:00:00 UTC');
 await expect(details.getByLabel('SPY comparison')).toContainText('+10.00%');
 await page.screenshot({path:info.outputPath('chart-details.png')});
 await page.setViewportSize({width:375,height:530});
 await expect(details).toBeVisible();
 expect(await details.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 await expect.poll(()=>details.evaluate(async el=>{
   for(let i=0;i<4;i++){
     await new Promise(requestAnimationFrame);
     const r=el.getBoundingClientRect();
     if(r.bottom>innerHeight || r.right>innerWidth || r.top<0 || r.left<0)return false;
   }
   return true;
 })).toBe(true);
 await page.screenshot({path:info.outputPath('chart-narrow.png')});
 await page.keyboard.press('Escape');
 await expect(sources).toBeFocused();
 await spy.click();
 await expect(spy).toHaveAttribute('aria-pressed','false');
 await expect(chart.locator('.native-market-chart-compare')).toHaveCount(0);
});
