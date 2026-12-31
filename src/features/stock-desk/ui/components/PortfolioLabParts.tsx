import React,{useState,type InputHTMLAttributes} from 'react';
import type {PortfolioMethod,RebalanceSchedule} from '../../shared/portfolioSimulation';
import {PORTFOLIO_METHOD_LABELS,walkForwardPortfolio,type PortfolioConfig} from '../../shared/strategyRecipes';
import type {PortfolioRules} from '../../shared/portfolioSimulation';
import type {DailyBar} from '../../shared/strategySimulation';
import type {WalkForwardMode,WalkForwardReport} from '../../shared/walkForward';

/** A number field that keeps what is typed, so it can be emptied or begun with "-". Only a readable number is passed
 * on; `data-unread` marks a field that shows none, so a run can wait for it. */
export function NumberField({value,onValue,...input}:{value:number;onValue(next:number):void}&Omit<InputHTMLAttributes<HTMLInputElement>,'value'|'onChange'|'type'>){
 const [draft,setDraft]=useState<{text:string;of:number}|null>(null),text=draft&&Object.is(draft.of,value)?draft.text:String(value);
 return <input {...input} type="number" value={text} data-unread={text.trim()===''||undefined} onChange={event=>{
  const next=event.target.value,read=next.trim()===''?NaN:Number(next),readable=Number.isFinite(read);
  setDraft({text:next,of:readable?read:value});if(readable)onValue(read);
 }}/>;
}
const percent=(value:number)=>`${value>=0?'+':''}${value.toFixed(2)}%`;
const date=(time:number)=>new Date(time*1000).toISOString().slice(0,10);

/** The target-weight controls, in the lab's existing control grid. */
export function PortfolioControls({value,onChange}:{value:PortfolioConfig;onChange(next:PortfolioConfig):void}){
 const set=<K extends keyof PortfolioConfig>(key:K,next:PortfolioConfig[K])=>onChange({...value,[key]:next});
 return <>
  <label>Weighting method<select aria-label="Weighting method" value={value.method} onChange={event=>set('method',event.target.value as PortfolioMethod)}>
   {(Object.keys(PORTFOLIO_METHOD_LABELS) as PortfolioMethod[]).map(method=><option key={method} value={method}>{PORTFOLIO_METHOD_LABELS[method]}</option>)}
  </select></label>
  <label>Rebalance<select aria-label="Rebalance schedule" value={value.rebalance} onChange={event=>set('rebalance',event.target.value as RebalanceSchedule)}>
   <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option>
  </select></label>
  {value.method==='trend'&&<>
   <label>Fast average · days<NumberField aria-label="Fast average" min={2} max={199} value={value.fast} onValue={next=>set('fast',next)}/></label>
   <label>Slow average · days<NumberField aria-label="Slow average" min={3} max={250} value={value.slow} onValue={next=>set('slow',next)}/></label>
  </>}
  {(value.method==='dual-momentum'||value.method==='inverse-vol'||value.targetVolPct>0)&&<label>Lookback · days<NumberField aria-label="Lookback" min={2} max={300} value={value.lookback} onValue={next=>set('lookback',next)}/></label>}
  {value.method==='dual-momentum'&&<label>Assets to hold<NumberField aria-label="Assets to hold" min={1} max={8} value={value.topN} onValue={next=>set('topN',next)}/></label>}
  <label>Drift band · points<NumberField aria-label="Drift band" min={0} max={100} value={value.driftBandPct} onValue={next=>set('driftBandPct',next)}/></label>
  <label>Volatility target · % (0 = off)<NumberField aria-label="Volatility target" min={0} max={100} value={value.targetVolPct} onValue={next=>set('targetVolPct',next)}/></label>
  <label>Move to cash at drawdown · % (0 = off)<NumberField aria-label="Circuit breaker" min={0} max={100} value={value.circuitBreakerPct} onValue={next=>set('circuitBreakerPct',next)}/></label>
  {value.circuitBreakerPct>0&&<label>Cooldown · sessions<NumberField aria-label="Cooldown" min={0} max={300} value={value.cooldownBars} onValue={next=>set('cooldownBars',next)}/></label>}
 </>;
}

const chosenLabel=(chosen:PortfolioConfig)=>chosen.method==='trend'?`${chosen.fast}/${chosen.slow} day`:chosen.method==='equal'?'Equal weight':`${chosen.lookback} day`;

/** Runs only when asked, on the bars already loaded. No extra provider or model request. */
export function WalkForwardPanel({bars,rules}:{bars:Record<string,DailyBar[]>|null;rules:PortfolioRules}){
 const [mode,setMode]=useState<WalkForwardMode>('rolling'),[report,setReport]=useState<WalkForwardReport<PortfolioConfig>|null>(null),[error,setError]=useState('');
 const run=()=>{
  if(!bars)return;
  try{setError('');setReport(walkForwardPortfolio(bars,rules,{mode}));}
  catch(reason){setReport(null);setError(reason instanceof Error?reason.message:'The check could not run.');}
 };
 return <section className="stock-walk-forward" aria-label="On prices that it did not see">
  <header>
   <h3>On prices that it did not see</h3>
   <div className="stock-walk-actions">
    <select aria-label="Walk-forward window" value={mode} onChange={event=>{setMode(event.target.value as WalkForwardMode);setReport(null);}}><option value="rolling">Last months only</option><option value="expanding">All months before</option></select>
    <button type="button" className="ge-btn ge-btn-small" disabled={!bars} onClick={run}>{report?'Run again':'Run check'}</button>
   </div>
  </header>
  {!bars&&<p>Run the simulation again first: a saved run keeps its result, not its prices.</p>}
  {error&&<p role="alert">{error}</p>}
  {report&&<>
   <div className="stock-walk-summary">
    <div><small>All these periods together</small><strong>{percent(report.outOfSampleReturnPct)}</strong></div>
    <div><small>Buy and hold, same periods</small><strong>{percent(report.outOfSampleBenchmarkPct)}</strong></div>
    <div><small>Better than buy and hold</small><strong>{report.foldsBeatingBenchmark} of {report.folds.length}</strong></div>
    <div><small>Settings tried</small><strong>{report.parameterSetsTried}</strong></div>
   </div>
   <div className="stock-table-wrap"><table><thead><tr><th>Settings chosen on</th><th>Tested on</th><th>Chosen</th><th>Before</th><th>In the test</th><th>Buy and hold</th></tr></thead>
    <tbody>{report.folds.map(fold=><tr key={fold.testStart}><td>Prices up to {date(fold.trainEnd)}</td><td>{date(fold.testStart)} to {date(fold.testEnd)}</td><td>{chosenLabel(fold.chosen)}</td><td>{percent(fold.trainReturnPct)}</td><td>{percent(fold.testReturnPct)}</td><td>{percent(fold.testBenchmarkPct)}</td></tr>)}</tbody></table></div>
   <p>{report.selection} is chosen for each period, then measured on the next {report.testBars} trading days, after a gap of {report.purgeBars} days. {report.failures?`${report.failures} ${report.failures===1?'setting':'settings'} could not be measured. `:''}More tries make a good result less meaningful. This describes the past only.</p>
  </>}
 </section>;
}

export type ComparableRun={id:string;createdAt:number;symbols:string[];ruleLabel:string;startTime:number;endTime:number;returnPct:number;benchmarkPct:number;maxDrawdownPct:number;costs:number;initialCapital:number};
/** Side by side, with a warning when two runs didn't measure the same thing. */
export function RunComparison({runs}:{runs:ComparableRun[]}){
 const same=(pick:(run:ComparableRun)=>string)=>new Set(runs.map(pick)).size===1;
 const comparable=same(run=>run.symbols.join())&&same(run=>`${run.startTime}-${run.endTime}`);
 const rows:Array<[string,(run:ComparableRun)=>string]>=[
  ['Assets',run=>run.symbols.join(' · ')],['Rule',run=>run.ruleLabel],['Measured',run=>`${date(run.startTime)} to ${date(run.endTime)}`],
  ['Return',run=>percent(run.returnPct)],['Buy and hold',run=>percent(run.benchmarkPct)],['Largest fall',run=>run.maxDrawdownPct.toFixed(2)+'%'],['Costs, % of capital',run=>(run.costs/run.initialCapital*100).toFixed(2)+'%'],
 ];
 return <section className="stock-run-comparison" aria-label="Compare runs">
  {!comparable&&<p role="status">These runs used different assets or dates, so their results aren't directly comparable.</p>}
  <div className="stock-table-wrap"><table><thead><tr><th/>{runs.map(run=><th key={run.id}>{new Date(run.createdAt).toLocaleDateString()}</th>)}</tr></thead>
   <tbody>{rows.map(([label,value])=><tr key={label}><th scope="row">{label}</th>{runs.map(run=><td key={run.id}>{value(run)}</td>)}</tr>)}</tbody></table></div>
 </section>;
}
