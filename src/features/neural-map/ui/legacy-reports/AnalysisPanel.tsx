import {useEffect,useState} from 'react';
import {SafeMarkdown} from '../../../../components/common/SafeMarkdown';
import {intelRuntimeClient} from '../../../../application/clients/intelRuntimeClient';
import type {WorldMemoryAnalysisArtifact} from '../../../../types/worldMemory';
import type {Connection,Entity} from '../../../../store/useEntityStore';
export interface AnalysisPanelProps {
 isOpen:boolean;onToggle():void;workspaceId:string;graphRevision?:number;
 selectedNode?:Entity|null;entitiesOverride?:Entity[];connectionsOverride?:Connection[];
 analysisContext?:{scope:string;view:string;objective:string};
 graphHealth?:{integrity:'healthy'|'sparse'|'degraded'|'empty';truncated:boolean;returnedNodes:number;totalEligible?:number|null;rejectedInvalidLabelCount:number;orphanNodeCount:number};
}
/** Historical analyses remain readable. New analysis uses native Neural Research;
 * no provider selector, legacy model request, inferred-link writer or old chat. */
export default function SavedNeuralReports(props:AnalysisPanelProps) {
 const key=JSON.stringify([props.workspaceId,props.analysisContext?.scope,props.analysisContext?.view]);
 return props.isOpen ? <ReportHistory key={key} {...props}/> : null;
}
function ReportHistory({isOpen,workspaceId,analysisContext,graphRevision}:AnalysisPanelProps){
 const [reports,setReports]=useState<WorldMemoryAnalysisArtifact[]>([]);
 const [selected,setSelected]=useState('');
 const [error,setError]=useState(false);
 const [loading,setLoading]=useState(true);
 const [attempt,setAttempt]=useState(0);
 const scope=analysisContext?.scope||'Entity Graph', view=analysisContext?.view||'Graph';
 useEffect(()=>{
   if(!isOpen)return;
   let stale=false;
   setLoading(true);
   setError(false);
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),15_000);
   void intelRuntimeClient.listWorldMemoryAnalyses({workspaceId,scope,view,limit:20},controller.signal).then(value=>{
     if(stale)return;
     const records=value?.analyses;
     if(!Array.isArray(records)||records.length>20||records.some(item=>
         !item||typeof item.id!=='string'||!item.id||item.workspaceId!==workspaceId||item.view!==view||item.scope!==scope||
         typeof item.summaryMarkdown!=='string'||!['succeeded','running','failed'].includes(item.status)||
         !Number.isFinite(item.graphRevision)||!Number.isFinite(Date.parse(item.createdAt)))) {
       setError(true);
       return;
     }
     setReports(records);
     setSelected(records.find(item=>item.status==='succeeded')?.id||records[0]?.id||'');
   }).catch(()=>{if(!stale)setError(true);}).finally(()=>{
     clearTimeout(timer);
     if(!stale)setLoading(false);
   });
   return ()=>{stale=true;clearTimeout(timer);controller.abort();};
 },[attempt,isOpen,workspaceId,scope,view]);
 const report=reports.find(item=>item.id===selected);
 return <section className="neural-saved-analysis" aria-label="Saved Neural analyses"><h3>Saved analyses</h3><p>Historical reports retain their original scope and revision. Use Neural Research for a new analysis of the current story.</p>
  {loading&&<p role="status">Opening saved reports…</p>}{error&&<p role="alert">Couldn’t open saved analyses. <button onClick={()=>setAttempt(n=>n+1)}>Try again</button></p>}
  {reports.length>0&&<label>Report version<select aria-label="Saved Neural report" value={selected} onChange={event=>setSelected(event.target.value)}>{reports.map(item=><option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString()} · {item.status} · revision {item.graphRevision}</option>)}</select></label>}
  {report?<><small>Recorded revision {report.graphRevision}{graphRevision!==undefined&&graphRevision!==report.graphRevision?' · differs from current map':''}</small><SafeMarkdown>{report.summaryMarkdown||'No completed report was retained for this run.'}</SafeMarkdown></>:!loading&&!error&&<p>No saved analyses for this workspace view.</p>}
 </section>;
}
