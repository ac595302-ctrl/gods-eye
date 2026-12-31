import type {DailyBar,SimulationResult} from './strategySimulation';

export type PortfolioMethod='equal'|'trend'|'dual-momentum'|'inverse-vol';
export type RebalanceSchedule='daily'|'weekly'|'monthly'|'quarterly';
export type PortfolioRules={
 method:PortfolioMethod;
 rebalance:RebalanceSchedule;
 /** Trend periods, in bars. */
 fast:number;
 slow:number;
 /** Momentum or volatility window, in bars. */
 lookback:number;
 /** Dual momentum: how many assets to hold. */
 topN:number;
 /** Weight points an asset may drift before it is traded. 0 trades every asset at each rebalance. */
 driftBandPct:number;
 /** Annualized volatility target. 0 turns it off. Exposure is only ever scaled down. */
 targetVolPct:number;
 /** Drawdown that moves everything to cash. 0 turns it off. */
 circuitBreakerPct:number;
 cooldownBars:number;
 capital:number;
 feeBps:number;
 slippageBps:number;
 startTime:number;
 /** Last bar to measure. Later bars are never read. */
 endTime?:number;
};
export type PortfolioResult=SimulationResult&{
 engine:'portfolio';
 rebalances:number;
 tradedNotional:number;
 lastWeights:Record<string,number>;
 notes:string[];
};
export const PORTFOLIO_ASSUMPTIONS=[
 'Target weights use completed daily closes through the previous bar; fills use the next source open.',
 'Long or cash, fractional shares, no leverage. Sells settle before buys, and buys are reduced if cash falls short.',
 'Fees and adverse slippage apply to every trade. The benchmark is equal-weight buy and hold with the same costs on entry.',
 'Price return only: dividends, tax, borrow costs and liquidity impact are excluded. Current constituent selection has survivorship bias.',
 'All assets must share the same observed daily calendar in the measured window. No future bars, interpolation or silent reweighting.',
];
const TRADING_DAYS=252,DAY=86400;

const validBars=(rows:DailyBar[])=>rows.length>0&&rows.length<=1500&&rows.every((row,index)=>
 [row.time,row.open,row.high,row.low,row.close].every(Number.isFinite)&&row.open>0&&row.close>0&&row.low>0&&
 row.high>=Math.max(row.open,row.close)&&row.low<=Math.min(row.open,row.close)&&(index===0||row.time>rows[index-1].time));

function validRules(r:PortfolioRules){
 const bars=(n:number,min:number,max:number)=>Number.isInteger(n)&&n>=min&&n<=max;
 return ['equal','trend','dual-momentum','inverse-vol'].includes(r.method)&&['daily','weekly','monthly','quarterly'].includes(r.rebalance)&&
  bars(r.fast,2,199)&&bars(r.slow,3,250)&&r.slow>r.fast&&bars(r.lookback,2,300)&&bars(r.topN,1,8)&&bars(r.cooldownBars,0,300)&&
  [r.driftBandPct,r.targetVolPct,r.circuitBreakerPct].every(n=>Number.isFinite(n)&&n>=0&&n<=100)&&
  Number.isFinite(r.capital)&&r.capital>=100&&r.capital<=1e9&&[r.feeBps,r.slippageBps].every(n=>Number.isFinite(n)&&n>=0&&n<=100)&&Number.isFinite(r.startTime);
}

export function warmupBars(r:PortfolioRules){
 const needsVolatility=r.method==='inverse-vol'||r.targetVolPct>0;
 return Math.max(r.method==='trend'?r.slow:0,r.method==='dual-momentum'?r.lookback+1:0,needsVolatility?r.lookback+1:0,1);
}

const periodKey=(time:number,schedule:RebalanceSchedule)=>{
 const date=new Date(time*1000);
 if(schedule==='daily')return Math.floor(time/DAY);
 // Day 0 was a Thursday, so shifting by three starts each week on Monday.
 if(schedule==='weekly')return Math.floor((Math.floor(time/DAY)+3)/7);
 if(schedule==='monthly')return date.getUTCFullYear()*12+date.getUTCMonth();
 return date.getUTCFullYear()*4+Math.floor(date.getUTCMonth()/3);
};
const mean=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length;
const closes=(rows:DailyBar[],end:number,count:number)=>rows.slice(end-count+1,end+1).map(row=>row.close);
/** Sample standard deviation of daily returns over `count` returns ending at `end`. */
function dailyVolatility(rows:DailyBar[],end:number,count:number){
 const prices=closes(rows,end,count+1);
 const changes=prices.slice(1).map((price,index)=>price/prices[index]-1),average=mean(changes);
 return Math.sqrt(changes.reduce((sum,value)=>sum+(value-average)**2,0)/Math.max(1,changes.length-1));
}

/** Target weights from data through bar `signal`. They sum to at most one. */
export function targetWeights(data:DailyBar[][],indexes:number[],r:PortfolioRules,notes:Set<string>):number[]{
 const count=data.length,last=indexes;
 let weights:number[];
 if(r.method==='equal')weights=data.map(()=>1/count);
 else if(r.method==='trend')weights=data.map((rows,i)=>mean(closes(rows,last[i],r.fast))>mean(closes(rows,last[i],r.slow))?1/count:0);
 else if(r.method==='dual-momentum'){
  const slots=Math.min(r.topN,count);
  const ranked=data.map((rows,i)=>({i,change:rows[last[i]].close/rows[last[i]-r.lookback].close-1})).filter(item=>item.change>0).sort((a,b)=>b.change-a.change||a.i-b.i).slice(0,slots);
  weights=data.map(()=>0);for(const item of ranked)weights[item.i]=1/slots;
 }else{
  const inverse=data.map((rows,i)=>{const volatility=dailyVolatility(rows,last[i],r.lookback);return volatility>0?1/volatility:0;});
  const total=inverse.reduce((sum,value)=>sum+value,0);
  if(!total){notes.add('No asset had measurable volatility on at least one rebalance, so the portfolio held cash then.');weights=data.map(()=>0);}
  else{
   if(inverse.some(value=>value===0))notes.add('An asset with no measurable volatility was left out of an inverse-volatility rebalance.');
   weights=inverse.map(value=>value/total);
  }
 }
 if(r.targetVolPct>0&&weights.some(weight=>weight>0)){
  const window=r.lookback;
  const returns=Array.from({length:window},(_,back)=>weights.reduce((sum,weight,i)=>{
   if(!weight)return sum;const at=last[i]-back;return sum+weight*(data[i][at].close/data[i][at-1].close-1);
  },0));
  const average=mean(returns),realized=Math.sqrt(returns.reduce((sum,value)=>sum+(value-average)**2,0)/Math.max(1,returns.length-1))*Math.sqrt(TRADING_DAYS)*100;
  if(realized>r.targetVolPct)weights=weights.map(weight=>weight*r.targetVolPct/realized);
 }
 return weights;
}

/** Deterministic daily target-weight simulation. Refuses incomplete calendars rather than manufacturing returns. */
export function simulatePortfolio(series:Record<string,DailyBar[]>,rules:PortfolioRules):PortfolioResult{
 if(!validRules(rules))throw Error('Check periods, capital, weights and transaction costs.');
 const symbols=Object.keys(series).sort();
 if(!symbols.length||symbols.length>8)throw Error('Choose between one and eight assets.');
 const data=symbols.map(symbol=>{
  const rows=rules.endTime===undefined?series[symbol]:series[symbol].filter(row=>row.time<=rules.endTime!);
  if(!validBars(rows))throw Error(`${symbol}: invalid or unsorted source candles.`);
  return rows;
 });
 const warmup=warmupBars(rules);
 const start=Math.max(rules.startTime,...data.map(rows=>rows[Math.min(warmup,rows.length-1)].time));
 const end=Math.min(...data.map(rows=>rows.at(-1)!.time));
 const windows=data.map(rows=>rows.filter(row=>row.time>=start&&row.time<=end));
 const times=windows[0].map(row=>row.time);
 if(times.length<5||data.some(rows=>rows.filter(row=>row.time<start).length<warmup))throw Error('Insufficient source history for this window and warm-up period.');
 if(windows.some(rows=>rows.length!==times.length||rows.some((row,i)=>row.time!==times[i])))throw Error('Source calendars do not align. Choose assets with matching sessions; this run cannot be scored safely.');
 const fee=rules.feeBps/10000,slip=rules.slippageBps/10000,band=rules.driftBandPct/100;
 const firsts=data.map(rows=>rows.findIndex(row=>row.time===times[0]));
 const shares=symbols.map(()=>0),notes=new Set<string>();
 const benchmarkShares=data.map((rows,i)=>(rules.capital/symbols.length)/(rows[firsts[i]].open*(1+slip)*(1+fee)));
 let cash=rules.capital,costs=0,rebalances=0,tradedNotional=0,peak=rules.capital,cooldownLeft=0,previousEquity=rules.capital,previousPeriod:number|null=null,breakerTrips=0;
 let held=false,lastWeights=symbols.map(()=>0);
 const curve:PortfolioResult['curve']=[];
 times.forEach((time,step)=>{
  const bars=data.map((rows,i)=>rows[firsts[i]+step]);
  const opens=bars.map(bar=>bar.open);
  const period=periodKey(time,rules.rebalance);
  let due=period!==previousPeriod;
  previousPeriod=period;
  let flatten=false;
  if(cooldownLeft>0){
   cooldownLeft-=1;flatten=true;
   // The first bar after a cooldown rebuilds from a fresh high-water mark.
   if(cooldownLeft===0){flatten=false;due=true;peak=previousEquity;}
  }else if(rules.circuitBreakerPct>0&&held&&(peak-previousEquity)/peak*100>=rules.circuitBreakerPct){
   flatten=true;breakerTrips+=1;cooldownLeft=rules.cooldownBars;
   if(!rules.cooldownBars)peak=previousEquity;
  }
  if(flatten||due){
   const targets=flatten?symbols.map(()=>0):targetWeights(data,firsts.map(first=>first+step-1),rules,notes);
   const value=cash+shares.reduce((sum,count,i)=>sum+count*opens[i],0);
   const deltas=targets.map((target,i)=>{
    const current=shares[i]*opens[i]/value;
    // A full exit always trades; otherwise a small drift is left alone.
    return target>0&&Math.abs(current-target)<=band?0:target*value-shares[i]*opens[i];
   });
   let traded=false;
   deltas.forEach((delta,i)=>{
    if(delta>=0)return;
    const count=Math.min(shares[i],-delta/opens[i]);
    if(count<=0)return;
    const price=opens[i]*(1-slip),proceeds=count*price*(1-fee);
    costs+=count*(opens[i]-price)+count*price*fee;tradedNotional+=count*opens[i];
    cash+=proceeds;shares[i]-=count;traded=true;
   });
   const wanted=deltas.reduce((sum,delta)=>delta>0?sum+delta*(1+slip)*(1+fee):sum,0);
   const scale=wanted>cash&&wanted>0?cash/wanted:1;
   deltas.forEach((delta,i)=>{
    if(delta<=0)return;
    const count=delta/opens[i]*scale;
    if(count<=0)return;
    const price=opens[i]*(1+slip),spend=count*price*(1+fee);
    costs+=count*(price-opens[i])+count*price*fee;tradedNotional+=count*opens[i];
    cash-=spend;shares[i]+=count;traded=true;
   });
   if(traded)rebalances+=1;
   lastWeights=targets;
   held=shares.some(count=>count>0);
  }
  const equity=cash+shares.reduce((sum,count,i)=>sum+count*bars[i].close,0);
  peak=Math.max(peak,equity);previousEquity=equity;
  curve.push({time,equity,benchmark:benchmarkShares.reduce((sum,count,i)=>sum+count*bars[i].close,0)});
 });
 let high=rules.capital,maxDrawdownPct=0;
 for(const point of curve){high=Math.max(high,point.equity);maxDrawdownPct=Math.max(maxDrawdownPct,(high-point.equity)/high*100);}
 if(breakerTrips)notes.add(`The circuit breaker moved the portfolio to cash ${breakerTrips} ${breakerTrips===1?'time':'times'}.`);
 return {
  engine:'portfolio',curve,trades:[],
  returnPct:(curve.at(-1)!.equity/rules.capital-1)*100,
  benchmarkPct:(curve.at(-1)!.benchmark/rules.capital-1)*100,
  maxDrawdownPct,winRatePct:null,costs,
  openPositions:shares.filter(count=>count>0).length,
  initialCapital:rules.capital,startTime:times[0],endTime:times.at(-1)!,observations:times.length,
  assumptions:[...PORTFOLIO_ASSUMPTIONS],
  rebalances,tradedNotional,
  lastWeights:Object.fromEntries(symbols.map((symbol,i)=>[symbol,lastWeights[i]])),
  notes:[...notes],
 };
}
