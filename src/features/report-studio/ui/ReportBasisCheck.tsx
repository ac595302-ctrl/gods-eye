import React,{useEffect,useState} from 'react';
import {AlertTriangle} from 'lucide-react';
import {useAppStore} from '../../../store/useAppStore';
import {predictionBasisChanges,type BasisChange,type CurrentPrediction,type ReportPredictionBasis} from '../runtime/reportBasis';

/** On opening a saved report, re-read each prediction it was based on and say what changed since.
 * A read only: no model call, and the report text is never rewritten. */
export default function ReportBasisCheck({basis}:{basis:readonly ReportPredictionBasis[]}){
 const openWindow=useAppStore(state=>state.openWindow);
 const [changes,setChanges]=useState<Array<BasisChange&{question:string}>>([]);
 const key=basis.map(item=>item.id+item.capturedAt).join('|');
 useEffect(()=>{
  if(!basis.length){setChanges([]);return;}
  const controller=new AbortController();
  void Promise.all(basis.map(async item=>{
   let current:CurrentPrediction|null=null;
   try{const response=await fetch(`/api/predictions/${encodeURIComponent(item.id)}`,{signal:controller.signal,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
    current=response.ok?await response.json():response.status===404?{status:'unavailable'}:null;}catch{if(controller.signal.aborted)return [];}
   // A failed read is not evidence that the prediction changed; say nothing rather than guess.
   if(current===null)return [];
   return predictionBasisChanges(item,current).map(change=>({...change,question:item.question}));
  })).then(rows=>{if(!controller.signal.aborted)setChanges(rows.flat());});
  return ()=>controller.abort();
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[key]);
 if(!changes.length)return null;
 return <aside className="studio-basis-check" role="status" aria-label="Report may be out of date">
  <AlertTriangle size={15} aria-hidden="true"/>
  <div><strong>This report may be out of date</strong>
   {changes.map((change,index)=><p key={index}><span className="studio-basis-question">{change.question}</span> {change.text} <button type="button" onClick={()=>openWindow('predictions','Predictions',{predictionId:change.openPredictionId},{width:1200,height:800})}>Open prediction</button></p>)}
   <small>The report text is unchanged. Ask about this report to write an updated version.</small>
  </div>
 </aside>;
}
