import fs from 'node:fs';
import {test,expect} from '@playwright/test';

// SYNTHETIC: the curve route is mocked with invented yields; no network.
const points=(values:number[])=>['1M','3M','6M','1Y','2Y','5Y','10Y','30Y'].map((tenor,index)=>({tenor,years:[1/12,.25,.5,1,2,5,10,30][index],value:values[index]}));
test('the Treasury curve shows dated latest, month and year curves with spreads, and an inverted spread is labelled',async({page},info)=>{
 let calls=0;
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());if(url.pathname!=='/api/alt/yield-curve')return route.fulfill({status:503,json:{}});calls++;
  return route.fulfill({json:{curves:[{label:'Latest',date:'2026-11-20',points:points([3.98,3.96,3.88,3.74,3.52,3.64,4.04,4.60])},{label:'One month earlier',date:'2026-10-20',points:points([4.10,4.05,3.95,3.80,3.60,3.70,4.05,4.60])},{label:'One year earlier',date:'2025-11-20',points:points([4.40,4.35,4.20,4.00,3.80,3.90,4.20,4.70])}],
   spreads:[{id:'10y2y',label:'10Y − 2Y',value:0.52,inverted:false},{id:'10y3m',label:'10Y − 3M',value:-0.12,inverted:true}],source:'Federal Reserve H.15 via FRED',sourceUrl:'https://fred.stlouisfed.org/series/DGS10',note:'Synthetic fixture values.',retrievedAt:'2026-11-24T04:00:00Z'}});});
 await page.setViewportSize({width:980,height:700});
 await page.goto('/tests/e2e/fixtures/yield-curve.html');
 const panel=page.getByRole('region',{name:'Treasury yield curve'});
 await expect(panel.getByRole('img')).toHaveAttribute('aria-label',/latest \(2026-11-20\), one month earlier \(2026-10-20\), one year earlier \(2025-11-20\)/);
 await expect(panel.getByRole('list',{name:'Curve spreads'})).toContainText('10Y − 2Y+0.52 pp');
 await expect(panel.getByRole('listitem').filter({hasText:'10Y − 3M'})).toContainText('inverted');
 await expect(panel.locator('.stock-curve-point')).toHaveCount(8);
 await page.screenshot({path:info.outputPath('yield-curve.png')});
 // The source chip opens the five provenance fields on the page layer; Escape closes it and returns focus.
 const chip=panel.getByRole('button',{name:/Treasury H\.15 · .*Where this number comes from/});
 await chip.click();
 const card=page.getByRole('dialog',{name:'Where this number comes from'});
 for(const field of ['Source','Licence','Delay','Event time','Known time'])await expect(card.getByText(field,{exact:true})).toBeVisible();
 await expect(card).toContainText('Public domain (US government work)');
 await expect(card).toContainText('Fri, Nov 20, 2026');
 await page.screenshot({path:info.outputPath('yield-curve-provenance.png')});
 await page.keyboard.press('Escape');
 await expect(card).toHaveCount(0);
 await expect(chip).toBeFocused();
 await panel.getByRole('button',{name:'Check source'}).click();
 await expect.poll(()=>calls).toBe(2);
 // CSV with the five provenance fields on every row (§4 #18): 3 curves × 8 maturities.
 const [download]=await Promise.all([page.waitForEvent('download'),panel.getByRole('button',{name:'CSV'}).click()]);
 expect(download.suggestedFilename()).toBe('treasury-yield-curve-2026-11-20.csv');
 const csv=fs.readFileSync(await download.path(),'utf8').split('\r\n');
 expect(csv[0]).toBe('curve,observation_date,maturity,maturity_years,yield_percent,source,licence,delay,event_time,known_time');
 expect(csv.filter(Boolean)).toHaveLength(25);
 expect(csv[7]).toMatch(/^Latest,2026-11-20,10Y,10,4\.04,Federal Reserve H\.15 via FRED,Public domain \(US government work\),"Published once a business day, for the previous day",2026-11-20,/);
});

test('the FX cross matrix shows ECB reference rates as units per one row currency with the daily change',async({page},info)=>{
 // SYNTHETIC: invented reference rates for two published days.
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());
  if(url.pathname==='/api/alt/fx-reference')return route.fulfill({json:{date:'2026-11-24',previousDate:'2026-11-23',currencies:['USD','EUR','GBP','JPY','CHF'],perUsd:{USD:1,EUR:0.92,GBP:0.76,JPY:159,CHF:0.8},previousPerUsd:{USD:1,EUR:0.91,GBP:0.8,JPY:155,CHF:0.80000004},
   source:'European Central Bank reference rates via Frankfurter',licence:'ECB public reference rates',note:'Reference rates published once each business day, about 16:00 CET; not tradable quotes.',retrievedAt:'2026-11-24T16:30:00Z'}});
  return route.fulfill({status:503,json:{}});});
 await page.setViewportSize({width:980,height:900});
 await page.goto('/tests/e2e/fixtures/yield-curve.html?fx=1');
 const panel=page.getByRole('region',{name:'Currency reference rates'});
 await expect(panel).toContainText(/ECB reference rates, (Nov 24, 2026|24 Nov 2026)/);
 const gbp=panel.getByRole('row',{name:/1 GBP/});
 // 0.92 / 0.76 = 1.2105 EUR per GBP; change (0.92/0.76)/(0.91/0.80) − 1 = +6.42%.
 await expect(gbp).toContainText('1.2105');
 await expect(gbp).toContainText('+6.42%');
 await expect(panel.getByRole('row',{name:/1 USD/})).toContainText('159.00');
 await expect(panel).toContainText('not tradable quotes');
 const [rates]=await Promise.all([page.waitForEvent('download'),panel.getByRole('button',{name:'Save these reference rates as CSV'}).click()]);
 expect(rates.suggestedFilename()).toBe('ecb-reference-rates-2026-11-24.csv');
 const rateRows=fs.readFileSync(await rates.path(),'utf8').split('\r\n').filter(Boolean);
 expect(rateRows).toHaveLength(9);
 expect(rateRows[1]).toMatch(/^2026-11-24,EUR,0\.92,European Central Bank reference rates via Frankfurter,ECB public reference rates,"Published once each business day, about 16:00 CET",2026-11-24,/);
 // CHF moved by about −0.000005%: it reads as unchanged, never as a signed, coloured zero.
 await expect(panel.getByRole('row',{name:/1 USD/})).toContainText('0.8000');
 await expect(panel).not.toContainText('-0.00%');
 await expect(panel).not.toContainText('+0.00%');
 await page.screenshot({path:info.outputPath('fx-matrix.png')});
});

test('the economic calendar lists BLS releases with actual, prior and the revision, and no consensus',async({page},info)=>{
 // SYNTHETIC: an invented schedule and figures in the route's shape.
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());
  if(url.pathname==='/api/alt/economic-calendar')return route.fulfill({json:{releases:[
   {name:'Producer Price Index',at:'2026-11-13T13:30:00.000Z',day:'2026-11-13',status:'released',figures:[{series:'PPIFIS',label:'PPI, final demand',unit:'percent, month over month',display:'pctChange',period:'2026-10-01',actual:0.35,prior:1.41,priorFirst:1.34}]},
   {name:'Employment Situation',at:'2026-11-20T13:30:00.000Z',day:'2026-11-20',status:'released',figures:[{series:'PAYEMS',label:'Nonfarm payrolls',unit:'thousand jobs',display:'change',period:'2026-10-01',actual:64,prior:60,priorFirst:29},{series:'UNRATE',label:'Unemployment rate',unit:'percent',display:'level',period:'2026-10-01',actual:4.4,prior:4.4}]},
   {name:'Job Openings and Labor Turnover Survey',at:'2026-12-01T15:00:00.000Z',day:'2026-12-01',status:'upcoming',figures:[]}],
   source:'BLS release schedule; figures from ALFRED (Federal Reserve Bank of St. Louis)',licence:'public-domain',note:'Actual and prior as published that day, and the prior month as first published. Consensus forecasts are paid data and are not shown.',retrievedAt:'2026-11-24T17:00:00Z'}});
  return route.fulfill({status:503,json:{}});});
 await page.setViewportSize({width:980,height:1100});
 await page.goto('/tests/e2e/fixtures/yield-curve.html?econ=1');
 const panel=page.getByRole('region',{name:'Economic calendar'});
 const jobs=panel.getByRole('listitem').filter({hasText:'Employment Situation'});
 await expect(jobs).toContainText('Fri, Nov 20, 8:30 AM ET');
 await expect(jobs).toContainText('Nonfarm payrolls, Oct 2026+64Kprior +60K, first published +29K');
 await expect(jobs).toContainText('Unemployment rate, Oct 2026');
 await expect(jobs).not.toContainText('first published 4.4%');
 await expect(panel.getByRole('listitem').filter({hasText:'Producer Price Index'})).toContainText('+0.3%');
 await expect(panel.getByRole('listitem').filter({hasText:'Job Openings'})).toContainText('Scheduled');
 await expect(panel).toContainText('Consensus forecasts are paid data and are not shown.');
 const order=await panel.locator('li strong').allTextContents();
 expect(order).toEqual(['Employment Situation','Producer Price Index','Job Openings and Labor Turnover Survey']);
 await panel.scrollIntoViewIfNeeded();
 await panel.screenshot({path:info.outputPath('economic-calendar.png')});
});
