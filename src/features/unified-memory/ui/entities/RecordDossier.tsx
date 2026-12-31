import '../attention/attention.css';
import React,{useEffect,useState} from 'react';
import type {IdentityLifecycle,RecordDossier as Dossier,RecordRequirementState,SuggestedLink} from '../../../../shared/recordTypeContract';
import {AttentionRow} from '../attention/AttentionList';
import {keep,readKept} from '../../../../platform/keptState';
import {clearsWhenQuiet,clearsWithRecords} from '../../../../platform/windowCache';
import {actOnRecord,clockTime,decideSuggestedLink,formatAtPrecision,readDossier} from '../attention/attentionClient';

const NEED:Record<RecordRequirementState['need'],string>={required:'required',expected:'expected',optional:'optional'};
const day=(iso:string)=>new Date(iso).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});

function requirementValue(item:RecordRequirementState){
 if(!item.present)return `Missing · ${NEED[item.need]}`;
 if(item.kind==='link')return item.count===1?'1 linked record':`${(item.count||0).toLocaleString()} linked records`;
 if(item.key==='aliases'){try{return (JSON.parse(item.value||'[]') as string[]).join(' · ');}catch{return item.value||'';}}
 if(item.unit?.startsWith('date')&&item.value&&Number.isFinite(Date.parse(item.value)))return new Date(item.value).toLocaleString(undefined,{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});
 return item.value||'Present';
}

/** A link a producer proposed that failed a check. It is not in the graph; Accept writes it as reviewed by you. */
function SuggestedLinkRow({link,objectId,onNavigate,autoFocus}:{link:SuggestedLink;objectId:string;onNavigate(id:string):void;autoFocus:boolean}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');const first=React.useRef<HTMLButtonElement>(null);
 useEffect(()=>{if(autoFocus){first.current?.focus({preventScroll:true});first.current?.scrollIntoView({block:'nearest'});}},[autoFocus]);
 const decide=async(decision:'accept'|'reject')=>{setBusy(true);setError('');try{await decideSuggestedLink(link.id,decision);}catch(reason){setError(reason instanceof Error?reason.message:'The decision was not saved.');}finally{setBusy(false);}};
 const other=link.source.id===objectId?link.target:link.source;
 return <li className="record-suggested-link" aria-label={`Suggested link: ${link.source.label} ${link.relationLabel} ${link.target.label}`}>
  <p><span>{link.source.id===objectId?'This record':link.source.label}</span> <em>{link.relationLabel}</em> <button type="button" onClick={()=>onNavigate(other.id)}>{link.target.id===objectId?'this record':link.target.label}</button></p>
  <small>{link.reason}</small>
  {link.evidence.map((quote,index)=><blockquote key={index}>“{quote}”</blockquote>)}
  <small>Proposed by {link.proposedBy} · {day(link.createdAt)}</small>
  <div className="attention-actions">
   {link.acceptable&&<button ref={first} type="button" className="attention-primary" disabled={busy} onClick={()=>void decide('accept')}>Accept link</button>}
   <button ref={link.acceptable?undefined:first} type="button" disabled={busy} onClick={()=>void decide('reject')}>Reject</button>
  </div>
  {error&&<p role="alert">{error}</p>}
 </li>;
}

/** What needs attention on this record and its facts against its type: shown near the top of the record. */
export function DossierTop({data,onNavigate,focus}:{data:Dossier;onNavigate(id:string):void;focus?:string}){
 return <>
  {!!data.attention.length&&<section className="record-dossier-attention" aria-label="Needs attention on this record"><h4>Needs attention</h4>
   <ul>{data.attention.map((item,index)=><AttentionRow key={item.key} item={item} inRecord autoFocus={index===0&&(focus==='attention'||focus==='chain')&&!(item.rule==='relation-candidate')} host={{openRecord:onNavigate}}/>)}</ul></section>}
  {!!data.suggestedLinks?.length&&<section className="record-dossier-suggested" aria-label="Suggested links waiting for review"><h4>Suggested links</h4>
   <ul>{data.suggestedLinks.map((link,index)=><SuggestedLinkRow key={link.id} link={link} objectId={data.objectId} onNavigate={onNavigate} autoFocus={index===0&&focus==='links'}/>)}</ul></section>}
  {data.facts?<section className="record-dossier-facts" aria-label="Facts"><h4>Facts</h4>
   <p className="record-dossier-type">{data.facts.type.label} · {data.facts.type.description}{data.facts.type.separate?' '+data.facts.type.separate:''}</p>
   <ul>{data.facts.requirements.map(item=><li key={item.key} data-missing={!item.present} data-need={item.need} title={item.note||undefined}><span>{item.label}{item.unit&&item.present&&item.kind==='fact'&&!item.unit.includes('date')?` (${item.unit})`:''}</span><span>{requirementValue(item)}</span></li>)}</ul>
   {(data.facts.missingRequired>0||data.facts.missingExpected>0)&&<small>{[data.facts.missingRequired&&`${data.facts.missingRequired} required`,data.facts.missingExpected&&`${data.facts.missingExpected} expected`].filter(Boolean).join(' and ')} missing. A missing fact stays missing; nothing is filled in.</small>}
  </section>:<section className="record-dossier-facts" aria-label="Facts"><h4>Facts</h4><p className="record-dossier-type">{data.untypedReason}</p></section>}
 </>;
}

const STAGE:Record<IdentityLifecycle['state'],string>={suggested:'Suggested','merged':'Merged','merged-again':'Merged again','undone':'Undone','split':'Split','kept-separate':'Kept separate'};
/** Each identity decision with another record as one status and the steps that led to it (23 Nov). Undo and Merge again
 * stay in Identity correction history; this shows where each pair stands. */
function IdentityDecisions({items,onNavigate}:{items:IdentityLifecycle[];onNavigate(id:string):void}){
 return <section className="record-dossier-identity" aria-label="Identity decisions"><h4>Identity decisions</h4>
  <ul>{items.map(item=><li key={item.key} data-state={item.state}>
   <p><span className="record-identity-state">{STAGE[item.state]}</span>{item.other.live?<button type="button" onClick={()=>onNavigate(item.other.id)}>{item.summary}</button>:<span>{item.summary}</span>}</p>
   <ol aria-label="Steps">{item.steps.map((step,index)=><li key={index} data-stage={step.stage}>{STAGE[step.stage]}{step.timeKnown===false?' (in Possible duplicates)':` ${day(step.at)}`}{step.reason&&!['identity_review_queue','merge_again','reapplied_after_undo','identity_candidate_approval','duplicate_resolution'].includes(step.reason)?` · ${step.reason}`:''}</li>)}</ol>
  </li>)}</ul>
 </section>;
}

/** The record's journey (dated linked records, in time order) and its history, with a note field: near the bottom. */
export function DossierBottom({data,onNavigate}:{data:Dossier;onNavigate(id:string):void}){
 const [note,setNote]=useState(''),[busy,setBusy]=useState(false),[allJourney,setAllJourney]=useState(false),[error,setError]=useState('');
 const run=async(work:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await work();}catch(reason){setError(reason instanceof Error?reason.message:'The action failed.');}finally{setBusy(false);}};
 const journey=data.journey,dated=journey?(allJourney?journey.dated:journey.dated.slice(-12)):[];
 return <>
  {journey&&journey.total>0&&<section className="record-dossier-journey" aria-label="Journey"><h4>Journey</h4>
   {journey.dated.length>dated.length&&<button type="button" onClick={()=>setAllJourney(true)}>Show all {journey.dated.length} dated records</button>}
   <ol>{dated.map(entry=><li key={entry.id} data-milestone={entry.milestone}>
    <time dateTime={entry.time!.iso} title={entry.time!.basis==='publication'?'Publication date (no event date stated)':'Date of the event, as written'}>{formatAtPrecision(entry.time!.iso,entry.time!.precision)}{(clockTime(entry.time!.iso,entry.time!.precision)||entry.time!.basis==='publication')&&<small>{[clockTime(entry.time!.iso,entry.time!.precision),entry.time!.basis==='publication'?'published':''].filter(Boolean).join(' · ')}</small>}</time>
    <button type="button" onClick={()=>onNavigate(entry.id)}><strong>{entry.label}</strong><small>{entry.typeLabel} · {entry.link}</small></button>
    <button type="button" className="record-dossier-mark" aria-pressed={entry.milestone} disabled={busy} onClick={()=>run(()=>actOnRecord(data.objectId,entry.milestone?'unmilestone':'milestone',{relatedId:entry.id}))}>{entry.milestone?'Milestone':'Mark milestone'}</button>
   </li>)}</ol>
   {!!journey.undated.length&&<><h5>Date unknown</h5><ol>{journey.undated.slice(0,20).map(entry=><li key={entry.id}>
    <span className="record-dossier-when">{entry.reportedAs?`“${entry.reportedAs}”`:'No date'}</span>
    <button type="button" onClick={()=>onNavigate(entry.id)}><strong>{entry.label}</strong><small>{entry.typeLabel} · {entry.link}</small></button><span/>
   </li>)}</ol></>}
   {journey.truncated&&<small>Shows the 300 most recent links.</small>}
  </section>}
  {!!data.identity?.length&&<IdentityDecisions items={data.identity} onNavigate={onNavigate}/>}
  <section className="record-dossier-history" aria-label="History"><h4>History</h4>
   <ol>{data.history.slice(0,20).map((entry,index)=><li key={index}><time dateTime={entry.at}>{day(entry.at)}</time><span>{entry.text}{entry.detail&&<small>{entry.detail}</small>}</span></li>)}</ol>
   {data.history.length>20&&<details><summary>Older history ({data.history.length-20})</summary><ol>{data.history.slice(20).map((entry,index)=><li key={index}><time dateTime={entry.at}>{day(entry.at)}</time><span>{entry.text}{entry.detail&&<small>{entry.detail}</small>}</span></li>)}</ol></details>}
   <div className="record-dossier-note"><textarea aria-label="Note on this record" rows={1} maxLength={1000} value={note} onChange={event=>setNote(event.target.value)} placeholder="Add a note to this record’s history"/>
    <button type="button" disabled={busy||!note.trim()} onClick={()=>run(async()=>{await actOnRecord(data.objectId,'comment',{comment:note});setNote('');})}>Add note</button></div>
   {error&&<p role="alert">{error}</p>}
  </section>
 </>;
}

// One in-flight read shared by the record and both of its sections. Its last
// consumer aborts unfinished work. Only the current response can refill keptState.
type DossierRead={owner:AbortController;waiting:number;done:boolean;answer:Promise<void>};
let epoch=0;
const reads=new Map<string,DossierRead>();
function clearReads(){
 for(const read of reads.values())if(!read.done)read.owner.abort();
 reads.clear();
}
const quiet=clearsWhenQuiet(clearReads);
clearsWithRecords(clearReads);
if(typeof window!=='undefined')window.addEventListener('world-memory:invalidated',()=>{epoch++;clearReads();});
export function readDossierAhead(id:string,refreshKey:number,signal?:AbortSignal){
 if(signal?.aborted)return Promise.resolve();
 const key=JSON.stringify([id,refreshKey,epoch]);
 let entry=reads.get(key);
 if(!entry){
  if(reads.size>=40){const oldest=reads.keys().next().value!;reads.get(oldest)?.owner.abort();reads.delete(oldest);}
  quiet();
  const owner=new AbortController();
  const request:DossierRead={owner,waiting:0,done:false,answer:Promise.resolve()};
  request.answer=readDossier(id,AbortSignal.any([owner.signal,AbortSignal.timeout(15000)])).then(value=>{
   if(!owner.signal.aborted&&reads.get(key)===request)keep('dossier:'+id,value?.objectId===id?value:null);
  }).catch(()=>{
   if(reads.get(key)===request){reads.delete(key);keep('dossier:'+id,null);}
  }).finally(()=>{request.done=true;});
  reads.set(key,request);entry=request;
 }
 if(entry.done)return entry.answer;
 const current=entry;
 current.waiting++;
 let released=false;
 const release=()=>{
  if(released)return;
  released=true;
  signal?.removeEventListener('abort',release);
  if(--current.waiting===0&&!current.done){
   if(reads.get(key)===current)reads.delete(key);
   current.owner.abort();
  }
 };
 signal?.addEventListener('abort',release,{once:true});
 return current.answer.finally(release);
}
// Editor deliveries have a short-lived stamp and must not borrow or prime
// the ordinary ID-keyed dossier cache. Both sections receive this same read.
export async function readDeliveredDossier(id:string,signal:AbortSignal){
 const dossier=await readDossier(id,AbortSignal.any([signal,AbortSignal.timeout(4000)]));
 return dossier?.objectId===id?dossier:null;
}
function useDossier(id:string,refreshKey:number,delivered?:Dossier|null){
 const [held,setHeld]=useState<Dossier|null>(null),[tick,setTick]=useState(0);
 useEffect(()=>{if(delivered!==undefined)return;const bump=()=>setTick(value=>value+1);window.addEventListener('world-memory:invalidated',bump);return()=>window.removeEventListener('world-memory:invalidated',bump);},[delivered]);
 useEffect(()=>{
  const owner=new AbortController();
  if(delivered!==undefined)return;
  void readDossierAhead(id,refreshKey,owner.signal).then(()=>{if(!owner.signal.aborted)setHeld(readKept<Dossier>('dossier:'+id)||null);});
  return()=>owner.abort();
 },[id,refreshKey,tick,delivered]);
 if(delivered!==undefined)return delivered?.objectId===id?delivered:null;
 // The record's own facts, never the last record's: the ones just read, or the ones seen here before.
 return held?.objectId===id?held:readKept<Dossier>('dossier:'+id)||null;
}
export default function RecordDossierPart({part,id,refreshKey=0,onNavigate,focus,delivered}:{delivered?:Dossier|null;part:'top'|'bottom';id:string;refreshKey?:number;onNavigate(id:string):void;focus?:string}){
 const data=useDossier(id,refreshKey,delivered);
 if(!data)return null;
 return part==='top'?<DossierTop data={data} onNavigate={onNavigate} focus={focus}/>:<DossierBottom data={data} onNavigate={onNavigate}/>;
}
