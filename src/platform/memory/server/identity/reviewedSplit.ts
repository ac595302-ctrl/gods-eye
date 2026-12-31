import {checkEditorOwnership} from './editorConnections';
import type Database from 'better-sqlite3';
import {hierarchyKeyAfterRewire} from '../hierarchy/hierarchyWrite';
import { createHash, randomUUID } from 'node:crypto';
import { canonicalWorldMemoryRelationKey } from '../../../../features/unified-memory/runtime/worldMemoryEngine';
import { synchronizeEntityIdentity } from './entityIdentity';
import type { MergeSnapshot } from './mergeCorrections';
export type ReviewedSplitInput={expectedScope:string;reason:string;sourceAssignments:{sourceId:string;mode:'move'|'share'}[];relationIds:string[]};
type Owner={db:Database.Database;revision():number;recalculate(id:string):void;keepSeparate(left:string,right:string,reason:string):void};
const invalid=(message:string,statusCode=409)=>Object.assign(Error(message),{statusCode});
const dbObject=(db:Database.Database,id:string)=>db.prepare('SELECT * FROM intel_world_memory_objects WHERE id=?').get(id) as any;
function reviewableSource(alias:string){
 return `${alias}.deleted_at IS NULL AND ${alias}.quarantine_status='clear' AND ${alias}.sensitivity IN ('public','internal')
  AND COALESCE(json_extract(${alias}.metadata_json,'$.policyEnvelope.sensitivity'),'internal') IN ('public','internal')
  AND (json_extract(${alias}.metadata_json,'$.policyEnvelope.expiresAt') IS NULL
    OR julianday(json_extract(${alias}.metadata_json,'$.policyEnvelope.expiresAt')) > julianday('now'))`;
}
function context(owner:Owner,mergeId:string){
 const correction=owner.db.prepare('SELECT * FROM intel_world_memory_merge_corrections WHERE merge_id=?').get(mergeId) as any;
 const audit=owner.db.prepare('SELECT * FROM intel_world_memory_object_merges WHERE id=?').get(mergeId) as any;
 if(!correction||!audit)throw invalid('This historical merge has no correction journal.');
 if(correction.reversed_at)throw invalid('This merge was already corrected.');
 const before=JSON.parse(correction.before_json) as MergeSnapshot;
 const primaryId=String(audit.primary_object_id),secondaryId=String(audit.secondary_object_id);
 const primary=owner.db.prepare('SELECT * FROM intel_world_memory_objects WHERE id=?').get(primaryId) as any;
 const secondary=dbObject(owner.db,secondaryId);
 if(!before.objects.some(row=>row.id===secondaryId))throw invalid('The original secondary identity is unavailable.');
 const redirect=owner.db.prepare('SELECT * FROM intel_world_memory_object_redirects WHERE source_object_id=?').get(secondaryId) as any;
 if(!primary||primary.deleted_at||!secondary||secondary.deleted_reason!==`merged_into:${primaryId}`||redirect?.target_object_id!==primaryId||redirect?.merge_id!==mergeId)throw invalid('The identity cluster changed. Review its current canonical roots first.');
 if(primary.kind!=='entity'||secondary.kind!=='entity'||!['public','internal'].includes(primary.sensitivity)||!['public','internal'].includes(secondary.sensitivity)||primary.quarantine_status!=='clear'||secondary.quarantine_status!=='clear'||primary.review_status==='rejected'||secondary.review_status==='rejected')throw invalid('Selective splitting currently requires two eligible non-private entities.');
 if((primary.project_id||'')!==(secondary.project_id||'')||(primary.dataset_id||'')!==(secondary.dataset_id||''))throw invalid('The original identity scope changed. Review scope before splitting.');
 if(before.redirects.some(row=>row.target_object_id===secondaryId&&row.source_object_id!==secondaryId))throw invalid('The original secondary has an alias cluster. Review its child identities before splitting.');
 return {correction,audit,before,primary,secondary,primaryId,secondaryId};
}
/** What one split review depends on: the two identities, the link between them, and what is attached to the surviving
 * identity (its sources and their records, its relationships, its confidence contributions). The review is stale when
 * this value changes. A write to another record leaves it as it is, so a busy store does not refuse a review again
 * and again (F-503); the whole-store revision did. Each selected source and relationship is still checked again, row
 * by row, before anything is restored. */
function reviewScope(owner:Owner,state:ReturnType<typeof context>){
 const {db}=owner,one=(sql:string,...args:unknown[])=>db.prepare(sql).get(...args)??null;
 const identity=(id:string)=>one('SELECT revision,updated_at,deleted_at,deleted_reason,sensitivity,quarantine_status,review_status,project_id,dataset_id FROM intel_world_memory_objects WHERE id=?',id);
 const parts=[String(state.audit.id),state.correction.reversed_at??null,identity(state.primaryId),identity(state.secondaryId),
  one('SELECT target_object_id,merge_id FROM intel_world_memory_object_redirects WHERE source_object_id=?',state.secondaryId),
  one("SELECT COUNT(*) n,COALESCE(MAX(os.updated_at),'') latest,COALESCE(MAX(s.updated_at),'') source_latest,COALESCE(SUM(s.deleted_at IS NOT NULL),0) withdrawn FROM intel_world_memory_object_sources os LEFT JOIN intel_world_memory_sources s ON s.id=os.source_id WHERE os.object_id=?",state.primaryId),
  one("SELECT COUNT(*) n,COALESCE(MAX(updated_at),'') latest,COALESCE(SUM(revision),0) revisions,COALESCE(SUM(deleted_at IS NOT NULL),0) removed FROM intel_world_memory_relations WHERE source_object_id=? OR target_object_id=?",state.primaryId,state.primaryId),
  one("SELECT COUNT(*) n,COALESCE(MAX(updated_at),'') latest FROM intel_world_memory_confidence_contributions WHERE target_type='object' AND target_id=?",state.primaryId)];
 return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32);
}
export function previewReviewedSplit(owner:Owner,mergeId:string){
 return owner.db.transaction(()=>{
  const state=context(owner,mergeId),{db}=owner;
  const sources=db.prepare(`SELECT DISTINCT s.id,s.title,s.source_app FROM intel_world_memory_object_sources os JOIN intel_world_memory_sources s ON s.id=os.source_id WHERE os.object_id=? AND ${reviewableSource('s')} ORDER BY s.id LIMIT 101`).all(state.primaryId) as any[];
  const relations=db.prepare(`SELECT r.id,r.relation_type,r.description,r.source_object_id,r.target_object_id,a.display_label AS source_label,b.display_label AS target_label FROM intel_world_memory_relations r JOIN intel_world_memory_objects a ON a.id=r.source_object_id JOIN intel_world_memory_objects b ON b.id=r.target_object_id WHERE (r.source_object_id=? OR r.target_object_id=?) AND +r.deleted_at IS NULL AND r.status!='rejected' AND r.quarantine_status='clear' AND (r.origin_source_id IS NULL OR EXISTS(SELECT 1 FROM intel_world_memory_sources origin WHERE origin.id=r.origin_source_id AND ${reviewableSource('origin')})) AND a.deleted_at IS NULL AND b.deleted_at IS NULL AND a.sensitivity IN ('public','internal') AND b.sensitivity IN ('public','internal') ORDER BY r.id LIMIT 101`).all(state.primaryId,state.primaryId) as any[];
  return {mergeId,graphRevision:owner.revision(),scope:reviewScope(owner,state),primary:{id:state.primaryId,label:state.primary.display_label},secondary:{id:state.secondaryId,label:state.secondary.display_label},sources:sources.slice(0,100).map(row=>({id:row.id,title:row.title,app:row.source_app})),relations:relations.slice(0,100).map(row=>({id:row.id,label:row.relation_type,source:row.source_label,target:row.target_label,description:String(row.description).slice(0,400)})),truncated:sources.length>100||relations.length>100};
 })();
}
function insert(db:Database.Database,table:string,row:Record<string,unknown>){const columns=Object.keys(row);db.prepare(`INSERT INTO ${table}(${columns.join(',')}) VALUES(${columns.map(()=>'?').join(',')})`).run(...columns.map(key=>row[key]));}
/** Restore an original identity, assigning only explicitly reviewed CURRENT
 * contributions. No old snapshot replaces the surviving profile or later facts. */
export function applyReviewedSplit(owner:Owner,mergeId:string,input:ReviewedSplitInput){
 if(!input.reason?.trim()||input.reason.length>1000||typeof input.expectedScope!=='string'||!/^[0-9a-f]{32}$/.test(input.expectedScope)||!Array.isArray(input.sourceAssignments)||input.sourceAssignments.length>25||!Array.isArray(input.relationIds)||input.relationIds.length>25||input.sourceAssignments.some(row=>!row||typeof row.sourceId!=='string'||row.sourceId.length>180||!['move','share'].includes(row.mode))||input.relationIds.some(id=>typeof id!=='string'||id.length>180)||new Set(input.sourceAssignments.map(row=>row.sourceId)).size!==input.sourceAssignments.length||new Set(input.relationIds).size!==input.relationIds.length)throw invalid('Review up to 25 source assignments and 25 relationships with a reason and current graph revision.',400);
 return owner.db.transaction(()=>{
  const state=context(owner,mergeId),{db}=owner,at=new Date().toISOString();
  checkEditorOwnership(db,[state.primaryId,state.secondaryId]);
  if(input.expectedScope!==reviewScope(owner,state))throw invalid('This identity changed after the split preview. Refresh and review again.');
  // Preflight all selections before restoring any identity.
  let budgetRows=0,budgetBytes=0;
  const assignments=input.sourceAssignments.map(assignment=>{
   const source=db.prepare(`SELECT s.* FROM intel_world_memory_sources s WHERE s.id=? AND ${reviewableSource('s')}`).get(assignment.sourceId) as any;
   const rows=db.prepare('SELECT * FROM intel_world_memory_object_sources WHERE object_id=? AND source_id=? LIMIT 1001').all(state.primaryId,assignment.sourceId) as any[];
   if(rows.some(row=>row.role==='actor_mentioned_by'))throw invalid('Use News identity review to reassign retained actor mentions; their source receipts have a separate review history.');
   if(!source||!rows.length)throw invalid('A selected source is withdrawn, restricted or no longer attached to this identity.');
   const contributions=db.prepare("SELECT * FROM intel_world_memory_confidence_contributions WHERE target_type='object' AND target_id=? AND source_id=? LIMIT 1001").all(state.primaryId,assignment.sourceId) as Record<string,unknown>[];
   budgetRows+=rows.length+contributions.length;budgetBytes+=Buffer.byteLength(JSON.stringify([rows,contributions]));
   if(budgetRows>1000||budgetBytes>4*1024*1024)throw invalid('The selected contributions exceed the bounded split budget. Review fewer sources.');
   return {...assignment,rows,contributions};
  });
  const relations=input.relationIds.map(id=>{
   const row=db.prepare("SELECT * FROM intel_world_memory_relations WHERE id=? AND deleted_at IS NULL AND quarantine_status='clear' AND status!='rejected'").get(id) as any;
   if(!row||(row.source_object_id!==state.primaryId&&row.target_object_id!==state.primaryId))throw invalid('A selected relationship no longer belongs to the current identity.');
   if(row.origin_source_id&&!db.prepare(`SELECT s.id FROM intel_world_memory_sources s WHERE s.id=? AND ${reviewableSource('s')}`).get(row.origin_source_id))throw invalid('The selected relationship source is withdrawn or restricted.');
   if(JSON.parse(row.metadata_json||'{}').relationContext==='actor_mention')throw invalid('Change this name under Names in the news. There your choice is kept with its reason.');
   const otherId=row.source_object_id===state.primaryId?row.target_object_id:row.source_object_id;
   const other=db.prepare("SELECT * FROM intel_world_memory_objects WHERE id=? AND deleted_at IS NULL AND quarantine_status='clear' AND sensitivity IN ('public','internal')").get(otherId);
   if(!other||otherId===state.secondaryId)throw invalid('Review the selected relationship endpoints first.');
   const sourceId=row.source_object_id===state.primaryId?state.secondaryId:row.source_object_id,targetId=row.target_object_id===state.primaryId?state.secondaryId:row.target_object_id;
   // A hierarchy edge keeps its hierarchy key (scheme and window stay on the row), so a later link of the same claim updates it.
   const key=hierarchyKeyAfterRewire(row,sourceId,targetId)||canonicalWorldMemoryRelationKey({sourceObjectId:sourceId,targetObjectId:targetId,relationType:row.relation_type,direction:row.direction});
   if(db.prepare('SELECT id FROM intel_world_memory_relations WHERE relation_key=? AND id!=?').get(key,id))throw invalid('The split would collide with a retained relationship. Review that relationship separately.');
   return {row,sourceId,targetId,key};
  });
  db.prepare('DELETE FROM intel_world_memory_object_redirects WHERE source_object_id=?').run(state.secondaryId);
  const metadata={...JSON.parse(state.secondary.metadata_json||'{}'),identitySplit:{mergeId,at,reason:input.reason.trim()}};
  db.prepare('UPDATE intel_world_memory_objects SET deleted_at=NULL,deleted_reason=NULL,metadata_json=?,updated_at=?,revision=revision+1 WHERE id=?').run(JSON.stringify(metadata),at,state.secondaryId);
  synchronizeEntityIdentity(db,state.secondaryId,state.before.anchors
    .filter(row=>row.object_id===state.secondaryId).map(({scheme,value})=>({scheme,value})));
  // Approved aliases that only belonged to the restored identity also become
  // ambiguous on the survivor until explicitly edited; no automatic reassignment.
  for(const anchor of state.before.anchors.filter(row=>row.object_id===state.secondaryId&&row.scheme==='approved_alias'))db.prepare('INSERT OR IGNORE INTO intel_world_memory_identity_anchors(object_id,scheme,value) VALUES(?,?,?)').run(state.secondaryId,anchor.scheme,anchor.value);
  for(const assignment of assignments){
   for(const row of assignment.rows)insert(db,'intel_world_memory_object_sources',{...row,object_id:state.secondaryId,updated_at:at});
   const contributions=assignment.contributions;
   if(assignment.mode==='move'){
    db.prepare('DELETE FROM intel_world_memory_object_sources WHERE object_id=? AND source_id=?').run(state.primaryId,assignment.sourceId);
    db.prepare("DELETE FROM intel_world_memory_confidence_contributions WHERE target_type='object' AND target_id=? AND source_id=?").run(state.primaryId,assignment.sourceId);
   }
   for(const contribution of contributions)insert(db,'intel_world_memory_confidence_contributions',{...contribution,id:assignment.mode==='share'?randomUUID():contribution.id,target_id:state.secondaryId,updated_at:at});
  }
  for(const relation of relations)db.prepare('UPDATE intel_world_memory_relations SET source_object_id=?,target_object_id=?,relation_key=?,updated_at=?,revision=revision+1 WHERE id=?').run(relation.sourceId,relation.targetId,relation.key,at,relation.row.id);
  owner.recalculate(state.primaryId);owner.recalculate(state.secondaryId);
  db.prepare('UPDATE intel_world_memory_objects SET updated_at=?,revision=revision+1 WHERE id=?').run(at,state.primaryId);
  owner.keepSeparate(state.primaryId,state.secondaryId,input.reason.trim());
  const result={mergeId,primaryObjectId:state.primaryId,restoredObjectId:state.secondaryId,sourceAssignments:input.sourceAssignments,relationIds:input.relationIds,reason:input.reason.trim(),at,operator:'local-owner',mode:'reviewed_selective_split'};
  db.prepare('UPDATE intel_world_memory_object_merges SET report_json=? WHERE id=?').run(JSON.stringify({...JSON.parse(state.audit.report_json),splitDecision:result}),mergeId);
  db.prepare('UPDATE intel_world_memory_merge_corrections SET reversed_at=?,actor=?,reason=? WHERE merge_id=?').run(at,'local-owner',input.reason.trim(),mergeId);
  return {...result,graphRevision:owner.revision()};
 })();
}
