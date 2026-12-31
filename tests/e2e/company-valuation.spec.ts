import {test,expect,type Page} from '@playwright/test';

const years=(start:number)=>[0,1,2,3].map(index=>({fiscalYearEnd:`${2022+index}-09-30`,revenue:start*Math.pow(1.08,index),costOfRevenue:start*.5,operatingExpense:start*.15,tax:start*.05,pretaxIncome:start*.3,capex:-start*.03,freeCashFlow:start*.22*Math.pow(1.08,index),interestExpense:start*.01}));
const inputs:Record<string,unknown>={
 TSLA:{symbol:'TSLA',instrumentType:'EQUITY',currency:'USD',financialCurrency:'USD',exchange:'NasdaqGS',price:123.45,shares:1e9,beta:1.1,marketCap:123.45e9,totalDebt:10e9,cash:15e9,riskFreePct:4.2,statements:years(40e9),source:'Synthetic statements',retrievedAt:new Date().toISOString()},
 SPY:{symbol:'SPY',instrumentType:'ETF',currency:'USD',statements:[],source:'Synthetic statements',retrievedAt:new Date().toISOString()},
};
const ANALYSIS=(symbol:string)=>({symbol,sourceQuality:'observed',diagnostics:{modelVersion:'fixture',modulesLoaded:['a'],},analystRatings:{consensusKey:'buy',totalAnalysts:43,recommendationMean:2.23,buckets:[{key:'strongBuy',label:'Strong Buy',count:6,percent:14},{key:'buy',label:'Buy',count:18,percent:41.9},{key:'hold',label:'Hold',count:13,percent:30.2},{key:'underperform',label:'Underperform',count:0,percent:0},{key:'sell',label:'Sell',count:6,percent:14}]},priceTargets:{currentPrice:123.45,high:170,mean:140,median:138,low:95,meanUpsidePct:13.4},institutionalHoldings:{rows:[],topHolders:[],sourceQuality:'observed'},fundamentals:[],analystActions:[]});
async function fixture(page:Page,symbol:string){
 let reads=0;
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url()),asked=url.searchParams.get('symbol')||'';
  if(!url.pathname.startsWith('/api/')||url.pathname.includes('/world-memory/'))return route.fallback();
  if(url.pathname==='/api/alco/valuation-inputs'){reads+=1;return route.fulfill({json:inputs[asked]});}
  if(url.pathname==='/api/alco/market/analysis'||url.pathname==='/api/analysis')return route.fulfill({json:ANALYSIS(asked)});
  if(['/api/alco/market/flow','/api/alco/market/alt-data','/api/flow','/api/alt-data'].some(path=>url.pathname.startsWith(path)))return route.fulfill({status:503,json:{error:'No secondary data in this fixture'}});
  if(url.pathname==='/api/profile')return route.fulfill({json:{ticker:asked,name:asked,exchange:'NASDAQ',currency:'USD',finnhubIndustry:'Synthetic',instrumentType:inputs[asked]&&(inputs[asked] as any).instrumentType}});
  if(url.pathname==='/api/alco/market/quote')return route.fulfill({json:{symbol:asked,name:asked,c:123.45,dp:.98,d:1.2,h:126,l:120,o:121,pc:122.25,v:123456,sourceQuality:'delayed',receivedAt:Date.now()}});
  return route.fulfill({json:{items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[]}});
 });
 await page.goto(`/dashboard/alco?view=asset&symbol=${symbol}`);
 return {reads:()=>reads};
}
test('a beginner reads one value, sees its futures, and changes a setting in plain words',async({page},info)=>{
 await page.setViewportSize({width:1500,height:1300});
 await fixture(page,'TSLA');
 const panel=page.getByTestId('company-valuation');
 await panel.scrollIntoViewIfNeeded();
 await expect(panel.getByTestId('valuation-value')).toHaveText(/^\$\d/,{timeout:15000});
 await expect(panel.getByRole('img',{name:/simulated futures/})).toBeVisible();
 await expect(panel.getByRole('img',{name:/Value per share/})).toBeVisible();
 await expect(panel.getByText(/Today \$123\.45/).first()).toBeVisible();
 await expect(panel.getByTestId('valuation-believe')).toContainText("For today's price to make sense");
 await panel.scrollIntoViewIfNeeded();await page.waitForTimeout(1600);
 await page.screenshot({path:info.outputPath('synthetic-company-valuation.png')});
 const before=await panel.getByTestId('valuation-value').innerText();
 const analysis=page.locator('.stock-analysis');
 await analysis.scrollIntoViewIfNeeded();
 await expect(analysis.getByRole('img',{name:/43 analysts: 6 Strong Buy, 18 Buy, 13 Hold/})).toBeVisible();
 await expect(analysis.locator('.ge-units-grid i')).toHaveCount(43);
 await expect(analysis).toContainText('13.4% above today');
 await expect(analysis).not.toContainText('ALCO-ANALYSIS');
 await page.waitForTimeout(300);await page.screenshot({path:info.outputPath('synthetic-analysts.png')});
 await panel.scrollIntoViewIfNeeded();
 await panel.getByLabel('Tell it what to change').fill('margins fall 5 points');
 await panel.getByRole('button',{name:'Change',exact:true}).click();
 await expect(panel.getByRole('status')).toContainText('Cash margin');
 await expect.poll(()=>panel.getByTestId('valuation-value').innerText()).not.toBe(before);
 await expect(panel.getByRole('button',{name:/^Back to/})).toHaveCount(1);
 await panel.getByRole('button',{name:/^Back to/}).click();
 await expect.poll(()=>panel.getByTestId('valuation-value').innerText()).toBe(before);
 await panel.getByLabel('Tell it what to change').fill('is the CEO any good?');
 await panel.getByRole('button',{name:'Change',exact:true}).click();
 await expect(panel.getByRole('status')).toContainText('I can change growth');
 const committed=page.waitForResponse(response=>response.url().includes('/world-memory/ingest-v2')&&response.request().method()==='POST');
 await panel.getByRole('button',{name:'Keep this valuation',exact:true}).click();
 const receipt=await committed;
 expect(receipt.status()).toBe(201);
 // Not just a local save: the canonical catalog now holds it under a readable name.
 const catalog=await page.request.get(receipt.url().replace(/ingest-v2.*$/,'objects?query=valuation&collection=sources&limit=10&includeTotal=0&policyProfile=operator-catalog'));
 const labels=((await catalog.json()).objects as {displayLabel:string}[]).map(object=>object.displayLabel);
 expect(labels.some(label=>/ valuation$/.test(label))).toBe(true);
 await expect(panel).toContainText('Kept as a new result in Unified Memory.',{timeout:15000});
 // Trading multiples name their parts; missing statement lines are unavailable, never estimated.
 const multiples=panel.locator('.stock-valuation-multiples');
 await expect(multiples.locator('div').filter({hasText:'Enterprise value to revenue'})).toContainText('2.4×');
 await expect(multiples).toContainText('Market value + debt − cash ÷ Revenue');
 await expect(multiples).toContainText('The provider did not report diluted earnings per share.');
 await multiples.scrollIntoViewIfNeeded();await page.waitForTimeout(300);await page.screenshot({path:info.outputPath('synthetic-trading-multiples.png')});
 // A changed setting is kept as a new result and compared with the last one, not written over it.
 await panel.getByLabel('Tell it what to change').fill('margins fall 5 points');
 await panel.getByRole('button',{name:'Change',exact:true}).click();
 const second=page.waitForResponse(response=>response.url().includes('/world-memory/ingest-v2')&&response.request().method()==='POST');
 await panel.getByRole('button',{name:'Keep this valuation',exact:true}).click();
 expect((await second).status()).toBe(201);
 await expect(panel).toContainText('Since the last kept result: cash margin',{timeout:15000});
 // Scenarios beyond the last one: a third, unkept change sits beside both kept results, differences marked.
 await panel.getByLabel('Tell it what to change').fill('discount rate 11%');
 await panel.getByRole('button',{name:'Change',exact:true}).click();
 const compare=panel.locator('details.stock-valuation-compare');await compare.locator('summary').click();
 await expect(compare.locator('summary')).toHaveText(/Compare scenarios \(2 kept for /);
 const picks=compare.getByRole('group',{name:'Kept results to compare'}).getByRole('checkbox');await expect(picks).toHaveCount(2);
 if(!(await picks.nth(1).isChecked()))await picks.nth(1).check();
 const table=compare.locator('table');await expect(table.locator('thead th')).toHaveCount(4);
 await expect(table.locator('thead th').nth(1)).toHaveText('Current (not kept)');
 await expect(table.locator('tr').filter({hasText:'Discount rate'}).locator('td[data-differs]')).toHaveCount(2);
 await expect(table.locator('tr').filter({hasText:'Cash margin'}).locator('td[data-differs]')).toHaveCount(1);
 await expect(compare).toContainText('differences in value come from the settings alone');
 await compare.scrollIntoViewIfNeeded();await page.waitForTimeout(300);await page.screenshot({path:info.outputPath('synthetic-valuation-scenarios.png')});
 // Each changed setting has its own way back; reset them all to the starting settings.
 while(await panel.getByRole('button',{name:/^Back to/}).count())await panel.getByRole('button',{name:/^Back to/}).first().click();
 await panel.getByText('See every future as a node',{exact:true}).click();
 const engine=panel.getByTestId('node-engine');
 await expect(engine.locator('canvas')).toBeVisible({timeout:15000});
 await expect(engine).toHaveAttribute('data-formation','value');
 await engine.scrollIntoViewIfNeeded();await page.waitForTimeout(400);
 await page.screenshot({path:info.outputPath('synthetic-node-engine-value.png')});
 await engine.getByRole('button',{name:'By settings',exact:true}).click();
 await expect(engine).toHaveAttribute('data-formation','settings');
 await expect(engine).toContainText('Across: revenue growth');
 await page.waitForTimeout(1400);
 const box=(await engine.locator('canvas').boundingBox())!;
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+70,box.y+box.height/2+24,{steps:6});await page.mouse.up();
 await page.waitForTimeout(120);
 await page.screenshot({path:info.outputPath('synthetic-node-engine-settings.png')});
 await engine.getByRole('button',{name:'By value',exact:true}).click();
 await page.waitForTimeout(1300);
 // Find a dot by clicking across the base of the stack, where every column has one.
 for(const row of [.78,.65,.55,.45,.35,.25])for(let step=2;step<10;step+=1){if(await engine.getByTestId('node-picked').count())break;await page.mouse.click(box.x+box.width*step/12,box.y+box.height*row);}
 await expect(engine.getByTestId('node-picked')).toContainText('Worth per share');
 await expect(engine.getByTestId('node-picked')).toContainText('Discount rate');
 await page.setViewportSize({width:820,height:1100});
 await expect.poll(()=>panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
 await page.screenshot({path:info.outputPath('synthetic-company-valuation-narrow.png')});
});
test('a fund is told why a company model does not apply',async({page})=>{
 await fixture(page,'SPY');
 const panel=page.getByTestId('company-valuation');
 await panel.scrollIntoViewIfNeeded();
 await expect(panel).toContainText('fund or other instrument',{timeout:15000});
 await expect(panel.getByTestId('valuation-value')).toHaveCount(0);
});
