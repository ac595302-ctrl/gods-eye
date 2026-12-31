import {createHash} from 'node:crypto';
import type Database from 'better-sqlite3';
import type {IntelRuntimeStore} from '../intelRuntimeStore';
import type {WorldMemoryPolicyEnvelope,WorldMemorySource} from '../../../../types/worldMemory';
import type {RetainedOriginal} from '../../../workspace/shared/originals';
import {echoMemoEnvelopeSchema,type EchoMemoReadRef,type EchoMemoListRow,type EchoMemoDisplay} from '../../../../shared/echoMemoRead';
import {sourcePolicyExpiry} from '../../adapter/sourcePolicy';

type Owner=Pick<IntelRuntimeStore,'getWorldMemoryObjectIdentity'|'getWorldMemorySourceById'|'parentRecordPolicies'|'readStructuredMemoryPayload'>;
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const conflict=()=>Object.assign(Error('The saved memo is unavailable under its current edition or Echo permissions. Open its existing record in Unified Files.'),{statusCode:409});
const noParents=(meta:Record<string,unknown>)=>['parentRecordIds','parentRecordPins','parentRecords','privateTurn','deskPermits'].every(key=>
 meta[key]===undefined||meta[key]===false||Array.isArray(meta[key])&&!(meta[key] as unknown[]).length);

function echoPolicy(source:WorldMemorySource):boolean{
 const p=source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
 if(!p||p.version!==1||p.approvedBy!=='server_policy_v1'||!Number.isFinite(Date.parse(p.approvedAt))||
    source.deletedAt||source.projectId!=null||source.datasetId!=null||source.quarantineStatus!=='clear'||p.sensitivity!==source.sensitivity||!noParents(source.metadata)||
    !Array.isArray(p.allowedApplications)||!p.allowedApplications.includes('echo')||!p.allowedApplications.includes('files')||
    !['indefinite','30_days','1_year'].includes(p.retention)||
    (p.expiresAt!=null&&!Number.isFinite(Date.parse(p.expiresAt))))return false;
 const expires=sourcePolicyExpiry(p);
 return !expires||Date.parse(expires)>Date.now();
}
function header(db:Database.Database,owner:Owner,ref:EchoMemoReadRef):{row:EchoMemoListRow;source:WorldMemorySource}{
 const object=owner.getWorldMemoryObjectIdentity(ref.recordId),source=owner.getWorldMemorySourceById(ref.sourceId);
 if(!object||object.id!==ref.recordId||object.canonicalKey!=='source-record:'+ref.sourceId||
    object.projectId!=null||object.datasetId!=null||object.subtype!=='memo'||object.reviewStatus==='rejected'||object.quarantineStatus!=='clear'||!noParents(object.metadata)||
    !source||object.sensitivity!==source.sensitivity||source.sourceApp!=='files'||source.sourceKind!=='app_data'||source.metadata.recordType!=='memo'||
    'wm_app_data_files_'+source.metadata.appDataId!==source.id||!echoPolicy(source)||
    ref.namespace!=='saved-file-'+source.contentHash||object.metadata.payloadNamespace!==ref.namespace||
    object.metadata.originSourceId!==source.id)throw conflict();
 const [parent]=owner.parentRecordPolicies([object.id],{completeSourceBudget:2});
 const delivery=source.metadata.worldMemoryDelivery as Record<string,unknown>|undefined;
 const live=parent?.sources?.[0];
 if(!parent?.live||parent.revision!==object.revision||parent.sensitivity!==source.sensitivity||parent.sources?.length!==1||
    live?.sourceId!==source.id||live.version!==source.contentHash||live.policyRevision!==delivery?.policyRevision||
    live.generation!==delivery?.generation||typeof delivery?.policyRevision!=='string'||typeof delivery.generation!=='number')throw conflict();
 const life=db.prepare('SELECT generation,state,source_revision_number,content_revision,policy_revision FROM intel_world_memory_source_lifecycle WHERE source_id=?').get(source.id) as {generation:number;state:string;source_revision_number:number;content_revision:string;policy_revision:string}|undefined;
 const payload=db.prepare('SELECT sha256,byte_size FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').get(source.id,ref.namespace) as {sha256:string;byte_size:number}|undefined;
 if(!life||life.state!=='live'||life.generation!==delivery.generation||life.content_revision!==source.contentHash||
    life.policy_revision!==delivery.policyRevision||!Number.isSafeInteger(life.source_revision_number)||
    !payload||!/^[a-f0-9]{64}$/.test(payload.sha256)||payload.byte_size>1024*1024)throw conflict();
 const pin=digest(JSON.stringify([object.id,object.revision,source.id,source.contentHash,life.generation,life.policy_revision,life.source_revision_number,payload.sha256]));
 if(ref.pin&&ref.pin!==pin)throw conflict();
 return {source,row:{recordId:object.id,sourceId:source.id,namespace:ref.namespace,pin,title:object.displayLabel,savedAt:life.source_revision_number,bodyDigest:payload.sha256,
   expiresAt:sourcePolicyExpiry(source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope)}};
}
export function echoMemoHeader(db:Database.Database,owner:Owner,ref:EchoMemoReadRef):EchoMemoListRow|null{
 try{return header(db,owner,ref).row;}catch{return null;}
}

function audioBinding(db:Database.Database,owner:Owner,source:WorldMemorySource,wanted:EchoMemoDisplay['memo']['original']):EchoMemoDisplay['audio']{
 if(!wanted)return {state:'none'};
 const unavailable=()=>({state:'unavailable' as const,message:'The attached recording is unavailable under its own current file permissions. Review it in Unified Files.'});
 if(source.metadata.originalId!==wanted.id||Array.isArray(source.metadata.originalIds)&&source.metadata.originalIds.some(id=>id!==wanted.id))return unavailable();
 const held=db.prepare('SELECT metadata,sha256,bytes FROM workspace_originals WHERE id=?').get(wanted.id) as {metadata:string;sha256:string;bytes:number}|undefined;
 if(!held||held.sha256!==wanted.sha256||held.bytes!==wanted.bytes)return unavailable();
 let original:RetainedOriginal;try{original=JSON.parse(held.metadata);}catch{return unavailable();}
 if(original.id!==wanted.id||original.sha256!==wanted.sha256||original.bytes!==wanted.bytes||original.trashedAt||original.role||original.mapParent||
    !original.mimeType.startsWith('audio/'))return unavailable();
 // A standalone canonical file may impose a separate scope. Its explicit
 // grant is an additional condition, never borrowed from the attaching memo.
 const id='wm_original:'+wanted.id, canonical=owner.getWorldMemorySourceById(id);
 const lifecycle=db.prepare('SELECT generation,state,source_revision_number,content_revision,policy_revision FROM intel_world_memory_source_lifecycle WHERE source_id=?')
   .get(id) as {generation:number;state:string;source_revision_number:number;content_revision:string;policy_revision:string}|undefined;
 if(!canonical&&lifecycle)return unavailable();
 if(canonical){
   const delivery=canonical.metadata.worldMemoryDelivery as Record<string,unknown>|undefined;
   if(!echoPolicy(canonical)||canonical.sourceApp!=='files'||canonical.sourceKind!=='app_data'||canonical.scopeKey!=='retained-original:'+wanted.id||
      canonical.metadata.originalId!==wanted.id||canonical.metadata.sha256!==wanted.sha256||canonical.metadata.bytes!==wanted.bytes||
      !lifecycle||lifecycle.state!=='live'||lifecycle.generation!==delivery?.generation||
      lifecycle.content_revision!==canonical.contentHash||lifecycle.policy_revision!==delivery.policyRevision)return unavailable();
 }
 const expiresAt=canonical?sourcePolicyExpiry(canonical.metadata.policyEnvelope as WorldMemoryPolicyEnvelope):null;
 const grant=digest(JSON.stringify([id,wanted.sha256,wanted.bytes,lifecycle??null,expiresAt]));
 return {state:'available',id:wanted.id,sha256:wanted.sha256,expiresAt,grant};
}

export function readEchoMemo(db:Database.Database,owner:Owner,ref:EchoMemoReadRef):EchoMemoDisplay{
 const {source,row}=header(db,owner,ref);
 const payload=owner.readStructuredMemoryPayload(source.id,row.namespace);
 if(payload==null||digest(JSON.stringify(payload))!==row.bodyDigest)throw conflict();
 const parsed=echoMemoEnvelopeSchema.safeParse(payload);
 if(!parsed.success||parsed.data.id!==source.metadata.appDataId||
    parsed.data.scope!==source.scopeKey||parsed.data.timestamp>row.savedAt)throw conflict();
 const audio=audioBinding(db,owner,source,parsed.data.content.data.original);
 // Read the live grant, edition and exact binding again before release.
 const after=header(db,owner,{...ref,pin:row.pin});
 if(after.row.pin!==row.pin)throw conflict();
 return {ref:row,memo:parsed.data.content.data,audio};
}

/** Recheck only headers. A previously verified recording witness does not
 * grant access to bytes or alter the selected source identity. */
export function checkEchoMemo(db:Database.Database,owner:Owner,ref:EchoMemoReadRef,original:unknown){
 const {source}=header(db,owner,ref);
 const raw=original as EchoMemoDisplay['memo']['original'];
 const audio=raw&&typeof raw==='object'&&typeof raw.id==='string'&&typeof raw.sha256==='string'&&Number.isSafeInteger(raw.bytes)
   ?audioBinding(db,owner,source,raw):{state:'none' as const};
 return {available:true,audio:audio.state,grant:audio.state==='available'?audio.grant:null};
}
