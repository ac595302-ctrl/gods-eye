import React,{useEffect,useState} from 'react';
import type {EditorDelivery} from '../../../shared/entityEditing';
import {intelRuntimeClient} from '../../../application/clients/intelRuntimeClient';
import type {WorldMemoryObject} from '../../../types/worldMemory';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import {parseEditorDelivery,requireEditorObject,verifyEditorDelivery} from '../../unified-memory/runtime/editorDelivery';

export function EditorFileArrival({raw,id,children}:{raw:unknown;id:unknown;children:(record:WorldMemoryObject,ticket:EditorDelivery)=>React.ReactNode}){
  const [result,finish]=useState<{raw:unknown;id:unknown;record?:WorldMemoryObject;ticket?:EditorDelivery;error?:string}>();
  const [retry,repeat]=useState(0);
  const ticket=result?.ticket;
  useEffect(()=>{
    const owner=new AbortController();
    const signal=AbortSignal.any([owner.signal,AbortSignal.timeout(20_000)]);
    void (async()=>{
      const ticket=parseEditorDelivery(raw,'files',id);
      await verifyEditorDelivery(ticket,signal);
      const page=await intelRuntimeClient.listWorldMemoryObjectsByIds([ticket.ref.id],signal);
      const record=page.objects.length===1?page.objects[0]:undefined;
      requireEditorObject(ticket,record?.id,record?.revision);
      await verifyEditorDelivery(ticket,signal);
      if(!signal.aborted)finish({raw,id,record,ticket});
    })().catch(reason=>{
      if(!owner.signal.aborted)finish({raw,id,error:reason instanceof Error?reason.message:'Unable to open the selected record.'});
    });
    return ()=>owner.abort();
  },[raw,id,retry]);
  if(result?.raw===raw&&result?.id===id){
    if(result?.record&&ticket)return <>{children(result.record,ticket)}</>;
    if(result?.error)return <div className="ge-start p-6" role="alert"><h2>Record unavailable</h2><p>{result.error}</p>
      <button className="ge-btn" onClick={()=>{finish(undefined);repeat(t=>t+1);}}>Try again</button></div>;
  }
  return <LoadingSkeleton label="Checking the selected record" shape="block"/>;
}
