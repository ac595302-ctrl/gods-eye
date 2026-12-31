import {createHash,randomUUID} from 'node:crypto';
import type Database from 'better-sqlite3';

/** Owner decision 2026-10-27 (F-066): Unified Files saved work and uploads move
 * from the old default modelProcessing 'prohibited' to 'local_only' (local meaning
 * search allowed, cloud models still blocked). This is a reviewed, reversible policy
 * migration over existing sources. It never runs on startup: an operator reviews the
 * dry-run plan, applies exactly that plan by hash, and can revert by receipt.
 * Content, identity and projections are untouched; only the policy envelope changes,
 * with the previous envelope kept in policyHistory and one audit row per source. */
export const FILES_LOCAL_MODEL_MIGRATION='files-local-model-processing/v1';
const PRODUCER='owner-policy-migration';
const OLD_DEFAULT={retention:'indefinite',exportPolicy:'restricted',piiClassification:'possible'} as const;
/** Record types whose producers set prohibition deliberately. */
const EXPLICIT_RECORD_TYPES=new Set(['biometric_assessment']);

interface SourceRow{id:string;title:string;sensitivity:string;metadata_json:string}
export interface FilesPolicyCandidate{sourceId:string;title:string;recordType:string|null}
export interface FilesPolicyPreserved extends FilesPolicyCandidate{reason:string}
export interface FilesPolicyPlan{migration:string;eligible:FilesPolicyCandidate[];preserved:FilesPolicyPreserved[];planHash:string}
export interface FilesPolicyReceipt{migration:string;receiptId:string;mode:'apply'|'revert';appliedAt:string;planHash?:string;changed:FilesPolicyCandidate[];skipped:FilesPolicyPreserved[]}

const parse=(json:string):Record<string,any>=>{try{const value=JSON.parse(json);return value&&typeof value==='object'?value:{};}catch{return {};}};
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Why a prohibited Unified Files source keeps its prohibition, or null if the
 * prohibition is the old default and may move to local_only. */
function preservationReason(row:SourceRow,metadata:Record<string,any>):string|null{
 const envelope=metadata.policyEnvelope||{};
 if(row.sensitivity!=='public'&&row.sensitivity!=='internal')return 'Sensitivity '+row.sensitivity+' keeps its prohibition.';
 if(EXPLICIT_RECORD_TYPES.has(String(metadata.recordType||'')))return 'Record type '+metadata.recordType+' sets prohibition deliberately.';
 if(Array.isArray(metadata.policyDefaults)&&!metadata.policyDefaults.includes('modelProcessing'))return 'The producer chose this prohibition explicitly.';
 for(const [key,value] of Object.entries(OLD_DEFAULT))if(envelope[key]!==value)return 'Non-default '+key+' ('+String(envelope[key])+') suggests an explicit policy; review it individually.';
 return null;
}

export function planFilesLocalModelMigration(db:Database.Database):FilesPolicyPlan{
 const rows=db.prepare(`SELECT id,title,sensitivity,metadata_json FROM intel_world_memory_sources
  WHERE source_app='files' AND deleted_at IS NULL
   AND json_extract(metadata_json,'$.policyEnvelope.modelProcessing')='prohibited' ORDER BY id`).all() as SourceRow[];
 const eligible:FilesPolicyCandidate[]=[],preserved:FilesPolicyPreserved[]=[];
 for(const row of rows){
  const metadata=parse(row.metadata_json);
  const candidate={sourceId:row.id,title:row.title,recordType:typeof metadata.recordType==='string'?metadata.recordType:null};
  const reason=preservationReason(row,metadata);
  if(reason)preserved.push({...candidate,reason});else eligible.push(candidate);
 }
 return {migration:FILES_LOCAL_MODEL_MIGRATION,eligible,preserved,planHash:sha(eligible.map(item=>item.sourceId))};
}

function audit(db:Database.Database,receiptId:string,action:string,sourceId:string,before:unknown,after:unknown,at:string){
 db.prepare(`INSERT INTO intel_world_memory_mutation_audit(id,request_id,producer_id,action,target_type,target_id,before_revision,after_revision,payload_hash,created_at)
  VALUES(?,?,?,?,'source',?,NULL,NULL,?,?)`).run('wm_audit_'+randomUUID(),receiptId,PRODUCER,action,sourceId,sha({before,after}),at);
}

/** A reviewed Files policy upgrade is a valid restriction on the next save.
 * Never accept the migration label by itself. The owner keeps the approved
 * envelopes and a separate, source-bound mutation receipt. */
export function isReviewedFilesUpgrade(db:Database.Database, sourceId:string, metadata:Record<string,unknown>) {
 const history=metadata.policyHistory, policy=metadata.policyEnvelope as Record<string,unknown>|undefined;
 const entry=Array.isArray(history)?history.at(-1):undefined;
 if(policy?.approvedBy!==PRODUCER || policy.modelProcessing!=='local_only' ||
    entry?.migration!==FILES_LOCAL_MODEL_MIGRATION || entry.action!=='apply' || entry.at!==policy.approvedAt ||
    entry.before?.modelProcessing!=='prohibited' || typeof entry.receiptId!=='string' || typeof entry.at!=='string')return false;
 return !!db.prepare(`SELECT 1 FROM intel_world_memory_mutation_audit INDEXED BY idx_wm_mutation_audit_target
   WHERE target_id=? AND created_at=? AND target_type='source' AND producer_id=? AND request_id=?
     AND action='policy_reclassification' AND payload_hash=?`)
   .get(sourceId,entry.at,PRODUCER,entry.receiptId,sha({before:entry.before,after:policy}));
}

/** Applies exactly the reviewed plan. A changed store (different eligible set)
 * refuses rather than migrating records the operator did not review. */
export function applyFilesLocalModelMigration(db:Database.Database,reviewedPlanHash:string,at=new Date().toISOString()):FilesPolicyReceipt{
 return db.transaction(()=>{
  const plan=planFilesLocalModelMigration(db);
  if(plan.planHash!==reviewedPlanHash)throw Object.assign(Error('Unified Files policy changed since the reviewed plan. Run a new dry run and review it.'),{statusCode:409});
  const receiptId='files-policy-'+randomUUID();
  const update=db.prepare('UPDATE intel_world_memory_sources SET metadata_json=?,updated_at=? WHERE id=?');
  for(const item of plan.eligible){
   const row=db.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').get(item.sourceId) as {metadata_json:string};
   const metadata=parse(row.metadata_json),before=metadata.policyEnvelope;
   const after={...before,modelProcessing:'local_only',approvedAt:at,approvedBy:PRODUCER};
   metadata.policyEnvelope=after;
   metadata.policyHistory=[...(Array.isArray(metadata.policyHistory)?metadata.policyHistory:[]),{migration:FILES_LOCAL_MODEL_MIGRATION,receiptId,action:'apply',at,before}];
   update.run(JSON.stringify(metadata),at,item.sourceId);
   audit(db,receiptId,'policy_reclassification',item.sourceId,before,after,at);
  }
  return {migration:FILES_LOCAL_MODEL_MIGRATION,receiptId,mode:'apply',appliedAt:at,planHash:plan.planHash,changed:plan.eligible,skipped:plan.preserved};
 })();
}

/** Restores the exact prior envelope for sources this receipt changed, unless the
 * policy was changed again since (then the newer decision is kept and reported). */
export function revertFilesLocalModelMigration(db:Database.Database,receiptId:string,at=new Date().toISOString()):FilesPolicyReceipt{
 return db.transaction(()=>{
  const rows=db.prepare(`SELECT id,title,sensitivity,metadata_json FROM intel_world_memory_sources
   WHERE source_app='files' AND metadata_json LIKE ? ORDER BY id`).all('%'+receiptId+'%') as SourceRow[];
  const revertId='files-policy-revert-'+randomUUID(),changed:FilesPolicyCandidate[]=[],skipped:FilesPolicyPreserved[]=[];
  for(const row of rows){
   const metadata=parse(row.metadata_json),history:any[]=Array.isArray(metadata.policyHistory)?metadata.policyHistory:[];
   const entry=history.find(item=>item?.receiptId===receiptId&&item.action==='apply');
   if(!entry)continue;
   const candidate={sourceId:row.id,title:row.title,recordType:typeof metadata.recordType==='string'?metadata.recordType:null};
   if(history.some(item=>item?.receiptId===receiptId&&item.action==='revert')){skipped.push({...candidate,reason:'Already reverted.'});continue;}
   const current=metadata.policyEnvelope||{};
   if(current.approvedBy!==PRODUCER||current.modelProcessing!=='local_only'){skipped.push({...candidate,reason:'Policy changed after this migration; the newer decision is kept.'});continue;}
   metadata.policyEnvelope=entry.before;
   metadata.policyHistory=[...history,{migration:FILES_LOCAL_MODEL_MIGRATION,receiptId,action:'revert',revertId,at,before:current}];
   db.prepare('UPDATE intel_world_memory_sources SET metadata_json=?,updated_at=? WHERE id=?').run(JSON.stringify(metadata),at,row.id);
   audit(db,revertId,'policy_reclassification_revert',row.id,current,entry.before,at);
   changed.push(candidate);
  }
  return {migration:FILES_LOCAL_MODEL_MIGRATION,receiptId:revertId,mode:'revert',appliedAt:at,changed,skipped};
 })();
}
