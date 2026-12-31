import {noJson} from '../../../shared/noJson';
import type {CanonicalParentPin} from '../../../shared/canonicalParentPins';
import {intersectSourcePolicies} from './sourcePolicy';
import type {WorldMemoryIngestRequest,WorldMemoryPolicyEnvelope,WorldMemorySensitivity} from '../../../types/worldMemory';
import {APP_MEMORY_RECORD_CONTRACT,appMemoryRecordType,normalizeMemoryRecordLabels,type AppMemoryRecordType} from '../../../shared/memoryRecordContracts';
import {memoryContributionBlock, researchModelsMayRead } from './memoryAdapterGate';

export const APP_MEMORY_ADAPTER='unified-memory-adapter/v1';
/** The operator's choice for the feature fills a policy the caller left open. An explicit policy always wins. */
function withResearchChoice(feature:string,item:{memoryContract?:AppMemoryContract},options:AppMemoryOptions):AppMemoryOptions{
 const stated={...item.memoryContract?.policy,...options.memory?.policy},sensitivity=options.memory?.sensitivity||item.memoryContract?.sensitivity;
 if(!researchModelsMayRead(feature)||'modelProcessing' in stated||sensitivity==='sensitive'||sensitivity==='restricted')return options;
 return {...options,memory:{...item.memoryContract,...options.memory,policy:{...stated,modelProcessing:'allowed'}}};
}
export interface AppMemoryContract {
 /** Random permit IDs only. The verifier stays in the protected document body. */
 deskPermits?:string[];
 /** Prefer the canonical source's policy-bound multipart body for large output. */
 bodyStorage?:'source';
 /** Canonical parents of derived work; the host re-resolves their live grants. */
 parentRecordIds?:string[];
 /** Exact dependencies captured by a workflow. The host verifies these at commit. */
 parentRecordPins?:CanonicalParentPin[];
 intent?:'retained'|'working-state'|'canonical-owner';
 /** Typed canonical record (shared contract table); the server owns the kind. */
 record?:AppMemoryRecordType;
 /** Readable topic/feature labels; never identity anchors. */
 labels?:string[];
 /** Explicit owner-selected fields. Omitted fields are not sent to Memory. */
 fields?:string[];
 titleFields?:string[];
 /** A position the operator chose for this record. Never a guess: an uncertain place stays out. */
 place?:{lat:number;lng:number;label?:string};
 sensitivity?:WorldMemorySensitivity;
 policy?:Partial<Omit<WorldMemoryPolicyEnvelope,'version'|'approvedAt'|'approvedBy'>>;
}
/** memoryContract is persisted with the working copy so trash/restore and
 * cache restore replay the same type and policy (never a weaker default). */
export interface AdapterItem {id:string;type:string;content:unknown;timestamp:number;scope?:string;memoryContract?:AppMemoryContract}
export interface AppMemoryOptions {
 /** Told when the canonical write is accepted or refused. A local save alone is not a Memory save. */
 onDelivered?:(error:Error|null)=>void;
 projectToWorldMemory?:boolean;
 memory?:AppMemoryContract;
}
/** Inline structured-record bound. Larger content is retained as a referenced
 * original by writeAppMemoryItem, never truncated. */
export const APP_MEMORY_INLINE_BYTES=1024*1024;
export class AppMemoryPayloadTooLarge extends Error{
 constructor(readonly bytes:number,readonly restricted:boolean,readonly selected:unknown,readonly memory:AppMemoryContract,readonly selectedTitle:string,readonly originalIds:string[]){super('App data exceeds 1 MiB. Retain its original file instead.');}
}
const MEMORY_POLICY_FIELDS=['retention','exportPolicy','modelProcessing','piiClassification'] as const;
const SENSITIVITY_RANK:Record<WorldMemorySensitivity,number>={public:0,internal:1,sensitive:2,restricted:3};
const declaredSensitivity=(value:unknown):WorldMemorySensitivity|null=>typeof value==='string'&&value in SENSITIVITY_RANK?value as WorldMemorySensitivity:null;
export type AdapterPlan={mode:'retained';packet:WorldMemoryIngestRequest}|{mode:'working-state'|'canonical-owner';reason:string};
const OPERATIONAL=new Set(['automation-definitions','automation-runs','automation-workflow-manifests','tactical-scenes','tactical-scene-runs','trash']);
/** Delivery copies of an artifact/packet that is retained once elsewhere (the
 * automation artifact or the saved market packet). Retaining each copy created
 * up to four duplicate Memory records per packet. */
const DELIVERY_COPY_TYPES=new Set(['market_catalyst_packet','institutional_flow_sentinel_packet','market_catalyst_dataset','institutional_flow_dataset','event_sieve_packet','flash_wire_map_candidates','timeline_event_batch','entity_sync_review','graph_import_candidates','alco_memory_graph_context','alco_terminal_packet','alco_asset_packet','alco_asset_packet_download']);
/** Default typed record per feature/item type when the caller names none. */
const DEFAULT_RECORD:Record<string,AppMemoryRecordType>={'automation-artifacts':'automation_artifact','notepad-notes':'note','reader-intel':'reader_intel_answer'};
const DEFAULT_FILE_RECORD:Record<string,AppMemoryRecordType>={evidence_bundle:'evidence_bundle','sidebar-search-packet':'search_packet'};
const record=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{};
const field=(value:unknown,key:string)=>key.split('.').reduce((current,part)=>
 Object.prototype.hasOwnProperty.call(record(current),part)?record(current)[part]:undefined,value);

function checkFields(paths?:string[]) {
 if(paths!==undefined&&(!Array.isArray(paths)||paths.length>64||paths.some(key=>typeof key!=='string'||
    !/^[-a-zA-Z0-9_.]{1,160}$/.test(key)||key.split('.').some(part=>!part||['__proto__','constructor','prototype'].includes(part)))))
   throw Error('Choose up to 64 explicit data fields.');
}

// A selected attachment in one branch never authorizes its siblings. Keep the
// first declared primary first and deduplicate aliases across the three shapes.
function selectedOriginals(item:AdapterItem,paths?:string[]){
 const result=new Set<string>();
 const include=(id:unknown)=>{
   if(typeof id==='string'&&/^[A-Za-z0-9._:-]{1,180}$/.test(id))result.add(id);
   if(result.size>32)throw Error('A record can attach up to 32 originals.');
 };
 for(const path of ['content.data','content.payload','content']){
   const owner=record(field(item,path));
   const allowed=(name:string)=>!paths||paths.some(key=>path+'.'+name===key||(path+'.'+name).startsWith(key+'.'));
   if(allowed('originalId'))include(owner.originalId);
   if(allowed('original.id'))include(record(owner.original).id);
   if(allowed('originalIds')&&Array.isArray(owner.originalIds))for(const id of owner.originalIds)include(id);
   if(allowed('originals')&&Array.isArray(owner.originals))for(const entry of owner.originals)include(record(entry).id);
 }
 return [...result];
}

// The match is in its own small file: the app store needs it at start, and the rest of this adapter only on a save.
export {findAppDataRecord} from './appDataRecordMatch';
export function appDataSourceId(feature:string,id:string){return `wm_app_data_${feature}_${id}`;}

/** One projection contract for existing addAppData callers. Operational working
 * state remains operational; specialised canonical owners are named explicitly.
 * This module has no content store. Transport reuses the existing durable outbox. */
export function planAppMemoryWrite(feature:string,item:AdapterItem,options:AppMemoryOptions={}):AdapterPlan {
 const inherited=record(item.content),nested=record(inherited.data),inheritedPayload=record(inherited.payload);
 // Private kinds nested in event lists (e.g. a Flash Wire sieve's selectedEvents) count too (F-043).
 const nestedKinds=['selectedEvents','events','items','mapCandidates'].flatMap(key=>(Array.isArray(inherited[key])?inherited[key]:[]).slice(0,200)).map(entry=>{const item=record(entry);return record(item.event).sourceType??item.sourceType;});
 const privateItem=[inherited.sourceType,nested.sourceType,inheritedPayload.sourceType,...nestedKinds].some(kind=>kind==='email'||kind==='twitter')||(Array.isArray(inherited.privateSourceKinds)&&inherited.privateSourceKinds.length>0);
 const memory:AppMemoryContract={...item.memoryContract,...options.memory,policy:intersectSourcePolicies(privateItem?{sensitivity:'sensitive',retention:'30_days',modelProcessing:'prohibited',exportPolicy:'prohibited'}:undefined,item.memoryContract?.policy,options.memory?.policy,inherited.policyEnvelope,inherited.policy,nested.policyEnvelope,nested.policy,inheritedPayload.policyEnvelope,inheritedPayload.policy)};
 options={...options,memory};
 if(memory.intent==='working-state'||item.type==='session'||OPERATIONAL.has(feature)||feature.endsWith('-inbox')||feature.endsWith('-automation')||DELIVERY_COPY_TYPES.has(item.type))return {mode:'working-state',reason:'Operational state; output has a canonical owner.'};
 if(memory.intent==='canonical-owner'||feature==='articles')return {mode:'canonical-owner',reason:'News/Reader canonical owner.'};
 // The operator's adapter setting (Settings > Memory). The server applies the same rule.
 const adapterBlock=memoryContributionBlock(feature)||(feature==='files'&&memory.record==='memo'?memoryContributionBlock('echo-memos'):null);
 if(adapterBlock)return {mode:'working-state',reason:adapterBlock};
 const content=record(item.content);
 // Saved files already have this same canonical source-ID migration path.
 // The legacy projection flag disabled inferred graph projection, not retention.
 if(feature!=='files'&&(options.projectToWorldMemory===false||content.memoryProjection==='none'))return {mode:'canonical-owner',reason:'Caller canonical owner.'};
 if(!/^[a-zA-Z0-9_-]{1,90}$/.test(feature)||!item.id||item.id.length>180)throw Error('Invalid app Memory source identity.');
 const paths=options.memory?.fields;
 checkFields(paths);
 checkFields(memory.titleFields);
 if(paths?.some(key=>field(item,key)===undefined))throw Error('Selected Memory field absent; local copy preserved.');
 const selected=paths?Object.fromEntries(paths.map(key=>[key,field(item,key)])):item.content;
 const originalIds=selectedOriginals(item,paths);
 const originalId=originalIds[0];
 const payload={feature,id:item.id,type:item.type,scope:item.scope,timestamp:item.timestamp,content:selected};
 const text=JSON.stringify(payload);
 const titleFields=memory.titleFields??['content.name','content.title','content.data.title','content.subject']
   .filter(name=>!paths||paths.some(key=>name===key||name.startsWith(key+'.')));
 const title=titleFields.map(key=>field(item,key)).find(value=>typeof value==='string'&&value.trim())||item.type.replace(/[_-]+/g,' ');
 // Sensitivity can only be raised by what the payload itself declares; a
 // restricted payload is never retained under a weaker label or policy.
 const declared=[memory.sensitivity,declaredSensitivity(content.sensitivity),declaredSensitivity(nested.sensitivity),declaredSensitivity(inheritedPayload.sensitivity),declaredSensitivity(memory.policy?.sensitivity)]
  .filter((value):value is WorldMemorySensitivity=>Boolean(value));
 const sensitivity=declared.reduce<WorldMemorySensitivity>((highest,value)=>SENSITIVITY_RANK[value]>SENSITIVITY_RANK[highest]?value:highest,'internal');
 const restricted=sensitivity==='restricted';
 const bytes=new TextEncoder().encode(text).byteLength;
 const recordType=appMemoryRecordType(memory.record)
  ||(feature==='files'?DEFAULT_FILE_RECORD[item.type]||'saved_file':DEFAULT_RECORD[feature]||'app_snapshot');
 const labels=normalizeMemoryRecordLabels(memory.labels);
 const parents=memory.parentRecordIds;
 const permits=memory.deskPermits;
 if(permits?.length&&(feature!=='files'||!['workbook','report'].includes(recordType)||!Array.isArray(permits)||
    permits.length>8||new Set(permits).size!==permits.length||permits.some(id=>!/^[a-f0-9-]{36}$/.test(id))||
    memory.policy?.modelProcessing!=='prohibited'||memory.policy?.exportPolicy!=='prohibited'))
    throw Error('This document cannot retain desk evidence.');
 const pins=memory.parentRecordPins;
 if(pins&&(!Array.isArray(pins)||pins.length>200))throw Error('Choose up to 200 pinned canonical records.');
 if(parents&&(!Array.isArray(parents)||parents.length>200||parents.some(id=>typeof id!=='string'||!id.trim()||id.length>300)))throw Error('Choose up to 200 canonical parent record IDs.');
 // Fields the caller left to defaults. A later policy migration may revise only
 // defaulted fields; an explicit per-record choice is never rewritten.
 const policyDefaults=MEMORY_POLICY_FIELDS.filter(key=>!(key in (memory.policy||{}))&&!(restricted&&(key==='exportPolicy'||key==='modelProcessing')));
 // Owner decision 2026-10-27 (F-066): saved work and uploads default to local-only
 // model processing (local meaning search; cloud models blocked). Explicit caller
 // policy still wins, and the restricted floor below still prohibits.
 const policy={retention:'indefinite' as const,exportPolicy:'restricted' as const,modelProcessing:'local_only' as const,piiClassification:'possible' as const,...memory.policy,
  ...(restricted?{exportPolicy:'prohibited' as const,modelProcessing:'prohibited' as const,piiClassification:memory.policy?.piiClassification==='none'?'possible' as const:memory.policy?.piiClassification||'confirmed' as const}:{}),
  sensitivity};
 if(bytes>APP_MEMORY_INLINE_BYTES)throw new AppMemoryPayloadTooLarge(bytes,restricted,selected,{...memory,sensitivity,policy},String(title).slice(0,220),originalIds);
 return {mode:'retained',packet:{id:appDataSourceId(feature,item.id),title:String(title).slice(0,220),sourceApp:feature,sourceKind:'app_data',scopeKey:item.scope||item.id,text,sensitivity,tags:['app-data',feature,item.type,...labels],labels,
  metadata:{adapterContract:APP_MEMORY_ADAPTER,...(permits?.length?{deskPermits:permits}:{}),...(parents?.length?{parentRecordIds:[...new Set(parents)]}:{}),...(pins?.length?{parentRecordPins:pins}:{}),recordContract:APP_MEMORY_RECORD_CONTRACT,recordType,...(labels.length?{recordLabels:labels}:{}),...(memory.place&&Math.abs(memory.place.lat)<=90&&Math.abs(memory.place.lng)<=180?{location:{lat:memory.place.lat,lng:memory.place.lng,...(memory.place.label?{label:String(memory.place.label).slice(0,160)}:{})}}:{}),...(originalId?{originalId,...(originalIds.length>1?{originalIds}:{})}:{}),appDataId:item.id,feature,type:item.type,timestamp:item.timestamp,sourceRevisionNumber:item.timestamp,policyDefaults},
  policy}};
}

export async function writeAppMemory(plan:AdapterPlan){
 if(plan.mode!=='retained')return {status:plan.mode,reason:plan.reason};
 if(typeof window==='undefined')return {status:'not-in-browser'};
 const token=Symbol(),sourceId=plan.packet.id!;
 if(!pending.has(sourceId)&&pending.size>=1000)throw Error('Memory staging busy; local copy preserved.');
 pending.set(sourceId,token);
 try{
  const {queueWorldMemoryIngest}=await import('../../../features/unified-memory/runtime/worldMemoryIngestBridge');
  if(pending.get(sourceId)!==token)return {status:'superseded'};
  const result=await queueWorldMemoryIngest(plan.packet);
  if(!result||result.status==='not-retained')throw Error('Memory delivery staging failed; local copy preserved.');
  return result;
 }finally{if(pending.get(sourceId)===token)pending.delete(sourceId);}

}

/** Explicit operator deletion only (never UI-cache bounds). Supersedes any staged
 * write for the same source, then withdraws it through the existing bridge. */
export async function withdrawAppMemory(feature:string,id:string,reason:string,hard=false){
 if(typeof window==='undefined')return;
 const token=Symbol(),sourceId=appDataSourceId(feature,id);
 pending.set(sourceId,token);
 try{
  const {deleteWorldMemorySourceFromBridge}=await import('../../../features/unified-memory/runtime/worldMemoryIngestBridge');
  return await deleteWorldMemorySourceFromBridge(sourceId,reason,hard);
 }finally{if(pending.get(sourceId)===token)pending.delete(sourceId);}
}
export async function restoreAppMemoryWithdrawal(feature:string,id:string,pin:string){
 const {restoreWorldMemorySourceFromBridge}=await import('../../../features/unified-memory/runtime/worldMemoryIngestBridge');
 return restoreWorldMemorySourceFromBridge(appDataSourceId(feature,id),pin);
}
export async function cancelAppMemoryCapture(feature:string,id:string){
 const {cancelQueuedWorldMemoryIngest}=await import('../../../features/unified-memory/runtime/worldMemoryIngestBridge');
 return cancelQueuedWorldMemoryIngest(appDataSourceId(feature,id));
}
/** Sends what the delivery queue holds now (a save that then checks Memory's copy calls this first). The bridge stays
 * imported only by this adapter, the registered writer. */
export async function flushAppMemory(sourceId?: string){
 const {flushQueuedWorldMemoryNow}=await import('../../../features/unified-memory/runtime/worldMemoryIngestBridge');
 await flushQueuedWorldMemoryNow(sourceId);
}
const pending=new Map<string,symbol>();

export interface AppMemoryWriteDeps{
 write:(plan:AdapterPlan)=>Promise<unknown>;
 retainOriginal:(file:File,signal:AbortSignal,options?:{role?:'record-body'})=>Promise<{id:string;sha256:string;bytes:number}>;
 /** Stores the complete body in parts under the record's own source once it has committed. */
 retainLarge?:(sourceId:string,namespace:string,text:string,signal:AbortSignal)=>Promise<void>;
}
const writeDefaults:AppMemoryWriteDeps={write:plan=>writeAppMemory(plan),retainOriginal:async(file,signal,options)=>(await import('../../workspace/client/originalClient')).retainOriginal(file,signal,options),
 retainLarge:async(sourceId,namespace,text,signal)=>{
  const {flushQueuedWorldMemoryNow}=await import('../../../features/unified-memory/runtime/worldMemoryIngestBridge');
  // The reference record is staged first; retry briefly until Memory has committed its source.
  for(let attempt=0;attempt<6;attempt++){
   signal.throwIfAborted();
   if(attempt)await new Promise(resolve=>setTimeout(resolve,attempt*1000));else await flushQueuedWorldMemoryNow();
   const response=await fetch(`/api/world-memory/sources/${encodeURIComponent(sourceId)}/large-payload?namespace=${namespace}`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:new Blob([text]),signal,credentials:'same-origin'});
   if(response.ok){if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('world-memory:invalidated'));return;}
   if(response.status===400||response.status===403||response.status===409||response.status===413||response.status===507)throw Error('Memory refused the large body: '+((await response.json().catch(noJson)).error||response.status));
  }
  throw Error('The record was saved, but its large body has not reached Memory yet. Your local copy is kept; save again to retry.');
 }};
const sha256Hex=async(text:string)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(byte=>byte.toString(16).padStart(2,'0')).join('');

/** Plans and writes one item (F-075). Content over the inline bound keeps its
 * complete selected payload as an encrypted, content-addressed original that the
 * canonical record references, the pattern Report Studio uses. Restricted
 * content is not moved into the originals store, which does not carry its grants:
 * it keeps the explicit rejection and its local copy. */
export async function writeAppMemoryItem(feature:string,item:AdapterItem,options:AppMemoryOptions={},deps:AppMemoryWriteDeps=writeDefaults,signal:AbortSignal=new AbortController().signal){
 signal.throwIfAborted();
 options=withResearchChoice(feature,item,options);
 let plan:AdapterPlan;
 try{plan=planAppMemoryWrite(feature,item,options);}
 catch(error){
  if(!(error instanceof AppMemoryPayloadTooLarge)||error.restricted)throw error;
  // Use the resolved policy from before field selection. Inspecting only the
  // caller's options lost nested grants and let large private bodies fall back
  // to an originals store that cannot enforce those grants.
  const policy=error.memory.policy;
  // Private, expiring, app-restricted or derived bodies, and records with an attached
  // original, keep their complete body in parts under the record's own source. Its
  // policy, expiry, withdrawal and restore govern the body; the originals store, which
  // cannot carry grants, is not used for them.
  const attachedOriginalId=error.originalIds[0];
  if(error.memory.bodyStorage==='source'||error.memory.parentRecordIds?.length||error.memory.parentRecordPins?.length||error.memory.sensitivity==='sensitive'||(policy?.retention&&policy.retention!=='indefinite')||policy?.exportPolicy==='prohibited'||policy?.modelProcessing==='prohibited'||policy?.allowedApplications!==undefined||policy?.expiresAt!=null||attachedOriginalId){
   // Named by its content alone: the time of the save stands in the reference record (F-412), so an unchanged body sent
   // again has the same name and is not stored twice.
   const text=JSON.stringify({feature,id:item.id,type:item.type,scope:item.scope,content:error.selected});
   const digest=await sha256Hex(text),namespace='large-'+digest.slice(0,32);
   signal.throwIfAborted();
   const content=record(item.content),data=record(content.data);
   const label=(key:string)=>[content[key],data[key]].find(value=>typeof value==='string'&&value.trim());
   const reference={...(error.memory.fields||error.memory.titleFields?{name:error.selectedTitle}:
      {...(label('name')?{name:label('name')}:{}),...(label('title')?{title:label('title')}:{}),...(label('subject')?{subject:label('subject')}:{} )}),
    ...(!error.memory.fields&&typeof content.type==='string'?{type:content.type}:{}),
    data:{...(attachedOriginalId?{originalId:attachedOriginalId,originalIds:error.originalIds}:{}),largePayload:{namespace,sha256:digest,bytes:new TextEncoder().encode(text).byteLength},
     note:'The complete content is kept in parts under this record’s own source; nothing was truncated.'}};
   const {fields:_unused,titleFields:_titleFields,...kept}=error.memory;
   const referencePlan=planAppMemoryWrite(feature,{...item,content:reference,memoryContract:kept},{...options,memory:kept});
   if(referencePlan.mode!=='retained')throw Error('This large record has no retained Memory owner. Existing work was preserved.');
   const result=await deps.write(referencePlan);
   await (deps.retainLarge||writeDefaults.retainLarge!)(referencePlan.packet.id!,namespace,text,signal);
   return result;
  }
  const full=JSON.stringify({feature,id:item.id,type:item.type,scope:item.scope,content:error.selected});
  const original=await deps.retainOriginal(new File([full],(feature+'-'+item.id).replace(/[^a-zA-Z0-9_.-]+/g,'-').slice(0,160)+'.json',{type:'application/json'}),signal,{role:'record-body'});
  signal.throwIfAborted();
  const content=record(item.content),data=record(content.data);
  const label=(key:string)=>[content[key],data[key]].find(value=>typeof value==='string'&&value.trim());
  const reference={...(error.memory.fields||error.memory.titleFields?{name:error.selectedTitle}:
      {...(label('name')?{name:label('name')}:{}),...(label('title')?{title:label('title')}:{}),...(label('subject')?{subject:label('subject')}:{} )}),
   ...(!error.memory.fields&&typeof content.type==='string'?{type:content.type}:{}),
   data:{originalId:original.id,originalSha256:original.sha256,originalBytes:original.bytes,
    note:'The complete content is the referenced original; nothing was truncated.'}};
  // The selection already narrowed what the original holds; the reference is planned whole.
  const {fields:_fields,titleFields:_titleFields,...memory}=error.memory;
  plan=planAppMemoryWrite(feature,{...item,content:reference,memoryContract:memory},{...options,memory});
 }
 return deps.write(plan);
}
