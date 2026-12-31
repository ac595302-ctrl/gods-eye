import React,{useEffect,useState} from 'react';
import {intelRuntimeClient} from '../../../../application/clients/intelRuntimeClient';
import {MEMORY_RECORD_TYPES,memoryRecordType} from '../../../../shared/memoryRecordPresentation';
import {memoryRecordLabel} from '../../../../shared/memoryRecordLabel';
import type {UnifiedMemorySearchResult} from '../../../../platform/memory/server/search/unifiedMemorySearch';

type State={status:'idle'|'loading'|'ready'|'off'|'error';hits:UnifiedMemorySearchResult['hits'];message?:string};

/** "Similar records" for one canonical record, read on demand from the Unified Memory
 * embedding space (stored vectors only: no model call, no indexing). Shared by the
 * Unified Files inspector and the Neural Map node details. */
export default function SimilarRecords({id,onNavigate}:{id:string;onNavigate:(id:string)=>void}){
 const [open,setOpen]=useState(false);
 const [state,setState]=useState<State>({status:'idle',hits:[]});
 useEffect(()=>{setOpen(false);setState({status:'idle',hits:[]});},[id]);
 useEffect(()=>{
  if(!open)return;
  const owner=new AbortController();
  setState({status:'loading',hits:[]});
  intelRuntimeClient.searchUnifiedMemory({similarTo:id,mode:'meaning',limit:8,policyProfile:'operator-catalog'},owner.signal)
   .then(result=>{
    if(owner.signal.aborted)return;
    if(result.lanes.meaning==='off')setState({status:'off',hits:[]});
    else if(result.lanes.meaning==='failed')setState({status:'error',hits:[],message:result.lanes.meaningError||'Similar records are unavailable.'});
    else setState({status:'ready',hits:result.hits});
   })
   .catch(reason=>{if(!owner.signal.aborted)setState({status:'error',hits:[],message:reason instanceof Error?reason.message:'Similar records are unavailable.'});});
  return()=>owner.abort();
 },[id,open]);
 return <details className="canonical-similar" open={open} onToggle={event=>setOpen((event.currentTarget as HTMLDetailsElement).open)}>
  <summary>Similar records</summary>
  {state.status==='loading'&&<p role="status">Finding records with similar meaning…</p>}
  {state.status==='off'&&<p role="status">Turn on meaning search in Unified Files to find similar records.</p>}
  {state.status==='error'&&<p role="alert">{state.message}</p>}
  {state.status==='ready'&&!state.hits.length&&<p role="status">No similar records yet. This record may not be indexed; index more in Unified Files.</p>}
  {state.status==='ready'&&!!state.hits.length&&<div className="canonical-similar-list">
   {state.hits.map(hit=>{const type=memoryRecordType(hit.object);return <button type="button" key={hit.object.id} className="canonical-related-record" onClick={()=>onNavigate(hit.object.id)}>
    <strong>{hit.object.displayLabel}</strong>
    <small><span className="canonical-similar-type" style={{color:MEMORY_RECORD_TYPES[type].color}}>{memoryRecordLabel(hit.object)}</span>{hit.matches?.[0]?.modality&&hit.matches[0].modality!=='text'?' · matched '+hit.matches[0].modality:''}</small>
   </button>;})}
   <small>Ranked by meaning similarity, not by confirmed relationships.</small>
  </div>}
 </details>;
}
