import {test,expect} from '@playwright/test';

// The issuer card reads saved identifiers from Memory and asks SEC EDGAR and OpenFIGI only on the operator's action.
// SYNTHETIC: the app's own routes are mocked; no network.
test('issuer card looks up public identifiers only on request and shows the saved answer',async({page},info)=>{
 let lookups=0,saved=false;
 await page.route('**/api/**',route=>{const url=new URL(route.request().url());
  if(url.pathname==='/api/market/issuer')return route.fulfill({json:{symbol:'AAPL',instrument:{objectId:'wm-instrument',label:'AAPL'},issuer:{objectId:'wm-issuer',label:'Apple Inc',basis:'The retained equity profile associates Apple Inc with AAPL. Provider-reported, not a verified legal-entity identity.'},
   identifiers:saved?{cik:'0000320193',registrantName:'Apple Inc.',secUrl:'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0000320193',stateOfIncorporation:'CA',formerNames:[{name:'APPLE INC',from:'2007-01-10',to:'2019-08-05'},{name:'APPLE COMPUTER INC',from:'1994-01-26',to:'2007-01-04'}],figi:'BBG000B9XRY4',shareClassFigi:'BBG001S5N8V8',securityType:'Common Stock',retrievedAt:'2026-11-23T12:00:00Z'}:{}}});
  if(url.pathname==='/api/market/issuer/identifiers'){lookups++;saved=true;return route.fulfill({json:{symbol:'AAPL',saved:{issuer:true,instrument:true},notes:['ISIN and CUSIP are licensed identifiers with no free public source, so they are not shown. Ticker history is not published; the SEC record lists former registrant names.']}});}
  return route.fulfill({status:503,json:{error:'Isolated fixture'}});});
 await page.setViewportSize({width:760,height:900});
 await page.goto('/tests/e2e/fixtures/issuer-chain.html');
 const card=page.getByRole('region',{name:'AAPL issuer and reporting'});
 await expect(card.getByText('No public identifiers saved yet.',{exact:false})).toBeVisible();
 expect(lookups,'opening the card never calls the identifier sources').toBe(0);
 await page.screenshot({path:info.outputPath('issuer-before-lookup.png')});
 await card.getByRole('button',{name:'Look up public identifiers'}).click();
 const ids=card.getByRole('definition').first();
 await expect(card.getByLabel('AAPL public identifiers')).toContainText('0000320193');
 await expect(card.getByLabel('AAPL public identifiers')).toContainText('APPLE COMPUTER INC (1994–2007)');
 await expect(card.getByLabel('AAPL public identifiers')).toContainText('BBG000B9XRY4 · share class BBG001S5N8V8 · Common Stock');
 await expect(card.getByRole('link',{name:'0000320193'})).toHaveAttribute('href','https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0000320193');
 await expect(card.getByRole('button',{name:'Look up again'})).toBeVisible();
 expect(lookups).toBe(1);void ids;
 await page.screenshot({path:info.outputPath('issuer-after-lookup.png')});
});
