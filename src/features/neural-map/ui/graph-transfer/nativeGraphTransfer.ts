import {graphHandoffRequestSchema,type GraphHandoffRequest} from '../../../../shared/graphHandoff';
import type {DesktopGraphExport,NativeGraphPreview} from '../../../../shared/desktopGraphExport';
import {candidateBlock,validPreview,type DeliverGraphTransfer,type GraphTransferInput,type PrepareGraphTransfer} from './graphTransferModel';

// A view is identified by its owner, generation, filter and ordered candidate.
// The selection provider returns the current snapshot or undefined on mismatch.
type Select=(input:GraphTransferInput)=>GraphHandoffRequest|undefined;
function current(input:GraphTransferInput,select:Select){
  const result=graphHandoffRequestSchema.safeParse(select(input));
  if(!result.success||input.target.kind!=='export'||candidateBlock(input.candidate))return;
  const value=result.data;
  if(value.stage!=='prepare'||value.origin!==value.destination||value.scope!==input.policy||
    value.records.length!==input.candidate.records||value.relations.length!==input.candidate.relationships)return;
  return {selection:value,key:JSON.stringify([input.viewKey,input.candidate.key,input.candidate.scope,input.candidate.coverage,
    input.candidate.visualizationHints,input.target.format,value])};
}
function exact(input:GraphTransferInput,s:GraphHandoffRequest,p:NativeGraphPreview){
  return input.target.kind==='export'&&p.target.kind==='export'&&p.target.format===input.target.format&&
    p.scope===s.scope&&p.origin===s.origin&&validPreview(input,p)&&
    s.records.every((r,i)=>p.records[i]?.id===r.objectId&&p.records[i].revision===r.expectedRevision)&&
    s.relations.every((r,i)=>{
      const shown=p.relationships[i];
      return shown?.id===r.relationId&&shown.revision===r.expectedRevision&&shown.sourceId===r.sourceObjectId&&
        shown.targetId===r.targetObjectId&&shown.direction===r.direction&&shown.status===r.status&&shown.relationType===r.relationType;
    });
}

// One instance per open panel. Call save before any await to preserve the
// native activation. The host separately owns user consent and all permissions.
export function nativeGraphTransfer(bridge:DesktopGraphExport|undefined,select:Select){
  let ready:{request:string;key:string;receipt:string;expiresAt:number;drop:()=>void}|undefined;
  const prepare:PrepareGraphTransfer=async(input,signal)=>{
    ready?.drop();
    if(!bridge||input.target.kind!=='export')return {state:'blocked',reason:'unavailable'};
    const start=current(input,select);
    if(!start||signal.aborted)return {state:'blocked',reason:'stale'};
    const request=crypto.randomUUID();
    const drop=()=>{
      signal.removeEventListener('abort',drop);
      if(ready?.request===request)ready=undefined;
      bridge.cancel(request);
    };
    signal.addEventListener('abort',drop,{once:true});
    try{
      const result=await bridge.prepare(request,start.selection,input.target);
      if(result.state==='blocked')return result;
      if(signal.aborted||current(input,select)?.key!==start.key)return {state:'blocked',reason:'stale'};
      if(!exact(input,start.selection,result.preview))return {state:'blocked',reason:'integrity'};
      ready={request,key:start.key,receipt:result.preview.receipt,expiresAt:result.preview.expiresAt,drop};
      return result;
    }finally{if(ready?.request!==request)drop();}
  };
  const deliver:DeliverGraphTransfer=async(input,receipt,signal)=>{
    const held=ready;
    if(!bridge||!held)return {state:'blocked',reason:'unavailable'};
    ready=undefined;
    if(signal.aborted||held.expiresAt<=Date.now()||held.receipt!==receipt||held.key!==current(input,select)?.key){
      held.drop();return {state:'blocked',reason:'stale'};
    }
    signal.addEventListener('abort',held.drop,{once:true});
    try{return await bridge.save(held.request,receipt);}
    catch{return {state:'unknown'};}
    finally{signal.removeEventListener('abort',held.drop);held.drop();}
  };
  return {prepare,deliver,close:()=>ready?.drop()};
}
