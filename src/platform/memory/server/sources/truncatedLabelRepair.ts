import {createHash,randomUUID} from 'node:crypto';
import type Database from 'better-sqlite3';
import {sanitizeWorldMemoryLabel} from '../../../../features/unified-memory/runtime/worldMemoryEngine';

/** F-072: the old label sanitiser dropped closing brackets, so "Apple (AAPL)" was stored as
 * "Apple (AAPL". New writes are correct; this repairs stored display labels. Evidence is the
 * record's own retained article revision title, never a guess: a label is eligible only when
 * that title, under today's sanitiser, equals the label plus closing brackets. Identity keys
 * are untouched. Never runs on startup: review the dry run, apply by hash, revert by receipt. */
export const TRUNCATED_LABEL_REPAIR='truncated-label-repair/v1';
const PRODUCER='label-repair-migration';

export interface LabelRepairCandidate{objectId:string;from:string;to:string}
export interface LabelRepairPreserved{objectId:string;label:string;reason:string}
export interface LabelRepairPlan{migration:string;eligible:LabelRepairCandidate[];preserved:LabelRepairPreserved[];planHash:string}
export interface LabelRepairReceipt{migration:string;receiptId:string;mode:'apply'|'revert';appliedAt:string;planHash?:string;changed:LabelRepairCandidate[];skipped:LabelRepairPreserved[]}
interface ObjectRow{id:string;display_label:string;metadata_json:string}

const parse=(json:string):Record<string,any>=>{try{const value=JSON.parse(json);return value&&typeof value==='object'?value:{};}catch{return {};}};
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unbalanced=(text:string)=>[['(',')'],['[',']'],['{','}']].some(([open,close])=>text.split(open).length>text.split(close).length);

function retainedTitle(db:Database.Database,metadata:Record<string,any>){
 const revision=typeof metadata.canonicalRevisionId==='string'?metadata.canonicalRevisionId:null;
 if(!revision)return null;
 const row=db.prepare('SELECT title FROM intel_news_article_revisions WHERE id=?').get(revision) as {title?:string}|undefined;
 return row?.title||null;
}

export function planTruncatedLabelRepair(db:Database.Database):LabelRepairPlan{
 const rows=db.prepare(`SELECT id,display_label,metadata_json FROM intel_world_memory_objects
  WHERE deleted_at IS NULL AND (display_label LIKE '%(%' OR display_label LIKE '%[%' OR display_label LIKE '%{%') ORDER BY id`).all() as ObjectRow[];
 const eligible:LabelRepairCandidate[]=[],preserved:LabelRepairPreserved[]=[];
 for(const row of rows){
  const label=row.display_label;
  if(!unbalanced(label))continue;
  const keep=(reason:string)=>preserved.push({objectId:row.id,label,reason});
  const title=retainedTitle(db,parse(row.metadata_json));
  if(!title){keep('No retained article revision title to prove the full label.');continue;}
  const to=sanitizeWorldMemoryLabel(title,220,{allowAttributedQuote:true,wholeHeadline:true});
  if(!to||to===label){keep('The retained title itself has this form.');continue;}
  if(unbalanced(to)){keep('The retained title is unbalanced too.');continue;}
  if(!to.startsWith(label)||!/^[\s)\]}]+$/.test(to.slice(label.length))){keep('The retained title differs by more than closing brackets.');continue;}
  eligible.push({objectId:row.id,from:label,to});
 }
 return {migration:TRUNCATED_LABEL_REPAIR,eligible,preserved,planHash:sha(eligible)};
}

function audit(db:Database.Database,receiptId:string,action:string,objectId:string,before:string,after:string,beforeRevision:number,afterRevision:number,at:string){
 db.prepare(`INSERT INTO intel_world_memory_mutation_audit(id,request_id,producer_id,action,target_type,target_id,before_revision,after_revision,payload_hash,created_at)
  VALUES(?,?,?,?,'object',?,?,?,?,?)`).run('wm_audit_'+randomUUID(),receiptId,PRODUCER,action,objectId,beforeRevision,afterRevision,sha({before,after}),at);
}

function relabel(db:Database.Database,objectId:string,from:string,to:string,entry:Record<string,unknown>,action:string,receiptId:string,at:string){
 const row=db.prepare('SELECT metadata_json,revision FROM intel_world_memory_objects WHERE id=?').get(objectId) as {metadata_json:string;revision:number};
 const metadata=parse(row.metadata_json);
 metadata.labelHistory=[...(Array.isArray(metadata.labelHistory)?metadata.labelHistory:[]),{migration:TRUNCATED_LABEL_REPAIR,receiptId,at,from,to,...entry}];
 db.prepare('UPDATE intel_world_memory_objects SET display_label=?,normalized_label=lower(?),metadata_json=?,revision=revision+1,updated_at=? WHERE id=?').run(to,to,JSON.stringify(metadata),at,objectId);
 audit(db,receiptId,action,objectId,from,to,row.revision,row.revision+1,at);
}

/** Applies exactly the reviewed plan; a changed store refuses. */
export function applyTruncatedLabelRepair(db:Database.Database,reviewedPlanHash:string,at=new Date().toISOString()):LabelRepairReceipt{
 return db.transaction(()=>{
  const plan=planTruncatedLabelRepair(db);
  if(plan.planHash!==reviewedPlanHash)throw Object.assign(Error('Stored labels changed since the reviewed plan. Run a new dry run and review it.'),{statusCode:409});
  const receiptId='label-repair-'+randomUUID();
  for(const item of plan.eligible)relabel(db,item.objectId,item.from,item.to,{action:'apply'},'label_repair',receiptId,at);
  return {migration:TRUNCATED_LABEL_REPAIR,receiptId,mode:'apply',appliedAt:at,planHash:plan.planHash,changed:plan.eligible,skipped:plan.preserved};
 })();
}

/** Restores the prior label for records this receipt changed, unless the label changed again
 * since (then the newer value is kept and reported). */
export function revertTruncatedLabelRepair(db:Database.Database,receiptId:string,at=new Date().toISOString()):LabelRepairReceipt{
 return db.transaction(()=>{
  const rows=db.prepare('SELECT id,display_label,metadata_json FROM intel_world_memory_objects WHERE metadata_json LIKE ? ORDER BY id').all('%'+receiptId+'%') as ObjectRow[];
  const revertId='label-repair-revert-'+randomUUID(),changed:LabelRepairCandidate[]=[],skipped:LabelRepairPreserved[]=[];
  for(const row of rows){
   const history:any[]=Array.isArray(parse(row.metadata_json).labelHistory)?parse(row.metadata_json).labelHistory:[];
   const entry=history.find(item=>item?.receiptId===receiptId&&item.action==='apply');
   if(!entry)continue;
   if(history.some(item=>item?.revertOf===receiptId)){skipped.push({objectId:row.id,label:row.display_label,reason:'Already reverted.'});continue;}
   if(row.display_label!==entry.to){skipped.push({objectId:row.id,label:row.display_label,reason:'The label changed after this repair; the newer value is kept.'});continue;}
   relabel(db,row.id,entry.to,entry.from,{action:'revert',revertOf:receiptId},'label_repair_revert',revertId,at);
   changed.push({objectId:row.id,from:entry.to,to:entry.from});
  }
  return {migration:TRUNCATED_LABEL_REPAIR,receiptId:revertId,mode:'revert',appliedAt:at,changed,skipped};
 })();
}
