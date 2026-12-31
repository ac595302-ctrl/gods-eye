import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {createStockDeskRuntime} from '../src/features/stock-desk/server/legacyRuntime';
process.env.TZ='America/Chicago';
const today=new Date(),dateLiteral=[today.getFullYear(),String(today.getMonth()+1).padStart(2,'0'),String(today.getDate()).padStart(2,'0')].join('-');
let mode:'available'|'failed'='available',quiverKey='';
const requests:Array<{url:string;init:any}>=[];
const deps:any={
 getEnv:(...names:string[])=>names.includes('QUIVER_QUANT_API_KEY')?quiverKey:'',
 requireSensitiveRead:(_req:any,_res:any,next:any)=>next(),
 yahooFinance:{quoteSummary:async()=>{throw Error('Fixture unavailable')},chart:async()=>{throw Error('Fixture unavailable')}},
 safeExternalFetch:async(url:string,init:any)=>{
  requests.push({url,init});const parsed=new URL(url);let response:Response;
  if(mode==='failed')throw Error('Fixture outage');
  if(parsed.hostname==='fred.stlouisfed.org'){
   assert.equal(init.headers['User-Agent'],'GodsEye/1.0 public economic research');
   assert.equal(parsed.pathname,'/graph/fredgraph.csv','FRED uses the official CSV download route; graph.csv returns a 404');
   response=new Response(`observation_date,${parsed.searchParams.get('id')}\n2026-10-19,4.15\n2026-10-20,.\n2026-10-21,4.12`);
  }
  else if(parsed.pathname==='/api/calendar/earnings')response=Response.json({data:{asOf:'2099-01-01',rows:[{symbol:'ZERO',name:'Zero Forecast Fixture',epsForecast:'$0.00',noOfEsts:'0',time:'time-pre-market',fiscalQuarterEnding:'Sep/2026'}]}});
  else if(parsed.pathname==='/api/ipo/calendar')response=Response.json({data:{upcoming:{upcomingTable:{rows:[{proposedTickerSymbol:'BAD',companyName:'Undated fixture'},{proposedTickerSymbol:'BAD2',companyName:'Invalid date fixture',expectedPriceDate:'not a date'},{proposedTickerSymbol:'BAD3',companyName:'Impossible date fixture',expectedPriceDate:'2026-02-31'},{proposedTickerSymbol:'DAY',companyName:'Dated fixture',expectedPriceDate:dateLiteral}]}}}});
  else if(parsed.hostname==='api.quiverquant.com'){assert.equal(init.headers.Authorization,'Token fixture-only-key');response=Response.json([{Ticker:'NVDA',TransactionDate:'2026-10-01',ReportDate:'2026-10-15',Range:'$1,001 - $15,000',Amount:1001}]);}
  else throw Error('Unexpected provider '+url);
  return {response,finalUrl:url};
 },
 readLimitedJson:(response:Response)=>response.json(),getMarketNewsFeed:async()=>[],toLegacyMarketArticle:(v:any)=>v,
};
const app=express();createStockDeskRuntime(deps).registerAlcoRoutes(app);
const server=app.listen(0,'127.0.0.1');await once(server,'listening');const base=`http://127.0.0.1:${(server.address() as any).port}`;
try{
 const earnings=await(await fetch(base+'/api/calendar/earnings')).json();
 assert(earnings.length>0);assert.equal(earnings[0].epsEst,'$0.00');assert.equal(earnings[0].noOfEsts,'0');
 assert.notEqual(earnings[0].isoDate,'2099-01-01','retrieval asOf is not the reporting day');assert(!earnings.some((row:any)=>row.isFallback));
 const count=requests.length;await fetch(base+'/api/calendar/earnings');assert.equal(requests.length,count,'fresh calendar cache avoids speculative provider fanout');
 const ipos=await(await fetch(base+'/api/calendar/ipo')).json();assert.equal(ipos.length,1,'undated and impossible IPO dates are omitted');assert.equal(ipos[0].symbol,'DAY');assert.equal(ipos[0].isoDate,dateLiteral);assert.equal(ipos[0].date,today.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}),'a literal provider date is not shifted to the previous local day');
 const macro=await(await fetch(base+'/api/alt/macro')).json();assert.equal(macro.rows.length,9,'six rate/inflation/labour series plus the VIX close, broad dollar index and WTI (24 Nov 2026)');assert.equal(macro.rows[0].latest.value,4.12);assert.equal(macro.rows[0].latest.date,'2026-10-21');assert.equal(macro.rows[0].unit,'%');assert.equal(macro.rows[3].unit,'index, 1982–84 = 100');assert.deepEqual(macro.rows.map((row:any)=>row.licence),['public-domain','public-domain','public-domain','public-domain','public-domain','public-domain','personal-use','public-domain','public-domain'],'government series are public domain; the VIX close is Cboe\'s');assert.ok(macro.rows.every((row:any)=>row.retrievedAt),'each series says when it was read');
 const missing=await(await fetch(base+'/api/alt/quiver')).json();assert.equal(missing.status,'config-missing');assert.deepEqual(missing.rows,[]);
 quiverKey='fixture-only-key';const disclosures=await(await fetch(base+'/api/alt/quiver')).json();assert.equal(disclosures.rows[0].Range,'$1,001 - $15,000');assert.notEqual(disclosures.rows[0].TransactionDate,disclosures.rows[0].ReportDate);assert(!JSON.stringify(disclosures).includes(quiverKey));
 mode='failed';const chart=await fetch(base+'/api/chart?symbol=FAIL&resolution=D&from=1&to=2');assert.equal(chart.status,502);assert.deepEqual((await chart.json()).c,[],'provider failure cannot produce a generated price curve');
 const refreshed=await(await fetch(base+'/api/calendar/earnings?refresh=1')).json();assert.deepEqual(refreshed,earnings,'a provider outage may reuse the dated cache, never generated future events');
}finally{server.close();await once(server,'close');}
console.log('Market provider routes: calendar semantics, units, missing/authorized Quiver, cache and unavailable chart passed.');
