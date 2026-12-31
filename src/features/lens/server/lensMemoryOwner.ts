import {createHash} from 'node:crypto';
import type Database from 'better-sqlite3';
import {z} from 'zod';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import type {WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';
import type {RetainedOriginal} from '../../../platform/workspace/shared/originals';
import {intersectSourcePolicies,sourcePolicyExpiry} from '../../../platform/memory/adapter/sourcePolicy';
import {planAppMemoryWrite,appDataSourceId} from '../../../platform/memory/adapter/appDataAdapter';
import {approvedPolicyRevision} from '../../unified-memory/runtime/worldMemoryEngine';
import {createWorldMemoryIngressEnvelope} from '../../unified-memory/runtime/worldMemoryIngressIdentity';
import {lensAddressKey,lensEditionKey,lensFindingKey,type LensAcquisition} from './lensAcquisition';
import {decodeLensFinding,type LensPicture,type LensFinding,type LensCutout} from '../contracts/lens';
import type {ToolResult} from '../../tactical-tools/contracts/investigate';
import {answerLine} from '../../tactical-tools/contracts/answerLine';
import {findingRecord,LENS_FEATURE} from '../contracts/findingRecord';

export function reservedLensFinding(packet:{id?:string;scopeKey?:string;sourceApp?:string;metadata?:Record<string,unknown>}) {
 const meta=packet.metadata;
 return String(packet.id||'').trim().startsWith('wm_app_data_lens-findings_')||packet.sourceApp==='lens-findings'||
  String(packet.scopeKey||'').trim().startsWith('lens:v5:')||meta?.lensOwner!==undefined||meta?.recordType==='image_finding'||
  meta?.feature==='lens-findings'||meta?.type==='image_finding';
}

const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const id=z.string().min(1).max(220),hex=z.string().regex(/^[a-f0-9]{64}$/);
const request=z.object({expected:hex.nullable(),originalId:id,finding:z.unknown()}).strict();
const sourceFor=(acq:LensAcquisition)=>appDataSourceId(LENS_FEATURE,lensFindingKey(acq));
const unavailable=()=>Object.assign(Error('The original, finding or permission changed. Review the current record in Unified Files and reopen it.'),{statusCode:409});
function check(value:unknown):asserts value {if(!value)throw unavailable();}
const ownScope=(meta:Record<string,unknown>)=>!meta.privateTurn&&!meta.deskPermits&&
 ['parentRecords','parentRecordIds','parentRecordPins'].every(k=>meta[k]==null||Array.isArray(meta[k])&&!meta[k].length);
const writeTargets=(finding:LensFinding)=>{
 const ids=new Set<string>();
 for(const subject of finding.subjects){
  const m=subject.match;
  if(m){
   if(m.source==='memory'||m.source==='news'||m.originalId)check(m.recordId);
   if(m.recordId)ids.add(id.parse(m.recordId));
   for(const use of m.uses||[]){check(use.recordId);ids.add(id.parse(use.recordId));}
  }
  // Rejected local matches carry a title but no exact record or revision.
  for(const other of subject.rejected)check(other.kind!=='memory'&&other.kind!=='news');
 }
 for(const item of finding.followUps||[]){check(item.recordId);ids.add(id.parse(item.recordId));}
 return ids;
};
type Owner=Pick<IntelRuntimeStore,'getWorldMemorySourceById'|'getWorldMemoryObjectIdentity'|'parentRecordPolicies'|'readStructuredMemoryPayload'|'moveRecordsToTrash'>;
type Capture=(envelope:ReturnType<typeof createWorldMemoryIngressEnvelope>)=>ReturnType<IntelRuntimeStore['retainLibraryCapture']>;
type Entry={acquisition:LensAcquisition;edition:string;original?:string;recordId?:string;pin?:string|null;allowModel?:boolean;restricted?:boolean;cutouts?:Map<string,string>;check?:()=>void;seen:Map<string,string>};
const srcKey='source-record:';
const marker='lens-acquisition/v1';

/** Uses the same connection and short synchronous transaction as canonical
 * capture. No file IO, network or image decoding occurs under this lock. */
export class LensMemory {
 constructor(private db:Database.Database,private store:Owner,private capture:Capture){}
 private known(sid:string){
  return this.db.prepare('SELECT 1 FROM intel_world_memory_sources WHERE id=? UNION ALL SELECT 1 FROM intel_world_memory_source_lifecycle WHERE source_id=? UNION ALL SELECT 1 FROM intel_world_memory_tombstones WHERE former_source_id=? LIMIT 1').get(sid,sid,sid);
 }
 private bySource(sid:string){
  const row=this.db.prepare('SELECT id FROM intel_world_memory_objects WHERE canonical_key=? AND deleted_at IS NULL').get(srcKey+sid) as {id:string}|undefined;
  check(row);return row.id;
 }
 /** Flat, source-backed records only. A derived record would need its own
  * explicit receiver. Never infer a grant from a matching URL or hash. */
 private member(recordId:string,finding=false){
  const o=this.store.getWorldMemoryObjectIdentity(recordId);
  check(o&&o.id===recordId&&o.quarantineStatus==='clear'&&!o.deletedAt&&!o.projectId&&!o.datasetId&&
    !['merged','rejected'].includes(o.reviewStatus)&&['public','internal'].includes(o.sensitivity)&&!o.metadata.privateTurn&&
    !o.metadata.deskPermits&&(finding||ownScope(o.metadata)));
  const [active]=this.store.parentRecordPolicies([recordId],{completeSourceBudget:1});
  check(active?.live&&active.revision===o.revision&&active.sources.length===1);
  const [r]=active.sources;
  check(!r.deskScope&&r.policyRevision&&r.generation!=null);
  const s=this.store.getWorldMemorySourceById(r.sourceId);
  check(s&&s.id===r.sourceId&&s.contentHash===r.version&&!s.deletedAt&&s.quarantineStatus==='clear'&&
    !s.projectId&&!s.datasetId&&['public','internal'].includes(s.sensitivity)&&
    !s.metadata.privateTurn&&!s.metadata.deskPermits&&(finding||ownScope(s.metadata)));
  const policy=s.metadata.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
  check(policy?.version===1&&policy.sensitivity===s.sensitivity&&Array.isArray(policy.allowedApplications)&&
    policy.allowedApplications.includes(LENS_FEATURE)&&['indefinite','30_days','1_year'].includes(policy.retention)&&
    (!policy.expiresAt||Number.isFinite(Date.parse(policy.expiresAt)))&&Number.isFinite(Date.parse(policy.approvedAt)));
  const delivery=s.metadata.worldMemoryDelivery as Record<string,unknown>|undefined;
  check(delivery?.contentRevision===s.contentHash&&delivery.generation===r.generation&&delivery.policyRevision===r.policyRevision&&
   policy.approvedBy==='server_policy_v1'&&approvedPolicyRevision({sourceApp:s.sourceApp,scopeKey:s.scopeKey,sensitivity:s.sensitivity},policy,r.policyRevision)===r.policyRevision);
  const expires=sourcePolicyExpiry(policy);
  check(!expires||Date.parse(expires)>Date.now());
  check(this.db.prepare("SELECT 1 FROM intel_world_memory_source_lifecycle WHERE source_id=? AND state='live' AND generation=? AND content_revision=? AND policy_revision=?").get(s.id,r.generation,r.version,r.policyRevision));
  const parent={objectId:o.id,revision:o.revision,sources:[{sourceId:s.id,version:s.contentHash}]};
  const proof={sourceId:s.id,generation:r.generation,policyRevision:r.policyRevision,grantDigest:sha([policy,s.sensitivity,o.sensitivity,o.reviewStatus])};
  // A retained answer may be withdrawn independently of its record. Keep
  // its exact payload receipt on warm stages, never the body of a second record.
  let lookup:{sha256:string;bytes:number}|undefined;
  if(s.sourceApp==='tools'&&o.subtype==='investigation_finding'){
   check(typeof s.metadata.result==='string'&&s.metadata.result===o.metadata.result&&s.metadata.result.startsWith('investigation-result-'));
   lookup=this.db.prepare('SELECT sha256,byte_size AS bytes FROM intel_world_memory_payloads WHERE source_id=? AND namespace=? AND byte_size BETWEEN 1 AND 900000')
    .get(s.id,s.metadata.result) as typeof lookup;
   check(lookup&&hex.safeParse(lookup.sha256).success);
  }
  return {o,s,policy,parent,lookup,witness:{parent,sourceProofs:[proof]},stamp:sha(lookup?[parent,proof,lookup]:[parent,proof])};
 }
 private file(originalId:string,expected?:{sha256:string;bytes:number}){
  const row=this.db.prepare('SELECT metadata,sha256,bytes FROM workspace_originals WHERE id=?').get(originalId) as {metadata:string;sha256:string;bytes:number}|undefined;
  check(row);
  const f=JSON.parse(row.metadata) as RetainedOriginal;
  check(f.id===originalId&&!f.role&&!f.mapParent&&!f.buildingView&&!f.trashedAt&&f.sha256===row.sha256&&f.bytes===row.bytes&&
    (!expected||expected.sha256===f.sha256&&expected.bytes===f.bytes)&&/^image\//.test(f.mimeType));
  const sid='wm_original:'+originalId;
  let grant:string|undefined;
  if(this.known(sid)){
   const linked=this.member(this.bySource(sid));
   const {s}=linked;
   check(s.id===sid&&s.sourceApp==='files'&&s.scopeKey==='retained-original:'+f.id&&
    s.metadata.originalId===f.id&&s.metadata.sha256===f.sha256&&s.metadata.bytes===f.bytes);
   grant=linked.stamp;
  }
  return {file:f,grant,stamp:sha([row.metadata,grant])};
 }
 private parents(ids:string[]){
  check(ids.length<=40&&new Set(ids).size===ids.length);
  return [...ids].sort().map(recordId=>this.member(recordId));
 }
 private checkLookups(finding:LensFinding,parents:ReturnType<LensMemory['parents']>,budget?:{remaining:number}){
  for(const item of finding.followUps||[]){
   const p=parents.find(parent=>parent.o.id===item.recordId);
   check(p&&p.lookup&&p.o.subtype==='investigation_finding'&&p.s.sourceApp==='tools'&&p.s.metadata.basis==='public_record_lookup'&&
    p.s.metadata.result===p.o.metadata.result&&typeof p.s.metadata.result==='string'&&p.s.metadata.result.startsWith('investigation-result-'));
   if(budget){check(p.lookup.bytes<=budget.remaining);budget.remaining-=p.lookup.bytes;}
   const result=this.store.readStructuredMemoryPayload(p.s.id,p.s.metadata.result) as ToolResult|null;
   check(result&&result.retrievedAt===item.at&&result.tool===item.tool&&result.subject===item.subject&&
    result.title===item.title&&answerLine(result).slice(0,1800)===item.answer);
  }
 }
 private edition(a:LensAcquisition){
  const parent=a.association?this.member(a.association.objectId):null;
  return lensEditionKey(a,parent?.witness);
 }
 /** The only addressable finding is the one bound to this acquisition.
  * No legacy sha-only fallback or alias forwarding. */
 private read(sid:string,budget?:{remaining:number}){
  if(!this.known(sid))return null;
  const member=this.member(this.bySource(sid),true);
  const {o,s}=member,m=s.metadata;
  check(s.id===sid&&s.sourceApp===LENS_FEATURE&&s.sourceKind==='app_data'&&o.canonicalKey===srcKey+sid&&
   m.lensOwner===marker&&m.recordType==='image_finding'&&o.subtype==='image_finding'&&o.metadata.originSourceId===sid&&
   o.metadata.librarySourceRevision===s.contentHash&&o.metadata.payloadNamespace==='saved-file-'+s.contentHash&&
   !m.originalIds&&typeof m.originalId==='string');
  const payload=this.store.readStructuredMemoryPayload(sid,'saved-file-'+s.contentHash) as {
   id:string;feature:string;type:string;content:{acquisition:LensAcquisition;edition:string;originalId:string;
    originalSha256:string;originalBytes:number;fileStamp:string;inputs:string[];files:string[];finding:unknown}
  }|null;
  const c=payload?.content;
  check(payload&&c&&payload.feature===LENS_FEATURE&&payload.type==='image_finding'&&
    payload.id===lensFindingKey(c.acquisition)&&sourceFor(c.acquisition)===sid&&c.originalId===m.originalId&&
    c.originalSha256===c.acquisition.sha256&&c.originalBytes===c.acquisition.bytes&&c.edition===this.edition(c.acquisition));
  const finding=decodeLensFinding(c.finding);
  check(finding&&finding.imageSha256===c.acquisition.sha256);
  const {stamp}=this.file(c.originalId,c.acquisition);
  const ids=id.array().max(40).parse(m.parentRecordIds??[]);
  const parents=this.parents(ids),inputs=parents.map(p=>p.stamp),pins=parents.map(p=>p.parent);
  this.checkLookups(finding,parents,budget);
  const files=(finding.cutouts||[]).map(f=>this.file(f.originalId,f).stamp);
  check(c.fileStamp===stamp&&sha(files)===sha(c.files)&&sha(inputs)===sha(c.inputs)&&
    sha(pins)===sha(m.parentRecordPins??[])&&sha(pins)===sha(m.parentRecords??[])&&
    (!c.acquisition.association||ids.includes(c.acquisition.association.objectId)));
  const payloadRow=()=>this.db.prepare('SELECT sha256 FROM intel_world_memory_payloads WHERE source_id=? AND namespace=? AND byte_size<=1048576').pluck().get(sid,'saved-file-'+s.contentHash);
  const digest=hex.parse(payloadRow());
  // Keep only compact receipts on a warm stage, never the finding body.
  const current=this.watch(o.id,member.stamp,sid,s.contentHash,digest,c.originalId,stamp,
    parents.map(p=>[p.o.id,p.stamp]),(finding.cutouts||[]).map((f,i)=>[f.originalId,files[i]]));
  return {finding,reference:{objectId:o.id,expectedRevision:o.revision,expectedSources:member.parent.sources},recordId:o.id,content:c,source:s,policy:member.policy,ids,pin:sha([member.stamp,stamp,inputs,files,digest]),current};
 }

 private watch(record:string,stamp:string,sid:string,hash:string,digest:string,file:string,fileStamp:string,parents:[string,string][],cutouts:[string,string][]){
  return ()=>{
   check(this.member(record,true).stamp===stamp&&this.file(file).stamp===fileStamp);
   check(this.db.prepare('SELECT 1 FROM intel_world_memory_payloads WHERE source_id=? AND namespace=? AND sha256=?').get(sid,'saved-file-'+hash,digest));
   for(const [obj,expected] of parents)check(this.member(obj).stamp===expected);
   for(const [original,expected] of cutouts)check(this.file(original).stamp===expected);
  };
 }
 /** Validate an explicit open before reading original bytes or contacting a URL. */
 opening(input:{expected?:string;originalId?:string;recordId?:string;url?:string}){
  const {originalId,recordId,url}=input;
  check(Boolean(originalId)!==Boolean(url));
  const requested=url?lensAddressKey(url):null;
  let previous:ReturnType<LensMemory['read']>=null;
  let association:LensAcquisition['association'],priorStamp:string|undefined;
  const original=originalId?this.file(originalId):null;
  if(recordId){
   const object=this.store.getWorldMemoryObjectIdentity(recordId);
   check(object&&object.id===recordId);
   if(object.subtype==='image_finding'){
    check(original&&typeof object.metadata.originSourceId==='string');
    previous=this.read(object.metadata.originSourceId);
    check(previous&&(!input.expected||input.expected===previous.pin)&&previous.recordId===recordId&&previous.content.originalId===originalId);
   }else{
    const member=this.member(recordId),source=member.s;
    if(input.expected)check(member.stamp===input.expected);
    if(original){
     check(source.metadata.originalId===originalId&&!source.metadata.originalIds&&
       (source.metadata.originalSha256??source.metadata.sha256)===original.file.sha256&&
       (source.metadata.originalBytes??source.metadata.bytes)===original.file.bytes);
    }else check(source.metadata.imageUrl===url&&source.sensitivity==='public');
    association={objectId:recordId,sourceId:source.id};priorStamp=member.stamp;
   }
  }else if(original){
   // No ambient access to arbitrary attachments. Use the file's own
   // independently assigned record or a specific finding.
   check(original.grant);
   const sid='wm_original:'+original.file.id;
   const member=this.member(this.bySource(sid));
   association={objectId:member.o.id,sourceId:sid};priorStamp=member.stamp;
  }
  const ready=()=>{
   if(original)check(this.file(original.file.id).stamp===original.stamp);
   if(association)check(this.member(association.objectId).stamp===priorStamp);
   previous?.current();
  };
  return {ready,title:previous?.finding.pictureName||(recordId?'Saved picture':original?.file.name),attach:(picture:LensPicture,final?:string):Entry=>{
   ready();
   if(original)check(picture.bytes===original.file.bytes&&picture.sha256===original.file.sha256);
   const acquisition:LensAcquisition=previous?.content.acquisition??{
    version:1,sha256:picture.sha256,bytes:picture.bytes,association,
    origin:original?{kind:'original',originalId:original.file.id}:{kind:'url',requested:requested!,final:lensAddressKey(final!)}};
   const edition=this.edition(acquisition);
   if(original||association)picture.localOnly=true;
   if(recordId)picture.recordId=recordId;
   return {acquisition,edition,original:originalId,recordId:previous?.recordId,pin:previous?.pin,seen:new Map(),
    check:previous?.current??(original?this.watchOriginal(original.file.id,original.stamp):undefined)};
  }};
 }
 private watchOriginal(id:string,stamp:string){return ()=>check(this.file(id).stamp===stamp);}
 uploaded(picture:LensPicture):Entry{
  const acquisition:LensAcquisition={version:1,sha256:picture.sha256,bytes:picture.bytes,origin:{kind:'upload'}};
  return {acquisition,edition:lensEditionKey(acquisition),seen:new Map()};
 }
 assertVisible(entry:Entry){
  this.assertOpen(entry);
  for(const [record,stamp] of entry.seen)check(this.member(record).stamp===stamp);
 }
 assertOpen(entry:Entry){
  check(entry.edition===this.edition(entry.acquisition));entry.check?.();
 }
 rememberCutout(entry:Entry,item:LensCutout){
  this.assertOpen(entry);
  const approved=entry.cutouts??=new Map<string,string>();
  check(approved.has(item.originalId)||approved.size<40);
  approved.set(item.originalId,sha([item,this.file(item.originalId,item).stamp]));
 }
 private checkCutouts(entry:Entry,finding:LensFinding,prior?:LensFinding){
  const ids=new Set();
  for(const item of finding.cutouts||[]){
   check(!ids.has(item.originalId));ids.add(item.originalId);
   check(prior?.cutouts?.some(old=>sha(old)===sha(item))||
    entry.cutouts?.get(item.originalId)===sha([item,this.file(item.originalId,item).stamp]));
  }
 }
 remember(entry:Entry,record:string){
  try{
   if(!entry.seen.has(record)&&entry.seen.size>=80)return false;
   const member=this.member(record);
   if(entry.seen.has(record)&&entry.seen.get(record)!==member.stamp)return false;
   entry.seen.set(record,member.stamp);return true;
  }catch{return false;}
 }
 // List only verified titles. Budget payload reads separately from row count.
 cards(){
  const rows=this.db.prepare("SELECT id,updated_at AS at FROM intel_world_memory_sources INDEXED BY idx_world_memory_sources_live_summary WHERE deleted_at IS NULL AND source_kind='app_data' AND sensitivity='internal' AND quarantine_status='clear' AND source_app=? ORDER BY created_at DESC LIMIT 40").all(LENS_FEATURE) as Array<{id:string;at:string}>;
  const result:Array<{recordId:string;originalId:string;title:string;at:string;pin:string}>=[];
  const budget={remaining:2*1024*1024};
  let links=64;
  for(const row of rows){
   if(result.length>=24)break;
   try{
    const n=this.db.prepare("SELECT p.byte_size FROM intel_world_memory_sources s JOIN intel_world_memory_payloads p ON p.source_id=s.id AND p.namespace='saved-file-'||s.content_hash WHERE s.id=?").pluck().get(row.id);
    if(typeof n!=='number'||n>budget.remaining||n<1)continue;budget.remaining-=n;
    const count=this.db.prepare("SELECT COALESCE(json_array_length(metadata_json,'$.parentRecordIds'),0) FROM intel_world_memory_sources WHERE id=?").pluck().get(row.id);
    if(typeof count!=='number'||count>links)continue;
    links-=count;
    const current=this.read(row.id,budget);
    if(current)result.push({recordId:current.recordId,originalId:current.content.originalId,title:current.source.title,at:row.at,pin:current.pin});
   }catch{/* Ineligible records stay with their existing owner. */}
  }
  return result;
 }
 recent(){
  const candidates=this.db.prepare("SELECT id FROM intel_world_memory_objects INDEXED BY idx_world_memory_objects_live_updated WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 60").all() as {id:string}[];
  const result=[];
  for(const {id} of candidates){
   if(result.length>=12)break;
   try{
    const {s,stamp}=this.member(id);
    if(s.sensitivity!=='public'||s.sourceApp!=='global-feed'||s.sourceKind!=='feed_item'||typeof s.metadata.imageUrl!=='string')continue;
    const imageUrl=s.metadata.imageUrl,locator=new URL(imageUrl);
    if(locator.protocol!=='https:'||locator.username||locator.password||locator.search||locator.hash)continue;
    result.push({id,imageUrl,title:s.title,pin:stamp});
   }catch{/* No unverified rows. */}
  }
  return result;
 }
 canUse(recordId:string|undefined,sourceId:string|null|undefined){
  try{return !!recordId&&!!sourceId&&this.member(recordId).s.id===sourceId;}catch{return false;}
 }
 /** Recover a lost lookup response without running intake or promotion again.
  * Only a never-seen source can fall through to a first save. A historical
  * receipt alone never authorizes access to the live answer. */
 lookupReplay(sourceId:string,key:string,revision:string,namespace:string,result:ToolResult){
  return this.db.transaction(()=>{
   if(!this.known(sourceId))return null;
   const binding=this.db.prepare(`
    SELECT d.canonical_target_id AS recordId,b.id AS batchId
    FROM intel_world_memory_staging_batches b
    JOIN intel_world_memory_promotion_decisions d ON d.batch_id=b.id AND d.candidate_type='object'
    WHERE b.idempotency_key=? AND b.producer_id='investigation-project' AND b.status='completed'
     AND d.candidate_ref='finding' LIMIT 2`).all('investigation-project:'+revision) as {recordId:string;batchId:string}[];
   check(binding.length===1);
   const {recordId,batchId}=binding[0];
   const {o,s,lookup,policy,witness}=this.member(recordId);
   check(lookup&&o.canonicalKey===key&&o.metadata.promotionBatchId===batchId&&o.metadata.originSourceId===sourceId&&
    s.id===sourceId&&s.sourceKind==='manual_packet'&&s.scopeKey==='investigation'&&s.metadata.basis==='public_record_lookup'&&
    policy.allowedApplications.includes('tools'));
   for(const meta of [s.metadata,o.metadata])check(meta.result===namespace&&meta.tool===result.tool&&
    meta.subject===result.subject&&meta.retrievedAt===result.retrievedAt&&!meta.visualsOmitted);
   const proof=witness.sourceProofs[0];
   check(this.db.prepare(`SELECT 1 FROM intel_world_memory_ingress_receipts
    WHERE idempotency_key=? AND producer_id='investigation-tools' AND status='completed'
     AND source_id=? AND content_revision=? AND generation=? AND policy_revision=?`)
    .get('investigation:'+revision,sourceId,s.contentHash,proof.generation,proof.policyRevision));
   const payload=this.store.readStructuredMemoryPayload(sourceId,namespace);
   check(payload&&sha(payload)===sha(result));
   return recordId;
  })();
 }
 /** A licensed finding supplies its own use, never the name stored on a
  * shared original. Rebuild this small projection on the next scan. */
 comparisonFiles(originals:RetainedOriginal[]){
  const selected:LensFileUse[]=[];
  for(const file of originals){
   if(!file.role&&!file.trashedAt&&/^image\//.test(file.mimeType)&&this.canUseFile(file))selected.push(file);
  }
  for(const {recordId,originalId,pin,title,at} of this.cards()){
   try{
    const {file}=this.file(originalId);
    const member=this.member(recordId);
    if(member.s.metadata.originalId===file.id)
     selected.push({...file,name:title,createdAt:at,lensUse:{recordId,expected:pin}});
   }catch{/* Only flat live findings may supply evidence. */}
  }
  return selected;
 }
 canUseFile(file:LensFileUse){
  try{
   if(!file.lensUse)return Boolean(this.file(file.id,file).grant);
   this.opening({originalId:file.id,...file.lensUse}).ready();
   return true;
  }catch{return false;}
 }
 trash(input:unknown){
  const {recordId,pin}=z.object({recordId:id,pin:hex}).strict().parse(input);
  return this.db.transaction(()=>{
   const object=this.store.getWorldMemoryObjectIdentity(recordId);
   check(object&&typeof object.metadata.originSourceId==='string');
   const current=this.read(object.metadata.originSourceId);
   check(current&&current.recordId===recordId&&current.pin===pin);
   const result=this.store.moveRecordsToTrash([recordId]);
   check(result.moved.length===1&&result.moved[0].sourceId===current.source.id);
   return {moved:true};
  })();
 }
 reference(entry:Entry){
  this.assertOpen(entry);
  const current=this.read(sourceFor(entry.acquisition));
  check(current&&entry.recordId===current.recordId&&entry.pin===current.pin);
  return {pin:current.pin,reference:current.reference};
 }
 private accept(entry:Entry,current:NonNullable<ReturnType<LensMemory['read']>>,reopening=false){
  entry.pin=current.pin;entry.check=current.current;entry.original=current.content.originalId;entry.recordId=current.recordId;
  entry.restricted=Boolean(reopening||entry.restricted||current.ids.length||entry.acquisition.association||entry.acquisition.origin.kind==='original'||current.policy.modelProcessing==='prohibited'||current.policy.exportPolicy==='prohibited');
  entry.allowModel=Boolean(!current.finding.cutouts?.length&&!current.ids.length&&!entry.acquisition.association&&entry.acquisition.origin.kind!=='original'&&
    !this.known('wm_original:'+entry.original)&&current.policy.modelProcessing==='allowed'&&current.policy.exportPolicy!=='prohibited');
  return {localOnly:entry.restricted,allowModel:entry.allowModel,status:'found' as const,recordId:current.recordId,pin:current.pin,finding:current.finding};
 }
 open(entry:Entry){
  this.assertOpen(entry);
  const current=this.read(sourceFor(entry.acquisition));
  if(!current){check(!entry.recordId);entry.pin=null;return {status:'none' as const};}
  check(!entry.recordId||entry.recordId===current.recordId&&entry.pin===current.pin);
  return this.accept(entry,current,true);
 }
 /** Refuse an unresolved parent, stale revision or unbound address before
  * retaining any bytes. save() performs the same checks after worker IO. */
 prepare(entry:Entry,input:unknown){
  const {finding:raw,expected}=request.omit({originalId:true}).parse(input);
  this.assertOpen(entry);
  const finding=decodeLensFinding(raw);
  check(finding&&finding.imageSha256===entry.acquisition.sha256);
  if(!entry.original){
   if(entry.acquisition.association)throw Object.assign(Error('This linked address has no approved original. Open the picture from its saved record to make a finding.'),{statusCode:403});
   check(entry.pin===null&&expected===null&&!this.known(sourceFor(entry.acquisition)));
   const parents=this.parents([...writeTargets(finding)]);
   this.checkLookups(finding,parents);
   for(const parent of parents)check(entry.seen.get(parent.o.id)===parent.stamp);
   this.checkCutouts(entry,finding);
  }
  return entry.original;
 }
 save(entry:Entry,input:unknown,research=false){
  const {originalId,expected,finding:raw}=request.parse(input);
  const finding=decodeLensFinding(raw),a=entry.acquisition;
  check(finding&&finding.imageSha256===a.sha256&&(!entry.original||entry.original===originalId));
  // The originating addresses are committed to the acquisition key. Never
  // persist arbitrary redirect credentials inside the operator's notes.
  delete finding.sourceUrl;
  const sid=sourceFor(a),key=lensFindingKey(a);
  const confirmed=this.db.transaction(()=>{
   this.assertOpen(entry);
   const {file,stamp}=this.file(originalId,a);
   const prior=this.read(sid);
   if(prior&&prior.content.originalId===file.id&&entry.pin===prior.pin&&sha(prior.finding)===sha(finding))return prior;
   check(entry.pin===expected&&(prior?.pin??null)===expected);
   this.checkCutouts(entry,finding,prior?.finding);
   const ids=writeTargets(finding);
   for(const recordId of prior?.ids||[])ids.add(recordId);
   if(a.association)ids.add(a.association.objectId);
   const parents=this.parents([...ids]);
   for(const parent of parents)if(parent.o.id!==a.association?.objectId&&!prior?.ids.includes(parent.o.id)){
    check(entry.seen.get(parent.o.id)===parent.stamp);
   }
   this.checkLookups(finding,parents);
   const pins=parents.map(p=>p.parent);
   const files=(finding.cutouts||[]).map(c=>this.file(c.originalId,c).stamp);
   const timestamp=Math.max(Date.now(),Number(prior?.source.metadata.timestamp||0)+1);
   check(Number.isSafeInteger(timestamp));
   const base=findingRecord(finding,file,pins.map(p=>p.objectId),timestamp);
   const item={...base.item,id:key,scope:key,content:{...base.item.content,acquisition:a,edition:entry.edition,
     fileStamp:stamp,inputs:parents.map(p=>p.stamp),files}};
   const policy=intersectSourcePolicies({allowedApplications:[LENS_FEATURE],modelProcessing:research?'allowed':'local_only',exportPolicy:'restricted',
    retention:'indefinite',piiClassification:'possible'},prior?.policy,...parents.map(p=>p.policy));
   const plan=planAppMemoryWrite(LENS_FEATURE,item,{memory:{...base.options.memory,policy,...(pins.length?{parentRecordPins:pins}:{})}});
   check(plan.mode==='retained'&&plan.packet.id===sid);
   const packet={...plan.packet,metadata:{...plan.packet.metadata,lensOwner:marker}};
   const kept=this.capture(createWorldMemoryIngressEnvelope(packet,{sourceRevisionNumber:timestamp}));
   check(!('skipped' in kept)&&kept.result?.source.id===sid&&'objectId' in kept&&kept.objectId);
   const result=this.read(sid);
   check(result&&result.recordId===kept.objectId&&result.source.contentHash===kept.result.source.contentHash&&
     result.content.originalId===originalId&&sha(result.finding)===sha(finding));
   return result;
  })();
  return this.accept(entry,confirmed);
 }
}
export type LensStage=Entry;
export type LensFileUse=RetainedOriginal&{lensUse?:{recordId:string;expected:string}};
