import type {FlowItem,FlowLink,FlowStage} from '../../../components/flow/stageFlowLayout';
import type {StrategyDiagnostics} from './strategyDiagnostics';
import type {SimulationResult} from './strategySimulation';

const pct=(value:number)=>`${value>0?'+':''}${value.toFixed(2)}%`;
const plural=(value:number,one:string)=>`${value.toLocaleString()} ${value===1?one:one+'s'}`;
const MAX_SYMBOLS=6;

/** One measured run from its price history to its saved record, in the order it actually happened.
 * Every value comes from the run, so a run without checks or history simply shows fewer steps. */
export function strategyRunFlow({symbols,barCounts,ruleLabel,feeBps,slippageBps,result,report,saved,dataHash,tradesOmitted=0}:{
 symbols:string[];barCounts?:Record<string,number>|null;ruleLabel:string;feeBps:number;slippageBps:number;
 result:SimulationResult;tradesOmitted?:number;report?:StrategyDiagnostics;saved:boolean;dataHash:string;
}){
 const shown=symbols.slice(0,MAX_SYMBOLS);
 const history:FlowItem[]=shown.map(symbol=>({id:'history:'+symbol,stage:'history',title:symbol,meta:barCounts?.[symbol]!==undefined?plural(barCounts[symbol],'daily bar'):'Bars not kept with this run',status:'done'}));
 if(symbols.length>shown.length)history.push({id:'history:more',stage:'history',title:`${symbols.length-shown.length} more`,meta:'Also read',status:'done'});
 const checks:FlowItem[]=report?[
  {id:'check:costs',stage:'checks',title:'Higher costs',meta:`${pct(report.costStress.returnPct)} at ${report.stressFeeBps} + ${report.stressSlippageBps} bps`,status:'done'},
  ...(report.earlier&&report.recent?[{id:'check:split',stage:'checks',title:'Earlier and recent',meta:`${pct(report.earlier.returnPct)} then ${pct(report.recent.returnPct)}`,status:'done' as const}]:[]),
 ]:[];
 const items:FlowItem[]=[
  ...history,
  {id:'rules',stage:'rules',title:ruleLabel,meta:`${feeBps} bps fee · ${slippageBps} bps slippage`,status:'done'},
  {id:'simulation',stage:'simulation',title:'Daily simulation',meta:`${plural(result.observations,'session')} · ${plural(result.trades.length+tradesOmitted,'trade')}`,status:'done'},
  {id:'result',stage:'result',title:pct(result.returnPct),meta:`Buy and hold ${pct(result.benchmarkPct)}`,status:'done'},
  {id:'drawdown',stage:'result',title:'Largest drawdown',meta:`${result.maxDrawdownPct.toFixed(2)}%`,status:'done'},
  ...checks,
  {id:'record',stage:'record',title:saved?'Saved':'Not saved yet',meta:`Fingerprint ${dataHash.slice(0,12)}`,status:saved?'done':'waiting'},
 ];
 const stages:FlowStage[]=[
  {id:'history',title:'Price history',meta:plural(symbols.length,'symbol')},
  {id:'rules',title:'Rules'},
  {id:'simulation',title:'Simulation'},
  {id:'result',title:'Result'},
  ...(checks.length?[{id:'checks',title:'Checks',meta:plural(checks.length,'check')}]:[]),
  {id:'record',title:'Record'},
 ];
 const links:FlowLink[]=[];
 stages.forEach((stage,index)=>{
  const next=stages[index+1];
  if(!next)return;
  for(const from of items.filter(item=>item.stage===stage.id))for(const to of items.filter(item=>item.stage===next.id))links.push({from:from.id,to:to.id});
 });
 return {stages,items,links};
}
