import {test, expect, type Page} from '@playwright/test';
const fixture='/tests/e2e/fixtures/market-chart-events.html';
const at='2026-11-23T21:00:00Z';
// Synthetic prices only. A narrow sub-cent range and an even smaller one may share the same view.
async function history(page:Page, options:{partial?:boolean; tiny?:boolean; fail?:boolean; long?:boolean; wait?:Promise<void>}={}) {
 const requests:URL[]=[], errors:string[]=[];
 page.on('pageerror',event=>errors.push(event.message));
 await page.clock.setFixedTime(new Date(at));
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/chart'){
   requests.push(url);
   if(options.fail) return route.fulfill({json:{s:'no_data'}});
   if(options.wait)return options.wait.then(()=>route.fulfill({json:{s:'no_data'}}));
   const symbol=url.searchParams.get('symbol'),from=Number(url.searchParams.get('from')),to=Number(url.searchParams.get('to'));
   const t:number[]=[],o:number[]=[],h:number[]=[],l:number[]=[],c:number[]=[],v:number[]=[];
   const scale=options.tiny||symbol==='EXMP'?1e-10:1;
   for(let time=Math.floor(from/86400)*86400+52200; time<=to;time+=86400){
    const day=new Date(time*1000).getUTCDay();
    if(time<from||!day||day===6)continue;
    const i=Math.floor(time/86400)+(symbol?.charCodeAt(0)||0)*3;
    const next=1+Math.round(Math.sin(i/5)*15+Math.cos(i/11)*12)*.0001;
    t.push(time);
    const price=(delta:number)=>options.long ? next+delta+122.302987691438 : Number((scale*(next+delta)).toPrecision(5));
    o.push(price(i%3===0?.0002:-.0002)); c.push(price(0)); h.push(price(.0004)); l.push(price(-.0004)); v.push(3000+(i%7)*220);
   }
   return route.fulfill({json:{s:'ok',t,o,h,l,c,v,symbol,source:'Synthetic daily prices',exchangeTimezone:'America/New_York',
    volumeAvailable:true,adjustment:'Unadjusted',currency:'USD',retrievedAt:at,...(options.partial?{omittedBySource:1}:{})}});
  }
  if(url.pathname==='/api/market/issuer/timeline')return route.fulfill({json:{markers:[]}});
  return route.fulfill({json:{items:[],records:[]}});
 });
 return {requests,errors};
}
for (const width of [320,420]) test('narrow chart controls and exact quotes at '+width,async({page},info)=>{
 const options={fail:true,tiny:width===420};
 const {requests,errors}=await history(page,options);
 await page.setViewportSize({width,height:540});
 if(options.tiny)await page.addInitScript(()=>localStorage.setItem('ge-app-look','dark'));
 await page.goto(fixture);
 const chart=page.getByRole('region'), retry=chart.getByRole('button',{name:'Retry source'});
 await expect(retry).toBeVisible();
 const blocked=await chart.getByRole('navigation').getByRole('button').evaluateAll(buttons=>buttons.filter(button=>{
  const box=button.getBoundingClientRect();
  return !button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
 }).map(el=>el.textContent));
 expect(blocked).toEqual([]);
 await page.screenshot({path:info.outputPath('narrow-'+width+'-error.png')});
 options.fail=false;
 await retry.press('Enter');
 const canvas=chart.locator('.native-market-chart-canvas');
 await expect(chart.getByText('NWND · Synthetic daily prices')).toBeVisible();
 const box=(await canvas.boundingBox())!;
 await page.mouse.move(box.x+box.width*.45,box.y+box.height/2);
 await expect(chart.locator('header>span')).toContainText('O ');
 await page.screenshot({path:info.outputPath('narrow-'+width+'-hover.png')});
 expect(await canvas.boundingBox()).toEqual(box);
 expect(requests).toHaveLength(2);
 expect(errors).toEqual([]);
});
test('desk panes follow a pinned investigation and resize without re-reading',async({page},info)=>{
 const {requests,errors}=await history(page);
 await page.setViewportSize({width:1120,height:840});
 await page.goto(fixture+'?desk&pin');
 const panes=page.locator('.desk-chart-pane');
 await expect(page.getByText('Pinned dates')).toBeVisible();
 await expect.poll(()=>requests[0]?.searchParams.get('from')).toBe(String(Date.parse('2026-11-10T14:30:00Z')/1000));
 await expect(page.locator('output')).toContainText('"range":"pinned"');
 await page.getByRole('button',{name:'Charts',exact:true}).click();
 await page.getByRole('menuitemradio',{name:/Four charts/}).click();
 await expect(panes.locator('.chart-evidence-toggle')).toHaveCount(4);
 await page.getByRole('button',{name:'6M',exact:true}).click();
 await expect(page.locator('output')).toContainText('"range":"6M"');
 await expect(panes.locator('.chart-evidence-toggle')).toHaveCount(4);
 await expect.poll(()=>requests.length).toBe(16);
 await page.screenshot({path:info.outputPath('desk-four.png')});
 await page.setViewportSize({width:365,height:860});
 await expect.poll(()=>panes.first().evaluate(el=>el.clientWidth)).toBeLessThanOrEqual(365);
 // The host grid and Lightweight Charts resize in successive animation frames.
 await expect.poll(()=>panes.evaluateAll(async elements=>{
  for(let frame=0;frame<4;frame++){
   await new Promise(requestAnimationFrame);
   for(const el of elements){
    const host=el.querySelector('.native-market-chart-canvas')!;
    const plot=host.firstElementChild;
    if(!plot||Math.abs(plot.clientWidth-host.clientWidth)>1||Math.abs(plot.clientHeight-host.clientHeight)>1)return false;
   }
  }
  return true;
 })).toBe(true);
 await page.screenshot({path:info.outputPath('desk-narrow.png')});
 for (const pane of await panes.all()){
   const rect=await pane.boundingBox();
   const footer=await pane.locator('footer').boundingBox();
   expect(footer!.y+footer!.height).toBeLessThanOrEqual(rect!.y+rect!.height+1);
   expect(await pane.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 }
 expect(requests).toHaveLength(16);
 expect(errors).toEqual([]);
});

test('returning to an earlier answer cannot silently reopen its current chart',async({page})=>{
 const {requests}=await history(page);
 await page.goto(fixture+'?answer');
 await page.getByRole('button',{name:'Load current TEST chart'}).click();
 await expect(page.locator('canvas').first()).toBeVisible();
 const switchBlock=page.getByRole('button',{name:'Switch block'});
 await switchBlock.click();
 await expect(page.getByRole('button',{name:'Load current NWND chart'})).toHaveAttribute('aria-expanded','false');
 await switchBlock.click();
 await expect(page.getByRole('button',{name:'Load current TEST chart'})).toHaveAttribute('aria-expanded','false');
 await expect(page.locator('canvas')).toHaveCount(0);
 expect(requests).toHaveLength(1);
});

test('known omissions retain valid observations and withhold derived values in chart and snapshot',async({page},info)=>{
 const {requests}=await history(page,{partial:true});
 await page.setViewportSize({width:395,height:730});
 await page.goto(fixture+'?desk');
 await expect(page.locator('output')).toContainText('"changePercent":null');
 const snapshot=JSON.parse((await page.locator('output').textContent())!);
 expect(snapshot.indicators).toHaveLength(3);
 for (const item of snapshot.indicators) {
  expect(item.missing).toBe('Incomplete price history');
  expect(item).not.toHaveProperty('latest');
 }
 await expect(page.getByLabel('Indicators on this chart')).toContainText('Incomplete price history');
 await expect(page.locator('canvas').first()).toBeVisible();
 await page.getByRole('button',{name:'NWND chart sources and dates'}).click();
 await expect(page.getByRole('dialog')).toContainText('1 invalid or omitted');
 await page.screenshot({path:info.outputPath('partial-details.png')});
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Compare'}).press('Enter');
 await page.getByRole('button',{name:'SPY',exact:true}).click();
 await page.keyboard.press('Escape');
 await expect(page.locator('.native-market-chart-compare')).toContainText('Comparison unavailable');
 expect(requests).toHaveLength(1);
});


test('a loading chart leaves the whole toolbar reachable, and ignores a late failed response',async({page},info)=>{
 let release!:()=>void;
 const options:{wait?:Promise<void>}={wait:new Promise<void>(resolve=>{release=resolve;})};
 const {requests}=await history(page,options);
 await page.setViewportSize({width:320,height:540});
 await page.goto(fixture);
 await expect.poll(()=>requests.length).toBe(1);
 await expect(page.getByRole('status')).toContainText('Loading source candles');
 await page.screenshot({path:info.outputPath('narrow-320-loading.png')});
 options.wait=undefined;
 const year=page.getByRole('button',{name:'5Y'});
 await year.click();
 await expect(page.getByText('NWND · Synthetic daily prices')).toBeVisible();
 release();
 await expect(year).toHaveAttribute('aria-pressed','true');
 await expect(page.getByText('Symbol only. Choose 1Y or less to pin dates.')).toBeVisible();
 expect(requests[1].searchParams.get('from')).toBe(String(Date.parse('2021-11-23T00:00:00Z')/1000));
 await expect(page.locator('.native-market-chart-status')).toHaveCount(0);
 expect(requests).toHaveLength(2);
});

test('a narrow desk in Dark keeps tools, drawing layer and long exact prices clear of each other',async({page},info)=>{
 const {requests,errors}=await history(page,{long:true});
 await page.setViewportSize({width:320,height:780});
 await page.addInitScript(()=>localStorage.setItem('ge-app-look','dark'));
 await page.goto(fixture+'?desk');
 await expect(page.locator('output')).toContainText('"range":"6M"');
 const canvas=page.locator('.native-market-chart-canvas');
 const box=(await canvas.boundingBox())!;
 await page.mouse.move(box.x+box.width*.42,box.y+box.height*.45);
 await expect(page.locator('.native-market-chart-readout')).toContainText(/O\s123\.[0-9]{10,}/);
 await page.screenshot({path:info.outputPath('desk-long-hover.png')});
 expect(await canvas.boundingBox()).toEqual(box);
 await page.getByRole('button',{name:'Draw',exact:true}).click();
 await page.getByRole('button',{name:'Level',exact:true}).click();
 expect(await page.locator('.desk-chart-surface').boundingBox()).toEqual(await canvas.boundingBox());
 const sources=page.getByRole('button',{name:'NWND chart sources and dates'});
 await sources.click();
 await expect(page.getByRole('dialog')).toContainText('Close 123.');
 await page.keyboard.press('Escape');
 await expect(sources).toBeFocused();
 await page.keyboard.press('Escape');
 await expect(page.locator('.desk-chart-surface')).toHaveCount(0);
 await page.getByRole('button',{name:/Indicators 3/}).press('Enter');
 const menu=page.getByRole('dialog',{name:'Indicators'});
 await expect(menu).toBeVisible();
 const bounds=(await menu.boundingBox())!;
 expect(bounds.x).toBeGreaterThanOrEqual(0);
 expect(bounds.x+bounds.width).toBeLessThanOrEqual(320);
 await page.screenshot({path:info.outputPath('desk-indicators.png')});
 expect(requests).toHaveLength(2);
 expect(errors).toEqual([]);
});
