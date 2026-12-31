import {test,expect,type Page} from '@playwright/test';

// SYNTHETIC: the market rule routes are mocked with an in-test rule list (instrument "NWND"); no network, no server state.
type Rule={id:string;version:number;kind:string;symbol:string;enabled:boolean;origin:string;params:Record<string,unknown>;createdAt:string;activeSince:string;updatedAt:string;state:Record<string,unknown>};
const at='2026-11-24T15:00:00.000Z';
const rule=(id:string,kind:string,params:Record<string,unknown>,state:Record<string,unknown>={},symbol='NWND'):Rule=>({id,version:1,kind,symbol,enabled:true,origin:'operator',params,createdAt:at,activeSince:at,updatedAt:at,state});
async function mock(page:Page,rules:Rule[],calls:Array<{method:string;path:string;body:any}>){
 await page.route('**/api/**',async route=>{
  const request=route.request(),url=new URL(request.url()),body=request.postData()?JSON.parse(request.postData()!):undefined;
  if(!url.pathname.startsWith('/api/market/rules'))return route.fulfill({status:503,json:{error:'Isolated fixture'}});
  calls.push({method:request.method(),path:url.pathname,body});
  const id=url.pathname.split('/').pop()!;
  if(request.method()==='GET'){const symbol=url.searchParams.get('symbol');return route.fulfill({json:{rules:rules.filter(item=>!symbol||item.symbol===symbol),limit:200,forms:['10-K','10-Q','8-K','4','144','13F-HR']}});}
  if(request.method()==='POST'&&url.pathname==='/api/market/rules'){const {kind,symbol,...params}=body;const created=rule('mr_new'+rules.length,kind,params,{},symbol);rules.unshift(created);return route.fulfill({status:201,json:{rule:created}});}
  if(request.method()==='POST'&&url.pathname.endsWith('/import')){const created=rule('mr_imported','quote',{metric:'changePct',comparator:'above',value:3},{},'TSLA');created.origin='terminal';rules.unshift(created);
   return route.fulfill({json:{created:[created],skipped:['NWND on estimated institutional flow: estimated flow is not checked in the background. Recreate it as a price, day change or volume rule.']}});}
  if(request.method()==='PATCH'){const target=rules.find(item=>item.id===id)!;target.enabled=body.enabled;return route.fulfill({json:{rule:target}});}
  if(request.method()==='DELETE'){rules.splice(rules.findIndex(item=>item.id===id),1);return route.fulfill({json:{removed:true}});}
  return route.fulfill({status:404,json:{error:'unknown'}});
 });
}

test('an instrument\'s rules show what fired, and new rules are created, paused and removed on the server',async({page},info)=>{
 const rules=[
  rule('mr_price','quote',{metric:'price',comparator:'above',value:150},{met:true,episode:1,firedAt:'2026-11-24T19:31:05.000Z',fired:{value:152.4,at:'2026-11-24T19:31:00.000Z',quality:'live',source:'Nasdaq Last Sale (real-time)'},checkedAt:'2026-11-24T19:40:00.000Z'}),
  rule('mr_filing','filing',{forms:['8-K']},{matches:0,checkedAt:'2026-11-24T19:30:00.000Z'}),
  rule('mr_news','news',{keywords:['buyback']},{error:'No issuer record for NWND yet. Open the company profile once so Memory records its issuer.',checkedAt:'2026-11-24T19:30:00.000Z'}),
 ],calls:Array<{method:string;path:string;body:any}>=[];
 await mock(page,rules,calls);
 await page.setViewportSize({width:900,height:1000});
 await page.goto('/tests/e2e/fixtures/market-rules.html');
 const panel=page.getByRole('region',{name:'Alerts for NWND'});
 const fired=panel.getByRole('listitem').filter({hasText:'Price at or above 150.00'});
 await expect(fired).toContainText('Fired Nov 24, 2:31 PM ET');
 await expect(fired).toContainText('152.40 · Nasdaq Last Sale (real-time)');
 await expect(panel.getByRole('listitem').filter({hasText:'Files Form 8-K'})).toContainText('Watching');
 await expect(panel.getByRole('listitem').filter({hasText:'Memory news about “buyback”'})).toContainText('Check failed');
 await page.screenshot({path:info.outputPath('rules-scoped.png')});

 await panel.getByRole('button',{name:'New alert'}).click();
 const form=panel.getByRole('form',{name:'New alert'});
 await expect(form.getByLabel('Price')).toHaveValue('160.02');
 await form.getByLabel('When it is').selectOption('below');
 await expect(form.getByLabel('Price')).toHaveValue('144.78');
 await form.getByLabel('Price').click();
 await page.screenshot({path:info.outputPath('rules-form-focused.png')});
 await form.getByRole('button',{name:'Save alert'}).click();
 expect(calls.find(call=>call.method==='POST')?.body).toEqual({kind:'quote',symbol:'NWND',metric:'price',comparator:'below',value:144.78});
 const added=panel.getByRole('listitem').filter({hasText:'Price at or below 144.78'});
 await expect(added).toContainText('Waiting for the first check');

 await panel.getByRole('button',{name:'Pause NWND: Price at or below 144.78'}).click();
 await expect(added).toContainText('Paused');
 await panel.getByRole('button',{name:'Remove NWND: Price at or below 144.78'}).click();
 await expect(added).toHaveCount(0);

 await panel.getByRole('button',{name:'New alert'}).click();
 await form.getByRole('button',{name:'Filing'}).click();
 await form.getByRole('button',{name:'10-Q'}).click();
 await expect(form).toContainText('Current report · Quarterly report');
 await page.screenshot({path:info.outputPath('rules-filing-form.png')});
 await form.getByRole('button',{name:'Save alert'}).click();
 expect(calls.filter(call=>call.method==='POST').at(-1)?.body).toEqual({kind:'filing',symbol:'NWND',forms:['8-K','10-Q']});
 await expect(panel.getByRole('listitem').filter({hasText:'Files Form 8-K or 10-Q'})).toBeVisible();
 expect(calls.filter(call=>call.method==='PATCH')[0].body).toEqual({enabled:false});
});

test('the Terminal moves browser-saved alerts to the server once and says which could not move',async({page},info)=>{
 const calls:Array<{method:string;path:string;body:any}>=[];
 await page.addInitScript(()=>{if(!sessionStorage.getItem('seeded')){localStorage.setItem('alco_terminal_alerts',JSON.stringify([{id:'a',symbol:'TSLA',metric:'move',comparator:'above',threshold:3,enabled:true},{id:'b',symbol:'NWND',metric:'instNet',comparator:'above',threshold:1000000,enabled:true}]));sessionStorage.setItem('seeded','1');}});
 await mock(page,[],calls);
 await page.setViewportSize({width:900,height:800});
 await page.goto('/tests/e2e/fixtures/market-rules.html?scope=all');
 const panel=page.getByRole('region',{name:'Alerts',exact:true});
 await expect(panel.getByRole('status')).toContainText('One alert could not move');
 await expect(panel.getByRole('listitem').filter({hasText:'TSLA'})).toContainText('Day change at or above +3.00%');
 expect(calls.find(call=>call.path==='/api/market/rules/import')?.body.rules).toHaveLength(2);
 expect(await page.evaluate(()=>localStorage.getItem('alco_terminal_alerts'))).toBeNull();
 await page.screenshot({path:info.outputPath('rules-terminal-import.png')});
 await panel.getByRole('button',{name:'Got it'}).click();
 await expect(panel.getByText('One alert could not move')).toHaveCount(0);
 // The server keeps the moved rule; the browser copy is gone, so a reload imports nothing again.
 await page.reload();
 await expect(panel.getByRole('listitem')).toHaveCount(1);
 expect(calls.filter(call=>call.path==='/api/market/rules/import')).toHaveLength(1);
});
