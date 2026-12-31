import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import React,{useEffect,useMemo,useState} from 'react';
import StageFlowChart from '../../../components/flow/StageFlowChart';
import type {MemoryProvenanceFilter} from '../../../shared/memoryProvenance';
import {useAppStore} from '../../../store/useAppStore';
import {useMemoryDeliveryStatus} from '../../unified-memory/ui/useMemoryDeliveryStatus';
import {memoryDeliveryLine,memoryFlowChart,type MemoryFlowSummary} from './neuralDataFlowModel';
import './neuralDataFlows.css';

/** What Unified Memory actually holds and where it came from. Choosing a source filters the map. */
export default function NeuralDataFlows({filter,onFilter}:{filter?:MemoryProvenanceFilter;onFilter(provenance:MemoryProvenanceFilter):void}){
 const [summary,setSummary]=useState<MemoryFlowSummary|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  const owner=new AbortController();
  setError('');
  void fetch('/api/world-memory/flow-summary',{credentials:'same-origin',signal:owner.signal}).then(async response=>{
   if(!response.ok)throw Error('Memory could not be read just now.');
   setSummary(await response.json());
  }).catch(reason=>{if(!owner.signal.aborted)setError(reason instanceof Error?reason.message:'Memory could not be read just now.');});
  return()=>owner.abort();
 },[attempt]);
 const chart=useMemo(()=>summary?memoryFlowChart(summary):null,[summary]);
 const deliveryLine=memoryDeliveryLine(useMemoryDeliveryStatus());
 const delivery=deliveryLine?<div className="neural-flows-delivery" role="status"><p>{deliveryLine}</p><button type="button" className="ge-btn ge-btn-small" onClick={()=>useAppStore.getState().openWindow('settings','Settings',{initialTab:'data'})}>Open recovery</button></div>:null;
 if(error)return <div className="neural-flows-state">
  <p role="alert">{error}</p>
  <button type="button" className="ge-btn ge-btn-small" onClick={()=>setAttempt(value=>value+1)}>Retry</button>
  {delivery}
 </div>;
 if(!chart)return <div className="neural-flows-state"><LoadingSkeleton label="Reading what Memory holds" count={4} height={40} />{delivery}</div>;
 // Records can be held without a recorded source app (for example a record made by hand): say so, never "nothing" (F-320).
 if(!chart.items.length)return <div className="neural-flows-state"><p>{summary&&summary.objects>0
  ?`Unified Memory holds ${summary.objects.toLocaleString()} ${summary.objects===1?'record':'records'}${summary.relations?` and ${summary.relations.toLocaleString()} ${summary.relations===1?'link':'links'}`:''}, but none has a recorded source app yet. They show on the map; saved articles, notes and analysis appear here by app.`
  :'Nothing is retained yet. Saved articles, notes and analysis will appear here.'}</p>{delivery}</div>;
 const selected=filter?.kind&&filter.app?`kind:${filter.app}:${filter.kind}`:filter?.app?`app:${filter.app}`:undefined;
 return <div className="neural-flows" data-testid="neural-data-flows">
  <div className="neural-flows-chart">
   <StageFlowChart ariaLabel="Data flows" stages={chart.stages} items={chart.items} links={chart.links} selectedId={selected} onSelect={id=>{const next=chart.filterFor(id);if(next)onFilter(next);}}/>
  </div>
  {delivery}
  <p>Counts come from retained records. Choose an app or kind to show it on the map. Reads by other features aren't recorded, so this shows where data came from, not who used it.</p>
 </div>;
}
