import { useEffect,useRef } from 'react';
import { useAppStore } from '../../../store/useAppStore';
import { useEntityStore } from '../../../store/useEntityStore';
import { isSeenMedia, listenForMemoryChanges, sendMemoryChange } from './worldMemoryInvalidation';
import { useIntelBridgeToastStore } from '../../../store/useIntelBridgeToastStore';
import { editorRef } from '../../../shared/entityEditing';
import type { EditorAction,EditorCommit,EditorRef,EditorDelivery,EditorProfile,EditorMatch,EditorRecord,EditorType } from '../../../shared/entityEditing';

async function local<T>(path:string,value:unknown,signal?:AbortSignal):Promise<T>{
  const response=await fetch('/api/world-memory/entity-editor/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(value),cache:'no-store',signal});
  const json=await response.json().catch(()=>null);
  if(!response.ok||!json)throw Error(json?.error||'Unable to reach Unified Memory. Try again.');
  return json as T;
}
// Subscribe before the first read. Until the answer supplies a stamp the
// mounted editor has no identity for its regular invalidation listener.
async function readInitial<T extends EditorProfile>(path: 'profile'|'open',id: string,signal?: AbortSignal) {
  const release = listenForMemoryChanges();
  let changed = false;
  const invalidate = (event: Event) => { if (!isSeenMedia(event)) changed = true; };
  window.addEventListener('world-memory:invalidated', invalidate);
  try {
    const item = await local<T>(path, {id}, signal);
    signal?.throwIfAborted();
    if (item.id !== id || !item.stamp) throw Error('The selected record did not match.');
    if (changed) {
      changed = false;
      const records = [item, ...('evidence' in item && Array.isArray(item.evidence) ? item.evidence : [])];
      const valid = await checkEditorItems(records, signal ?? AbortSignal.timeout(10_000));
      if (changed || !valid.every(Boolean)) throw Error('This record changed while opening. Check it again.');
    }
    return item;
  } finally {
    window.removeEventListener('world-memory:invalidated', invalidate);
    release();
  }
}
export const readEditorProfile = (id:string,signal:AbortSignal) => readInitial<EditorProfile>('profile',id,signal);
export const readEditorRecord = (id:string,signal?:AbortSignal) => readInitial<EditorRecord>('open',id,signal);
export const findEditorRecords=(name:string,params:{type?:EditorType;except?:string;search?:boolean},signal:AbortSignal)=>
  local<EditorMatch[]>('lookup',{name,...params},signal);
export async function commitEntityAction(action:EditorAction){
  if(useEntityStore.getState().isFrozen)throw Error('Editing is frozen. Unfreeze Unified Memory before saving.');
  const result=await local<EditorCommit>('commit',action);
  const affected=result.affectedRecordIds;
  const complete=Array.isArray(affected)&&affected.length<=80&&affected.every(id=>typeof id==='string'&&id.length>0&&id.length<=256);
  const touched=new Set(complete?affected:result.records.map(item=>item.id));
  if(!complete&&action.action==='link')touched.add(action.to.id);
  if(!complete&&action.action==='save'&&action.link)touched.add(action.link.to.id);
  if(!complete&&action.action==='save')for(const link of action.links??[])touched.add(link.to.id);
  // No titles, identifying attributes, evidence or private data in the relay.
  sendMemoryChange({type:'invalidated',version:1,at:Date.now(),kind:'entity-edit',
    recordIds:[...touched],undo:action.action==='undo',complete});
  return result;
}
export function checkEditorItems(items:EditorRef[],signal:AbortSignal,destination?:'files'|'neural-map'){
  return local<{valid:boolean[]}>('check',{refs:items.map(editorRef),destination},signal).then(({valid})=>{
    if(!Array.isArray(valid)||valid.length!==items.length||valid.some(ok=>typeof ok!=='boolean'))throw Error('Unable to verify this selection.');
    return valid;
  });
}
type OpenItem = Pick<EditorMatch,'id'|'stamp'|'expiresAt'|'revision'>;
async function deliver(target:'files'|'neural-map',item:OpenItem,request:AbortController){
  const source=useAppStore.getState().activeWindowId;
  try{
    const [allowed]=await checkEditorItems([item],AbortSignal.any([request.signal,AbortSignal.timeout(10_000)]),target);
    if(source!==useAppStore.getState().activeWindowId)return;
    if(target==='neural-map'&&item.id.length>180)throw Error('This record’s identifier is too long for a map. Open it in Unified Files.');
    if(request.signal.aborted)return;
    if(!allowed)throw Error('The record changed or its source does not allow this destination. Check the original in Memory.');
  }catch(error){
    if(!request.signal.aborted)useIntelBridgeToastStore.getState().pushToast({title:'Could not open record',message:error instanceof Error?error.message:'Try again.'});
    return;
  }
  const open=useAppStore.getState().openWindow;
  const editorTicket:EditorDelivery={ref:editorRef(item),revision:item.revision,expiresAt:item.expiresAt,target,nonce:crypto.randomUUID()};
  if(target==='files')open('files','Unified Files',{objectId:item.id,editorTicket},{width:1160,height:800});
  else open('neural-map','Neural Map',{initialEntityId:item.id,initialIncludeNeighbours:true,inspectEdit:editorTicket.nonce,editorTicket},{width:1200,height:800});
}

export function useOpenEditorItem(source?:string){
  const active=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>active.current?.abort(),[source]);
  return (target:'files'|'neural-map',item:OpenItem)=>{
    active.current?.abort();
    const request=new AbortController();
    active.current=request;
    return deliver(target,item,request).finally(()=>{if(active.current===request)active.current=undefined;});
  };
}
