import type {DailyBar,StrategyRules} from './strategySimulation';
import {simulatePortfolio,type PortfolioMethod,type PortfolioResult,type PortfolioRules} from './portfolioSimulation';
import {walkForward,type WalkForwardMode,type WalkForwardReport} from './walkForward';
import type {StrategyDiagnostics,StrategyMeasurement} from './strategyDiagnostics';

export type PortfolioConfig=Omit<PortfolioRules,'startTime'|'endTime'|'capital'|'feeBps'|'slippageBps'>;
export type StrategyRecipe={
 id:string;
 name:string;
 /** What the idea is, in a sentence. */
 idea:string;
 /** When it tends to disappoint, so the user tests it with that in mind. */
 weakness:string;
}&({engine:'rule';rule:Pick<StrategyRules,'rule'|'fast'|'slow'|'guard'|'stopLossPct'|'trailingStopPct'|'takeProfitPct'>}|{engine:'portfolio';config:Partial<PortfolioConfig>&{method:PortfolioMethod}});

export const DEFAULT_PORTFOLIO:PortfolioConfig={method:'trend',rebalance:'monthly',fast:50,slow:200,lookback:63,topN:2,driftBandPct:0,targetVolPct:0,circuitBreakerPct:0,cooldownBars:21};

/** Ideas adapted from the QuantJourney Backtester's Apache-2.0 examples (quants.md). Their code and
 * published results are not used: each recipe only fills visible controls, and every number shown is
 * measured here on the operator's own history. */
export const STRATEGY_RECIPES:StrategyRecipe[]=[
 {id:'trend-filter',name:'Trend filter',engine:'rule',rule:{rule:'trend',fast:20,slow:50,guard:'aboveSlow'},idea:'Hold while the short average is above the long one and price is above the long average.',weakness:'Choppy, sideways markets cause repeated small losses.'},
 {id:'momentum-trend',name:'Momentum + trend',engine:'rule',rule:{rule:'momentum',fast:20,slow:100,guard:'aboveSlow'},idea:'Hold after a positive run, only while price is above its long average.',weakness:'Sharp reversals hit before the signal turns.'},
 {id:'buy-hold',name:'Buy & hold baseline',engine:'rule',rule:{rule:'hold',fast:20,slow:50,guard:'none'},idea:'Buy once and hold. The plain baseline other rules must beat.',weakness:'Takes every drawdown in full.'},
 {id:'O06',name:'Trend, stop loss',engine:'rule',rule:{rule:'trend',fast:20,slow:50,guard:'none',stopLossPct:5},idea:'Trend entry with an exit 5% below the entry price.',weakness:'A tight stop sells on ordinary noise, and gaps can fill well below it.'},
 {id:'O09',name:'Trend, trailing stop',engine:'rule',rule:{rule:'trend',fast:20,slow:50,guard:'none',trailingStopPct:8},idea:'Trend entry with an exit 8% below the highest level since entry.',weakness:'Gives back part of every gain, and repeated small stops add up in choppy markets.'},
 {id:'O12',name:'Trend, bracket',engine:'rule',rule:{rule:'trend',fast:20,slow:50,guard:'none',stopLossPct:3,takeProfitPct:6},idea:'Trend entry with a 3% stop and a 6% target.',weakness:'Caps winners, and daily bars assume the stop when both levels fall in one day.'},
 {id:'equal-weight',name:'Equal weight',engine:'portfolio',config:{method:'equal',rebalance:'monthly'},idea:'Keep each asset at the same weight and rebalance every month.',weakness:'Keeps buying laggards, which hurts when a trend persists.'},
 {id:'W01',name:'Slow trend',engine:'portfolio',config:{method:'trend',rebalance:'daily',fast:50,slow:200},idea:'Hold each asset while its 50-day average is above its 200-day average.',weakness:'Slow to exit, and slow to come back after a fast recovery.'},
 {id:'W02',name:'Monthly trend, drift band',engine:'portfolio',config:{method:'trend',rebalance:'monthly',fast:50,slow:200,driftBandPct:5},idea:'The same trend rule, checked monthly, trading only past a 5-point drift to cut costs.',weakness:'A sharp fall mid-month waits for the next check.'},
 {id:'W04',name:'Dual momentum',engine:'portfolio',config:{method:'dual-momentum',rebalance:'quarterly',lookback:252,topN:2},idea:'Each quarter, hold the two best 12-month performers if their return is positive, otherwise cash.',weakness:'Rotates late at turning points, and few assets means few choices.'},
 {id:'W05',name:'Inverse volatility',engine:'portfolio',config:{method:'inverse-vol',rebalance:'monthly',lookback:63},idea:'Give calmer assets more weight, based on the last 63 days of volatility.',weakness:'Calm assets can fall together, and recent calm says little about the next shock.'},
 {id:'W10',name:'Circuit breaker',engine:'portfolio',config:{method:'trend',rebalance:'monthly',fast:50,slow:200,circuitBreakerPct:15,cooldownBars:21},idea:'Monthly trend, moving to cash after a 15% drawdown and waiting 21 sessions.',weakness:'Often sells near lows and can miss the rebound.'},
 {id:'W17',name:'Volatility-targeted trend',engine:'portfolio',config:{method:'trend',rebalance:'monthly',fast:50,slow:200,lookback:21,targetVolPct:10},idea:'Trend positions, scaled down when recent volatility runs above 10% a year. Never levered.',weakness:'Volatility can jump between checks, and low exposure trails strong rallies.'},
];

export const PORTFOLIO_METHOD_LABELS:Record<PortfolioMethod,string>={equal:'Equal weight',trend:'Trend (SMA)','dual-momentum':'Dual momentum','inverse-vol':'Inverse volatility'};

export function describePortfolio(p:PortfolioConfig){
 const decide={equal:'Equal weight across assets',trend:`${p.fast}-day SMA > ${p.slow}-day SMA, per asset`,'dual-momentum':`Top ${p.topN} by ${p.lookback}-day return, if positive`,'inverse-vol':`Weights from ${p.lookback}-day inverse volatility`}[p.method];
 return [decide,p.targetVolPct?`scaled to ${p.targetVolPct}% volatility`:'',p.driftBandPct?`${p.driftBandPct}-point drift band`:'',p.circuitBreakerPct?`cash after a ${p.circuitBreakerPct}% drawdown`:''].filter(Boolean).join(' · ');
}

/** A single-asset rule in the Lab's own wording (its DECIDE step), for saved runs and their summaries. */
export function describeStrategyRules(r:Pick<StrategyRules,'rule'|'guard'|'combine'|'fast'|'slow'>){
 if(r.rule==='hold')return 'Buy and hold benchmark';
 const decide=r.rule==='dip'?`Buy after a 5% fall in 5 sessions, hold until the ${r.fast}-day SMA`:r.rule==='trend'?`${r.fast}-day SMA above ${r.slow}-day SMA`:`Positive ${r.fast}-day momentum`;
 const guard=r.guard==='aboveSlow'?'price above slow SMA':r.guard==='positiveMomentum'?'positive momentum':'';
 return guard?`${decide} ${r.combine==='any'?'or':'and'} ${guard}`:decide;
}

/** The same rule as one sentence for a person. */
export function strategySentence(r:Partial<Pick<StrategyRules,'rule'|'guard'|'combine'|'fast'|'slow'>>){
 if(r.rule==='dip')return `Buy after a fall of 5% in 5 days and hold until the price is above its ${r.fast}-day average.`;
 const rule=r.rule==='trend'?`the ${r.fast}-day average is above the ${r.slow}-day average`:r.rule==='momentum'?`the price is above the price of ${r.fast} days before`:'';
 if(!rule)return 'Buy on the first day and hold.';
 const guard=r.guard==='aboveSlow'?`the price is above its ${r.slow}-day average`:r.guard==='positiveMomentum'?'the price has risen over that time':'';
 return `Hold while ${rule}${guard?` ${r.combine==='any'?'or':'and'} ${guard}`:''}; keep cash at other times.`;
}

const measurement=(result:PortfolioResult):StrategyMeasurement=>({returnPct:result.returnPct,maxDrawdownPct:result.maxDrawdownPct,costs:result.costs,observations:result.observations,startTime:result.startTime,endTime:result.endTime});

/** The same second look the single-rule lab gives: same frozen bars, no tuning. */
export function diagnosePortfolio(series:Record<string,DailyBar[]>,rules:PortfolioRules,result:PortfolioResult):StrategyDiagnostics{
 const stressFeeBps=Math.min(100,rules.feeBps+10),stressSlippageBps=Math.min(100,rules.slippageBps+10);
 const costStress=measurement(simulatePortfolio(series,{...rules,feeBps:stressFeeBps,slippageBps:stressSlippageBps}));
 const perAsset=Object.entries(series).map(([symbol,rows])=>({...measurement(simulatePortfolio({[symbol]:rows},{...rules,startTime:result.startTime,endTime:result.endTime})),symbol}));
 if(result.curve.length<30)return {splitTime:null,earlier:null,recent:null,costStress,perAsset,stressFeeBps,stressSlippageBps};
 const splitTime=result.curve[Math.floor(result.curve.length*.7)].time;
 return {splitTime,earlier:measurement(simulatePortfolio(series,{...rules,startTime:result.startTime,endTime:splitTime-1})),recent:measurement(simulatePortfolio(series,{...rules,startTime:splitTime})),costStress,perAsset,stressFeeBps,stressSlippageBps};
}

/** A small, disclosed grid around the idea's own parameter. Not a search for the best backtest. */
export function portfolioGrid(p:PortfolioConfig):PortfolioConfig[]{
 if(p.method==='trend')return [{fast:20,slow:50},{fast:50,slow:100},{fast:50,slow:200}].map(values=>({...p,...values}));
 if(p.method==='equal')return [p];
 return [21,63,126,252].map(lookback=>({...p,lookback}));
}

export function walkForwardPortfolio(series:Record<string,DailyBar[]>,rules:PortfolioRules,{mode='rolling',trainBars=126,testBars=42,purgeBars=1}:{mode?:WalkForwardMode;trainBars?:number;testBars?:number;purgeBars?:number}={}):WalkForwardReport<PortfolioConfig>{
 const {capital,feeBps,slippageBps,startTime,endTime:_end,...config}=rules;
 const first=Object.values(series)[0]||[];
 return walkForward<PortfolioConfig>({times:first.filter(row=>row.time>=startTime).map(row=>row.time),trainBars,testBars,purgeBars,mode,grid:portfolioGrid(config),
  measure:(parameters,from,to)=>simulatePortfolio(series,{...parameters,capital,feeBps,slippageBps,startTime:from,endTime:to})});
}
