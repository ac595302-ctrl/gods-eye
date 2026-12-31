import assert from 'node:assert/strict';
import {strategyRunFlow} from '../src/features/stock-desk/shared/strategyRunFlow';

const result:any={curve:[],trades:[{},{}],returnPct:12.345,benchmarkPct:-3,maxDrawdownPct:8.5,winRatePct:null,costs:1,openPositions:0,initialCapital:1,startTime:0,endTime:1,observations:252,assumptions:[]};
const measure=(returnPct:number)=>({returnPct,maxDrawdownPct:1,costs:1} as any);
const report:any={splitTime:1,earlier:measure(4),recent:measure(-2),costStress:measure(9),perAsset:[],stressFeeBps:20,stressSlippageBps:30};
const base={symbols:['SPY','QQQ'],barCounts:{SPY:300,QQQ:1},ruleLabel:'Trend',feeBps:5,slippageBps:5,result,saved:false,dataHash:'abcdef0123456789abcd'};

const flow=strategyRunFlow({...base,report});
// In the order it happened: the checks come after the result they test.
assert.deepEqual(flow.stages.map(stage=>stage.title),['Price history','Rules','Simulation','Result','Checks','Record']);
const item=(id:string)=>flow.items.find(entry=>entry.id===id)!;
assert.equal(item('history:SPY').meta,'300 daily bars');
assert.equal(item('history:QQQ').meta,'1 daily bar');
assert.equal(item('rules').meta,'5 bps fee · 5 bps slippage');
assert.equal(item('simulation').meta,'252 sessions · 2 trades');
assert.equal(item('result').title,'+12.35%');
assert.equal(item('result').meta,'Buy and hold -3.00%');
assert.equal(item('drawdown').meta,'8.50%');
assert.equal(item('check:costs').meta,'+9.00% at 20 + 30 bps');
assert.equal(item('check:split').meta,'+4.00% then -2.00%');
assert.equal(item('record').title,'Not saved yet');
assert.equal(item('record').status,'waiting');
assert.equal(item('record').meta,'Fingerprint abcdef012345');
assert.equal(strategyRunFlow({...base,report,saved:true}).items.at(-1)!.status,'done');

// Each column reaches the next, and no further.
const column=new Map(flow.items.map(entry=>[entry.id,flow.stages.findIndex(stage=>stage.id===entry.stage)]));
assert.ok(flow.links.every(link=>column.get(link.from)!+1===column.get(link.to)));
assert.deepEqual(flow.links.filter(link=>link.to==='rules').map(link=>link.from),['history:SPY','history:QQQ']);

// What the run doesn't have isn't drawn or invented.
const bare=strategyRunFlow({...base,barCounts:null});
assert.ok(!bare.stages.some(stage=>stage.id==='checks'),'no checks stage without a report');
assert.equal(bare.items.find(entry=>entry.id==='history:SPY')!.meta,'Bars not kept with this run');
const noSplit=strategyRunFlow({...base,report:{...report,earlier:null,recent:null}});
assert.equal(noSplit.items.filter(entry=>entry.stage==='checks').length,1);

// A long list of symbols stays bounded.
const many=strategyRunFlow({...base,symbols:Array.from({length:9},(_,index)=>'S'+index)});
assert.equal(many.items.filter(entry=>entry.stage==='history').length,7);
assert.equal(many.items.find(entry=>entry.id==='history:more')!.title,'3 more');
assert.equal(many.stages[0].meta,'9 symbols');
console.log('A strategy run chart shows only what the run measured, in order.');
