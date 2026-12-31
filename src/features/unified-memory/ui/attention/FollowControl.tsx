import {useEffect,useRef,useState} from 'react';
import {Bell,BellRing,Check} from 'lucide-react';
import type {FollowState} from '../../../../shared/followContract';
import {refusedRead,useKeptState} from '../../../../platform/keptState';
import {markFollowSeen,readFollow,setFollow} from './followClient';

const day=(iso:string)=>new Date(iso).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
const count=(n:number,one:string,many:string,more:boolean)=>`${n.toLocaleString()}${more&&n>=99?'+':''} ${n===1?one:many}`;

/** Follow a record (4 Dec 2026): a company, person, place, event or story. While followed, records newly linked to
 * it, new reports about it and changes to the record itself show here and in Needs attention, until marked as seen.
 * One control for every host (record details in Unified Files and Neural Map, Stock Desk's issuer card); the state
 * lives in Unified Memory (attention/follows.ts), never in a view. Styles: attention.css (no CSS import here). */
export default function FollowControl({objectId,label,onNavigate,onOpen,autoFocus=false,compact=false}:{
 objectId:string;label:string;
 /** Opens a newly linked record in this host. */
 onNavigate?(id:string):void;
 /** Compact hosts: opens the followed record where its new items are listed. */
 onOpen?():void;
 autoFocus?:boolean;compact?:boolean}){
 const [state,setState]=useKeptState<FollowState|null>('follow:'+objectId,null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[readError,setReadError]=useState(''),[tick,setTick]=useState(0);
 const root=useRef<HTMLElement>(null);
 useEffect(()=>{const bump=()=>setTick(value=>value+1);window.addEventListener('world-memory:invalidated',bump);return()=>window.removeEventListener('world-memory:invalidated',bump);},[]);
 useEffect(()=>{
  const owner=new AbortController();
  // A failed read leaves the toggle off with its reason in the tooltip; only a failed write is an alert. A record that is
  // gone or not permitted keeps nothing that was read before.
  readFollow(objectId,owner.signal).then(value=>{if(!owner.signal.aborted){setState(value);setReadError('');}})
   .catch(reason=>{if(owner.signal.aborted)return;if(refusedRead(reason))setState(null);setReadError(reason instanceof Error?reason.message:'Unified Memory could not be read.');});
  return()=>owner.abort();
 },[objectId,tick]);
 const loaded=state!==null;
 useEffect(()=>{if(autoFocus&&loaded)root.current?.scrollIntoView({block:'nearest'});},[autoFocus,loaded]);
 const run=async(action:()=>Promise<FollowState>)=>{setBusy(true);setError('');try{setState(await action());}catch(reason){setError(reason instanceof Error?reason.message:'That was not saved.');}finally{setBusy(false);}};
 const following=Boolean(state?.following),changes=state?.changes;
 const hasNew=Boolean(changes?.newestAt);
 const summary=!following?'':!changes?'This record can no longer be read.':hasNew?[
  changes.newLinks?count(changes.newLinks,'new linked record','new linked records',changes.more):'',
  changes.newReports?count(changes.newReports,'new report','new reports',changes.more):'',
  changes.revised?'the record changed':''].filter(Boolean).join(' · ').replace(/^./,letter=>letter.toUpperCase()):`Nothing new since ${day(state!.lastSeenAt!)}`;
 return <section ref={root} className={'record-follow'+(compact?' compact':'')} aria-label={`Follow ${label}`}>
  <div className="record-follow-head">
   <button type="button" className="record-follow-toggle" aria-pressed={following} disabled={busy||!loaded} onClick={()=>void run(()=>setFollow(objectId,!following))}
    title={readError&&!loaded?`Following is not available now: ${readError}`:following?'Stop following. Nothing is removed from Memory.':'Follow: new links, reports and changes to this record show here and in Needs attention.'}>
    {following?<BellRing size={13} aria-hidden="true"/>:<Bell size={13} aria-hidden="true"/>}<span>{following?'Following':'Follow'}</span>
   </button>
   {following&&<span className="record-follow-summary" aria-live="polite">{summary}</span>}
   {following&&hasNew&&compact&&onOpen&&<button type="button" className="record-follow-action" onClick={onOpen}>See what is new</button>}
   {following&&hasNew&&!compact&&<button type="button" className="record-follow-action" disabled={busy} onClick={()=>void run(()=>markFollowSeen(objectId))}><Check size={12} aria-hidden="true"/>Mark as seen</button>}
  </div>
  {following&&!compact&&changes&&(changes.links.length>0||changes.reports.length>0)&&<ul className="record-follow-list" aria-label={`New on ${label} since you last looked`}>
   {changes.links.map(item=><li key={'link:'+item.id}>
    {onNavigate?<button type="button" onClick={()=>onNavigate(item.id)}>{item.label}</button>:<span>{item.label}</span>}
    <small>{item.typeLabel} · {item.link} · added {day(item.at)}</small>
   </li>)}
   {changes.reports.map(item=><li key={'report:'+item.id}><span>{item.title}</span><small>Report from {item.app} · {day(item.at)}</small></li>)}
   {changes.more&&<li className="record-follow-more"><small>More arrived than this list shows. The record's history has the rest.</small></li>}
  </ul>}
  {error&&<p className="record-follow-error" role="alert">{error}</p>}
 </section>;
}
