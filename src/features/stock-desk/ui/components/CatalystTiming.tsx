import {readPriceBars} from '../../shared/candleEvidence';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import {X} from 'lucide-react';
import InvestigationPin from '../../../investigations/ui/InvestigationPin';
import {getCandles,getCompanyProfile,type CompanyProfile,type NewsArticle} from '../lib/api';
import {getQuoteDisplayStatus,type QuoteStatusInput} from '../lib/quoteStatus';
import {marketResearchRequest,type MarketResearchRequest} from '../lib/marketResearchRequest';
import {instrumentLabel,priceComparability,timingBars,timingRows,timingWindows,type InstrumentIdentity,type TimingBars,type TimingMove} from '../../shared/catalystTiming';
import './catalystTiming.css';
import DateField from '../../../../components/ui/DateField';

const DAY=86400,HOURLY_LIMIT=120*DAY;
// SPY against itself would measure nothing.
const defaultBenchmark=(symbol:string)=>symbol==='SPY'?'QQQ':'SPY';
const when=(seconds:number)=>new Date(seconds*1000).toLocaleString([],{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
const signed=(value:number,unit='%')=>`${value>0?'+':''}${value.toFixed(2)}${unit}`;
const iso=(seconds:number)=>new Date(seconds*1000).toISOString();

function Move({move,missing}:{move:TimingMove|null;missing:string}){
 if(!move)return <td className="catalyst-missing">{missing}</td>;
 return <td title={`${when(move.fromTime)} to ${when(move.toTime)}`}><strong>{signed(move.pct)}</strong><small>{move.fromClose.toFixed(2)} to {move.toClose.toFixed(2)}</small></td>;
}

/** Sets a report's publication time against the event time and the prices around both. Reads
 * public price history only, and starts nothing else. */
export default function CatalystTiming({symbol,profile,article,quote,onClose,onResearch}:{symbol:string;profile:CompanyProfile;article:NewsArticle;quote?:QuoteStatusInput;onClose():void;onResearch?(request:MarketResearchRequest):void}){
 const heading=useRef<HTMLHeadingElement>(null);
 const [eventDate,setEventDate]=useState(''),[eventTime,setEventTime]=useState(''),[benchmarkText,setBenchmarkText]=useState(()=>defaultBenchmark(symbol)),[benchmarkSymbol,setBenchmarkSymbol]=useState(()=>defaultBenchmark(symbol)),[attempt,setAttempt]=useState(0);
 const [state,setState]=useState<{status:'loading'|'ready'|'failed';target?:TimingBars;benchmark?:TimingBars|null;benchmarkProfile?:CompanyProfile|null;source?:string}>({status:'loading'});
 const publishedAt=article.datetime,parsedEvent=eventDate?Math.floor(new Date(`${eventDate}T${eventTime||'00:00'}`).getTime()/1000):NaN,occurredAt=Number.isFinite(parsedEvent)?parsedEvent:undefined;
 const earliest=Math.min(publishedAt,occurredAt??publishedAt),fromDay=Math.floor(earliest/DAY)-7;
 useEffect(()=>{heading.current?.focus();heading.current?.scrollIntoView({block:'nearest'});},[article.id]);
 useEffect(()=>{
  const control=new AbortController(),now=Math.floor(Date.now()/1000),hourly=now-fromDay*DAY<HOURLY_LIMIT,resolution=hourly?'60':'D',barSeconds=hourly?3600:DAY;
  setState({status:'loading'});
  void Promise.allSettled([getCandles(symbol,resolution,fromDay*DAY,now,control.signal),getCandles(benchmarkSymbol,resolution,fromDay*DAY,now,control.signal),getCompanyProfile(benchmarkSymbol,control.signal)]).then(([own,other,otherProfile])=>{
   if(control.signal.aborted)return;
   const toTimeline=(raw: Awaited<ReturnType<typeof getCandles>>)=>{
    const {rows}=readPriceBars(raw);
    return rows.length?timingBars({t:rows.map(row=>row.time),c:rows.map(row=>row.close)},barSeconds):null;
   };
   const target=own.status==='fulfilled'?toTimeline(own.value):null;
   if(!target||own.status==='rejected'){setState({status:'failed'});return;}
   setState({status:'ready',target,benchmark:other.status==='fulfilled'?toTimeline(other.value):null,benchmarkProfile:otherProfile.status==='fulfilled'?otherProfile.value:null,source:own.value.source});
  });
  return()=>control.abort();
 },[symbol,benchmarkSymbol,fromDay,attempt]);
 const targetIdentity:InstrumentIdentity={symbol,exchange:profile.exchange||undefined,currency:profile.currency||undefined};
 const benchmarkIdentity:InstrumentIdentity={symbol:benchmarkSymbol,exchange:state.benchmarkProfile?.exchange||undefined,currency:state.benchmarkProfile?.currency||undefined};
 const comparability=state.status==='ready'?priceComparability(targetIdentity,benchmarkIdentity):null;
 const rows=useMemo(()=>state.target?timingRows({target:state.target,benchmark:state.benchmark,windows:timingWindows(publishedAt,occurredAt),comparable:Boolean(comparability?.comparable)}):[],[state.target,state.benchmark,publishedAt,occurredAt,comparability?.comparable]);
 const quoteStatus=getQuoteDisplayStatus(quote);
 const notes=[
  !comparability?undefined:'reason' in comparability?comparability.reason:comparability.note,
  state.status==='ready'&&!state.benchmark?`No price history came back for ${benchmarkSymbol}.`:undefined,
  occurredAt!==undefined&&!eventTime?'No event time entered, so the event is measured from the last close before that day.':undefined,
  rows.some(row=>row.calendarsDiffer)?'The two trading calendars differ here, so no difference is given.':undefined,
  state.target?.barSeconds===DAY?'This report is old enough that only daily closes are used, so they can\'t separate news before or after that day\'s close.':undefined,
  quoteStatus.quality!=='live'?`${symbol}'s latest quote is ${quoteStatus.label.toLowerCase()}, and the latest close may lag with it.`:undefined,
 ].filter((note):note is string=>Boolean(note));
 const pinContext=useMemo(()=>{try{new URL(article.url);}catch{return null;}
  return {kind:'article' as const,title:article.headline||article.summary||symbol,url:article.url,timeRange:occurredAt===undefined?{basis:'publication' as const,start:iso(publishedAt),end:iso(publishedAt)}:{basis:'event' as const,start:iso(Math.min(occurredAt,publishedAt)),end:iso(Math.max(occurredAt,publishedAt))}};
 },[article,occurredAt,publishedAt,symbol]);
 const ask=()=>onResearch?.(marketResearchRequest(`Report timing · ${symbol}`,`Did this report explain the move in ${symbol}? Check when the event happened against when it was published, and give other explanations for the move.`,{symbol,exchange:profile.exchange||null,currency:profile.currency||null,benchmark:benchmarkSymbol,report:{title:article.headline,url:article.url,source:article.source,publishedAt:iso(publishedAt),enteredEventTime:occurredAt===undefined?null:iso(occurredAt)},windows:rows.map(row=>({label:row.window.label,target:row.target,benchmark:row.benchmark,differencePoints:row.relativePoints}))},[symbol,benchmarkSymbol]));
 return <section className="catalyst-timing ge-panel" aria-label="Price around this report" data-testid="catalyst-timing">
  <header><div><h3 ref={heading} tabIndex={-1}>Price around this report</h3><p title={article.headline}>{article.headline||article.summary}</p></div><button type="button" className="ge-btn ge-btn-small" aria-label="Close price timing" onClick={onClose}><X aria-hidden="true"/></button></header>
  <div className="catalyst-inputs">
   <div><span>Published</span><strong>{when(publishedAt)}</strong><small>{article.source||'Source unknown'}, as the feed reported it</small></div>
   <div role="group" aria-label="Event happened"><span>Event happened</span><span className="catalyst-benchmark"><DateField aria-label="Event date" value={eventDate} onValueChange={setEventDate}/><input type="time" aria-label="Event time, optional" value={eventTime} onChange={event=>setEventTime(event.target.value)}/></span><small>The feed only gives publication time. Enter this from the report. The time is optional.</small></div>
   <form onSubmit={event=>{event.preventDefault();const next=benchmarkText.trim().toUpperCase();if(next)setBenchmarkSymbol(next);}}><label><span>Compare with</span><span className="catalyst-benchmark"><input aria-label="Compare with symbol" value={benchmarkText} onChange={event=>setBenchmarkText(event.target.value)}/><button type="submit" className="ge-btn ge-btn-small">Compare</button></span></label><small>{state.status==='ready'?instrumentLabel(benchmarkIdentity):'Same currency only'}</small></form>
  </div>
  {state.status==='loading'&&<LoadingSkeleton label="Reading price history" shape="block" height={120} />}
  {state.status==='failed'&&<p role="alert" className="catalyst-status">Price history for {symbol} isn't available. <button type="button" className="ge-btn ge-btn-small" onClick={()=>setAttempt(value=>value+1)}>Retry</button></p>}
  {state.status==='ready'&&<table><thead><tr><th scope="col">Window</th><th scope="col">{instrumentLabel(targetIdentity)}</th><th scope="col">{instrumentLabel(benchmarkIdentity)}</th><th scope="col">Difference</th></tr></thead>
   <tbody>{rows.map(row=><tr key={row.window.id}><th scope="row">{row.window.label}</th><Move move={row.target} missing={typeof row.window.to==='number'?'No close between':'No close yet'}/>{comparability?.comparable?<Move move={row.benchmark} missing={typeof row.window.to==='number'?'No close between':'No close yet'}/>:<td className="catalyst-missing">Not compared</td>}<td>{row.relativePoints===null?<span className="catalyst-missing">—</span>:<strong>{signed(row.relativePoints,' pts')}</strong>}</td></tr>)}</tbody></table>}
  {notes.length>0&&<ul className="catalyst-notes">{notes.map(note=><li key={note}>{note}</li>)}</ul>}
  <footer><small>{state.source?`Closes from ${state.source}. `:''}These are price moves around a date. They don't show the report caused them.</small>{onResearch&&<button type="button" className="ge-btn ge-btn-small" onClick={ask}>Ask about this</button>}{pinContext&&<InvestigationPin context={pinContext}/>}</footer>
 </section>;
}
