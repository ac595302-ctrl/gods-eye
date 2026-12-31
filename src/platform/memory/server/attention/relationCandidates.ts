import type Database from 'better-sqlite3';
import type {SuggestedLink} from '../../../../shared/recordTypeContract';
import type {WorldMemoryObjectKind,WorldMemoryRelation} from '../../../../types/worldMemory';
import {getWorldMemoryRelationDefinition,validateWorldMemoryRelationEndpoints} from '../../../../features/unified-memory/runtime/worldMemoryRelationOntology';
import {ensureRecordActions,latestDecisions,recordAction} from './recordActions';

/** Links a producer proposed that failed validation (23 Nov 2026). Promotion stages them in
 * intel_world_memory_relation_candidates with status 'review' instead of writing them to the graph; until now nothing
 * showed them or let the operator decide. This module is their only reader and writer: the attention list names the
 * records that have them, the record view lists them, and Accept or Reject writes the decision back (the candidate's
 * status, a graph link on Accept, and an operator action in the record's history). A link is accepted only when its
 * type and both ends are valid today and the only problem was a missing quoted passage; the rest can only be rejected. */
interface Row{id:string;source_object_id:string;target_object_id:string;requested_relation_type:string;validation_reason:string;evidence_json:string;payload_json:string;
 origin_source_id:string|null;created_at:string;source_label:string|null;source_kind:string|null;target_label:string|null;target_kind:string|null;source_live:number|null;target_live:number|null}
const words=(type:string)=>type.replace(/_/g,' ');
const article=(kind:string)=>/^[aeiou]/.test(kind)?'an '+kind:'a '+kind;
const parse=<T>(value:string,fallback:T):T=>{try{return JSON.parse(value) as T;}catch{return fallback;}};

export function ensureRelationCandidateIndexes(db:Database.Database){
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_world_memory_relation_candidates'").get())return false;
 db.exec(`CREATE INDEX IF NOT EXISTS idx_wm_relation_candidates_review_source ON intel_world_memory_relation_candidates(source_object_id) WHERE status='review';
  CREATE INDEX IF NOT EXISTS idx_wm_relation_candidates_review_target ON intel_world_memory_relation_candidates(target_object_id) WHERE status='review';`);
 return true;
}

const SELECT=`SELECT c.id,c.source_object_id,c.target_object_id,c.requested_relation_type,c.validation_reason,c.evidence_json,c.payload_json,c.origin_source_id,c.created_at,
 s.display_label source_label,s.kind source_kind,(s.deleted_at IS NULL) source_live,t.display_label target_label,t.kind target_kind,(t.deleted_at IS NULL) target_live
 FROM intel_world_memory_relation_candidates c LEFT JOIN intel_world_memory_objects s ON s.id=c.source_object_id LEFT JOIN intel_world_memory_objects t ON t.id=c.target_object_id`;

/** Why it was held, in the operator's words, and whether accepting it would be valid today. */
function judge(row:Row):{reason:string;acceptable:boolean}{
 const definition=getWorldMemoryRelationDefinition(row.requested_relation_type);
 if(!row.source_live||!row.target_live)return {reason:'One end of this link is no longer in Unified Memory.',acceptable:false};
 if(!definition)return {reason:`"${words(row.requested_relation_type)}" is not a link type Unified Memory knows, so it cannot be added.`,acceptable:false};
 const ends=validateWorldMemoryRelationEndpoints(row.requested_relation_type,row.source_kind as WorldMemoryObjectKind,row.target_kind as WorldMemoryObjectKind);
 if(!ends.valid)return {reason:`A "${words(row.requested_relation_type)}" link cannot start at ${article(row.source_kind||'record')} and end at ${article(row.target_kind||'record')}, so it cannot be added.`,acceptable:false};
 if(row.validation_reason==='evidence_required')return {reason:'This link type needs a quoted passage and the producer sent none. Accept it only if you know it is true; it is then marked as reviewed by you.',acceptable:true};
 return {reason:'It was held when it was proposed and it is valid now. Accept it only if you know it is true.',acceptable:true};
}
function toLink(row:Row):SuggestedLink{
 const verdict=judge(row),payload=parse<{metadata?:Record<string,unknown>}>(row.payload_json,{});
 const evidence=parse<Array<Record<string,unknown>>>(row.evidence_json,[]).map(entry=>String(entry?.quote||entry?.text||'').trim()).filter(Boolean).slice(0,3).map(text=>text.slice(0,300));
 return {id:row.id,source:{id:row.source_object_id,label:row.source_label||'Missing record',kind:row.source_kind||''},target:{id:row.target_object_id,label:row.target_label||'Missing record',kind:row.target_kind||''},
  relationType:row.requested_relation_type,relationLabel:words(row.requested_relation_type),
  ...verdict,evidence,proposedBy:String(payload.metadata?.producerId||payload.metadata?.sourceApp||row.origin_source_id||'a Memory producer'),createdAt:row.created_at};
}

/** Waiting suggestions that touch this record, newest first. */
export function suggestedLinksFor(db:Database.Database,objectId:string,limit=20):SuggestedLink[]{
 if(!ensureRelationCandidateIndexes(db))return [];
 const rows=db.prepare(`${SELECT} WHERE c.id IN (SELECT id FROM intel_world_memory_relation_candidates INDEXED BY idx_wm_relation_candidates_review_source WHERE status='review' AND source_object_id=@id
  UNION SELECT id FROM intel_world_memory_relation_candidates INDEXED BY idx_wm_relation_candidates_review_target WHERE status='review' AND target_object_id=@id) ORDER BY c.created_at DESC LIMIT @limit`)
  .all({id:objectId,limit:Math.max(1,Math.min(100,limit))}) as Row[];
 return rows.map(toLink);
}

/** Every waiting suggestion, oldest first, with the record the attention list files it under (Memory Review, 22 Dec 2026). */
export function waitingSuggestedLinks(db:Database.Database):Array<SuggestedLink&{groupId:string}>{
 if(!ensureRelationCandidateIndexes(db))return [];
 return (db.prepare(`${SELECT} WHERE c.status='review' ORDER BY c.created_at LIMIT 400`).all() as Row[]).filter(row=>row.source_live||row.target_live)
  .map(row=>({...toLink(row),groupId:row.source_live?row.source_object_id:row.target_object_id}));
}

/** Records with waiting suggestions, for the attention list: one item per record that proposed links. */
export function relationCandidateGroups(db:Database.Database,objectId?:string,now=Date.now()):Array<{objectId:string;label:string;kind:string;n:number;acceptable:number;since:string;fingerprint:string}>{
 if(!ensureRelationCandidateIndexes(db))return [];
 const rows=db.prepare(`${SELECT} WHERE c.status='review'${objectId?' AND (c.source_object_id=@id OR c.target_object_id=@id)':''} ORDER BY c.created_at LIMIT 400`).all(objectId?{id:objectId}:{}) as Row[];
 // A suggestion that was put off on its own (Memory Review) waits here too.
 const decided=latestDecisions(db,rows.map(row=>'relation-candidate:'+row.id)),putOff=(id:string)=>{const last=decided.get('relation-candidate:'+id);return last?.action==='deferred'&&Boolean(last.until&&Date.parse(last.until)>now);};
 const groups=new Map<string,{objectId:string;label:string;kind:string;n:number;acceptable:number;since:string;ids:string[]}>();
 for(const row of rows){
  if(putOff(row.id))continue;
  // Group on the live end the operator can open: the proposing record, else the other end.
  const key=row.source_live?row.source_object_id:row.target_live?row.target_object_id:'';
  if(!key||(objectId&&key!==objectId&&row.source_object_id!==objectId&&row.target_object_id!==objectId))continue;
  const at=objectId||key,label=at===row.source_object_id?row.source_label:row.target_label,kind=at===row.source_object_id?row.source_kind:row.target_kind;
  const group=groups.get(at)||{objectId:at,label:label||'Record',kind:kind||'',n:0,acceptable:0,since:row.created_at,ids:[]};
  group.n++;if(judge(row).acceptable)group.acceptable++;group.ids.push(row.id);groups.set(at,group);
 }
 return [...groups.values()].slice(0,50).map(({ids,...group})=>({...group,fingerprint:ids.sort().join(',')}));
}

const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
export interface RelationCandidateOwner{db:Database.Database;writeRelation(input:Partial<WorldMemoryRelation>&Pick<WorldMemoryRelation,'sourceObjectId'|'targetObjectId'|'relationType'>):WorldMemoryRelation}
/** Accept writes the link to the graph as reviewed by the operator; Reject closes the suggestion. Either way the
 * candidate keeps its row (status accepted or rejected) and the record's history shows the decision. */
export function decideRelationCandidate(owner:RelationCandidateOwner,input:{id:string;decision:'accept'|'reject';comment?:string;now?:Date}){
 ensureRecordActions(owner.db);
 if(!ensureRelationCandidateIndexes(owner.db))throw fail('No suggested links exist.',404);
 const row=owner.db.prepare(`${SELECT} WHERE c.id=?`).get(input.id) as Row|undefined;
 if(!row)throw fail('Suggested link not found.',404);
 const at=(input.now||new Date()).toISOString();
 return owner.db.transaction(()=>{
  const current=owner.db.prepare('SELECT status FROM intel_world_memory_relation_candidates WHERE id=?').get(input.id) as {status:string};
  if(current.status!=='review')throw fail('This suggestion was already decided.',409);
  let relation:WorldMemoryRelation|null=null;
  if(input.decision==='accept'){
   const verdict=judge(row);
   if(!verdict.acceptable)throw fail(verdict.reason,409);
   const payload=parse<Partial<WorldMemoryRelation>>(row.payload_json,{}),definition=getWorldMemoryRelationDefinition(row.requested_relation_type)!;
   relation=owner.writeRelation({...payload,id:undefined,relationKey:undefined,sourceObjectId:row.source_object_id,targetObjectId:row.target_object_id,relationType:row.requested_relation_type,
    direction:definition.direction||payload.direction||'directed',status:'verified',originSourceId:payload.originSourceId||row.origin_source_id||undefined,
    metadata:{...(payload.metadata||{}),operatorReviewed:true,reviewedBy:'operator',reviewedAt:at,relationCandidateId:row.id,validationStatus:'valid',
     epistemicStatus:definition.defaultEpistemicStatus||'provisional',factualByDefault:definition.factualByDefault!==false}});
  }
  owner.db.prepare('UPDATE intel_world_memory_relation_candidates SET status=?,updated_at=? WHERE id=? AND status=\'review\'').run(input.decision==='accept'?'accepted':'rejected',at,row.id);
  const action=recordAction(owner.db,{objectId:row.source_live?row.source_object_id:row.target_object_id,itemKey:`relation-candidate:${row.id}`,rule:'relation-candidate',
   action:input.decision==='accept'?'confirmed':'rejected',comment:input.comment,relatedId:row.source_live?row.target_object_id:row.source_object_id,fingerprint:row.id,now:input.now});
  return {relation,action,link:toLink({...row})};
 })();
}
/** Undo of a decision: the suggestion waits again. A link that Accept wrote is withdrawn by its owner first. */
export function reopenRelationCandidate(db:Database.Database,id:string,now=new Date()){
 const row=db.prepare('SELECT status,source_object_id source,target_object_id target FROM intel_world_memory_relation_candidates WHERE id=?').get(id) as {status:string;source:string;target:string}|undefined;
 if(!row)throw fail('Suggested link not found.',404);
 if(row.status==='review')return false;
 db.prepare("UPDATE intel_world_memory_relation_candidates SET status='review',updated_at=? WHERE id=?").run(now.toISOString(),id);
 recordAction(db,{objectId:row.source,itemKey:`relation-candidate:${id}`,rule:'relation-candidate',action:'reopened',relatedId:row.target,fingerprint:id,now});
 return true;
}
