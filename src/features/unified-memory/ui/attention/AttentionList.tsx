import './attention.css';
import React,{useEffect,useRef,useState} from 'react';
import {forgetKept,keep,readKept,refusedRead} from '../../../../platform/keptState';
import type {AttentionItem,AttentionList as AttentionListData} from '../../../../shared/recordTypeContract';
import {useWidgetInView} from '../../../../platform/widgets/inView';
import {actOnItem,actOnRecord,age,deferDate,openReview,readAttention,useAttentionOpener,type AttentionHost} from './attentionClient';

const GROUPS:Array<{id:AttentionItem['group']|'all';label:string}>=[{id:'all',label:'All'},{id:'review',label:'Review'},{id:'changed',label:'Changed'},{id:'gaps',label:'Gaps'},{id:'tasks',label:'Tasks'}];

/** One attention item with its write-backs: open the editor that resolves it, defer, dismiss with a reason, add a
 * note, mark a task done, or (in a record's own view) confirm or reject model output. */
export function AttentionRow({item,host,compact=false,strip=false,inRecord=false,autoFocus=false}:{item:AttentionItem;host?:AttentionHost;compact?:boolean;/** On the overview: what it is and why it waits, in one line each. */strip?:boolean;inRecord?:boolean;autoFocus?:boolean}){
 const open=useAttentionOpener(host);
 const [mode,setMode]=useState<''|'later'|'dismiss'|'note'>(''),[text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const first=useRef<HTMLButtonElement>(null);
 useEffect(()=>{if(autoFocus){first.current?.focus({preventScroll:true});first.current?.scrollIntoView({block:'nearest'});}},[autoFocus]);
 const run=async(work:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await work();setMode('');setText('');}catch(reason){setError(reason instanceof Error?reason.message:'The action failed.');}finally{setBusy(false);}};
 const waited=age(item.since),due=item.dueAt?new Date(item.dueAt).toLocaleDateString(undefined,{day:'numeric',month:'short'}):'';
 const primary=item.confirm&&inRecord
  ?<><button ref={first} type="button" className="attention-primary" disabled={busy} onClick={()=>run(()=>actOnRecord(item.objectId!,'confirmed',{comment:text||undefined}))}>Confirm</button>
    <button type="button" disabled={busy} onClick={()=>run(()=>actOnRecord(item.objectId!,'rejected',{comment:text||undefined}))}>Reject</button></>
  :item.complete?<button ref={first} type="button" className="attention-primary" disabled={busy} onClick={()=>run(()=>actOnItem(item.key,'done'))}>Mark done</button>
  :inRecord&&item.open.kind==='record'?null
  :<button ref={first} type="button" className="attention-primary" onClick={()=>open(item.open,item)}>{item.open.label}</button>;
 return <li className="attention-row" data-group={item.group} data-rule={item.rule} aria-label={item.title}>
  {!strip&&<div className="attention-row-head">
   <small>{item.typeLabel}{waited?` · ${item.dueAt?'':'waiting '}${waited}`:''}{due?` · due ${due}`:''}</small>
   {!compact&&<small className="attention-owner">{item.owner}</small>}
  </div>}
  <strong>{item.title}</strong>
  {strip&&<p>{/^.+?[.](?=\s|$)/.exec(item.reason)?.[0]||item.reason}</p>}
  {!compact&&<p>{item.reason}</p>}
  {!compact&&!!item.facts.length&&<p className="attention-facts">{item.facts.join(' · ')}</p>}
  {!compact&&!!item.examples?.length&&item.rule!=='withdrawn-with-source'&&<div className="attention-examples">{item.examples.slice(0,4).map(example=><button type="button" key={example.id} onClick={()=>open({kind:'record',objectId:example.id,label:''})}>{example.label}</button>)}</div>}
  {!compact&&<small className="attention-why">Listed {item.priority.because.length?'for: '+item.priority.because.join(' · '):''}</small>}
  <div className="attention-actions">{primary}
   {!compact&&<>
    <button type="button" aria-expanded={mode==='later'} onClick={()=>setMode(mode==='later'?'':'later')}>Later</button>
    <button type="button" aria-expanded={mode==='dismiss'} onClick={()=>setMode(mode==='dismiss'?'':'dismiss')}>Dismiss</button>
    <button type="button" aria-expanded={mode==='note'} onClick={()=>setMode(mode==='note'?'':'note')}>Note</button></>}
  </div>
  {mode==='later'&&<div className="attention-inline" role="group" aria-label={'Defer '+item.title}>
   <button type="button" disabled={busy} onClick={()=>run(()=>actOnItem(item.key,'deferred',{until:deferDate('tomorrow')}))}>Tomorrow</button>
   <button type="button" disabled={busy} onClick={()=>run(()=>actOnItem(item.key,'deferred',{until:deferDate('week')}))}>Next week</button></div>}
  {(mode==='dismiss'||mode==='note')&&<div className="attention-inline">
   <textarea aria-label={mode==='dismiss'?'Reason for dismissing (optional)':'Note'} maxLength={1000} rows={2} value={text} onChange={event=>setText(event.target.value)} placeholder={mode==='dismiss'?'Why it does not need action (optional)':'Add a note to this record'}/>
   <button type="button" disabled={busy||(mode==='note'&&!text.trim())} onClick={()=>run(()=>actOnItem(item.key,mode==='dismiss'?'dismissed':'comment',{comment:text||undefined}))}>{mode==='dismiss'?'Dismiss':'Save note'}</button></div>}
  {error&&<p role="alert">{error}</p>}
 </li>;
}

/** The attention list over all of Unified Memory: deterministic rules, sorted by an explained priority. */
/** `footer: false` and `onData` let a host (the overview panel) show the counts and Show all in its own header. */
export default function AttentionList({compact=false,strip=false,limit,host,onShowAll,footer=true,onData}:{compact?:boolean;strip?:boolean;limit?:number;host?:AttentionHost;onShowAll?():void;footer?:boolean;onData?(data:AttentionListData):void}){
 const [group,setGroup]=useState<AttentionItem['group']|'all'>('all'),[data,setData]=useState<AttentionListData|null>(()=>readKept<AttentionListData>('attention:'+(limit||50))||null),[error,setError]=useState(''),[epoch,setEpoch]=useState(0);
 useEffect(()=>{
  const owner=new AbortController();setError('');
  void readAttention(owner.signal,group==='all'?undefined:group,limit||50).then(value=>{if(owner.signal.aborted)return;setData(value);if(group==='all')keep('attention:'+(limit||50),value);}).catch(reason=>{if(owner.signal.aborted)return;if(refusedRead(reason)){setData(null);forgetKept('attention:');}setError(reason instanceof Error?reason.message:'The attention list could not be read.');});
  return()=>owner.abort();
 },[group,limit,epoch]);
 // On the overview, a change while the list is out of view is read when it is seen again.
 const inView=useWidgetInView(),seen=useRef(inView),missed=useRef(false);
 useEffect(()=>{seen.current=inView;if(inView&&missed.current){missed.current=false;setEpoch(value=>value+1);}},[inView]);
 useEffect(()=>{const refresh=()=>{if(seen.current)setEpoch(value=>value+1);else missed.current=true;};window.addEventListener('world-memory:invalidated',refresh);return()=>window.removeEventListener('world-memory:invalidated',refresh);},[]);
 useEffect(()=>{if(data)onData?.(data);},[data,onData]);
 // Coverage and health are counted in the background; while that runs, read again with a growing pause (2 s up to
 // 10 s, about five minutes in all), so a slow first count on a cold database still lands in the list.
 const polls=useRef(0);
 useEffect(()=>{if(!data?.counting||!inView||polls.current>=40)return;const timer=setTimeout(()=>{polls.current++;setEpoch(value=>value+1);},Math.min(10_000,2000+polls.current*500));return()=>clearTimeout(timer);},[data,inView]);
 if(error)return <p role="alert" className="attention-empty">{error}</p>;
 if(!data)return <p role="status" className="attention-empty ge-late">Checking what needs attention…</p>;
 const all=data.counts.review+data.counts.changed+data.counts.gaps+data.counts.tasks;
 return <section className={'attention-list'+(compact?' is-compact':'')+(strip?' is-strip':'')} aria-label="Needs attention">
  {!compact&&<nav className="attention-groups" aria-label="Show items">{GROUPS.map(entry=>{const count=entry.id==='all'?all:data.counts[entry.id];
   return <button type="button" key={entry.id} aria-pressed={group===entry.id} onClick={()=>setGroup(entry.id)}>{entry.label}<span>{count.toLocaleString()}</span></button>;})}
   {data.counts.review>0&&(group==='all'||group==='review')&&<button type="button" className="attention-review" onClick={()=>openReview()}>Decide one by one</button>}</nav>}
  {data.items.length?<ul>{data.items.map(item=><AttentionRow key={item.key} item={item} host={host} compact={compact} strip={strip}/>)}</ul>
   :<p className="attention-empty">{group==='all'?'Nothing needs attention.':'Nothing in this group.'}</p>}
  {footer&&<footer>
   {compact&&<small>{all?`${data.counts.review} to review · ${data.counts.changed} changed · ${data.counts.gaps} gaps · ${data.counts.tasks} tasks`:''}</small>}
   {compact&&onShowAll&&data.total>data.items.length&&<button type="button" onClick={onShowAll}>Show all {data.total.toLocaleString()}</button>}
   {!compact&&<small>{[data.hidden.deferred&&`${data.hidden.deferred} deferred`,data.hidden.handled&&`${data.hidden.handled} done or dismissed`].filter(Boolean).join(' · ')}{data.hidden.deferred||data.hidden.handled?' · ':''}{data.limits[0]}{data.counting?' Gaps are being counted.':data.countedAt?` Gaps counted at ${new Date(data.countedAt).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}.`:''}</small>}
  </footer>}
 </section>;
}
