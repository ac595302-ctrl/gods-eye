import {useRef} from 'react';
import type {SheetSession} from '../client/sheetSession';
import {graphWorksheetPatch} from '../shared/sheetGraphReference';
import {isDeskTicket,revokeDeskReference} from '../../../features/unified-memory/runtime/deskDocumentClient';
import {sealGraphReference} from '../../../features/unified-memory/runtime/graphReference';
import GraphArrivalPanel from '../../../features/unified-memory/ui/graph-consumer/GraphArrivalPanel';
export default function GraphSheetArrival({ticket,session,onDone,onCancel,onNotice}:{ticket:unknown;session:SheetSession;onNotice(message:string):void;onDone(retained:boolean):void;onCancel():void}){
  const retained=useRef(false);
  const current=useRef(session);current.current=session;
  return <GraphArrivalPanel ticket={ticket} kind="sheet" destinationName={session.doc.title} destinationKey={JSON.stringify([session.doc.id,session.changeCount])} disabled={!!session.shared||session.doc.sheets.some(sheet=>!!sheet.graphReference)} onDone={()=>onDone(retained.current)} onCancel={onCancel}
    options={<p className="graph-evidence-note">Adds a read-only {isDeskTicket(ticket)?'evidence':'graph'} worksheet to {session.doc.title}. Existing sheets stay in place. {isDeskTicket(ticket)?'Use Revoke and remove to withdraw this permission.':'The new worksheet can be undone or removed.'}</p>}
    accept={async(graph,signal)=>{
      if(session.shared)throw Error('Choose a local workbook. A shared workbook cannot hold this source reference.');
      const version=session.changeCount,docId=session.doc.id;
      const ref=await sealGraphReference(graph,{kind:'sheet',documentId:docId,elementId:crypto.randomUUID()},signal);
      try{
        signal.throwIfAborted();
        if(current.current!==session||session.changeCount!==version||session.doc.id!==docId||session.shared)throw Error('The worksheet changed while checking. Try again.');
        // After Apply the session owns the operation, even if the preview unmounts.
        const state=await session.acceptGraphWorksheet(graphWorksheetPatch(session.doc,ref));
        retained.current=state==='retained';
        if(state==='session-only'&&!signal.aborted&&current.current===session)onNotice('This worksheet is only in this session. Save again before closing.');
      }catch(error){
        if(ref.version===2&&!session.doc.sheets.some(item=>item.graphReference?.version===2&&item.graphReference.permit===ref.permit))
          await revokeDeskReference(ref,{kind:ref.kind,documentId:ref.documentId,elementId:ref.elementId}).catch(()=>{ /* Cannot open without a saved document. */ });
        throw error;
      }
    }}/>;
}
