import type {WorldMemoryObject} from '../../../types/worldMemory';
import {appDataSourceId} from './appDataAdapter';

/** The receive half of the shared adapter. A feature reads back its own retained
 * work, or another feature's, from canonical Memory by exact record and source
 * identity. The caller's decoder is that feature's versioned field mapping; an
 * unreadable format is reported, never coerced or silently dropped. */
export const APP_MEMORY_RECEIVE_CONTRACT='unified-memory-receive/v1';

export interface RetainedAppRecordRef{recordId:string;sourceId:string;namespace:string;title:string}
export type ReceivedAppRecord<T>=
 |{status:'received';contract:typeof APP_MEMORY_RECEIVE_CONTRACT;ref:RetainedAppRecordRef;value:T}
 |{status:'unavailable'|'unsupported';contract:typeof APP_MEMORY_RECEIVE_CONTRACT;ref:RetainedAppRecordRef;message:string};

type ListPage={objects:WorldMemoryObject[]};
type ListObjects=(input:{query?:string;collection?:'sources'|'all';limit:number;includeRelations:false;includeTotal:false;policyProfile:'operator-catalog';provenance:{apps?:string[];sourceId?:string;topic?:string};signal?:AbortSignal})=>Promise<ListPage>;
export interface AppMemoryReceiveDeps{list:ListObjects;fetch:typeof fetch}
const defaults:AppMemoryReceiveDeps={
 list:async input=>(await import('../../../application/clients/intelRuntimeClient')).intelRuntimeClient.listWorldMemoryObjects(input),
 fetch:(input,init)=>fetch(input,init),
};

/** A catalog object is receivable only when it names its exact retained payload. */
export function retainedAppRecordRef(object:Pick<WorldMemoryObject,'id'|'displayLabel'|'metadata'>):RetainedAppRecordRef|null{
 const sourceId=object.metadata?.originSourceId,namespace=object.metadata?.payloadNamespace;
 return typeof sourceId==='string'&&sourceId&&typeof namespace==='string'&&namespace?{recordId:object.id,sourceId,namespace,title:object.displayLabel}:null;
}

/** Retained records a feature saved, newest first, from the canonical catalog (not a local copy).
 * topic narrows to one tag the adapter wrote (the item type or a record label), so
 * a feature that shares a collection, such as files, lists only its own kind. The
 * caller's decoder still checks the exact format. */
export async function listRetainedAppRecords(feature:string,input:{limit:number;topic?:string;signal?:AbortSignal},deps:AppMemoryReceiveDeps=defaults){
 // Every record kind the adapter writes (evidence, claim, task, dataset), not only the
 // sources collection, which left saved goals, Reader answers and datasets unreadable.
 // Only objects projected from this feature's own adapter sources are returned.
 const page=await deps.list({query:'',collection:'all',limit:Math.min(Math.max(1,input.limit),200),includeRelations:false,includeTotal:false,policyProfile:'operator-catalog',provenance:{apps:[feature],...(input.topic?{topic:input.topic}:{})},signal:input.signal});
 const own=appDataSourceId(feature,'');
 return page.objects.flatMap(object=>{const ref=retainedAppRecordRef(object);return ref&&ref.sourceId.startsWith(own)?[ref]:[];});
}

/** The canonical record that holds one exact source, once Memory has committed it. */
export async function findRetainedAppRecord(sourceId:string,signal?:AbortSignal,deps:AppMemoryReceiveDeps=defaults){
 const page=await deps.list({limit:1,includeRelations:false,includeTotal:false,policyProfile:'operator-catalog',provenance:{sourceId},signal});
 return page.objects[0]?retainedAppRecordRef(page.objects[0]):null;
}

/** Reads the exact retained payload of one record and decodes it with the caller's
 * mapping. Withdrawn, quarantined or unbound sources answer unavailable. */
export async function receiveAppRecord<T>(ref:RetainedAppRecordRef,decode:(payload:unknown)=>T|null,signal?:AbortSignal,deps:AppMemoryReceiveDeps=defaults):Promise<ReceivedAppRecord<T>>{
 const query=new URLSearchParams({sourceId:ref.sourceId,namespace:ref.namespace});
 if(ref.sourceId.startsWith('wm_app_data_stock-desk-lists_'))query.set('receiver','stock-desk-lists');
 const response=await deps.fetch(`/api/world-memory/records/${encodeURIComponent(ref.recordId)}/source-data?${query}`,{signal,credentials:'same-origin',cache:'no-store',redirect:'error'});
 if(!response.ok)return {status:'unavailable',contract:APP_MEMORY_RECEIVE_CONTRACT,ref,message:response.status===404?'This saved record is unavailable. Its source may have been withdrawn.':`Memory answered ${response.status}.`};
 let payload=await response.json();
 // A multipart body remains under this exact source and record. Never follow a
 // URL supplied by content or read a foreign original as a retention shortcut.
 const large=payload?.content?.data?.largePayload;
 if(large!==undefined){
  if(!large||!/^large-[a-f0-9]{32}$/.test(large.namespace)||!/^[a-f0-9]{64}$/.test(large.sha256)||!Number.isSafeInteger(large.bytes)||large.bytes<1||large.bytes>32*1024*1024)return {status:'unsupported',contract:APP_MEMORY_RECEIVE_CONTRACT,ref,message:'The complete saved-body reference is invalid.'};
  const bodyQuery=new URLSearchParams({sourceId:ref.sourceId,namespace:large.namespace});
  const bodyResponse=await deps.fetch(`/api/world-memory/records/${encodeURIComponent(ref.recordId)}/source-data?${bodyQuery}`,{signal,credentials:'same-origin',cache:'no-store',redirect:'error'});
  if(!bodyResponse.ok)return {status:'unavailable',contract:APP_MEMORY_RECEIVE_CONTRACT,ref,message:'The complete saved body is unavailable; its source may have been withdrawn.'};
  const complete=await bodyResponse.json(),text=JSON.stringify(complete),bytes=new TextEncoder().encode(text);
  const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  if(bytes.length!==large.bytes||hash!==large.sha256||complete.feature!==payload.feature||complete.id!==payload.id)return {status:'unsupported',contract:APP_MEMORY_RECEIVE_CONTRACT,ref,message:'The complete saved body failed its identity or integrity check.'};
  // The body is named by its content; the time of this save is on the reference (bodies kept before 21 Dec 2026 hold their own).
  payload={...complete,timestamp:complete.timestamp??payload.timestamp};
 }
 const value=decode(payload);
 return value===null
  ?{status:'unsupported',contract:APP_MEMORY_RECEIVE_CONTRACT,ref,message:'This build cannot open the saved format. Its complete source data remains in Unified Memory.'}
  :{status:'received',contract:APP_MEMORY_RECEIVE_CONTRACT,ref,value};
}
