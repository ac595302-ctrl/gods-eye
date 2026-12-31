import assert from 'node:assert/strict';
import {consistentSources} from '../src/features/stock-desk/shared/strategyReceipt';
import {strategyHistory,strategyWindow,verifyMeasurement} from '../src/features/stock-desk/shared/strategyHistory';
import {simulateStrategy} from '../src/features/stock-desk/shared/strategySimulation';
import {strategyFixture} from './strategySessionsFixture';
import {replayDay,runPicture} from '../src/features/stock-desk/shared/strategyReplay';

const now=Date.parse('2026-12-29T17:00:00Z');
const range=strategyWindow(1,20,now);
assert.equal(range.to,Date.parse('2026-12-29')/1000);
assert.equal(range.start,Date.parse('2026-11-29')/1000);
assert.equal(strategyWindow(1,10,Date.parse('2024-03-31T19:00:00Z')).start,Date.parse('2024-02-29')/1000);
assert.throws(()=>strategyWindow(1,10_000,now));
assert.throws(()=>strategyWindow(60,301,now),/1,500/);
const packet=(symbol:string,skip='')=>({...strategyFixture(new URL('http://fixture.invalid/?symbol='+symbol+'&from='+range.from+'&to='+range.to),skip),retrievedAt:new Date(now).toISOString()});
const raw=packet('SPY'), read=(p:typeof raw)=>strategyHistory(p,'SPY',range,now);
const {rows,evidence}=read(raw);
assert.equal(rows.filter(r=>r.time<range.start).length,20);
assert.equal(read(packet('SPY','2026-12-25')).rows.length,rows.length,'holiday gap');
for(const symbol of ['SPY','QQQ']){
  assert.throws(()=>strategyHistory(packet(symbol,'2026-12-23'),symbol,range,now),/session/);
}
for(const missing of [rows[0],rows.at(-1)!]){
  assert.throws(()=>read(packet('SPY',new Date(missing.time*1000).toISOString().slice(0,10))),/session/);
}
for(const change of [{instrumentType:'INDEX'},{currency:'EUR'},{providerSymbol:'QQQ'},{providerInterval:'1wk'},
  {providerSymbol:''},{requestedTo:range.to+1},{exchangeTimezone:'Europe/Paris'},{source:''},{adjustment:''},
  {retrievedAt:'2026-12-28T15:00:00Z'},{retrievedAt:'2030-01-01T00:00:00Z'},{o:[NaN,...raw.o.slice(1)]}]){
  assert.throws(()=>read({...raw,...change}));
}
const rules={startTime:range.start,rule:'trend' as const,capital:10000,exposurePct:100,fast:5,slow:20,feeBps:5,slippageBps:5};
const result=simulateStrategy({SPY:rows},rules);
verifyMeasurement(result,rows,range.start);
assert.throws(()=>verifyMeasurement({...result,observations:result.observations-1},rows,range.start));
assert.throws(()=>verifyMeasurement({...result,returnPct:Infinity},rows,range.start));
assert.equal(consistentSources([evidence],['SPY'],result,now),true);
assert.equal(consistentSources([{...evidence,providerSymbol:'QQQ'}],['SPY'],result,now),false);
const picture=runPicture(result,rows);
const first=replayDay(picture,rows,rules,0);
assert.equal(first.price,rows[20].close);
assert.equal(first.before[0].value,rows.slice(15,20).reduce((sum,r)=>sum+r.close,0)/5);
assert.throws(()=>replayDay(picture,rows.slice(21),rules,0));
console.log('Strategy history owner, sessions, replay and captured sources passed.');
