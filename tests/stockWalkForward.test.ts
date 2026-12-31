import assert from 'node:assert/strict';
import {walkForward} from '../src/features/stock-desk/shared/walkForward';
import {simulatePortfolio,type PortfolioRules} from '../src/features/stock-desk/shared/portfolioSimulation';
import type {DailyBar} from '../src/features/stock-desk/shared/strategySimulation';

const times=Array.from({length:50},(_,i)=>1000+i);

// Windows never overlap, the purge leaves a gap, and each fold is chosen from its own training data.
{
 const calls:Array<{p:string;start:number;end:number}>=[];
 const report=walkForward({times,trainBars:20,testBars:10,purgeBars:2,grid:['a','b'],measure(p,start,end){
  calls.push({p,start,end});
  // "a" wins before bar 1032 and "b" after, so a later result can only affect a later fold.
  const trainWinner=end<1032?'a':'b';
  return {returnPct:p===trainWinner?10:-5,benchmarkPct:1,maxDrawdownPct:2};
 }});
 assert.equal(report.folds.length,2);
 assert.deepEqual(report.folds.map(fold=>[fold.trainStart,fold.trainEnd,fold.testStart,fold.testEnd]),[[1000,1019,1022,1031],[1010,1029,1032,1041]]);
 for(const fold of report.folds){assert.ok(fold.testStart>fold.trainEnd+2,'the purge separates train from test');}
 assert.equal(report.folds[0].chosen,'a');
 assert.equal(report.folds[1].chosen,'a','chosen from training data ending at 1029, not its test window');
 assert.equal(report.parameterSetsTried,2,'the number of tries is disclosed');
 // Fold one tests "a" before 1032 (+10%). Fold two tests "a" after it (-5%).
 assert.ok(Math.abs(report.outOfSampleReturnPct-(1.1*.95-1)*100)<1e-9);
 assert.ok(Math.abs(report.outOfSampleBenchmarkPct-(1.01*1.01-1)*100)<1e-9);
 assert.equal(report.foldsBeatingBenchmark,1);
}

// Expanding windows keep their start.
{
 const report=walkForward({times,trainBars:20,testBars:10,mode:'expanding',grid:[1],measure:()=>({returnPct:0,benchmarkPct:0,maxDrawdownPct:0})});
 assert.deepEqual(report.folds.map(fold=>fold.trainStart),[1000,1000,1000]);
 assert.deepEqual(report.folds.map(fold=>fold.trainEnd),[1019,1029,1039]);
}

// A parameter set that can't run is counted, not hidden, and doesn't stop the others.
{
 const report=walkForward({times,trainBars:20,testBars:10,grid:['bad','good'],measure(p){if(p==='bad')throw Error('short');return {returnPct:1,benchmarkPct:0,maxDrawdownPct:0};}});
 assert.equal(report.folds.every(fold=>fold.chosen==='good'),true);
 assert.equal(report.failures,3);
}
assert.throws(()=>walkForward({times:times.slice(0,10),trainBars:20,testBars:10,grid:[1],measure:()=>({returnPct:0,benchmarkPct:0,maxDrawdownPct:0})}),/Not enough history/);
assert.throws(()=>walkForward({times,trainBars:20,testBars:10,grid:[],measure:()=>({returnPct:0,benchmarkPct:0,maxDrawdownPct:0})}),/at least one/);

// With the real engine, changing a test window's prices can't change what was chosen for it.
{
 const DAY=86400,START=Date.UTC(2023,0,2)/1000;
 const path=(testBump:number):DailyBar[]=>Array.from({length:120},(_,i)=>{const close=100+i*.2+Math.sin(i/3)*4+(i>=100?testBump:0);return {time:START+i*DAY,open:close,close,high:close,low:close};});
 const base:Omit<PortfolioRules,'fast'|'slow'|'startTime'|'endTime'>={method:'trend',rebalance:'daily',lookback:2,topN:1,driftBandPct:0,targetVolPct:0,circuitBreakerPct:0,cooldownBars:0,capital:1000,feeBps:5,slippageBps:5};
 const run=(bump:number)=>{
  const rows=path(bump);
  return walkForward({times:rows.slice(20).map(row=>row.time),trainBars:60,testBars:20,purgeBars:1,grid:[{fast:3,slow:10},{fast:5,slow:20}],measure:(p,startTime,endTime)=>simulatePortfolio({A:rows},{...base,...p,startTime,endTime})});
 };
 const a=run(0),b=run(25);
 const lastFold=a.folds.length-1;
 assert.deepEqual(b.folds[lastFold].chosen,a.folds[lastFold].chosen);
 assert.equal(b.folds[lastFold].trainReturnPct,a.folds[lastFold].trainReturnPct,'training never saw the changed bars');
 assert.notEqual(b.folds[lastFold].testReturnPct,a.folds[lastFold].testReturnPct,'the test window did');
}
console.log('Walk-forward keeps training and test windows apart and discloses its tries.');
