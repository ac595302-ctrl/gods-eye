import assert from 'node:assert/strict';
import {compareValuations,scenarioComparison,tradingMultiples,valuationInstrument,valuationResultId,buildDiscountRate,defaultAssumptions,latestCashBridge,readValuationRequest,simulateValuation,valuationFit,valueCompany,whatPriceRequires,type ValuationAssumptions,type ValuationFacts} from '../src/features/stock-desk/shared/valuationModel';

const near=(actual:number|undefined,expected:number,tolerance=1e-6,message='')=>assert.ok(actual!==undefined&&Math.abs(actual-expected)<=tolerance,`${message} ${actual} vs ${expected}`);
const facts:ValuationFacts={symbol:'TEST',instrumentType:'EQUITY',currency:'USD',financialCurrency:'USD',price:50,shares:100,beta:1.2,marketCap:7000,totalDebt:3000,cash:1000,riskFreePct:4,source:'fixture',retrievedAt:'2026-10-31T00:00:00Z',statements:[
 {fiscalYearEnd:'2023-12-31',revenue:1000,freeCashFlow:100,capex:-50},
 {fiscalYearEnd:'2024-12-31',revenue:1100,freeCashFlow:130,capex:-50},
 {fiscalYearEnd:'2025-12-31',revenue:1210,costOfRevenue:600,operatingExpense:300,tax:50,pretaxIncome:250,capex:-60,freeCashFlow:145,interestExpense:150},
]};

// Worked by hand: 1000 revenue, flat growth at 2%, 10% margin, 10% discount, 2% long run, two years.
const flat:ValuationFacts={...facts,totalDebt:0,cash:0,shares:10,statements:[{fiscalYearEnd:'2024',revenue:900,freeCashFlow:90,capex:-1},{fiscalYearEnd:'2025',revenue:1000,freeCashFlow:100,capex:-1}]};
const hand:ValuationAssumptions={growthPct:2,fcfMarginPct:10,discountPct:10,terminalGrowthPct:2,years:2,uncertainty:1};
const result=valueCompany(flat,hand)!;
near(result.years[0].revenue,1020);near(result.years[1].revenue,1040.4);
near(result.years[0].presentValue,102/1.1);near(result.years[1].presentValue,104.04/1.21);
const terminal=104.04*1.02/.08;
near(result.terminalValue,terminal);near(result.presentTerminal,terminal/1.21);
near(result.enterpriseValue,102/1.1+104.04/1.21+terminal/1.21);
near(result.perShare,result.enterpriseValue/10);

// Debt comes off and cash goes on: net -2000 across 100 shares.
const levered=valueCompany(facts,{...hand})!;
near(levered.equityValue,levered.enterpriseValue-2000);

// Growth fades toward the long-run rate rather than holding.
const fade=valueCompany(flat,{...hand,growthPct:10,years:5})!;
near(fade.years[0].revenue,1100);
assert.ok(fade.years[4].revenue/fade.years[3].revenue<fade.years[1].revenue/fade.years[0].revenue,'growth slows');

// A long-run rate at the discount rate would make the value endless, so there is no answer.
assert.equal(valueCompany(flat,{...hand,terminalGrowthPct:9.8}),null);

// The rate is built from its parts: Re=4+1.2*5=10, Rd=150/3000=5, tax 50/250=20, weights 70/30.
const rate=buildDiscountRate(facts);
near(rate.costOfEquityPct,10);near(rate.costOfDebtPct,5);assert.equal(rate.costOfDebtReported,true);near(rate.taxPct,20);near(rate.equityWeight,.7);near(rate.waccPct,.7*10+.3*5*.8);
assert.equal(buildDiscountRate({...facts,statements:facts.statements.slice(0,2)}).costOfDebtReported,false,'no reported interest is not treated as reported');

// Starting settings come from the statements: 10% a year, and the three-year average margin.
const start=defaultAssumptions(facts);
near(start.growthPct,10,.05);near(start.fcfMarginPct,(10+130/11+145/12.1)/3,.06);near(start.discountPct,8.2,.05);
assert.ok(start.terminalGrowthPct<=2.5);
assert.ok(defaultAssumptions({...facts,riskFreePct:1}).terminalGrowthPct<=1,'long-run growth stays under the risk-free rate');

// Only used where it means something.
assert.equal(valuationFit(facts).fits,true);
for(const [changed,pattern] of [
 [{instrumentType:'ETF'},/fund or other/],
 [{statements:facts.statements.slice(0,1)},/two years/],
 [{statements:facts.statements.map(({capex,costOfRevenue,...year})=>year)},/banks and insurers/],
 [{shares:0},/share count/],
 [{financialCurrency:'TWD'},/No conversion/],
] as const){
 const fit=valuationFit({...facts,...changed} as ValuationFacts);
 assert.equal(fit.fits,false);assert.match((fit as {reason:string}).reason,pattern);
}

// Repeatable, ordered, and bounded.
const assumptions=defaultAssumptions(facts);
const one=simulateValuation(facts,assumptions)!,two=simulateValuation(facts,assumptions)!;
assert.equal(one.median,two.median,'one set of settings draws the same futures');
assert.ok(one.p5<one.median&&one.median<one.p95);
assert.equal(one.runs,1600);assert.ok(one.paths.length<=240&&one.paths.length>100);
assert.equal(one.paths[0].freeCashFlow.length,assumptions.years+1);
assert.equal(one.histogram.reduce((sum,bin)=>sum+bin.count,0),1600,'every run lands in a bin');
assert.ok(one.bands.p5[3]<one.bands.median[3]&&one.bands.median[3]<one.bands.p95[3]);
const chance=one.chanceAbovePrice!;assert.ok(chance>=0&&chance<=1);
assert.equal(simulateValuation({...facts,price:undefined},assumptions)!.chanceAbovePrice,null,'no price, no chance figure');
const wider=simulateValuation(facts,{...assumptions,uncertainty:2})!,narrower=simulateValuation(facts,{...assumptions,uncertainty:.5})!;
assert.ok(wider.p95-wider.p5>narrower.p95-narrower.p5,'more uncertainty widens the range');

// What today's price requires: the solved setting really does give that price.
const required=whatPriceRequires(facts,assumptions);
near(valueCompany(facts,{...assumptions,growthPct:required.growthPct!})!.perShare,50,.6,'growth that gives today\'s price');
near(valueCompany(facts,{...assumptions,discountPct:required.discountPct!})!.perShare,50,1.5,'discount rate that gives today\'s price');
assert.deepEqual(whatPriceRequires({...facts,price:undefined},assumptions),{growthPct:null,discountPct:null});
assert.equal(whatPriceRequires({...facts,price:1e9},assumptions).growthPct,null,'no setting in range reaches it, so none is claimed');

// The bridge adds up to the reported figure, naming what it can't attribute.
const bridge=latestCashBridge(facts)!;
assert.deepEqual(bridge.steps.map(step=>step.label),['Revenue','Cost of sales','Running costs','Tax','Investment','Other items','Free cash flow']);
near(bridge.steps.slice(0,-1).reduce((sum,step)=>sum+step.value,0),145);
assert.equal(bridge.steps.at(-1)!.value,145);

// Plain requests change named settings. Anything else is not guessed at.
const base:ValuationAssumptions={growthPct:10,fcfMarginPct:12,discountPct:8,terminalGrowthPct:2.5,years:5,uncertainty:1};
const asked=(text:string)=>Object.fromEntries(readValuationRequest(text,base).changes.map(change=>[change.key,change.to]));
assert.deepEqual(asked('what if growth is 5%'),{growthPct:5});
assert.deepEqual(asked('revenue grows 3%'),{growthPct:3});
assert.deepEqual(asked('sales fall 4%'),{growthPct:-4});
assert.deepEqual(asked('growth drops 2 points'),{growthPct:8});
assert.deepEqual(asked('margins fall 3 points'),{fcfMarginPct:9});
assert.deepEqual(asked('margin 20%'),{fcfMarginPct:20});
assert.deepEqual(asked('use a discount rate of 11'),{discountPct:11});
assert.deepEqual(asked('WACC 9.5'),{discountPct:9.5});
assert.deepEqual(asked('long-term growth 2'),{terminalGrowthPct:2});
assert.deepEqual(asked('growth 6% and margin 15% with wacc 10'),{discountPct:10,fcfMarginPct:15,growthPct:6});
const unknown=readValuationRequest('is the CEO any good?',base);
assert.equal(unknown.understood,false);assert.deepEqual(unknown.changes,[]);
// Trading multiples, worked by hand: EV = 7000 + 3000 - 1000 = 9000 over the 2025 figures.
const withEarnings:ValuationFacts={...facts,statements:[...facts.statements.slice(0,2),{...facts.statements[2],ebitda:400,dilutedEps:2.5,netIncome:250,stockholdersEquity:3500}]};
const multiples=tradingMultiples(withEarnings),multiple=(key:string)=>multiples.multiples.find(item=>item.key===key)!;
assert.equal(multiples.enterpriseValue,9000);assert.equal(multiples.period,'Fiscal year ending 2025-12-31');
near(multiple('pe').value!,50/2.5);near(multiple('evEbitda').value!,9000/400);near(multiple('evRevenue').value!,9000/1210);near(multiple('pb').value!,7000/3500);
assert.equal(multiple('pe').denominator,'Diluted earnings per share','each multiple names its denominator');
const loss=tradingMultiples({...withEarnings,statements:[{...withEarnings.statements[2],dilutedEps:-1,stockholdersEquity:-20}]});
assert.equal(loss.multiples.find(item=>item.key==='pe')!.status,'not-meaningful','a loss gives no price to earnings, not a negative one');
assert.equal(loss.multiples.find(item=>item.key==='pb')!.status,'not-meaningful');
assert.equal(tradingMultiples({...withEarnings,statements:[{...withEarnings.statements[2],dilutedEps:undefined}]}).multiples.find(item=>item.key==='pe')!.status,'unavailable','earnings per share is never derived from another share count');
assert.equal(tradingMultiples({...withEarnings,cash:undefined}).enterpriseValue,null,'no enterprise value without cash');
assert.ok(tradingMultiples({...withEarnings,financialCurrency:'EUR'}).multiples.every(item=>item.status==='unavailable'&&/No conversion/.test(item.reason||'')),'no multiple across currencies');

// A changed setting is a new kept result; the same settings on the same inputs are the same one.
const listing=valuationInstrument({symbol:'TEST',exchange:'NMS',instrumentType:'EQUITY',currency:'USD'});
const settings=defaultAssumptions(facts),first=valuationResultId(listing,facts,settings);
assert.equal(valuationResultId(listing,facts,{...settings}),first);
assert.notEqual(valuationResultId(listing,facts,{...settings,discountPct:settings.discountPct+1}),first,'a changed assumption never relabels the earlier result');
assert.notEqual(valuationResultId(listing,{...facts,price:51},settings),first,'neither does a changed input');
assert.ok(first.startsWith(`valuation:${listing.key}:`),'every result stays in the instrument\'s series');
const compared=compareValuations({assumptions:settings,perShare:40},{assumptions:{...settings,discountPct:9},perShare:35});
assert.deepEqual(compared.changes.map(change=>[change.key,change.to]),[['discountPct',9]]);assert.deepEqual(compared.perShare,{from:40,to:35});
// Scenario comparison (22 Nov): cells are compared with the first column; different inputs are named, not hidden.
const statements=[{fiscalYearEnd:'2025-09-30',revenue:100}];
const table=scenarioComparison([
 {id:'now',label:'Current',current:true,assumptions:settings,perShare:40.123,range:{p5:30,p95:52.5},priceAtTime:38,retrievedAt:'2026-11-22T10:00:00Z',source:'Synthetic',statements},
 {id:'a',label:'Kept A',assumptions:{...settings,discountPct:9},perShare:35,range:null,priceAtTime:38,retrievedAt:'2026-11-22T10:00:00Z',source:'Synthetic',statements},
 {id:'b',label:'Kept B',assumptions:settings,perShare:41,range:{p5:31,p95:53},priceAtTime:44,retrievedAt:'2026-11-01T10:00:00Z',source:'Synthetic',statements:[{fiscalYearEnd:'2024-09-30',revenue:90}]}]);
const row=(key:string)=>table.rows.find(item=>item.key===key)!;
assert.deepEqual(row('discountPct').differs,[false,true,false],'only kept A changed the discount rate');
assert.deepEqual(row('perShare').values,[40.12,35,41]);assert.deepEqual(row('perShare').differs,[false,true,true]);
assert.deepEqual(row('range').values,['30.00 to 52.50',null,'31.00 to 53.00'],'a result kept without a simulation shows none, not a made-up range');
assert.deepEqual(table.sameInputs,[true,true,false],'kept B rests on other statements and price');
assert.match(table.note,/not only the settings/);
assert.match(scenarioComparison([{id:'x',label:'X',assumptions:settings,perShare:1,priceAtTime:2,statements,source:'S'},{id:'y',label:'Y',assumptions:{...settings,growthPct:9},perShare:2,priceAtTime:2,statements,source:'S'}]).note,/settings alone/);
console.log('The valuation matches hand-worked figures and keeps its inputs open.');
