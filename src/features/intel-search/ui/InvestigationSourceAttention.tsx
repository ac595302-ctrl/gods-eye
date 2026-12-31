import React,{useEffect,useRef,useState} from 'react';
import {checkInvestigationContext} from '../../investigations/ui/contextChecks';
import {applySourceCheck} from '../../investigations/ui/applySourceCheck';
import type {IntelInvestigation} from '../../../shared/intelInvestigation';
import type {ResearchTrace} from '../../../shared/externalResearch';
import {useAppStore} from '../../../store/useAppStore';
import {sourcesNeedingAttention} from './sourceAttention';

/** Failed sources inside the investigation they affect. Checking reads the source only: no model
 * call, and a saved result replaces the old one rather than adding another entry. */
export default function InvestigationSourceAttention({investigation,traces,disabled,onSave}:{investigation:IntelInvestigation;traces:ResearchTrace[];disabled:boolean;onSave(value:IntelInvestigation):Promise<unknown>}){
 const openWindow=useAppStore(state=>state.openWindow);
 const [checking,setChecking]=useState(''),[error,setError]=useState('');
 const owner=useRef<AbortController|null>(null);
 useEffect(()=>()=>owner.current?.abort(),[]);
 const rows=sourcesNeedingAttention(investigation.annotations,traces);
 if(!rows.length)return null;
 const check=async(id:string)=>{
  const item=investigation.annotations.find(value=>value.id===id);
  if(!item?.context)return;
  owner.current?.abort();
  const controller=new AbortController();owner.current=controller;
  setChecking(id);setError('');
  try{
   const result=await checkInvestigationContext(item.context,controller.signal);
   if(controller.signal.aborted)return;
   await onSave({...investigation,annotations:investigation.annotations.map(value=>value.id===id?applySourceCheck(value,result):value)});
   if(result.state==='unavailable')setError('It still cannot be read. Your reference is kept.');
  }catch(reason){if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'The check could not finish.');}
  finally{if(owner.current===controller){owner.current=null;setChecking('');}}
 };
 return <section className="intel-source-attention" aria-label="Sources needing attention">
  <h4>Sources that could not be read</h4>
  <ul>{rows.map(row=><li key={row.kind+row.id}>
   <div><strong>{row.title}</strong><small>{row.kind==='connector'?row.connector:'Checked '+new Date(row.checkedAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</small><p>{row.detail}</p></div>
   {row.kind==='connector'
    ?<button type="button" className="ge-btn ge-btn-small" onClick={()=>openWindow('flash-wire','External Apps')}>Open External Apps</button>
    :checking===row.id
     ?<button type="button" className="ge-btn ge-btn-small" onClick={()=>{owner.current?.abort();owner.current=null;setChecking('');}}>Cancel</button>
     :<button type="button" className="ge-btn ge-btn-small" disabled={disabled||Boolean(checking)} onClick={()=>void check(row.id)}>Check again</button>}
  </li>)}</ul>
  {error&&<p role="status">{error}</p>}
 </section>;
}
