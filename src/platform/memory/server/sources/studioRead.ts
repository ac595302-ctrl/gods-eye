import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import type {IntelRuntimeStore} from '../intelRuntimeStore';
import type {WorldMemoryIngressEnvelopeV2,WorldMemoryPolicyEnvelope,WorldMemorySource} from '../../../../types/worldMemory';
import {canonicalParentPinSchema,sameCanonicalSourceVersions} from '../../../../shared/canonicalParentPins';
import {sourcePolicyExpiry} from '../../adapter/sourcePolicy';
import {fileProjectionOwner} from '../fileCapture';
import {isReviewedFilesUpgrade} from './filesLocalModelMigration';

export const studioRefusal=()=>Object.assign(Error('Open the saved record in Unified Files. Report Studio needs access to this edition and its sources.'),{statusCode:403});
const digest=(body:unknown)=>createHash('sha256').update(JSON.stringify(body)).digest('hex');
export const studioSourcePattern=/^wm_app_data_files_report-studio-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;
export type StudioPurpose='display'|'local'|'outbound'|'model';
const reportSource=(id:string)=>'wm_app_data_files_report-studio-'+id;
const lifeRow=(db:Database.Database,id:string)=>db.prepare('SELECT state,generation,policy_revision,content_revision,source_revision_number FROM intel_world_memory_source_lifecycle WHERE source_id=?').get(id) as
 {state:string;generation:number;policy_revision:string;content_revision:string;source_revision_number:number}|undefined;
const former=(db:Database.Database,id:string)=>!!db.prepare('SELECT 1 FROM intel_world_memory_tombstones WHERE former_source_id=? LIMIT 1').get(id);
const exactLife=(row:ReturnType<typeof lifeRow>,source:WorldMemorySource)=>{
 const delivery=source.metadata.worldMemoryDelivery as Record<string,unknown>|undefined;
 return !!row&&!!delivery&&row.state==='live'&&row.generation===delivery.generation&&
   row.policy_revision===delivery.policyRevision&&row.content_revision===delivery.contentRevision&&row.content_revision===source.contentHash;
};
type Owner=Pick<IntelRuntimeStore,'getWorldMemoryObjectIdentity'|'getWorldMemorySourceById'|'parentRecordPolicies'|'readStructuredMemoryPayload'>;
export function studioReadPin(db:Database.Database,owner:Owner,id:string,sourceId:string,namespace:string,work={remaining:200},purpose:StudioPurpose='display'){
 const match=studioSourcePattern.exec(sourceId);
 if(!match||id.length>180||!/^saved-file-(?:[a-f0-9]{16}|[a-f0-9]{64})$/.test(namespace))throw studioRefusal();
 const object=owner.getWorldMemoryObjectIdentity(id),source=owner.getWorldMemorySourceById(sourceId);
 const projected=fileProjectionOwner(db,sourceId);
 if(!object||object.id!==id||!source||source.id!==sourceId||!projected||projected.id!==id||object.subtype!=='report'||
    !object.metadata.savedFile||object.metadata.privateTurn||source.metadata.privateTurn||
    source.sourceApp!=='files'||source.sourceKind!=='app_data'||source.metadata.recordType!=='report'||
    source.scopeKey!=='report-studio-report:'+match[1]||source.metadata.appDataId!=='report-studio-'+match[1]||
    source.projectId!=null||source.datasetId!=null||object.projectId!=null||object.datasetId!=null||object.sensitivity!==source.sensitivity||
    source.deletedAt||source.quarantineStatus!=='clear'||namespace!=='saved-file-'+source.contentHash||
    object.metadata.librarySourceRevision!==source.contentHash||object.metadata.payloadNamespace!==namespace)throw studioRefusal();
 let expiry=Infinity;
 const witnessSources=new Set<string>([sourceId]);
 const allow=(key:string,raw:unknown,both=false)=>{
  witnessSources.add(key);
  const p=raw as WorldMemoryPolicyEnvelope|undefined;
  if(!p||p.version!==1||(key===sourceId&&p.sensitivity!==source.sensitivity)||!Number.isFinite(Date.parse(p.approvedAt))||
     (p.approvedBy!=='server_policy_v1'&&(!both||key!==sourceId||!isReviewedFilesUpgrade(db,key,source.metadata)))||
     !Array.isArray(p.allowedApplications)||!p.allowedApplications.includes('report-studio')||
     (both&&!p.allowedApplications.includes('files'))||
     !['indefinite','30_days','1_year'].includes(p.retention)||
     (p.expiresAt!=null&&!Number.isFinite(Date.parse(p.expiresAt))))throw studioRefusal();
  if(purpose==='local'&&p.exportPolicy==='prohibited')throw Object.assign(Error('This report has a source that prohibits exported files.'),{statusCode:403});
  if(purpose==='outbound'&&p.exportPolicy!=='allowed')throw Object.assign(Error('This report has a source that allows local use only.'),{statusCode:403});
  if(purpose==='model'&&(p.modelProcessing!=='allowed'||p.exportPolicy!=='allowed'))throw Object.assign(Error('This report has a source that does not allow model processing or transfer.'),{statusCode:403});
  const until=sourcePolicyExpiry(p);
  if(until){expiry=Math.min(expiry,Date.parse(until));if(expiry<=Date.now())throw studioRefusal();}
 };
 allow(sourceId,source.metadata.policyEnvelope,true);
 const delivery=source.metadata.worldMemoryDelivery as Record<string,unknown>|undefined;
 const life=db.prepare("SELECT generation,policy_revision,content_revision,source_revision_number FROM intel_world_memory_source_lifecycle WHERE source_id=? AND state='live'").get(sourceId) as
  {generation:number;policy_revision:string;content_revision:string;source_revision_number:number}|undefined;
 if(!life||!delivery||life.generation!==delivery.generation||life.policy_revision!==delivery.policyRevision||
    life.content_revision!==delivery.contentRevision||life.content_revision!==source.contentHash||
    !Number.isSafeInteger(life.source_revision_number))throw studioRefusal();
 const [root]=owner.parentRecordPolicies([id],{completeSourceBudget:2});
 if(!root?.live||root.sources.length!==1||root.sources[0].sourceId!==sourceId||root.sources[0].version!==source.contentHash||root.sources[0].policyRevision!==life.policy_revision||root.sources[0].generation!==life.generation||root.revision!==object.revision)throw studioRefusal();

 // Verify source-bound inputs independently of any model grant. Reuse the
 // compact direct membership query with a shared work budget and no cycles.
 const seen=new Map<string,string>(),active=new Set([id]),observed:unknown[]=[];
 let budget=2000;
 const visit=(raw:unknown,depth:number)=>{
  if(raw===undefined)return;
  if(!Array.isArray(raw)||depth>24||raw.length>200)throw studioRefusal();
  for(const value of raw){
   const parsed=canonicalParentPinSchema.safeParse(value);
   if(!parsed.success)throw studioRefusal();
   const pin=parsed.data;
   budget-=pin.sources.length;
   if(budget<0||active.has(pin.objectId))throw studioRefusal();
   const signature=digest(pin);
   if(seen.has(pin.objectId)){
    if(seen.get(pin.objectId)!==signature)throw studioRefusal();
    continue;
   }
   if(seen.size>=200||--work.remaining<0)throw studioRefusal();
   const [now]=owner.parentRecordPolicies([pin.objectId],{completeSourceBudget:budget+pin.sources.length});
   if(!now?.live||now.revision!==pin.revision||!sameCanonicalSourceVersions(pin.sources,now.sources))throw studioRefusal();
   const parent=owner.getWorldMemoryObjectIdentity(pin.objectId);
   if(!parent||parent.id!==pin.objectId||parent.metadata.privateTurn||parent.projectId!=null||parent.datasetId!=null)throw studioRefusal();
   seen.set(pin.objectId,signature);active.add(pin.objectId);observed.push(digest(now));
   for(const member of now.sources){
    const input=owner.getWorldMemorySourceById(member.sourceId);
    if(!input||input.deletedAt||input.quarantineStatus!=='clear'||input.projectId!=null||input.datasetId!=null||
       input.sensitivity!==member.sensitivity||input.contentHash!==member.version||input.metadata.privateTurn)throw studioRefusal();
    allow(member.sourceId,member.policy);
    if(Array.isArray(input.metadata.parentRecordIds)&&input.metadata.parentRecordIds.length&&!input.metadata.parentRecords)throw studioRefusal();
    visit(input.metadata.parentRecords,depth+1);
   }
   visit(parent.metadata.parentRecords,depth+1);
   active.delete(pin.objectId);
  }
 };
 if(Array.isArray(source.metadata.parentRecordIds)&&source.metadata.parentRecordIds.length&&!source.metadata.parentRecords)
  throw studioRefusal();
 visit(source.metadata.parentRecords,1);
 // The existing hash-checked original format has no policy of its own. It
 // can only supply this report from the original already attached to it.
 let original:{id:string;sha256:string;bytes:number}|undefined;
 if(source.metadata.originalId!=null){
  const held=db.prepare("SELECT id,sha256,bytes FROM workspace_originals WHERE id=? AND json_extract(metadata,'$.trashedAt') IS NULL AND json_extract(metadata,'$.mapParent') IS NULL AND coalesce(json_extract(metadata,'$.role'),'record-body')='record-body'")
   .get(source.metadata.originalId) as typeof original;
  if(!held||held.id!==source.metadata.originalId||held.bytes<1||held.bytes>4*1024*1024)throw studioRefusal();
  const originalSourceId='wm_original:'+held.id;
  witnessSources.add(originalSourceId);
  const other=owner.getWorldMemorySourceById(originalSourceId),life=lifeRow(db,originalSourceId);
  // A missing row is a genuinely independent upload only when no previous
  // owner remains. Hard deletion leaves a tombstone and deleted lifecycle.
  if(!other&&(life||former(db,originalSourceId)))throw studioRefusal();
  if(other){
   if(other.id!==originalSourceId||other.sourceApp!=='files'||other.sourceKind!=='app_data'||
      other.scopeKey!=='retained-original:'+held.id||other.deletedAt||other.quarantineStatus!=='clear'||
      other.metadata.sha256!==held.sha256||other.metadata.bytes!==held.bytes||other.metadata.originalId!==held.id||
      other.metadata.privateTurn||other.metadata.parentRecords||other.projectId!=null||other.datasetId!=null||
      !exactLife(life,other))throw studioRefusal();
   const policy=other.metadata.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
   if(policy?.sensitivity!==other.sensitivity)throw studioRefusal();
   allow(other.id,policy,true);
   observed.push(digest([life,other.metadata.worldMemoryDelivery,policy]));
  }
  original=held;
 }
 return {reportId:match[1],title:object.displayLabel.slice(0,200),parents:observed.length>0||!!original,expiresAt:Number.isFinite(expiry)?expiry:null,original,witnessSources:[...witnessSources],pin:digest([id,object.revision,sourceId,namespace,life,source.metadata.policyEnvelope,original,observed])};
}


/** Discovery of one source, never a failed catalog read interpreted as absence.
 * The returned pin is an edition witness. Only the Files capture owner writes. */
export function studioReportStatus(db:Database.Database,owner:Owner,reportId:string,purpose:StudioPurpose='display'){
 if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(reportId))throw studioRefusal();
 const sourceId=reportSource(reportId),source=owner.getWorldMemorySourceById(sourceId);
 if(!source){
  if(lifeRow(db,sourceId)||former(db,sourceId)||fileProjectionOwner(db,sourceId)!==null)throw studioRefusal();
  return {state:'absent' as const};
 }
 const projection=fileProjectionOwner(db,sourceId);
 if(!projection)throw studioRefusal();
 const namespace='saved-file-'+source.contentHash;
 const access=studioReadPin(db,owner,projection.id,sourceId,namespace,{remaining:200},purpose);
 return {state:'available' as const,recordId:projection.id,sourceId,namespace,pin:access.pin,expiresAt:access.expiresAt};
}

/** A committed header is the sole authority for the bytes of this edition.
 * The caller holds the same write transaction through the manifest insert. */
export function checkStudioPart(db:Database.Database,owner:Owner,sourceId:string,namespace:string,
 payload:unknown,bytes:number,hash:string,expectedPin?:string){
 const id=studioSourcePattern.exec(sourceId)?.[1];
 if(!id){if(expectedPin!==undefined)throw studioRefusal();return;}
 const status=studioReportStatus(db,owner,id);
 if(status.state!=='available')throw Object.assign(Error('The saved report header is pending.'),{statusCode:404});
 if(status.sourceId!==sourceId||expectedPin!==undefined&&status.pin!==expectedPin)throw studioRefusal();
 const header=owner.readStructuredMemoryPayload(sourceId,status.namespace) as any;
 const pointer=header?.content?.data?.largePayload,body=payload as any;
 if(header?.feature!=='files'||header.id!=='report-studio-'+id||header.scope!=='report-studio-report:'+id||
    header.type!=='file'||header.content?.type!=='report-studio-report'||!pointer||
    namespace!=='large-'+hash.slice(0,32)||pointer.namespace!==namespace||pointer.sha256!==hash||pointer.bytes!==bytes||
    body?.feature!==header.feature||body.id!==header.id||body.type!==header.type||body.scope!==header.scope||
    body.content?.type!==header.content.type||body.content?.data?.schema!=='gods-eye.report-studio.v1'||
    body.content.data.id!==id||body.content.data.originalId!=null||body.content.data.largePayload!=null)
   throw Object.assign(Error('The bytes do not belong to this saved report edition.'),{statusCode:409});
}

/** Exact source-edition precondition held inside retainLibraryCapture.
 * A prior committed delivery can replay only while it is the current
 * source edition; an older queued edit with the same report ID cannot win. */
export function checkStudioReportCapture(db:Database.Database,owner:Owner,envelope:WorldMemoryIngressEnvelopeV2,prior:WorldMemorySource|null,content:unknown){
 const packet=envelope.packet,prefix='wm_app_data_files_report-studio-';
 const incoming=!!packet.id&&/^wm_app_data_files_report-studio-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(packet.id);
 const old=prior?.scopeKey.startsWith('report-studio-report:')||!!prior?.id&&/^wm_app_data_files_report-studio-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(prior.id);
 if(!incoming&&!old&&!packet.scopeKey?.startsWith('report-studio-report:')&&packet.metadata?.studioWriteBasis===undefined)return;
 const id=packet.id?.slice(prefix.length)||'';
 const body=content as {feature?:unknown;id?:unknown;scope?:unknown;content?:{type?:unknown;sourceApp?:unknown;data?:{id?:unknown;schema?:unknown;largePayload?:unknown;title?:unknown}}};
 const data=body?.content?.data;
 if(!incoming||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)||packet.sourceApp!=='files'||
    packet.sourceKind!=='app_data'||packet.metadata?.adapterContract!=='unified-memory-adapter/v1'||
    packet.metadata.recordType!=='report'||packet.scopeKey!=='report-studio-report:'+id||
    packet.projectId!=null||packet.datasetId!=null||body?.feature!=='files'||body.id!=='report-studio-'+id||
    body.scope!==packet.scopeKey)throw studioRefusal();
 // The adapter's multipart reference deliberately keeps only title and the
 // source-bound full-body manifest, so validate the typed content when inline.
 const multipart=(data as {largePayload?:unknown})?.largePayload;
 if(!multipart&&(body.content?.type!=='report-studio-report'||data?.schema!=='gods-eye.report-studio.v1'||data.id!==id))throw studioRefusal();
 const basis=packet.metadata.studioWriteBasis;
 if(basis!==undefined&&basis!==null&&(typeof basis!=='string'||!/^[a-f0-9]{64}$/.test(basis)))throw studioRefusal();
 if(!prior){
  if(basis!=null||lifeRow(db,packet.id!)||former(db,packet.id!)||fileProjectionOwner(db,packet.id!)!==null)throw studioRefusal();
  return;
 }
 // Preserve the existing typed withdrawn result of retainLibraryCapture; it never revives a source.
 if(prior.deletedAt)return;
 const status=studioReportStatus(db,owner,id);
 if(status.state!=='available')throw studioRefusal();
 if(basis===status.pin)return;
 const life=lifeRow(db,prior.id),delivery=envelope.delivery;
 const receipt=db.prepare("SELECT status,source_id,outcome,source_revision_number FROM intel_world_memory_ingress_receipts WHERE idempotency_key=?").get(envelope.idempotencyKey) as
  {status:string;source_id:string;outcome:string;source_revision_number:number}|undefined;
 if(receipt?.status==='completed'&&receipt.source_id===prior.id&&['created','updated','reused'].includes(receipt.outcome)&&
    receipt.source_revision_number===life?.source_revision_number&&receipt.source_revision_number===delivery?.sourceRevisionNumber&&
    JSON.stringify(content)===JSON.stringify(owner.readStructuredMemoryPayload(prior.id,'saved-file-'+prior.contentHash)))return;
 throw Object.assign(Error('The saved report changed or has no matching edit basis. The device draft was kept; review the canonical edition in Unified Files.'),{statusCode:409});
}
