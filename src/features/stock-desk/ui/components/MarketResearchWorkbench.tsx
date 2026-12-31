import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import React,{useEffect,useMemo,useState} from 'react';
import {Search,RefreshCw,BarChart3} from 'lucide-react';
import {getQuote,resolveMarketSymbol,type Quote} from '../lib/api';
import {formatQuoteMove,getQuoteDisplayStatus} from '../lib/quoteStatus';
import type {MarketHistory} from '../../contracts/researchHistory';
import {checkedHistory} from '../../shared/historyAdmission';
import {researchMarketSymbol} from '../../../../shared/researchMarket';
import MarketChart from './MarketChart';
import './marketResearch.css';

function recorded(history:MarketHistory) {
  try{
    const {data:{points},dates}=checkedHistory(history,history);
    const prices=points.map(point=>point.close),low=Math.min(...prices),high=Math.max(...prices);
    const times=dates.map(date=>Date.parse(date));
    const duration=times.at(-1)!-times[0];
    const coords=points.map(({close},i)=>({
      x:duration?100*(times[i]-times[0])/duration:50,
      y:high===low?50:100*(1-(close-low)/(high-low)),
    }));
    return {dates,coords,low,high,points};
  }catch{return null;}
}

function RecordedHistory({history}:{history:MarketHistory}) {
  const fill=React.useId().replaceAll(':','');
  const series=useMemo(()=>recorded(history),[history]);
  const [selected,setSelected]=useState<number>();
  if(!series)return <p role="status">The saved series cannot be verified. No substitute prices were loaded.</p>;
  const {points,dates,coords,low,high}=series;
  const index=Math.min(selected??points.length-1,points.length-1);
  const here=coords[index];
  const nearest=(e: React.PointerEvent<HTMLDivElement>)=>{
    const rect=e.currentTarget.getBoundingClientRect();
    if(!rect.width)return;
    const x=(e.clientX-rect.left)/rect.width*100;
    let a=0,b=coords.length-1;
    while(a<b) {
      const mid=(a+b)>>>1;
      if(x<=(coords[mid].x+coords[mid+1].x)/2)b=mid;
      else a=mid+1;
    }
    if(a!==index)setSelected(a);
  };
  const label=dates[index]+' · '+points[index].close+' '+history.currency;
  return <>
    <div className="market-research-summary market-recorded-summary">
      <strong>{points[index].close}</strong><span>{history.currency} · {dates[index]}</span>
      <small>{points.length} {history.interval==='1wk'?'weekly':'daily'} {points.length===1?'close':'closes'} · {history.exchangeTimezone||'UTC'}</small>
    </div>
    <div className="market-research-chart market-recorded">
      <div className="market-recorded-source">
        <strong>{history.source} {history.citationId&&'['+history.citationId+']'}</strong>
        <span>{history.basis==='provider_close'?'Provider closes':'Unadjusted closes'}</span>
      </div>
      <div className="market-recorded-data">
        <div className="market-recorded-plot" onPointerDown={nearest}
          onPointerMove={event=>{if(event.buttons===1)nearest(event);}}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img"
            aria-label={history.symbol+' recorded closes from '+dates[0]+' to '+dates.at(-1)+', low '+low+', high '+high+' '+history.currency}>
            <defs>
              <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity=".24"/>
                <stop offset="1" stopColor="currentColor" stopOpacity=".02"/>
              </linearGradient>
            </defs>
            <path d="M0 0H100 M0 50H100 M0 100H100" vectorEffect="non-scaling-stroke" stroke="currentColor" opacity=".25" strokeDasharray="3 4"/>
            {coords.length>1&&<>
              <polygon points={'0,100 '+coords.map(({x,y})=>x+','+y).join(' ')+' 100,100'} fill={'url(#'+fill+')'}/>
              <polyline points={coords.map(({x,y})=>x+','+y).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
            </>}
          </svg>
          <span aria-hidden className="market-recorded-marker" style={{left:here.x+'%'}}><i style={{top:here.y+'%'}}/></span>
        </div>
        <div className="market-recorded-scale">
          <span>{high}</span>
          {high!==low&&<span>{low}</span>}
        </div>
      </div>
      <div className="market-recorded-dates">
        <span>{dates[0]}</span><span>{index+1} / {points.length}</span>
        {points.length>1&&<span>{dates.at(-1)}</span>}
      </div>
      {points.length>1&&<input type="range" aria-label="Inspect recorded close" aria-valuetext={label} min="0" max={points.length-1}
        value={index} onChange={e=>setSelected(e.target.valueAsNumber)}/>}
    </div>
    <footer><small>Retrieved {new Date(history.capturedAt).toLocaleString(undefined,{timeZoneName:'short'})}<br/>{history.note}</small></footer>
  </>;
}

function CurrentMarket({symbol}:{symbol:string}){
  const ownerWindow=useOwnerWindow();
  const [quote,setQuote]=useState<Quote|null>(null),[error,setError]=useState('');
  const [,setNow]=useState(0);
  useEffect(()=>{
    const owner=new AbortController();
    const timeout=setTimeout(()=>{owner.abort();setError('Quote request timed out. The chart has its own source status.');},12000);
    void getQuote(symbol,owner.signal).then(value=>{
      if(owner.signal.aborted)return;
      if((!value.symbol||resolveMarketSymbol(value.symbol)!==symbol)||!Number.isFinite(value.c)||value.c<=0||
        getQuoteDisplayStatus(value).quality==='unavailable'){
        setError('No qualified quote is available for this symbol.');return;
      }
      setQuote(value);
    }).catch(()=>{if(!owner.signal.aborted)setError('Quote source is unavailable. The chart has its own source status.');})
      .finally(()=>clearTimeout(timeout));
    return ()=>{clearTimeout(timeout);owner.abort();};
  },[symbol]);
  useEffect(()=>{
    if(!quote)return;
    const clock=startVisibilityOwnedInterval(()=>setNow(Date.now()),30_000,{ownerWindow});
    return ()=>clock.stop();
  },[quote,ownerWindow]);
  const status=getQuoteDisplayStatus(quote,Date.now(),{pending:!error&&!quote,symbol});
  return <>
    <div className="market-research-summary">
      <strong>{quote?.c??'—'}</strong>
      {quote&&<span data-negative={formatQuoteMove(quote.dp).tone==='down'}>{quote.currency} {formatQuoteMove(quote.dp).label}</span>}
      <small>{status.provider} · {status.label}{status.marketTimestamp?' · '+new Date(status.marketTimestamp).toLocaleString(undefined,{timeZoneName:'short'}):''}</small>
      {quote&&<div><small>Volume <b>{quote.v?.toLocaleString()??'—'}</b></small><small>Open <b>{quote.o??'—'}</b></small>
        <small>Day high <b>{quote.h??'—'}</b></small><small>Day low <b>{quote.l??'—'}</b></small></div>}
    </div>
    {error&&<p role="status">{error}</p>}
    <div className="market-research-chart"><MarketChart symbol={symbol}/></div>
    <footer><small>{status.detail}</small></footer>
  </>;
}

export default function MarketResearchWorkbench({history,onSymbol}:{history:MarketHistory;onSymbol(symbol:string):void}){
  const [draft,setDraft]=useState(history.symbol),[problem,setProblem]=useState(false);
  const [current,setCurrent]=useState(''),[refresh,setRefresh]=useState(0);
  const submit=(event:React.FormEvent)=>{
    event.preventDefault();
    const parsed=researchMarketSymbol.safeParse(draft);
    if(!parsed.success||!/[0-9A-Z]/.test(parsed.data)){setProblem(true);return;}
    setProblem(false);setDraft(parsed.data);setCurrent(parsed.data);setRefresh(value=>value+1);
  };
  return <section className="market-research-stage" aria-label="Stock Desk interactive research">
    <header>
      <div><small><BarChart3 size={14}/>{current?'Current market · separate from this answer':'Recorded history'}</small>
        <h3>{current||history.symbol}</h3>
      </div>
      {current&&<button onClick={()=>{setCurrent('');setDraft(history.symbol);setProblem(false);}}>Recorded history</button>}
      <form onSubmit={submit}><Search size={14}/><input aria-label="Research market symbol" aria-invalid={problem} value={draft}
        onChange={event=>{setDraft(event.target.value);setProblem(false);}} maxLength={24}/>
        <button type="submit">{current&&current===draft?<><RefreshCw size={14}/>Reload</>:'View latest'}</button>
      </form>
      {current&&<button onClick={()=>onSymbol(current)}>Use {current} in Ask</button>}
    </header>
    {problem&&<p role="alert">Enter a valid symbol containing at least one letter or digit.</p>}
    {current?<CurrentMarket key={current+':'+refresh} symbol={current}/>:<RecordedHistory history={history}/>}
  </section>;
}
