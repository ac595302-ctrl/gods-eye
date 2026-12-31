import assert from 'node:assert/strict';
import express from 'express';
import {createStockDeskRuntime} from '../src/features/stock-desk/server/legacyRuntime';
import {compareScreenMetrics} from '../src/features/stock-desk/shared/screenQuality';
import {normalizeWatchlistGroups} from '../src/features/stock-desk/ui/lib/watchlistGroups';
const items=[{symbol:'A',value:30},{symbol:'B',value:10},{symbol:'C',value:undefined}];
for(const dir of ['asc','desc'])assert.deepEqual([...items].sort((a,b)=>compareScreenMetrics(a.value,b.value,dir,a.symbol,b.symbol)).map(i=>i.symbol),dir==='asc'?['B','A','C']:['A','B','C']);
assert.equal(compareScreenMetrics(undefined,NaN,'asc','A','B'),-1);
assert.deepEqual(normalizeWatchlistGroups([{name:' Tech ',symbols:['aapl','AAPL','bad symbol','NVDA']},{name:'tech',symbols:[]},{name:'Other',symbols:['MSFT']}]),[{name:'Tech',symbols:['AAPL','NVDA']},{name:'Other',symbols:['MSFT']}]);
const candidates=[{symbol:'TESTA',shortName:'Test A',regularMarketPrice:100,regularMarketChangePercent:2,regularMarketVolume:2000000,marketCap:1e10,trailingPE:30,sector:'Technology',industry:'Software'},{symbol:'TESTB',shortName:'Test B',regularMarketPrice:50,regularMarketChangePercent:1,regularMarketVolume:3000000,marketCap:1e10,trailingPE:10,dividendYield:0,sector:'Technology',industry:'Software'}];
const app=express();app.use(express.json());
const runtime=createStockDeskRuntime({getEnv:()=>'',requireSensitiveRead:(_req,_res,next)=>next(),yahooFinance:{screener:async()=>({quotes:candidates}),quote:async()=>({}),quoteSummary:async()=>({})} as any,safeExternalFetch:async()=>{throw Error('Unexpected external request');},readLimitedJson:async()=>({}),getMarketNewsFeed:async()=>[],toLegacyMarketArticle:(item:any)=>item} as any);
runtime.registerAlcoRoutes(app);
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
try{
 const address=server.address() as {port:number};
 const screen=async(filters:unknown,mode='normal')=>{const response=await fetch(`http://127.0.0.1:${address.port}/api/alco/screener`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode,filters})});assert.equal(response.status,200);return response.json() as Promise<any>;};
 assert.deepEqual((await screen({analyst:'strongBuy'},'hybrid')).results.map((i:any)=>i.symbol),[],'sparse prompt results cannot append unqualified analyst candidates');
 assert.deepEqual((await screen({industry:'biotechnology'},'hybrid')).results.map((i:any)=>i.symbol),[],'strict industry is never relaxed');
 assert.deepEqual((await screen({volume:'relativeHigh'})).results.map((i:any)=>i.symbol),[],'absolute volume cannot substitute for missing relative-volume denominator');
 assert.deepEqual((await screen({dividend:'none'})).results.map((i:any)=>i.symbol),['TESTB'],'missing dividend is not a known zero');
 assert.deepEqual((await screen({sortBy:'pe',sortDir:'asc'})).results.map((i:any)=>i.symbol),['TESTB','TESTA']);
 assert.deepEqual((await screen({sortBy:'pe',sortDir:'desc'})).results.map((i:any)=>i.symbol),['TESTA','TESTB']);
 console.log('Strict Stock Desk endpoint filters, ordering and group persistence normalization passed');
}finally{runtime.clearCaches();await new Promise<void>(resolve=>server.close(()=>resolve()));}
