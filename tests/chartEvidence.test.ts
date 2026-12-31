import {assessHistory} from '../src/features/stock-desk/shared/candleEvidence';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { closedPriceBars, closePassed, readPriceBars, technicalHistory, type HistoryPacket } from '../src/features/stock-desk/shared/candleEvidence';
import { dailyPacket, HistoryOwner } from '../src/features/stock-desk/server/quotes/historyOwner';
import { barsFromMinutePoints, fetchIntradayBars, resetExchangeGate } from '../src/features/stock-desk/server/quotes/realtimeSources';
import { readAgentCandles } from '../src/features/external-apps/server/connectors/drivers/app/appConnectorHost';
import { readThesisSeries } from '../src/features/investigations/server/thesisSeries';
import { getCandles, keptCandles } from '../src/features/stock-desk/ui/lib/api';

const packet = {s:'ok', t:[1,2], o:[10,20], h:[11,24], l:[8,18], c:[10,24], v:[0,null]};
const fake = {...packet, source:'ALCO deterministic chart guardrail'};
for (const bad of [fake, {...packet,s:'fallback'}, {...packet,s:'unavailable'}]) {
  assert.deepEqual(readPriceBars(bad).rows,[]);
  assert.throws(()=>technicalHistory(bad));
  assert.deepEqual((await readAgentCandles(async()=>bad,'ACME','6M')).candles,[]);
}
await assert.rejects(readThesisSeries({from:'market',symbol:'ACME',years:1},{chart:async()=>fake},new Date()), /generated/);
assert.deepEqual(technicalHistory(packet).map(row=>row.volume),[0,null]);
assert.deepEqual((await readAgentCandles(async()=>({...packet,volumeAvailable:false}),'ACME','5m')).candles.map(row=>row.v),[null,null]);
const conflict = {...packet,t:[1,1]};
assert.equal(readPriceBars(conflict).conflicts,1);
assert.throws(()=>technicalHistory(conflict));
assert.deepEqual(readPriceBars({...packet,t:[1.1,1_777_000_000_000]}).rows,[]);
assert.deepEqual(readPriceBars({...packet,t:new Array(5001).fill(1)}).rows,[]);
const quote={date:new Date(1000),open:5,high:6,low:4,close:4};
const daily=dailyPacket({quotes:[quote],meta:{exchangeTimezoneName:'Europe/London',currency:'GBP'}},'ACME','1wk');
assert.match(daily.source,/weekly/);
assert.equal(daily.v[0],null);
assert.equal(daily.currency,'GBP');
assert.equal(daily.providerSymbol,undefined);
assert.equal(daily.providerInterval,undefined);
const named=dailyPacket({quotes:[quote],meta:{symbol:'Acme',dataGranularity:'1d'}},'ACME','1d');
assert.equal(named.providerSymbol,'ACME');
assert.equal(named.providerInterval,'1d');
for(const [symbol,providerSymbol] of [['VIX','^VIX'],['DXY','DX-Y.NYB'],['US10Y','^TNX']]){
  const aliasWindow=new URLSearchParams({symbol,resolution:'D'});
  assert.equal(assessHistory({...named,providerSymbol,symbol},aliasWindow).accepted,true);
  assert.equal(assessHistory({...named,providerSymbol:'ACME',symbol},aliasWindow).accepted,false);
}
const sourceWindow=new URLSearchParams({symbol:'ACME',resolution:'D'});
assert.equal(assessHistory(named,sourceWindow).accepted,true);
assert.equal(assessHistory({...named,providerSymbol:'ELSE'},sourceWindow).accepted,false);
assert.equal(assessHistory({...named,providerInterval:'1mo'},sourceWindow).accepted,false);
assert.throws(()=>dailyPacket({quotes:[quote],meta:{symbol:'WRONG'}},'ACME','1d'));

for (const [symbol,date,open,close] of [
  ['ACME','2026-12-23','14:30','21:00'],
  ['ACME','2026-12-24','14:30','18:00'],
  ['BTC-USD','2026-12-23','00:00','24:00'],
]) {
  const closing=Date.parse(date+'T'+close+':00Z');
  const asOf=(when:number)=>({...packet,t:[Date.parse(date+'T'+open+':00Z')/1000],
    o:[10],l:[9],h:[11],c:[10],v:[0],retrievedAt:new Date(when).toISOString()});
  assert.equal(closedPriceBars(asOf(closing-1000),symbol,true,closing+1000).length,0);
  assert.equal(closedPriceBars(asOf(closing+1000),symbol,true,closing+1000).length,1);
  assert.equal(closePassed(symbol,closing-1000,closing+1000),true);
}
const session=(day:number)=>Date.UTC(2026,11,day,14,30)/1000, after=Date.UTC(2026,11,28);
assert.throws(()=>closedPriceBars({...packet,t:[session(22),session(24)],retrievedAt:new Date(after).toISOString()},'ACME',true,after),/Incomplete/);
const request={symbol:'ACME',resolution:'D',from:1,to:3};
let reads=0, owner:AbortSignal|undefined, finish: (v:HistoryPacket) => void;
const history = new HistoryOwner(async (_input, signal) => {
  reads++; owner=signal;
  return new Promise((resolve,reject)=>{
    finish=resolve;
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
});
for (const invalid of [{symbol:'A,A'},{resolution:'nope'},{from:99},{from:1.1},{to:1e12},{to:36000000,resolution:'1'}])
  await assert.rejects(history.read({...request,...invalid}),{statusCode:400});
assert.equal(reads,0);
const left=new AbortController();
const one=history.read(request,left.signal), two=history.read({...request,symbol:'acme'});
await tick();
assert.equal(reads,1);
left.abort();
await assert.rejects(one);
assert.equal(owner!.aborted,false);
finish!({...packet,retrievedAt:new Date().toISOString()});
assert.equal((await two).requestedFrom,1);
assert.equal((await history.read(request)).resolution,'D');
assert.equal(reads,1);
const last=new AbortController(), changed=history.read({...request,to:4},last.signal);
await tick();
last.abort();
await assert.rejects(changed);
assert.equal(owner!.aborted,true);
assert.equal(reads,2);
const replacement=history.read({...request,to:4});
await tick();
finish!({...packet,t:[1,4],l:[11,20]});
await replacement;
const retry=history.read({...request,to:4});
await tick();
assert.equal(reads,4,'a partial response does not take over the completed cache');
finish!(packet);
await retry;

let peak=0,active=0;
const many=new HistoryOwner(async()=>{
  active++;peak=Math.max(active,peak);
  await tick();active--;return packet;
});
const done=await Promise.allSettled(Array.from({length:60},(_,i)=>many.read({...request,symbol:'AC'+i})));
assert.equal(peak,3);
assert.equal(done.filter(r=>r.status==='rejected').length,12);
resetExchangeGate({spacingMs:0});
const base=Date.parse('2026-10-01T00:00:00Z')/1000;
const conflictMinute=barsFromMinutePoints([10,10,11].map(y=>({x:base*1000,y})),5,base,base+300);
assert.deepEqual(conflictMinute.t,[]);
assert.equal(conflictMinute.omittedBySource,1);
const starts:number[]=[];
const cryptoRead=async (url:string)=>{
  const params=new URL(url).searchParams, first=Date.parse(params.get('start')!)/1000;
  starts.push(first);
  const count=Math.ceil((Date.parse(params.get('end')!)/1000-first)/Number(params.get('granularity')));
  assert.ok(count<=300);
  return Array.from({length:count+1},(_,i)=>[first+(i-1)*Number(params.get('granularity')),8,12,10,11,2]);
};
const crypto=await fetchIntradayBars(cryptoRead,'BTC-USD',5,base,base+36*3600);
assert.deepEqual(starts,[base,base+299*300]);
assert.equal(crypto.t.length,433);
assert.equal(new Set(crypto.t).size,433);
assert.equal(crypto.t.at(-1),base+36*3600);
const half=await fetchIntradayBars(cryptoRead,'BTC-USD',30,base,base+3600-1);
assert.deepEqual(half.t,[base,base+1800]);
assert.deepEqual(half.v,[4,4]);
const realFetch=globalThis.fetch;
let calls=0;
try{
  globalThis.fetch=async()=>{calls++;return Response.json(packet);};
  const now=101;
  await getCandles('ACME','D',now-100,now,undefined,'private-portfolio');
  assert.equal(keptCandles('ACME','D',now-100,now),undefined);
  await Promise.all([getCandles('ACME','D',now-100,now),getCandles('ACME','D',now-100,now)]);
  assert.equal(calls,2);
  assert.equal(keptCandles('ACME','D',now-101,now),undefined);
  assert.equal(keptCandles('ACME','D',now-100,now)?.s,'ok');
  const clock=Date.now;
  try{
    await getCandles('ACME','5',1,101);
    Date.now=()=>clock()+11_000;
    assert.equal(keptCandles('ACME','5',1,101),undefined);
    assert.equal(keptCandles('ACME','D',1,101)?.s,'ok');
  }finally{Date.now=clock;}
}finally{globalThis.fetch=realFetch;}
console.log('Chart evidence, source windows, cancellation, bounds and private cache separation passed.');
