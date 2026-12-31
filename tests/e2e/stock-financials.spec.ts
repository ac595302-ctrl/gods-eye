import {test,expect} from '@playwright/test';

// SYNTHETIC: the financials route is mocked (registrant "Northwind Semiconductor"); values are invented and labelled as such.
const cell=(value:number,extra:Record<string,unknown>={})=>({value,accession:'0001045810-26-0000'+String(Math.round(Math.abs(value))%90+10),form:'10-K',filed:'2026-02-25',...extra});
const periods=['2022-01-30','2023-01-29','2024-01-28','2025-01-26','2026-01-25'].map((end,index)=>({key:'p'+index,start:end,end,label:'FY Jan ’'+end.slice(2,4),basis:'year'}));
const body=(view:string,asOf:string)=>({symbol:'NWND',cik:'1045810',entityName:'NORTHWIND SEMICONDUCTOR',view,asOf,retrievedAt:'2026-11-24T03:00:00Z',source:'SEC EDGAR XBRL company facts (public domain)',periods,
 lines:[
  {id:'revenue',label:'Revenue',statement:'income',unit:'USD',cells:[26.9e9,27e9,60.9e9,130.5e9,215.9e9].map(value=>cell(value))},
  {id:'netIncome',label:'Net income',statement:'income',unit:'USD',cells:[9.75e9,4.37e9,29.8e9,72.9e9,120.1e9].map(value=>cell(value))},
  {id:'epsDiluted',label:'Diluted EPS',statement:'income',unit:'USD/shares',cells:[cell(3.85,{beforeSplit:10}),cell(0.17,{revised:{first:1.74,firstFiled:'2023-02-24'}}),cell(1.19),cell(2.94),cell(4.9)]},
  {id:'assets',label:'Total assets',statement:'balance',unit:'USD',cells:[44.2e9,41.2e9,65.7e9,111.6e9,206.8e9].map(value=>cell(value))},
  {id:'operatingCashFlow',label:'Operating cash flow',statement:'cash',unit:'USD',cells:[9.1e9,5.6e9,28.1e9,64.1e9,102.7e9].map(value=>cell(value))},
  {id:'freeCashFlow',label:'Free cash flow',statement:'cash',unit:'USD',derived:'Operating cash flow less capital expenditure (calculated here)',cells:[8.1e9,3.8e9,27e9,60.9e9,96.7e9].map(value=>cell(value,{derived:'Operating cash flow less capital expenditure'}))},
 ],memory:{sourceId:'s1',objectId:'wm-statements',newestAccession:'0001045810-26-000010'}});
test('financial statements show as-filed values with filing links, marks, statement tabs and a point-in-time date',async({page},info)=>{
 const requests:any[]=[];
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());
  if(url.pathname==='/api/market/issuer/financials'){const request=JSON.parse(route.request().postData()||'{}');requests.push(request);return route.fulfill({json:body(request.view,request.asOf||'2026-11-24')});}
  return route.fulfill({status:503,json:{error:'Isolated fixture'}});});
 await page.setViewportSize({width:1060,height:900});
 await page.goto('/tests/e2e/fixtures/financials-panel.html');
 const panel=page.getByRole('region',{name:'NWND financial statements as filed'});
 await expect(panel.getByRole('row',{name:/Revenue/})).toContainText('$215.9B'.replace('215.9B','216B'));
 await expect(panel.getByRole('link',{name:/\$216B/})).toHaveAttribute('href',/https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1045810\/\d+\//);
 await expect(panel.getByLabel('revised')).toHaveCount(1);
 await expect(panel.getByLabel('before a 10-for-1 split')).toHaveCount(1);
 await expect(panel.getByRole('button',{name:'Saved to Memory'})).toBeVisible();
 await panel.getByRole('button',{name:/^SEC XBRL · filed .*Where this number comes from/}).click();
 await expect(page.getByRole('dialog',{name:'Where this number comes from'})).toContainText('As filed: each value is dated by its filing');
 await page.mouse.click(5,5);
 await expect(page.getByRole('dialog',{name:'Where this number comes from'})).toHaveCount(0);
 await page.screenshot({path:info.outputPath('financials-income.png')});
 const [download]=await Promise.all([page.waitForEvent('download'),panel.getByRole('button',{name:'Export CSV'}).click()]);
 expect(download.suggestedFilename()).toBe('NWND-financial-statements-annual-known-2026-11-24.csv');
 const csv=await (await import('node:fs/promises')).readFile(await download.path(),'utf8');
 expect(csv.split('\r\n')[0]).toContain('accession,filed,revised_from');
 expect(csv).toContain(',3.85,10-K,');
 await panel.getByRole('button',{name:'Cash flow'}).click();
 await expect(panel.getByRole('row',{name:/Free cash flow/})).toContainText('calculated');
 await panel.getByRole('button',{name:'Quarterly'}).click();
 await expect.poll(()=>requests.at(-1)?.view).toBe('quarterly');
 await panel.getByLabel('Known on').fill('2025-03-01');
 await expect.poll(()=>requests.at(-1)?.asOf).toBe('2025-03-01');
 await expect(panel).toContainText('Point in time: only filings filed by');
 await panel.getByRole('button',{name:'Back to today'}).click();
 await expect.poll(()=>requests.at(-1)?.asOf).toBeUndefined();
 await page.screenshot({path:info.outputPath('financials-cash.png')});
 // Typing a year digit by digit makes the field report partial years (0002, 0020, 0202) before 2025, as observed in
 // the native app: only the complete date may be requested.
 const before=requests.length;
 await panel.getByLabel('Known on').evaluate(async(input:HTMLInputElement)=>{
  const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
  for(const value of ['0002-06-01','0020-06-01','0202-06-01','2025-06-01']){set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(resolve=>setTimeout(resolve,120));}
 });
 await expect.poll(()=>requests.at(-1)?.asOf).toBe('2025-06-01');
 expect(requests.slice(before).map(request=>request.asOf),'one request, for the complete date').toEqual(['2025-06-01']);
});
