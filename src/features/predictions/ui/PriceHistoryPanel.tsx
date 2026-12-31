import React, {useEffect, useLayoutEffect, useMemo, useState} from 'react';
import {Loader2,RefreshCw} from 'lucide-react';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {matchesPricePreview,movePercent,priceHistory,type PricePreview,type PriceSelection} from '../../../shared/priceHistory';
import {predictionsClient} from './client';
import {closeRows,MoveSpread,PriceLine,spanMoves} from './PredictionVisuals';

export interface PriceQuestion{symbol:string;name?:string;currency?:string;level:number;thresholdVersion?:1}
/** How often the price moved as far as the question asks, counted from daily closes. The count joins the evidence when
 * someone predicts; it is a starting rate and says so. */
export function PriceHistoryPanel({question,horizon,onReady}:{question:PriceQuestion;horizon:string;onReady(input:PriceSelection|null):void}){
 const ownerWindow=useOwnerWindow();
 const [state,setState]=useState<{kind:'loading'|'failed'|'expired'}|{kind:'ready';value:PricePreview}>({kind:'loading'});
 const [retry,setRetry]=useState(0);
 const {symbol,currency,level}=question;
 useEffect(()=>{
  const owner=new AbortController();let expiry:ReturnType<typeof setTimeout>|undefined;
  setState({kind:'loading'});
  if(!currency){setState({kind:'failed'});return;}
  void predictionsClient.dailyCloses(symbol,currency,owner.signal).then(value=>{
   if(owner.signal.aborted)return;
   if(!matchesPricePreview(value,symbol,currency,Date.now()))
    throw Error('Price history changed.');
   setState({kind:'ready',value});
   expiry=setTimeout(()=>setState({kind:'expired'}),Math.max(0,value.expiresAt-Date.now()));
  }).catch(()=>{if(!owner.signal.aborted)setState({kind:'failed'});});
  return()=>{owner.abort();clearTimeout(expiry);};
 },[symbol,currency,retry]);
 const current=state.kind==='ready'&&state.value.symbol===symbol&&state.value.currency===currency?state.value:null;
 useEffect(()=>{
  if(!current)return;
  const check=()=>{if(Date.now()>=current.expiresAt){onReady(null);setState({kind:'expired'});}};
  ownerWindow.addEventListener('focus',check);
  ownerWindow.document.addEventListener('visibilitychange',check);
  check();
  return()=>{ownerWindow.removeEventListener('focus',check);ownerWindow.document.removeEventListener('visibilitychange',check);};
 },[current,onReady,ownerWindow]);
 const measured=useMemo(()=>current?priceHistory({...current,horizon,level}):null,[current,horizon,level]);
 useLayoutEffect(()=>{
  onReady(current&&measured&&current.expiresAt>Date.now()?{edition:current.edition,symbol,currency:current.currency,horizon,level}:null);
  return()=>onReady(null);
 },[current,measured,onReady,symbol,horizon,level]);
 // The same cleaned closes and spans the count reads, drawn: no other request.
 const rows=useMemo(()=>state.kind==='ready'&&measured?closeRows(state.value.times,state.value.closes):[],[state,measured]);
 const moves=useMemo(()=>measured?spanMoves(rows,measured.tradingDays):[],[rows,measured]);
 return <section className="predictions-story predictions-price ge-card" aria-label="Price history"><div className="predictions-story-body">
  <div className="predictions-price-title">
   <h3>How {question.symbol} moved before</h3>
   <button type="button" className="predictions-link" disabled={state.kind==='loading'} onClick={()=>{setState({kind:'loading'});setRetry(n=>n+1);}}><RefreshCw size={13} aria-hidden="true"/>Refresh daily closes</button>
  </div>
  {state.kind==='loading'&&<p className="predictions-muted ge-late" role="status"><Loader2 className="predictions-spin" size={14} aria-hidden="true"/>Reading daily closes…</p>}
  {state.kind==='failed'&&<p className="predictions-note">No qualified daily closes are available. Edit the question to proceed with reports alone.</p>}
  {state.kind==='expired'&&<p role="status">This price edition expired. Refresh to review the latest completed close.</p>}
  {state.kind==='ready'&&!measured&&<p className="predictions-note">There are not enough daily closes for this settle date.</p>}
  {measured&&<>
   <p className="predictions-note">{measured.source} · {current?.mic} · {measured.currency} · Read {new Date(measured.retrievedAt).toLocaleString()}</p>
   {measured.finalSession&&<p className="predictions-price-date">Settlement uses the <strong>{measured.finalSession} close</strong>{measured.finalSession!==horizon?' because '+horizon+' is not a scheduled trading day':''}. Unscheduled closures may change this date.</p>}
   <div className="predictions-price-charts"><figure className="predictions-chart"><figcaption><strong>{measured.symbol} daily closes</strong><span>{measured.from} to {measured.to} · {measured.days} sessions</span></figcaption>
   <p className="predictions-price-share"><strong className="ge-figure">{Math.round(measured.share*100)}%</strong><span>of past {measured.tradingDays}-session moves exceeded {movePercent(measured.neededMove)}, the change from {measured.lastClose} to {measured.level}.</span></p>
   {rows.length>1&&<PriceLine rows={rows} level={measured.level} currency={measured.currency} symbol={measured.symbol}/>}
   </figure>
   {moves.length>0&&<MoveSpread moves={moves} needed={measured.neededMove} tradingDays={measured.tradingDays} separate={measured.separateSpans}/>}
   </div>
   <dl><div><dt>Median move</dt><dd>{movePercent(measured.middleMove)}</dd></div><div><dt>Middle 80%</dt><dd>{movePercent(measured.low)} to {movePercent(measured.high)}</dd></div>
    <div><dt>Annualized volatility</dt><dd>{Math.round(measured.yearlyVolatility*100)}%</dd></div></dl>
  </>}
 </div></section>;
}
