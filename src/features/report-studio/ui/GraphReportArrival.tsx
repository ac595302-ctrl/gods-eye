import {useState,useRef} from 'react';
import {useReportStudioStore} from '../runtime/reportStore';
import {reportSections} from '../runtime/reportBlockInsert';
import {isMapReport} from '../contracts/reportScope';
import type {StudioReport} from '../contracts/report';
import {isDeskTicket,revokeDeskReference} from '../../unified-memory/runtime/deskDocumentClient';
import {sealGraphReference} from '../../unified-memory/runtime/graphReference';
import GraphArrivalPanel from '../../unified-memory/ui/graph-consumer/GraphArrivalPanel';
import {insertGraphReference} from '../runtime/reportGraphBlock';

export default function GraphReportArrival({ticket,protectedIds,onAccepted,onCancel}:{ticket:unknown;protectedIds:readonly string[];onAccepted(report:StudioReport):void;onCancel():void}){
  const reports=useReportStudioStore(state=>state.reports);
  const [id,setId]=useState(''),[section,setSection]=useState<number|undefined>(),[title,setTitle]=useState(isDeskTicket(ticket)?'':'Graph evidence');
  const accepted=useRef<StudioReport|undefined>(undefined);
  const available=reports.filter(report=>!protectedIds.includes(report.id)&&!isMapReport(report)&&!report.flowParents?.length&&(report.graphReferences?.length||0)<8);
  const target=available.find(report=>report.id===id);
  const options=<><label>Report<select className="ge-field" value={id} onChange={event=>{setId(event.target.value);setSection(undefined);}}>
    <option value="">New report</option>{available.map(report=><option key={report.id} value={report.id}>{report.title}</option>)}</select></label>
    {id?<label>Placement<select className="ge-field" value={section??''} onChange={event=>setSection(event.target.value===''?undefined:Number(event.target.value))}>
      <option value="">End of report</option>{target&&reportSections(target.answer).map(item=><option key={item.index} value={item.index}>End of {item.title}</option>)}</select></label>
    :<label>Report name<input className="ge-field" maxLength={200} value={title} onChange={event=>setTitle(event.target.value)}/></label>}</>;
  return <GraphArrivalPanel ticket={ticket} kind="report" options={options}
    destinationName={id?target?.title||'':title} destinationKey={JSON.stringify([id,section,target?.updatedAt])} disabled={id?!target:!title.trim()} onCancel={onCancel}
    onDone={()=>{if(accepted.current)onAccepted(accepted.current);}} accept={async(graph,signal)=>{
      const store=useReportStudioStore.getState();
      const before=id?store.refresh().find(report=>report.id===id):undefined;
      if(id&&(!before||!target||before.updatedAt!==target.updatedAt||protectedIds.includes(id)))throw Error('The selected report changed. Choose where again.');
      const now=Date.now(),base=before||{version:1 as const,id:crypto.randomUUID(),title:title.trim()||'Graph evidence',question:'',answer:'',
        citations:[],createdAt:now,updatedAt:now};
      const ref=await sealGraphReference(graph,{kind:'report',documentId:base.id,elementId:crypto.randomUUID()},signal);
      try{
        signal.throwIfAborted();
        const next=insertGraphReference(base,ref,section);
        store.save(next,before?.updatedAt??null);
        accepted.current=next;
      }catch(error){
        if(ref.version===2)await revokeDeskReference(ref,{kind:ref.kind,documentId:ref.documentId,elementId:ref.elementId}).catch(()=>{ /* Cannot open without a saved document. */ });
        throw error;
      }
    }}/>;
}
