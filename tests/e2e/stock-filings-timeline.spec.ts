import {test,expect} from '@playwright/test';

// SYNTHETIC: the app's filings route is mocked (registrant "Northwind Semiconductor"); no network.
const filing=(accession:string,form:string,formLabel:string,filedDate:string,extra:Record<string,unknown>={})=>({accession,form,formLabel,filedDate,acceptedAt:filedDate+'T21:00:00.000Z',items:[],url:`https://www.sec.gov/Archives/edgar/data/1045810/${accession.replace(/-/g,'')}/doc.htm`,objectId:'wm-'+accession,eventIds:[],...extra});
test('filings section lists SEC filings and reported events, filters them and links to the filing',async({page},info)=>{
 let calls=0;
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());
  if(url.pathname==='/api/market/issuer/filings'){calls++;expect(route.request().method()).toBe('POST');return route.fulfill({json:{symbol:'NWND',cik:'0001045810',registrantName:'NORTHWIND SEMICONDUCTOR',issuerObjectId:'wm-issuer',retrievedAt:'2026-11-24T01:00:00Z',source:'SEC EDGAR submissions (public domain)',filings:[
   filing('0001696841-26-000016','4','Insider transaction','2026-11-23',{reportDate:'2026-11-19'}),
   filing('0001045810-26-000090','8-K','Current report','2026-11-23',{reportDate:'2026-11-22',items:[{code:'5.02',label:'Director or officer change'}],eventIds:['wm-event-1']}),
   filing('0001045810-26-000088','8-K','Current report','2026-11-17',{reportDate:'2026-11-17',items:[{code:'2.02',label:'Results of operations (earnings release)'},{code:'7.01',label:'Regulation FD disclosure'}],eventIds:['wm-event-2']}),
   filing('0001045810-26-000070','10-Q','Quarterly report','2026-08-27',{reportDate:'2026-07-27'}),
  ]}});}
  return route.fulfill({status:503,json:{error:'Isolated fixture'}});});
 await page.setViewportSize({width:980,height:900});
 await page.goto('/tests/e2e/fixtures/filings-timeline.html');
 const section=page.getByRole('region',{name:'NWND SEC filings and events'});
 await expect(section.getByText('Results of operations (earnings release)')).toBeVisible();
 await expect(section.getByRole('listitem').filter({hasText:'Quarterly report'})).toContainText('Period ending');
 await expect(section.getByRole('listitem').filter({hasText:'Insider transaction'})).toContainText('Transaction on');
 await expect(section.getByRole('listitem').filter({hasText:'Director or officer change'}).first()).toContainText('Event on');
 await expect(section.getByRole('link',{name:/Open the 10-Q filed/})).toHaveAttribute('href','https://www.sec.gov/Archives/edgar/data/1045810/000104581026000070/doc.htm');
 await expect(section).toContainText('NORTHWIND SEMICONDUCTOR (CIK 0001045810)');
 await page.screenshot({path:info.outputPath('filings-all.png')});
 await section.getByRole('button',{name:'Events'}).click();
 await expect(section.locator('ol > li')).toHaveCount(2);
 await section.getByRole('button',{name:'Insiders'}).click();
 await expect(section.locator('ol > li')).toHaveCount(1);
 await section.getByRole('button',{name:'Reports'}).click();
 await expect(section.locator('ol > li')).toHaveCount(1);
 expect(calls,'one retention request per symbol').toBe(1);
});
test('filings section explains a missing issuer instead of an empty list',async({page})=>{
 await page.route('**/api/**',route=>new URL(route.request().url()).pathname==='/api/market/issuer/filings'?route.fulfill({status:409,json:{error:'No issuer record for NWND yet. Open the company profile once so Memory records its issuer.'}}):route.fulfill({status:503,json:{}}));
 await page.goto('/tests/e2e/fixtures/filings-timeline.html');
 await expect(page.getByText('No issuer record for NWND yet.',{exact:false})).toBeVisible();
});
test('a long filing history shows eight rows first and the rest on request',async({page})=>{
 const many=Array.from({length:12},(_,index)=>filing(`0001696841-26-0000${10+index}`,'4','Insider transaction',`2026-11-${String(23-index).padStart(2,'0')}`,{reportDate:`2026-11-${String(20-index).padStart(2,'0')}`}));
 await page.route('**/api/**',route=>new URL(route.request().url()).pathname==='/api/market/issuer/filings'?route.fulfill({json:{symbol:'NWND',cik:'0001045810',registrantName:'NORTHWIND SEMICONDUCTOR',issuerObjectId:'wm-issuer',retrievedAt:'2026-11-24T01:00:00Z',source:'SEC EDGAR submissions (public domain)',filings:many}}):route.fulfill({status:503,json:{}}));
 await page.goto('/tests/e2e/fixtures/filings-timeline.html');
 const section=page.getByRole('region',{name:'NWND SEC filings and events'});
 await expect(section.locator('ol > li')).toHaveCount(8);
 await section.getByRole('button',{name:'Show 4 more'}).click();
 await expect(section.locator('ol > li')).toHaveCount(12);
 await section.getByRole('button',{name:'Show fewer'}).click();
 await expect(section.locator('ol > li')).toHaveCount(8);
 await expect(section.getByRole('button',{name:/^Handoff \(\d+\)$/})).toBeVisible();
});
