import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {RecordActionKind} from '../../../../shared/recordTypeContract';

/** Operator actions on canonical records (22 Nov 2026).
 * Owner: canonical Unified Memory (this database). Purpose: the history of what the operator decided about a record
 * or an attention item: done, deferred, dismissed, reopened, a note, a confirmation or rejection, a journey milestone.
 * Identity: each row names the canonical object ID (merged records are followed through their redirects on read) and
 * the attention item key. It holds no research content and no copy of a record. Bounds: one row per operator action;
 * a note is at most 1,000 characters; reads are paged. Invalidation: rows are immutable; a later action supersedes an
 * earlier one for the same item. Recovery: rows travel with the database file and its backups.
 * Also created here, once: small partial indexes the attention rules read (records awaiting review or an identity check,
 * records withdrawn with a parent, causal links), so a cold start reads a few index pages instead of whole tables
 * (3.5-5.6 s each, measured on a cold copy, 23 Nov). They are rebuildable projections. */
const ACTIONS:RecordActionKind[]=['done','deferred','dismissed','reopened','comment','confirmed','rejected','milestone','unmilestone'];
export interface RecordActionRow{id:string;objectId:string|null;itemKey:string;rule:string;action:RecordActionKind;comment:string;until:string|null;fingerprint:string;relatedId:string|null;actor:string;createdAt:string}

const ready=new WeakSet<Database.Database>();
export function ensureRecordActions(db:Database.Database){
 if(ready.has(db))return;
 db.exec(`CREATE TABLE IF NOT EXISTS intel_world_memory_record_actions(
  id TEXT PRIMARY KEY,object_id TEXT,item_key TEXT NOT NULL,rule_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN (${ACTIONS.map(action=>`'${action}'`).join(',')})),
  comment TEXT NOT NULL DEFAULT '',until_at TEXT,fingerprint TEXT NOT NULL DEFAULT '',related_id TEXT,
  actor TEXT NOT NULL DEFAULT 'operator',created_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS idx_record_actions_object ON intel_world_memory_record_actions(object_id,created_at);
 CREATE INDEX IF NOT EXISTS idx_record_actions_item ON intel_world_memory_record_actions(item_key,created_at);
 CREATE INDEX IF NOT EXISTS idx_wm_mutation_audit_target ON intel_world_memory_mutation_audit(target_id,created_at);
 CREATE INDEX IF NOT EXISTS idx_wm_objects_review_required ON intel_world_memory_objects(created_at) WHERE json_extract(metadata_json,'$.reviewRequired')=1;
 CREATE INDEX IF NOT EXISTS idx_wm_objects_identity_review ON intel_world_memory_objects(updated_at) WHERE json_extract(metadata_json,'$.identityReviewRequired')=1;
 CREATE INDEX IF NOT EXISTS idx_wm_objects_parent_withdrawn ON intel_world_memory_objects(deleted_at) WHERE deleted_reason='parent_withdrawn';
 CREATE INDEX IF NOT EXISTS idx_wm_relations_causal ON intel_world_memory_relations(target_object_id) WHERE deleted_at IS NULL AND relation_type IN ('contributes_to','causes');`);
 ready.add(db);
}

const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
export function recordAction(db:Database.Database,input:{objectId?:string|null;itemKey:string;rule:string;action:RecordActionKind;comment?:string;until?:string|null;fingerprint?:string;relatedId?:string|null;now?:Date}):RecordActionRow{
 ensureRecordActions(db);
 if(!ACTIONS.includes(input.action))throw fail('Unknown action.');
 const comment=String(input.comment||'').trim();
 if(comment.length>1000)throw fail('A note is at most 1,000 characters.');
 if(input.action==='comment'&&!comment)throw fail('Write a note first.');
 const until=input.until?new Date(input.until):null;
 if(input.action==='deferred'&&(!until||!Number.isFinite(until.getTime())))throw fail('Choose a date to defer to.');
 const row:RecordActionRow={id:'wmact_'+crypto.randomUUID().replace(/-/g,'').slice(0,24),objectId:input.objectId||null,itemKey:input.itemKey.slice(0,300),rule:input.rule.slice(0,60),
  action:input.action,comment,until:until?until.toISOString():null,fingerprint:String(input.fingerprint||'').slice(0,128),relatedId:input.relatedId||null,actor:'operator',
  createdAt:(input.now||new Date()).toISOString()};
 db.prepare(`INSERT INTO intel_world_memory_record_actions(id,object_id,item_key,rule_id,action,comment,until_at,fingerprint,related_id,actor,created_at)
  VALUES(@id,@objectId,@itemKey,@rule,@action,@comment,@until,@fingerprint,@relatedId,@actor,@createdAt)`).run(row);
 return row;
}
const fromRow=(row:any):RecordActionRow=>({id:row.id,objectId:row.object_id,itemKey:row.item_key,rule:row.rule_id,action:row.action,comment:row.comment,until:row.until_at,
 fingerprint:row.fingerprint,relatedId:row.related_id,actor:row.actor,createdAt:row.created_at});
/** The latest decision per item key (notes do not decide). */
export function latestDecisions(db:Database.Database,keys:string[]):Map<string,RecordActionRow>{
 ensureRecordActions(db);
 const out=new Map<string,RecordActionRow>();
 if(!keys.length)return out;
 const rows=db.prepare(`SELECT a.* FROM intel_world_memory_record_actions a JOIN (SELECT item_key,max(created_at) at FROM intel_world_memory_record_actions
  WHERE item_key IN (SELECT value FROM json_each(?)) AND action NOT IN ('comment','milestone','unmilestone') GROUP BY item_key) m ON m.item_key=a.item_key AND m.at=a.created_at
  WHERE a.action NOT IN ('comment','milestone','unmilestone')`).all(JSON.stringify(keys));
 for(const row of rows)out.set((row as any).item_key,fromRow(row));
 return out;
}
/** Every action on these canonical IDs, newest first. */
export function actionsForObjects(db:Database.Database,objectIds:string[],limit=60):RecordActionRow[]{
 ensureRecordActions(db);
 if(!objectIds.length)return [];
 return (db.prepare(`SELECT * FROM intel_world_memory_record_actions WHERE object_id IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC,id DESC LIMIT ?`)
  .all(JSON.stringify(objectIds),Math.max(1,Math.min(500,limit))) as any[]).map(fromRow);
}
/** Journey milestones the operator marked on this record: related record → marked. */
export function milestonesFor(db:Database.Database,objectIds:string[]):Set<string>{
 const marked=new Set<string>();
 for(const row of actionsForObjects(db,objectIds,500).reverse()){
  if(!row.relatedId)continue;
  if(row.action==='milestone')marked.add(row.relatedId);else if(row.action==='unmilestone')marked.delete(row.relatedId);
 }
 return marked;
}
