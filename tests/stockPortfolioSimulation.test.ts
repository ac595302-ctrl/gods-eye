import assert from 'node:assert/strict';
import {simulatePortfolio,targetWeights,type PortfolioRules} from '../src/features/stock-desk/shared/portfolioSimulation';
import type {DailyBar} from '../src/features/stock-desk/shared/strategySimulation';

const DEC31=Date.UTC(2023,11,31)/1000,DAY=86400;
const near=(actual:number,expected:number,label:string)=>assert.ok(Math.abs(actual-expected)<1e-9,`${label}: ${actual} vs ${expected}`);
const bar=(index:number,close:number,open=close):DailyBar=>({time:DEC31+index*DAY,open,close,high:Math.max(open,close),low:Math.min(open,close)});
const flat=(count:number,price=100)=>Array.from({length:count},(_,i)=>bar(i,price));
const rules=(extra:Partial<PortfolioRules>={}):PortfolioRules=>({method:'equal',rebalance:'monthly',fast:2,slow:3,lookback:2,topN:1,driftBandPct:0,targetVolPct:0,circuitBreakerPct:0,cooldownBars:0,capital:1000,feeBps:0,slippageBps:0,startTime:DEC31+DAY,...extra});

// Hand worked: 500 into A and B at 100. A doubles in January, so Feb 1's open sells 1.25 A at 200
// and buys 2.5 B at 100, leaving 3.75 A and 7.5 B. When A falls back to 100: 375 + 750 = 1125.
// Without that rebalance the same path would be worth 1000.
{
 const days=37,a=flat(days),b=flat(days);
 a[31]=bar(31,200,100);a[32]=bar(32,200,200);
 for(let i=33;i<days;i+=1)a[i]=bar(i,100);
 const result=simulatePortfolio({A:a,B:b},rules());
 near(result.curve.at(-1)!.equity,1125,'monthly rebalance');
 near(result.curve.at(-1)!.benchmark,1000,'buy and hold benchmark');
 assert.equal(result.rebalances,2);
 near(result.tradedNotional,1500,'1000 to enter, then 250 sold and 250 bought');
 near(result.returnPct,12.5,'return');
 near(result.benchmarkPct,0,'benchmark return');
 // January alone holds with no trades, so nothing moves before February's open.
 near(result.curve.find(point=>point.time===a[31].time)!.equity,1500,'marked at the January close');
 assert.equal(result.engine,'portfolio');
 assert.equal(result.winRatePct,null,'rebalancing has no round trips to call wins');
}

// Costs: 1% fee and 1% slippage on 1000 buys 1000 / (100 * 1.01 * 1.01) shares.
{
 const result=simulatePortfolio({A:flat(12)},rules({feeBps:100,slippageBps:100}));
 const shares=1000/(100*1.01*1.01);
 near(result.curve.at(-1)!.equity,shares*100,'costs on entry');
 near(result.costs,1000-shares*100,'costs equal the money lost at an unchanged price');
 near(result.curve.at(-1)!.benchmark,shares*100,'benchmark pays the same entry cost');
}

// A signal uses the previous close and fills at the next open, never the bar that produced it.
{
 const closes=[100,100,100,100,100,100,130,130,130,130];
 const opens=[100,100,100,100,100,100,100,110,130,130];
 const a=closes.map((close,i)=>bar(i,close,opens[i]));
 const result=simulatePortfolio({A:a},rules({method:'trend',rebalance:'daily',startTime:DEC31+3*DAY}));
 const at=(index:number)=>result.curve.find(point=>point.time===a[index].time)!.equity;
 // Bar 6 closes at 130 and turns the trend on; bar 7 buys at its open of 110.
 near(at(6),1000,'still in cash on the bar that produced the signal');
 near(at(7),1000/110*130,'filled at the next open');
 near(at(9),1000/110*130,'held');
}

// Changing a later bar can't change an earlier result.
{
 const path=(tail:number)=>Array.from({length:40},(_,i)=>bar(i,100+Math.sin(i/2)*10+(i>=30?tail:0)));
 const base=simulatePortfolio({A:path(0)},rules({method:'trend',rebalance:'daily',startTime:DEC31+5*DAY}));
 const changed=simulatePortfolio({A:path(40)},rules({method:'trend',rebalance:'daily',startTime:DEC31+5*DAY}));
 const before=(curve:typeof base.curve)=>curve.filter(point=>point.time<DEC31+30*DAY);
 assert.deepEqual(before(changed.curve),before(base.curve));
 const cut=simulatePortfolio({A:path(40)},rules({method:'trend',rebalance:'daily',startTime:DEC31+5*DAY,endTime:DEC31+29*DAY}));
 assert.deepEqual(cut.curve,before(base.curve),'endTime reads nothing later');
}

// Dual momentum holds the best positive asset, and cash when none is positive.
{
 const notes=new Set<string>();
 const up=[bar(0,100),bar(1,110),bar(2,120)],more=[bar(0,100),bar(1,120),bar(2,150)],down=[bar(0,100),bar(1,90),bar(2,80)];
 const pick=(data:DailyBar[][],topN:number)=>targetWeights(data,data.map(()=>2),rules({method:'dual-momentum',lookback:2,topN}),notes);
 assert.deepEqual(pick([up,more,down],1),[0,1,0]);
 assert.deepEqual(pick([up,more,down],2),[.5,.5,0],'two slots');
 assert.deepEqual(pick([up,down],2),[.5,0],'an empty slot stays in cash instead of being spread');
 assert.deepEqual(pick([down,down],1),[0,0]);
}

// Inverse volatility: returns of plus or minus 1% and 2% give weights of 2/3 and 1/3.
{
 const wiggle=(size:number)=>{let price=100;return Array.from({length:21},(_,i)=>{if(i)price*=i%2?1+size:1-size;return bar(i,price);});};
 const notes=new Set<string>();
 const weights=targetWeights([wiggle(.01),wiggle(.02)],[20,20],rules({method:'inverse-vol',lookback:20}),notes);
 near(weights[0],2/3,'calmer asset');near(weights[1],1/3,'wilder asset');
 assert.equal(notes.size,0);
 const held=targetWeights([wiggle(.01),flat(21)],[20,20],rules({method:'inverse-vol',lookback:20}),notes);
 assert.deepEqual(held,[1,0]);
 assert.equal(notes.size,1,'leaving out an unmeasurable asset is disclosed');
}

// Volatility target scales down, and never levers up.
{
 const wiggle=(size:number)=>{let price=100;return Array.from({length:21},(_,i)=>{if(i)price*=i%2?1+size:1-size;return bar(i,price);});};
 const realized=.01*Math.sqrt(20/19)*Math.sqrt(252)*100;
 const weights=targetWeights([wiggle(.01)],[20],rules({lookback:20,targetVolPct:5}),new Set());
 near(weights[0],5/realized,'scaled to the target');
 assert.deepEqual(targetWeights([wiggle(.01)],[20],rules({lookback:20,targetVolPct:90}),new Set()),[1],'no leverage below the target');
}

// A drift band leaves small moves alone. A full exit always trades.
{
 const days=37,a=flat(days),b=flat(days);
 for(let i=31;i<days;i+=1)a[i]=bar(i,104);
 const within=simulatePortfolio({A:a,B:b},rules({driftBandPct:5}));
 assert.equal(within.rebalances,1,'1.0 weight point of drift stays inside a 5 point band');
 const tight=simulatePortfolio({A:a,B:b},rules({driftBandPct:.5}));
 assert.equal(tight.rebalances,2,'the same drift trades with a 0.5 point band');
}

// Circuit breaker, by hand: 15% down at bar 2's close sells at bar 3's open of 85 (850 cash).
// Cooldown holds cash through bar 4, then bar 5 buys 850/90 shares and closes at 99 = 935.
{
 const a=[bar(0,100),bar(1,100),bar(2,85,100),bar(3,88,85),bar(4,90,88),bar(5,99,90),bar(6,99),bar(7,99)];
 const result=simulatePortfolio({A:a},rules({circuitBreakerPct:10,cooldownBars:2}));
 const at=(index:number)=>result.curve.find(point=>point.time===a[index].time)!.equity;
 near(at(2),850,'marked down');
 near(at(3),850,'sold at the open');
 near(at(4),850,'in cash during the cooldown');
 near(at(5),850/90*99,'rebuilt after the cooldown');
 assert.ok(result.notes.some(note=>note.includes('1 time')),'the trip is disclosed');
}

// Refuses what it can't score honestly.
assert.throws(()=>simulatePortfolio({A:flat(12),B:[...flat(6),...flat(12).slice(7)]},rules()),/calendars do not align/);
assert.throws(()=>simulatePortfolio({A:flat(12)},rules({method:'trend',slow:50,fast:20})),/Insufficient source history/);
assert.throws(()=>simulatePortfolio({A:flat(12)},rules({topN:0})),/Check periods/);
assert.throws(()=>simulatePortfolio({},rules()),/between one and eight/);
console.log('Portfolio simulation matches hand-worked rebalances, costs, signals and limits.');
