import {requireSavedFile} from '../../../shared/fileCaptureReceipt';
import {useAppStore} from '../../../store/useAppStore';
import {stableHash} from '../../../utils/stableHash';
import type {WorldMemoryIngestRequest} from '../../../types/worldMemory';
import {createWorldMemoryIngressEnvelope} from '../../unified-memory/runtime/worldMemoryIngressIdentity';
import {APP_MEMORY_INLINE_BYTES,AppMemoryPayloadTooLarge,planAppMemoryWrite} from '../../../platform/memory/adapter/appDataAdapter';
type Outcome='retained'|'withdrawn'|'stale';
const acknowledged=new Map<string,{hash:string;outcome:Outcome}>();
let resumeAfter:string|undefined;
const packetName=(item:{content?:any})=>String(item.content?.name||item.content?.title||'Saved work');
/** Browser files are retained once by their existing source ID. The browser copy
 * stays intact until the canonical write is acknowledged; no lossy JSON export. */
export async function migrateSavedFiles(signal:AbortSignal) {
 const files=useAppStore.getState().storage.files || [];
 let retained=0,omitted=0,withdrawn=0,stale=0,workingState=0;
 // Advance across bounded passes. Files can be prepended while a pass runs.
 const start=resumeAfter?files.findIndex(item=>item.id===resumeAfter)+1:0;
 const page=files.slice(start,start+400);
 const remaining=files.length-start-page.length;
 for(const item of page){
  signal.throwIfAborted();
  // F-014: the file's own typed contract decides sensitivity, policy and intent, through
  // the same adapter as live saves; a restricted file is never migrated as internal.
  let packet:WorldMemoryIngestRequest;
  try{
   const plan=planAppMemoryWrite('files',item);
   if(plan.mode!=='retained'){workingState++;continue;}
   packet=plan.packet;
  }catch(error){
   if(!(error instanceof AppMemoryPayloadTooLarge)){omitted++;continue;}
   // Never switch an owner's explicit selectors, parents, or protected body to
   // an independent original. An ordinary legacy body may keep its old locator.
   if(item.memoryContract || error.restricted || error.originalIds.length){omitted++;continue;}
   packet={id:'wm_app_data_files_'+item.id,title:packetName(item),sourceApp:'files',sourceKind:'app_data',
     scopeKey:item.scope||'retained-file:'+item.id,sensitivity:error.memory.sensitivity,policy:error.memory.policy,
     metadata:{appDataId:item.id,feature:'files',timestamp:item.timestamp}};
  }
  // Cache the policy and parent pins with the projected text, even when only
  // the grant changed. Preserve the old original bytes for Trash matching.
  const policy=packet.policy;
  const needsInline=Boolean(item.memoryContract||packet.sensitivity==='sensitive'||packet.sensitivity==='restricted'||
       policy?.allowedApplications!==undefined||policy?.modelProcessing==='prohibited'||policy?.exportPolicy==='prohibited'||
       (policy?.retention&&policy.retention!=='indefinite')||policy?.expiresAt!=null||
       packet.metadata?.originalId||packet.metadata?.originalIds||packet.metadata?.parentRecordIds||
       packet.metadata?.parentRecordPins||packet.metadata?.deskPermits);
  if(needsInline&&!packet.text){omitted++;continue;}
  const text=needsInline ? packet.text! : JSON.stringify({feature:'files',...item});
  const hash=stableHash(text)+':'+stableHash(JSON.stringify([packet.title,packet.sensitivity,packet.policy,packet.metadata]));
  const known=acknowledged.get(item.id);
  if(known?.hash===hash){if(known.outcome==='withdrawn')withdrawn++;else if(known.outcome==='stale')stale++;else retained++;continue;}
  const bytes=new TextEncoder().encode(text);
  let originalId:string|undefined;
  if(!needsInline && bytes.byteLength>250000){
    if(bytes.byteLength>32*1024*1024){omitted++;continue;}
    const original=await fetch('/api/workspace/originals?'+new URLSearchParams({name:String(item.content?.name||'Saved work')+'.json',mimeType:'application/json'}),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:bytes,credentials:'same-origin',signal});
    // Bytes in Originals Trash (409) belong to a record the operator removed: skip that
    // file, keep its browser copy, and continue with the others.
    if(original.status===409){acknowledged.set(item.id,{hash,outcome:'withdrawn'});withdrawn++;continue;}
    if(!original.ok)throw Error('A large saved file could not be moved to the library. The first copy is still here.');
    originalId=(await original.json())?.original?.id;
    if(typeof originalId!=='string'||!/^[A-Za-z0-9._:-]{1,180}$/.test(originalId))throw Error('The archive was not confirmed. Refresh to retry.');
  }
  if(originalId) {
    // Keep byte-identical legacy archives for Trash. Only their small canonical
    // pointer uses the versioned Files shape, including the adapter policy.
    const plan=planAppMemoryWrite('files',{...item,content:{name:packetName(item),originalId,
      description:'Saved research file. Complete original bytes are attached.'}},{memory:{sensitivity:packet.sensitivity,policy:packet.policy}});
    if(plan.mode!=='retained'){omitted++;continue;}
    packet=plan.packet;
  }
  if(!packet.text || new TextEncoder().encode(packet.text).byteLength>APP_MEMORY_INLINE_BYTES){omitted++;continue;}
  const envelope=createWorldMemoryIngressEnvelope(packet);
  const response=await fetch('/api/world-memory/library/captures',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(envelope),credentials:'same-origin',signal});
  // A single conflicting edition must not block the rest of a workspace.
  if([400,409,413,422].includes(response.status)){omitted++;continue;}
  if(!response.ok)throw Error('A saved file could not be retained. Its browser copy is preserved. Refresh to retry.');
  const result=await response.json().catch(()=>undefined);
  signal.throwIfAborted();
  let outcome:Outcome='retained';
  if(result?.skipped===true&&result.reason==='withdrawn')outcome='withdrawn';
  else if(result?.skipped===true&&result.reason==='newer-revision')outcome='stale';
  else requireSavedFile(envelope,result);
  acknowledged.set(item.id,{hash,outcome});
  if(outcome==='withdrawn')withdrawn++;else if(outcome==='stale')stale++;else retained++;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 signal.throwIfAborted();
 resumeAfter=remaining?page.at(-1)?.id:undefined;
 return {retained,withdrawn,stale,workingState,omitted,...(remaining?{remaining}:{})};
}
