import assert from 'node:assert/strict';
import express from 'express';
import {createStockDeskRuntime} from '../src/features/stock-desk/server/legacyRuntime';
import {normalizeRatioPercent} from '../src/features/stock-desk/ui/lib/marketAnalysis';
import {setQuoteFetchForTests} from '../src/features/stock-desk/server/quotes/service';
// A screen run asks the exchange's real-time source for nothing (found natively 24 Nov 2026: one run asked it for up to
// 140 symbols and was followed by HTTP 403 for every request); the base universe is one provider batch per 50 symbols.
const exchangeCalls:string[]=[],quoteBatches:number[]=[];
setQuoteFetchForTests(async(url)=>{exchangeCalls.push(url);throw Object.assign(Error('offline'),{statusCode:502});});
assert.equal(normalizeRatioPercent(-.1),-10,'negative profitability must remain negative');
assert.equal(normalizeRatioPercent(1.2),120,'ratios above 1 are not already percentages');
const base={regularMarketPrice:100,regularMarketChangePercent:2,regularMarketVolume:2000000,averageDailyVolume3Month:1000000,marketCap:1e10,trailingPE:15,sector:'Technology',industry:'Software',fiftyDayAverage:90,twoHundredDayAverage:80,fiftyTwoWeekLow:95,fiftyTwoWeekHigh:110,exchange:'NMS'};
let candidates=[{...base,symbol:'SMALL',dividendYield:.5},{...base,symbol:'RATIO',trailingAnnualDividendYield:.04},{...base,symbol:'LARGE',dividendYield:25},{...base,symbol:'ZERO',dividendYield:0},{...base,symbol:'MISSING'},{...base,symbol:'NAME',industry:undefined,shortName:'Biotechnology Software Development'}];
const app=express();app.use(express.json());
const provider={screener:async()=>({quotes:candidates}),quote:async(symbols:unknown)=>{if(Array.isArray(symbols)){quoteBatches.push(symbols.length);return [];}return {};},quoteSummary:async()=>({financialData:{recommendationMean:1.5,currentPrice:100,targetMeanPrice:125},majorHoldersBreakdown:{institutionsPercentHeld:.006,insidersPercentHeld:.003},defaultKeyStatistics:{shortPercentOfFloat:1.2}})};
const runtime=createStockDeskRuntime({getEnv:()=>'',requireSensitiveRead:(_q,_s,next)=>next(),yahooFinance:provider as any,safeExternalFetch:async()=>{throw Error('Unexpected external request');},readLimitedJson:async()=>({}),getMarketNewsFeed:async()=>[],toLegacyMarketArticle:(item:any)=>item} as any);
runtime.registerAlcoRoutes(app);const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
try{
 const port=(server.address() as any).port;
 const screen=async(filters={},mode='normal',prompt='')=>{const r=await fetch(`http://127.0.0.1:${port}/api/alco/screener`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({filters,mode,prompt})});assert.equal(r.status,200);return r.json() as Promise<any>;};
 const result=await screen();
 assert.deepEqual(exchangeCalls,[],'a screen run sends no request to the real-time exchange source');
 assert.ok(quoteBatches.length>0&&quoteBatches.every(size=>size<=50),`base universe batches ${quoteBatches}`);
 const bySymbol=new Map<string,any>(result.results.map((item:any)=>[item.symbol,item]));
 assert.equal(bySymbol.get('SMALL').dividendYield,.5);assert.equal(bySymbol.get('RATIO').dividendYield,4);assert.equal(bySymbol.get('LARGE').dividendYield,25);assert.equal(bySymbol.get('MISSING').dividendYield,undefined);
 // The day's change and volume in a row's summary are the provider's values when the screen ran, and say so.
 assert.match(bySymbol.get('SMALL').reason,/when screened \+2\.00% on the day, 2,000K volume/);assert.doesNotMatch(bySymbol.get('SMALL').reason,/today/);
 assert.equal(bySymbol.get('SMALL').institutionalOwnershipPct,.6);assert.equal(bySymbol.get('SMALL').insiderOwnershipPct,.3);assert.equal(bySymbol.get('SMALL').shortFloatPct,120);
 assert.deepEqual((await screen({dividend:'over4'})).results.map((x:any)=>x.symbol),['LARGE','RATIO']);
 assert.deepEqual((await screen({dividend:'none'})).results.map((x:any)=>x.symbol),['ZERO']);
 assert.deepEqual((await screen({ownership:'highInstitutional'})).results,[]);
 assert.deepEqual((await screen({industry:'biotechnology'})).results,[],'company-name substrings are not industry evidence');
 const text=await screen({sector:'healthcare'},'prompt','technology stocks');assert.equal(text.filters.sector,'technology');
 const filters=await screen({sector:'healthcare'},'normal','technology stocks');assert.equal(filters.filters.sector,'healthcare');assert.equal(filters.results.length,0);
 candidates=Array.from({length:90},(_,i)=>({...base,symbol:`C${i}`,dividendYield:.5}));runtime.clearCaches();
 const bounded=await screen();assert.equal(bounded.diagnostics.universeSize,90);assert.equal(bounded.diagnostics.evaluatedSize,72);assert.equal(bounded.diagnostics.enrichmentAttemptedSize,48);assert.equal(bounded.diagnostics.enrichedSize,48);assert.equal(bounded.diagnostics.matchedSize,72);assert.equal(bounded.diagnostics.returnedSize,25);assert.equal(bounded.results.length,25);assert.equal(bounded.diagnostics.limited,true);
 console.log('Stock Desk field units, strict predicates, mode contracts and staged result counts passed');

 // Recorded from the live statements answer for AAPL (21 Dec 2026), trimmed: no totalRevenue, the line is operatingRevenue.
 const recorded=[{date:'2025-09-30T00:00:00.000Z',operatingRevenue:416161000000,freeCashFlow:98767000000},{date:'2026-09-30T00:00:00.000Z',operatingRevenue:478834000000,freeCashFlow:136056000000}];
 let statementsDown=true;
 Object.assign(provider,{fundamentalsTimeSeries:async()=>{if(statementsDown)throw Error('provider refused');return recorded;}});
 const inputs=()=>fetch(`http://127.0.0.1:${port}/api/alco/valuation-inputs?symbol=AAPL`);
 assert.equal((await inputs()).status,502,'a failed statements read is an error to retry, not a company without statements');
 statementsDown=false;
 const read=await inputs();assert.equal(read.status,200,'the failure was not cached');
 assert.deepEqual((await read.json() as any).statements.map((year:any)=>year.revenue),[416161000000,478834000000]);
 console.log('Stock Desk valuation inputs: revenue read from the reported line, failures answered and not kept');
}finally{setQuoteFetchForTests(null);runtime.clearCaches();await new Promise<void>(resolve=>server.close(()=>resolve()));}
