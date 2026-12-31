import React,{Suspense,useDeferredValue,useEffect,useMemo,useRef,useState} from 'react';
import { lazy } from '../../../../platform/lazyView';
import InvestigationPin from '../../../investigations/ui/InvestigationPin';
import CapitalRing from '../../../../components/visual/CapitalRing';
import DistributionBars from '../../../../components/visual/DistributionBars';
import SimulationFan from '../../../../components/visual/SimulationFan';
import ValueBridge from '../../../../components/visual/ValueBridge';
import {compactMoney,outcomeTone} from '../../../../components/visual/dataVisuals';
import {useAppStore} from '../../../../store/useAppStore';
import {getValuationInputs} from '../lib/api';
import {marketResearchRequest,type MarketResearchRequest} from '../lib/marketResearchRequest';
import {buildDiscountRate,compareValuations,scenarioComparison,defaultAssumptions,latestCashBridge,readValuationRequest,simulateValuation,tradingMultiples,valuationFit,valuationResultId,valuationSummary,valueCompany,whatPriceRequires,type ValuationAssumptions,type ValuationFacts,valuationInstrument,valuationRecordId} from '../../shared/valuationModel';
import {valuationNodeScene} from '../../shared/valuationNodeScene';
import './companyValuation.css';

const NodeEngineCanvas=lazy(()=>import('../../../../components/nodeEngine/NodeEngineCanvas'));

type SliderKey='growthPct'|'fcfMarginPct'|'discountPct'|'terminalGrowthPct'|'years'|'uncertainty';
const SETTINGS:Array<{key:SliderKey;label:string;hint:string;min:number;max:number;step:number;unit:string}>=[
 {key:'growthPct',label:'Revenue growth',hint:'How fast sales grow each year at first. It fades toward long-run growth.',min:-10,max:30,step:.5,unit:'%'},
 {key:'fcfMarginPct',label:'Cash margin',hint:'Cash left from each 100 of sales after costs and investment.',min:-20,max:60,step:.5,unit:'%'},
 {key:'discountPct',label:'Discount rate',hint:'The return an investor wants. Higher makes future cash worth less today.',min:4,max:20,step:.1,unit:'%'},
 {key:'terminalGrowthPct',label:'Long-run growth',hint:'Growth forever after the forecast. It should stay near the wider economy.',min:0,max:5,step:.1,unit:'%'},
 {key:'years',label:'Forecast years',hint:'How many years are forecast one by one.',min:3,max:10,step:1,unit:''},
 {key:'uncertainty',label:'Uncertainty',hint:'How widely the futures vary around these settings. Your judgement, not a measurement.',min:.25,max:2,step:.25,unit:'×'},
];

/** What a company might be worth, read at a glance and open all the way down. Reads public
 * statements once the section is on screen, and starts no model. */
export default function CompanyValuation({symbol,onResearch}:{symbol:string;onResearch?(request:MarketResearchRequest):void}){
 const section=useRef<HTMLElement>(null),addAppData=useAppStore(state=>state.addAppData),keptResults=useAppStore(state=>state.storage['stock-valuations']);
 const [visible,setVisible]=useState(false),[attempt,setAttempt]=useState(0);
 const [state,setState]=useState<{status:'waiting'|'ready'|'failed';facts?:ValuationFacts;message?:string}>({status:'waiting'});
 const [compareIds,setCompareIds]=useState<string[]|null>(null);
 const [nodesOpen,setNodesOpen]=useState(false),[settings,setSettings]=useState<ValuationAssumptions|null>(null),[request,setRequest]=useState(''),[echo,setEcho]=useState(''),[kept,setKept]=useState('');
 useEffect(()=>{
  const element=section.current;
  if(!element||visible)return;
  if(typeof IntersectionObserver==='undefined'){setVisible(true);return;}
  const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))setVisible(true);},{rootMargin:'200px'});
  observer.observe(element);
  return()=>observer.disconnect();
 },[visible]);
 useEffect(()=>{
  if(!visible)return;
  const owner=new AbortController();
  setState({status:'waiting'});setSettings(null);setEcho('');setKept('');
  void getValuationInputs(symbol,owner.signal).then(facts=>{
   if(owner.signal.aborted)return;
   setState({status:'ready',facts});
   if(valuationFit(facts).fits)setSettings(defaultAssumptions(facts));
  }).catch(reason=>{if(!owner.signal.aborted)setState({status:'failed',message:reason instanceof Error?reason.message:'Company statements are unavailable.'});});
  return()=>owner.abort();
 },[symbol,visible,attempt]);

 const facts=state.facts,fit=facts?valuationFit(facts):null,deferred=useDeferredValue(settings);
 const start=useMemo(()=>facts&&fit?.fits?defaultAssumptions(facts):null,[facts,fit?.fits]);
 const result=useMemo(()=>facts&&deferred?valueCompany(facts,deferred):null,[facts,deferred]);
 const simulation=useMemo(()=>facts&&deferred?simulateValuation(facts,deferred):null,[facts,deferred]);
 const fan=useMemo(()=>simulation&&facts?simulation.paths.map(path=>({values:path.freeCashFlow,tone:outcomeTone(path.perShare,facts.price??simulation.median)})):[],[simulation,facts]);
 const nodeScene=useMemo(()=>{
  if(!nodesOpen||!facts||!deferred)return null;
  const all=simulateValuation(facts,deferred,{keptPaths:1600});
  return all&&valuationNodeScene({symbol,paths:all.paths,price:facts.price,source:facts.source,format:value=>`${facts.currency==='USD'?'$':''}${value.toFixed(2)}`});
 },[nodesOpen,facts,deferred,symbol]);
 const required=useMemo(()=>facts&&deferred?whatPriceRequires(facts,deferred):null,[facts,deferred]);
 const bridge=useMemo(()=>facts?latestCashBridge(facts):null,[facts]);
 const capital=useMemo(()=>facts?buildDiscountRate(facts):null,[facts]);
 const multiples=useMemo(()=>facts?tradingMultiples(facts):null,[facts]);
 const currency=facts?.currency,price=(value:number)=>`${currency==='USD'?'$':''}${value>=1000?value.toFixed(0):value.toFixed(2)}${currency&&currency!=='USD'?` ${currency}`:''}`;
 const money=useMemo(()=>(value:number)=>compactMoney(value,currency),[currency]);
 const xLabels=useMemo(()=>deferred?['Now',...Array.from({length:deferred.years},(_,index)=>`Year ${index+1}`)]:[],[deferred]);

 const shell=(content:React.ReactNode)=><section ref={section} className="stock-valuation ge-panel" aria-label={`What ${symbol} might be worth`} data-testid="company-valuation">{content}</section>;
 if(state.status==='waiting')return shell(<p role="status" className="stock-valuation-state">Reading {symbol}'s company statements…</p>);
 if(state.status==='failed')return shell(<div role="alert" className="stock-valuation-state"><span>{state.message}</span><button type="button" className="ge-btn ge-btn-small" onClick={()=>setAttempt(value=>value+1)}>Retry</button></div>);
 if(fit&&'reason' in fit)return shell(<div className="stock-valuation-state"><div><h3>What is {symbol} worth?</h3><p>{fit.reason}</p></div></div>);
 if(!facts||!settings)return shell(<p role="status" className="stock-valuation-state">Preparing the model…</p>);

 const update=(key:SliderKey,value:number)=>{setSettings(current=>current&&{...current,[key]:value});setKept('');};
 const apply=(event:React.FormEvent)=>{
  event.preventDefault();
  const read=readValuationRequest(request,settings);
  if(!read.understood){setEcho('I can change growth, margin, discount rate and long-run growth here. For anything else, use Ask about this.');return;}
  setSettings({...settings,...Object.fromEntries(read.changes.map(change=>[change.key,change.to]))});setKept('');
  setEcho(read.changes.map(change=>`${change.label} ${change.from}% to ${change.to}%`).join(' · '));setRequest('');
 };
 // The same colours as the chart: cool is above today's price, warm is below it.
 const againstToday=(value:number)=>facts.price?value>=facts.price?'high':'low':undefined;
 const gapPct=result&&facts.price?(result.perShare/facts.price-1)*100:null;
 const keep=()=>{
  if(!result)return;
  const instrument=valuationInstrument(facts),recordId=valuationRecordId(instrument),resultId=valuationResultId(instrument,facts,settings);
  // Changed settings or inputs are a new result; the last kept one for this listing is compared, not replaced.
  const previous=(keptResults||[]).filter((item:any)=>item.id!==resultId&&item.content?.instrument?.key===instrument.key&&item.content?.assumptions&&Number.isFinite(item.content?.result?.perShare))
   .sort((a:any,b:any)=>(b.timestamp||0)-(a.timestamp||0))[0] as any;
  const again=(keptResults||[]).some((item:any)=>item.id===resultId);
  const compared=previous?compareValuations({assumptions:previous.content.assumptions,perShare:previous.content.result.perShare},{assumptions:settings,perShare:result.perShare}):null;
  const since=compared?` Since the last kept result: ${[...compared.changes.map(change=>`${change.label.toLowerCase()} ${change.from} to ${change.to}`),compared.changes.length?'':'same settings on newer inputs'].filter(Boolean).join(', ')}; value per share ${price(compared.perShare.from)} to ${price(compared.perShare.to)}.`:'';
  // The instrument is the subject. Its issuer is named for reading only and stays a separate entity.
  const receipt=addAppData('stock-valuations',{id:resultId,type:'stock_valuation',scope:resultId,content:{
   series:recordId,resultId,...(previous?{previousResultId:previous.id,changesFromPrevious:compared}:{}),
   multiples:multiples&&{period:multiples.period,basis:multiples.basis,enterpriseValue:multiples.enterpriseValue,values:multiples.multiples.map(({key,value,status})=>({key,value,status}))},
   title:`${symbol} valuation`,summary:valuationSummary(facts,result,simulation),symbol,exchange:facts.exchange,currency:facts.currency,priceAtTime:facts.price,
   instrument:{key:instrument.key,symbol:instrument.symbol,mic:instrument.mic,assetClass:instrument.assetClass,currency:instrument.currency,providerNamespace:instrument.providerNamespace,exchangeLabel:instrument.exchangeLabel},
   ...(facts.issuerName?{issuer:{name:facts.issuerName,basis:'Provider display name. Not a resolved issuer identity and not merged with the instrument.'}}:{}),
   assumptions:settings,startingAssumptions:start,discountBuild:capital,result:{perShare:result.perShare,enterpriseValue:result.enterpriseValue,equityValue:result.equityValue,terminalShare:result.terminalShare,years:result.years},
   simulation:simulation&&{runs:simulation.runs,seed:simulation.seed,p5:simulation.p5,median:simulation.median,p95:simulation.p95,chanceAbovePrice:simulation.chanceAbovePrice},
   statements:facts.statements,source:facts.source,retrievedAt:facts.retrievedAt,
  }},{memory:{record:'calculation_receipt',labels:['Stock Desk','Valuation',symbol,instrument.mic==='XXXX'?'Unresolved listing':instrument.mic],titleFields:['content.title']},onDelivered:error=>setKept(error?`Kept on this device, but Unified Memory refused it: ${error.message}`:again?'This exact result was already kept.':`Kept as a new result in Unified Memory.${since}`)});
  setKept(receipt.status==='rejected'?'Kept on this device, but Unified Memory refused it.':'Saving to Unified Memory…');
 };
 const ask=()=>onResearch?.(marketResearchRequest(`Valuation · ${symbol}`,`Challenge this valuation of ${symbol}. Which of these settings is hardest to defend, what do recent filings and news say about it, and what would change the answer?`,{symbol,exchange:facts.exchange,currency:facts.currency,price:facts.price,assumptions:settings,perShare:result?.perShare,range:simulation&&{p5:simulation.p5,p95:simulation.p95},source:facts.source},[symbol]));
 const pitch=()=>onResearch?.(marketResearchRequest(`Pitch · ${symbol}`,`Draft a 10-slide pitch for ${symbol} from this valuation and retained evidence: thesis, the business, what the numbers say, the value range, what today's price requires, catalysts, risks, the bear case, what would prove it wrong, and the decision. Give one headline and three short lines per slide, cite a source for every fact, and label these settings as assumptions, not forecasts.`,{symbol,exchange:facts.exchange,currency:facts.currency,price:facts.price,assumptions:settings,perShare:result?.perShare,range:simulation&&{p5:simulation.p5,p95:simulation.p95}}));
 const windowEnd=new Date(),windowStart=new Date(windowEnd.getTime()-365*86400000);

 return shell(<>
  <header className="stock-valuation-head">
   <div>
    <h3>What {symbol} might be worth</h3>
    <p className="stock-valuation-number" data-testid="valuation-value">{result?price(result.perShare):'No answer'}</p>
    <p className="stock-valuation-line">{!result?'Long-run growth has to stay below the discount rate. Lower it or raise the discount rate.':gapPct===null?'From these settings.':`${Math.abs(gapPct)<1?'About the same as':`${Math.abs(gapPct).toFixed(0)}% ${gapPct>0?'above':'below'}`} today's ${price(facts.price!)}, if the settings below turn out right.`}</p>
    {required&&facts.price&&(required.growthPct!==null||required.discountPct!==null)&&<p className="stock-valuation-believe" data-testid="valuation-believe">For today's price to make sense, {required.growthPct!==null?<>revenue would need to start growing <strong>{required.growthPct}%</strong> a year</>:null}{required.growthPct!==null&&required.discountPct!==null?', or ':''}{required.discountPct!==null?<>investors would need to accept a <strong>{required.discountPct}%</strong> return</>:null}.</p>}
   </div>
   {simulation&&<dl className="stock-valuation-stats">
    <div data-tone={againstToday(simulation.p95)}><dt>High case</dt><dd>{price(simulation.p95)}</dd></div>
    <div><dt>Middle case</dt><dd>{price(simulation.median)}</dd></div>
    <div data-tone={againstToday(simulation.p5)}><dt>Low case</dt><dd>{price(simulation.p5)}</dd></div>
    {simulation.chanceAbovePrice!==null&&<div><dt>Futures above today</dt><dd>{Math.round(simulation.chanceAbovePrice*100)}%</dd></div>}
   </dl>}
  </header>
  {simulation&&<div className="stock-valuation-picture">
   <div><h4>{simulation.paths.length} of {simulation.runs} possible futures: yearly cash</h4><SimulationFan paths={fan} bands={simulation.bands} xLabels={xLabels} formatY={money} ariaLabel={`Free cash flow in ${simulation.runs} simulated futures. Middle case reaches ${money(simulation.bands.median.at(-1)!)} by the last year.`}/></div>
   <div><h4>What each future is worth per share</h4><DistributionBars bins={simulation.histogram} reference={facts.price} referenceLabel={facts.price?`Today ${price(facts.price)}`:undefined} format={price} ariaLabel={`Value per share from ${price(simulation.p5)} to ${price(simulation.p95)}`}/></div>
  </div>}
  <small>Each line is one possible future. Its colour shows what that future makes a share worth: warm is below today's price, cool is above. These are the settings played out, not a forecast or advice.</small>
  <details className="stock-valuation-nodes" onToggle={event=>setNodesOpen(event.currentTarget.open)}>
   <summary>See every future as a node</summary>
   {nodeScene&&<Suspense fallback={<p role="status">Building the nodes…</p>}><NodeEngineCanvas scene={nodeScene}/></Suspense>}
  </details>
  <form className="stock-valuation-ask" onSubmit={apply}>
   <input aria-label="Tell it what to change" placeholder="Tell it what to change, like: margins fall 3 points" value={request} onChange={event=>setRequest(event.target.value)}/>
   <button type="submit" className="ge-btn ge-btn-small" disabled={!request.trim()}>Change</button>
   {echo&&<span className="stock-valuation-echo" role="status">{echo}</span>}
  </form>
  <div className="stock-valuation-settings">
   {SETTINGS.map(setting=>{const value=settings[setting.key],original=start?.[setting.key];return <label key={setting.key} className="stock-valuation-setting">
    <div><span>{setting.label}</span><strong>{value}{setting.unit}</strong></div>
    <input type="range" min={setting.min} max={setting.max} step={setting.step} value={value} onChange={event=>update(setting.key,Number(event.target.value))}/>
    <small>{setting.hint}{original!==undefined&&original!==value?<> <button type="button" onClick={event=>{event.preventDefault();update(setting.key,original);}}>Back to {original}{setting.unit}</button></>:null}</small>
   </label>;})}
  </div>
  {result&&result.terminalShare>.75&&<p className="stock-valuation-warn">{Math.round(result.terminalShare*100)}% of this value sits beyond the forecast years, so long-run growth and the discount rate decide most of the answer.</p>}
  <div className="stock-valuation-working">
   {bridge&&<div className="stock-valuation-block"><h4>How sales became cash, {bridge.fiscalYearEnd.slice(0,4)}</h4><ValueBridge steps={bridge.steps} format={money} ariaLabel={`From ${money(bridge.steps[0].value)} revenue to ${money(bridge.steps.at(-1)!.value)} free cash flow`}/></div>}
   {capital&&<div className="stock-valuation-block"><h4>Where the starting discount rate comes from</h4><div className="stock-valuation-capital">
    <CapitalRing equityWeight={capital.equityWeight} valuePct={capital.waccPct}/>
    <div>
     <code><i style={{background:'var(--ge-check)'}}/>Equity {Math.round(capital.equityWeight*100)}% at {capital.costOfEquityPct.toFixed(1)}%</code>
     <code><i style={{background:'#d8ae6c'}}/>Debt {Math.round(capital.debtWeight*100)}% at {capital.costOfDebtPct.toFixed(1)}%, less {capital.taxPct.toFixed(0)}% tax</code>
     <small>Equity is {Number.isFinite(facts.riskFreePct)?`the ${capital.riskFreePct.toFixed(2)}% 10-year Treasury yield${facts.riskFreeDate?` on ${facts.riskFreeDate}`:''}`:`an assumed ${capital.riskFreePct.toFixed(1)}% (the 10-year yield did not load)`} plus beta {capital.beta.toFixed(2)} times a {capital.equityPremiumPct}% premium. The premium is a typical assumption, not a reported figure. {capital.costOfDebtReported?'Debt cost is reported interest over total debt.':'Debt cost is an assumption: Treasury plus 1.5 points.'}</small>
    </div>
   </div></div>}
   {multiples&&<div className="stock-valuation-block"><h4>Trading multiples{multiples.period?`, ${multiples.period.replace('Fiscal year ending','fiscal year to')}`:''}</h4>
    <dl className="stock-valuation-multiples">{multiples.multiples.map(item=><div key={item.key}><dt>{item.label}</dt>
     <dd data-status={item.status}>{item.status==='value'?`${item.value!.toFixed(1)}×`:item.status==='not-meaningful'?'Not meaningful':'Unavailable'}</dd>
     <small>{item.status==='value'?`${item.numerator} ÷ ${item.denominator}`:item.reason}</small></div>)}</dl>
    <small>{multiples.basis}</small>
   </div>}
  </div>
  <ScenarioCompare symbol={symbol} facts={facts} settings={settings} result={result} simulation={simulation} keptResults={keptResults} selected={compareIds} onSelect={setCompareIds}/>
  <footer className="stock-valuation-foot">
   <small>{facts.source}, read {new Date(facts.retrievedAt).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}. Past statements only. {kept}</small>
   {onResearch&&<button type="button" className="ge-btn ge-btn-small" onClick={ask}>Ask about this</button>}
   {onResearch&&<button type="button" className="ge-btn ge-btn-small" onClick={pitch}>Draft a pitch</button>}
   <button type="button" className="ge-btn ge-btn-small" disabled={!result} onClick={keep}>Keep this valuation</button>
   <InvestigationPin context={{kind:'market',title:`${symbol} valuation inputs`,symbol,timeRange:{basis:'observation',start:windowStart.toISOString(),end:windowEnd.toISOString()}}}/>
  </footer>
 </>);
}

/** Kept scenarios for this listing side by side with the current settings (22 Nov). Read from what was kept; nothing
 * is recalculated, and a column on different inputs is marked so the settings are not credited with that difference. */
function ScenarioCompare({symbol,facts,settings,result,simulation,keptResults,selected,onSelect}:{symbol:string;facts:ValuationFacts;settings:ValuationAssumptions|null;result:ReturnType<typeof valueCompany>|null;
 simulation:ReturnType<typeof simulateValuation>|null;keptResults:any[]|undefined;selected:string[]|null;onSelect:(ids:string[]|null)=>void}){
 const instrument=valuationInstrument(facts);
 const kept=(keptResults||[]).filter((item:any)=>item.content?.instrument?.key===instrument.key&&item.content?.assumptions&&Number.isFinite(item.content?.result?.perShare))
  .sort((a:any,b:any)=>(b.timestamp||0)-(a.timestamp||0));
 if(!kept.length||!settings||!result)return null;
 const currentId=valuationResultId(instrument,facts,settings),currentKept=kept.some((item:any)=>item.id===currentId);
 const choice=(selected||kept.filter((item:any)=>item.id!==currentId).slice(0,currentKept?2:1).map((item:any)=>item.id)).filter(id=>kept.some((item:any)=>item.id===id)).slice(0,4);
 const toggle=(id:string)=>onSelect(choice.includes(id)?choice.filter(item=>item!==id):[...choice,id].slice(-4));
 const when=(item:any)=>{const at=new Date(item.timestamp||item.content?.retrievedAt||NaN);return Number.isFinite(at.getTime())?at.toLocaleDateString([], {month:'short',day:'numeric'})+' '+at.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}):'date not kept';};
 // Numbered in the order they were kept, so two results kept in the same minute stay distinguishable.
 const number=(id:string)=>kept.length-kept.findIndex((item:any)=>item.id===id);
 const columns=[...(currentKept?[]:[{id:currentId,label:'Current (not kept)',current:true,assumptions:settings,perShare:result.perShare,range:simulation?{p5:simulation.p5,p95:simulation.p95}:null,priceAtTime:facts.price,retrievedAt:facts.retrievedAt,source:facts.source,statements:facts.statements}]),
  ...choice.map(id=>{const item=kept.find((value:any)=>value.id===id)!;return {id,label:`${id===currentId?'Current, kept':'Kept'} #${number(id)} · ${when(item)}`,assumptions:item.content.assumptions,perShare:item.content.result.perShare,
   range:item.content.simulation?{p5:item.content.simulation.p5,p95:item.content.simulation.p95}:null,priceAtTime:item.content.priceAtTime,retrievedAt:item.content.retrievedAt,source:item.content.source,statements:item.content.statements};})];
 const table=scenarioComparison(columns);
 const show=(value:number|string|null,unit:string)=>value===null?'Not kept':unit==='%'?`${value}%`:unit==='years'?`${value} years`:unit==='times'?`${value}×`:unit==='money'?`${Number(value).toFixed(2)} ${facts.currency||''}`.trim():String(value);
 return <details className="stock-valuation-block stock-valuation-compare"><summary>Compare scenarios ({kept.length} kept for {symbol})</summary>
  <div className="stock-valuation-compare-pick" role="group" aria-label="Kept results to compare">
   {kept.slice(0,12).map((item:any)=><label key={item.id}><input type="checkbox" checked={choice.includes(item.id)} onChange={()=>toggle(item.id)}/>#{number(item.id)} · {item.id===currentId?'current settings · ':''}{when(item)} · {Number(item.content.result.perShare).toFixed(2)} {facts.currency||''}</label>)}
  </div>
  {columns.length>1?<table className="stock-valuation-compare-table"><thead><tr><th scope="col">Setting</th>{columns.map(column=><th key={column.id} scope="col">{column.label}</th>)}</tr></thead>
   <tbody>{table.rows.map(row=><tr key={row.key}><th scope="row">{row.label}</th>{row.values.map((value,index)=><td key={columns[index].id} data-differs={row.differs[index]||undefined}>{show(value,row.unit)}</td>)}</tr>)}</tbody></table>
   :<p>Choose a kept result to compare with.</p>}
  <small>{table.note} Marked cells differ from the first column. Values are as kept; nothing is recalculated.</small>
 </details>;
}
