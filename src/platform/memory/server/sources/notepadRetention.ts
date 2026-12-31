import {createHash} from 'node:crypto';
import type Database from 'better-sqlite3';
import type {IntelRuntimeStore} from '../intelRuntimeStore';
import type {WorldMemorySource,WorldMemoryPolicyEnvelope,WorldMemoryIngressEnvelopeV2} from '../../../../types/worldMemory';
import {NOTEPAD_ID,NOTEPAD_PREFIX,NOTEPAD_SCOPE,NOTEPAD_SNAPSHOT_LIMIT,notepadSnapshotSchema,notepadSaveSchema,type NotepadHeader,type NotepadReadRef,type NotepadScopeResult,type NotepadSaveRequest} from '../../../../shared/notepadRetention';
import {sourcePolicyExpiry,intersectSourcePolicies} from '../../adapter/sourcePolicy';
import {planAppMemoryWrite} from '../../adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../../../../features/unified-memory/runtime/worldMemoryIngressIdentity';

type Owner=Pick<IntelRuntimeStore,'getWorldMemorySourceById'|'getWorldMemoryObjectIdentity'|'parentRecordPolicies'|'readStructuredMemoryPayload'|'readLargeMemoryPayload'|'retainLibraryCapture'|'retainLargeMemoryPayload'>;
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const conflict=()=>Object.assign(Error('This saved note changed, has conflicting identities, or is unavailable under its current permissions. Review its existing entry in Unified Files.'),{statusCode:409});
const noParents=(meta:Record<string,unknown>)=>['parentRecordIds','parentRecordPins','parentRecords','privateTurn','deskPermits'].every(key=>meta[key]===undefined||meta[key]===false||Array.isArray(meta[key])&&!(meta[key] as unknown[]).length);
const life=(db:Database.Database,sourceId:string)=>db.prepare('SELECT state,generation,source_revision_number,content_revision,policy_revision FROM intel_world_memory_source_lifecycle WHERE source_id=?').get(sourceId) as {state:string;generation:number;source_revision_number:number;content_revision:string;policy_revision:string}|undefined;
const byScope=(db:Database.Database,noteId:string)=>db.prepare("SELECT id FROM intel_world_memory_sources WHERE source_app='notepad-notes' AND scope_key=? LIMIT 2").all(NOTEPAD_SCOPE+noteId) as {id:string}[];

function retiredScope(db:Database.Database,noteId:string){
 return !!db.prepare(`SELECT 1 FROM intel_world_memory_tombstones t
  JOIN intel_world_memory_source_lifecycle l ON l.source_id=t.former_source_id AND l.state='deleted'
  WHERE t.source_app='notepad-notes' AND t.scope_key=?
  AND NOT EXISTS(SELECT 1 FROM intel_world_memory_sources s WHERE s.id=t.former_source_id) LIMIT 1`)
  .get(NOTEPAD_SCOPE+noteId);
}

function ownSource(source:WorldMemorySource|null|undefined){
 if(!source||source.sourceApp!=='notepad-notes'||source.sourceKind!=='app_data'||source.id!==NOTEPAD_PREFIX+source.metadata.appDataId||
    !NOTEPAD_ID.test(String(source.metadata.appDataId))||!source.scopeKey.startsWith(NOTEPAD_SCOPE)||
    !NOTEPAD_ID.test(source.scopeKey.slice(NOTEPAD_SCOPE.length))||!['note','goal'].includes(String(source.metadata.recordType)))throw conflict();
 return source;
}
function policyFor(source:WorldMemorySource){
 const p=source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
 if(!p||p.version!==1||p.approvedBy!=='server_policy_v1'||!Number.isFinite(Date.parse(p.approvedAt))||
    source.deletedAt||source.projectId!=null||source.datasetId!=null||source.quarantineStatus!=='clear'||source.sensitivity!==p.sensitivity||!noParents(source.metadata)||
    !Array.isArray(p.allowedApplications)||!p.allowedApplications.every(app=>typeof app==='string')||
    !p.allowedApplications.some(app=>app==='notepad'||app==='notepad-notes')||
    !['indefinite','30_days','1_year'].includes(p.retention)||(p.expiresAt!=null&&!Number.isFinite(Date.parse(p.expiresAt))))throw conflict();
 const expiresAt=sourcePolicyExpiry(p);
 if(expiresAt&&Date.parse(expiresAt)<=Date.now())throw conflict();
 return {policy:p,expiresAt};
}
function header(db:Database.Database,owner:Owner,sourceId:string,ref?:NotepadReadRef):NotepadHeader {
 const source=ownSource(owner.getWorldMemorySourceById(sourceId)), {policy,expiresAt}=policyFor(source);
 const noteId=source.scopeKey.slice(NOTEPAD_SCOPE.length);
 if(byScope(db,noteId).length!==1||retiredScope(db,noteId))throw conflict();
 const rows=db.prepare("SELECT id FROM intel_world_memory_objects WHERE canonical_key=? AND deleted_at IS NULL LIMIT 2").all('source-record:'+source.id) as {id:string}[];
 if(rows.length!==1)throw conflict();
 const object=owner.getWorldMemoryObjectIdentity(rows[0].id), namespace='saved-file-'+source.contentHash;
 if(!object||object.id!==rows[0].id||object.metadata.originSourceId!==source.id||object.metadata.payloadNamespace!==namespace||
    (object.projectId??null)!==(source.projectId??null)||(object.datasetId??null)!==(source.datasetId??null)||
    object.sensitivity!==source.sensitivity||object.subtype!==source.metadata.recordType||object.reviewStatus==='rejected'||
    object.quarantineStatus!=='clear'||!noParents(object.metadata))throw conflict();
 const [parent]=owner.parentRecordPolicies([object.id],{completeSourceBudget:2});
 const receipt=parent?.sources?.[0], delivery=source.metadata.worldMemoryDelivery as Record<string,unknown>|undefined;
 const row=life(db,source.id);
 if(!parent?.live||parent.revision!==object.revision||parent.sources?.length!==1||receipt?.sourceId!==source.id||
    receipt.version!==source.contentHash||receipt.policyRevision!==delivery?.policyRevision||receipt.generation!==delivery?.generation||
    !row||row.state!=='live'||row.generation!==delivery?.generation||row.policy_revision!==delivery?.policyRevision||
    row.content_revision!==source.contentHash||!Number.isSafeInteger(row.source_revision_number))throw conflict();
 const stored=db.prepare('SELECT sha256,byte_size FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').get(source.id,namespace) as {sha256:string;byte_size:number}|undefined;
 if(!stored||!/^[a-f0-9]{64}$/.test(stored.sha256)||stored.byte_size>1024*1024)throw conflict();
 const pin=digest([object.id,object.revision,source.id,source.contentHash,row.policy_revision,row.generation,row.source_revision_number,stored.sha256]);
 if(ref&&(ref.recordId!==object.id||ref.sourceId!==source.id||ref.namespace!==namespace||ref.pin&&ref.pin!==pin))throw conflict();
 return {recordId:object.id,sourceId:source.id,namespace,pin,itemId:String(source.metadata.appDataId),noteId:source.scopeKey.slice(NOTEPAD_SCOPE.length),
  savedAt:row.source_revision_number,title:object.displayLabel,contentDigest:stored.sha256,expiresAt,
  // A right to view an expiring or private source never creates a permanent,
  // freely editable copy. Ordinary local authoring uses the Notepad defaults.
  canRestore:policy.scope===source.scopeKey&&!expiresAt&&policy.retention==='indefinite'&&
    ['internal','public'].includes(policy.sensitivity)&&['allowed','restricted'].includes(policy.exportPolicy)&&
    ['allowed','local_only'].includes(policy.modelProcessing)&&['possible','none'].includes(policy.piiClassification)&&!policy.jurisdiction};
}

export function resolveNotepadScope(db:Database.Database,owner:Owner,noteId:string):NotepadScopeResult {
 if(!NOTEPAD_ID.test(noteId))throw conflict();
 const matches=byScope(db,noteId);
 if(matches.length>1)throw conflict();
 if(matches.length===1)return {state:'available',header:header(db,owner,matches[0].id)};
 if(retiredScope(db,noteId)||life(db,NOTEPAD_PREFIX+noteId)||owner.getWorldMemorySourceById(NOTEPAD_PREFIX+noteId))throw conflict();
 return {state:'absent'};
}

export function openNotepadSnapshot(db:Database.Database,owner:Owner,ref:NotepadReadRef){
 const first=header(db,owner,ref.sourceId,ref);
 let payload=owner.readStructuredMemoryPayload(first.sourceId,first.namespace) as any;
 if(!payload||digest(payload)!==first.contentDigest)throw conflict();
 const large=payload?.content?.data?.largePayload;
 if(large!==undefined){
  if(!large||!/^large-[a-f0-9]{32}$/.test(large.namespace)||!/^[a-f0-9]{64}$/.test(large.sha256)||
     !Number.isSafeInteger(large.bytes)||large.bytes<1||large.bytes>NOTEPAD_SNAPSHOT_LIMIT)throw conflict();
  const manifest=owner.readStructuredMemoryPayload(first.sourceId,large.namespace) as {schema?:string;parts?:number;bytes?:number;sha256?:string}|null;
  if(!manifest||manifest.schema!=='gods-eye.memory-payload-parts/v1'||!Number.isSafeInteger(manifest.parts)||manifest.parts!<1||manifest.parts!>44||manifest.bytes!==large.bytes||manifest.sha256!==large.sha256)throw conflict();
  const complete=owner.readLargeMemoryPayload(first.sourceId,large.namespace);
  if(!complete||digest(complete)!==large.sha256||Buffer.byteLength(JSON.stringify(complete))!==large.bytes)throw conflict();
  payload=complete;
 }
 if(payload.feature!=='notepad-notes'||payload.id!==first.itemId||payload.scope!==NOTEPAD_SCOPE+first.noteId||
    !Number.isSafeInteger(payload.timestamp)||payload.timestamp>first.savedAt)throw conflict();
 if(payload.content?.schema==='gods-eye.notepad.v2'){
  const parsed=notepadSnapshotSchema.safeParse(payload.content);
  if(!parsed.success||parsed.data.noteId!==first.noteId||
     parsed.data.kind!==owner.getWorldMemorySourceById(first.sourceId)?.metadata.recordType)throw conflict();
 }
 header(db,owner,ref.sourceId,{...ref,pin:first.pin});
 return {header:first,payload};
}

/** No renderer-provided grants. Legacy same-scope sources are never replaced by a newly minted source.
 * This guard also stops a delayed old adapter save from overwriting a complete snapshot. */
export function guardNotepadCapture(db:Database.Database,packet:WorldMemoryIngressEnvelopeV2['packet'],prior:WorldMemorySource|null|undefined,ownerWrite:boolean){
 if(packet.sourceApp!=='notepad-notes'&&!packet.id?.startsWith(NOTEPAD_PREFIX))return;
 const noteId=packet.scopeKey?.startsWith(NOTEPAD_SCOPE)?packet.scopeKey.slice(NOTEPAD_SCOPE.length):'';
 if(!noteId&&!prior?.scopeKey.startsWith(NOTEPAD_SCOPE)&&packet.metadata?.notepadOwnerVersion!==2&&!ownerWrite)return;
 if(!NOTEPAD_ID.test(noteId)||packet.sourceApp!=='notepad-notes'||packet.sourceKind!=='app_data'||packet.id!==NOTEPAD_PREFIX+packet.metadata?.appDataId)throw conflict();
 const matches=byScope(db,noteId);
 if(retiredScope(db,noteId)||matches.length>1||matches.length&&matches[0].id!==packet.id||prior&&prior.scopeKey!==packet.scopeKey)throw conflict();
 if(!ownerWrite&&(packet.metadata?.notepadOwnerVersion===2||prior?.metadata.notepadOwnerVersion===2))throw conflict();
}

export function saveNotepadSnapshot(db:Database.Database,owner:Owner,input:NotepadSaveRequest,research:boolean){
 // Outer transaction covers both the reference and every source-body part.
 return db.transaction(()=>{
  const parsed=notepadSaveSchema.safeParse(input);if(!parsed.success)throw conflict();
  const {snapshot,itemId,expectedPin}=parsed.data, state=resolveNotepadScope(db,owner,snapshot.noteId);
  if(state.state==='available'?(itemId!==state.header.itemId||expectedPin!==state.header.pin):itemId!==snapshot.noteId||expectedPin!==null)throw conflict();
  const prior=state.state==='available'?ownSource(owner.getWorldMemorySourceById(state.header.sourceId)):null;
  const old=prior?policyFor(prior).policy:undefined;
  const timestamp=Math.max(Date.now(),(state.state==='available'?state.header.savedAt:0)+1);
  const type=snapshot.kind==='goal'?'notepad-goal':'notepad-note';
  const envelope={feature:'notepad-notes',id:itemId,type,scope:NOTEPAD_SCOPE+snapshot.noteId,timestamp,content:snapshot};
  const fullText=JSON.stringify(envelope),bytes=Buffer.byteLength(fullText);
  if(bytes>NOTEPAD_SNAPSHOT_LIMIT)throw Object.assign(Error('This complete note exceeds the retained snapshot limit. Its local copy is kept.'),{statusCode:413});
  const sha256=digest(envelope),namespace='large-'+sha256.slice(0,32);
  const {attachments,...text}=snapshot;
  const content=attachments.length?{...text,attachments:attachments.map(({dataUrl,...item})=>item),data:{largePayload:{namespace,sha256,bytes}}}:snapshot;
  // Preserve existing explicit policy, including its absolute expiry and removed grants.
  const policy=intersectSourcePolicies({modelProcessing:research?'allowed':'local_only'},old);
  const plan=planAppMemoryWrite('notepad-notes',{id:itemId,type,scope:envelope.scope,timestamp,content},{memory:{record:snapshot.kind,labels:snapshot.tags,policy,sensitivity:old?.sensitivity}});
  if(plan.mode!=='retained')throw conflict();
  const result=owner.retainLibraryCapture(createWorldMemoryIngressEnvelope({...plan.packet,metadata:{...plan.packet.metadata,notepadOwnerVersion:2}}, {sourceRevisionNumber:timestamp}),true);
  if('skipped' in result||!result.result)throw conflict();
  if(attachments.length)owner.retainLargeMemoryPayload(result.result.source.id,namespace,envelope);
  const current=header(db,owner,result.result.source.id);
  if(current.savedAt!==timestamp||current.noteId!==snapshot.noteId||current.itemId!==itemId)throw conflict();
  return current;
 })();
}
