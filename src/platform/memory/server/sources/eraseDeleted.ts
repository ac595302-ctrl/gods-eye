import type Database from 'better-sqlite3';

/** Delete forever (owner, 23 Dec 2026: "Make sure trash actually deletes from the whole database"). Memory's hard delete
 * removes a source with its text, chunks, vectors and payloads. This removes what stood outside the source: the library
 * record that no other source supports, its words in the search index, its source group, and the title in the removal
 * note. The note keeps only IDs, the app and the time, so an old copy cannot bring the record back. */
type Db={prepare(sql:string):Pick<Database.Statement,'all'|'get'|'run'>;pragma(sql:string,options?:{simple:boolean}):unknown};

/** What named this source and stays behind it: its support rows (their source would only become empty) and its source
 * groups. Read before the source goes. */
export interface SourceTraces{support:string[];groups:string[]}
export function tracesOfSource(db:Db,sourceId:string):SourceTraces{
 const support=db.prepare('SELECT id,dependency_group_id g FROM intel_world_memory_confidence_contributions WHERE source_id=?').all(sourceId) as Array<{id:string;g:string}>;
 const own=db.prepare('SELECT id FROM intel_world_memory_source_dependency_groups WHERE group_key=?').all(`source:${sourceId}`) as Array<{id:string}>;
 return {support:support.map(row=>row.id),groups:[...new Set([...support.map(row=>row.g),...own.map(row=>row.id)])]};
}

const HELD=['intel_world_memory_object_merges WHERE primary_object_id=? OR secondary_object_id=?','intel_world_memory_object_redirects WHERE source_object_id=? OR target_object_id=?','intel_reader_analysis_versions WHERE object_id=? OR object_id=?','intel_reader_article_analysis WHERE article_object_id=? OR article_object_id=?',
 'intel_world_memory_relations WHERE deleted_at IS NULL AND source_object_id=?','intel_world_memory_relations WHERE deleted_at IS NULL AND target_object_id=?'];

export function eraseAfterHardDelete(db:Db,sourceId:string,objectIds:string[],traces:SourceTraces){
 // A surviving edition may already have assumed a shared contribution during withdrawal.
 for(const id of traces.support)db.prepare('DELETE FROM intel_world_memory_confidence_contributions WHERE id=? AND (source_id IS NULL OR source_id=?)').run(id,sourceId);
 for(const id of objectIds){
  if(db.prepare('SELECT 1 FROM intel_world_memory_object_sources WHERE object_id=? LIMIT 1').get(id))continue;
  // A record that a merge, a kept analysis or a live link still names keeps its ID, without its words.
  const held=HELD.some(place=>db.prepare(`SELECT 1 FROM ${place} LIMIT 1`).get(...(place.split('?').length>2?[id,id]:[id])));
  if(held)db.prepare(`UPDATE intel_world_memory_objects SET display_label='Deleted record',normalized_label='deleted record',description='',aliases_json='[]',identifiers_json='{}',metadata_json='{}',confidence_scorecard_json='null' WHERE id=? AND deleted_at IS NOT NULL`).run(id);
  else db.prepare('DELETE FROM intel_world_memory_objects WHERE id=? AND deleted_at IS NOT NULL').run(id);
 }
 for(const id of traces.groups)db.prepare('DELETE FROM intel_world_memory_source_dependency_groups WHERE id=? AND NOT EXISTS(SELECT 1 FROM intel_world_memory_confidence_contributions WHERE dependency_group_id=?)').run(id,id);
 db.prepare(`UPDATE intel_world_memory_tombstones SET former_title='',metadata_json='{"hard":true}' WHERE former_source_id=?`).run(sourceId);
}

/** While `work` runs, SQLite overwrites the space it frees, in the tables and in the search indexes. (The index option
 * takes a whole number in the statement; a bound number arrives as a real and is refused.) */
export function overwritingFreedSpace<T>(db:Db,work:()=>T):T{
 const before=Number(db.pragma('secure_delete',{simple:true}));
 const indexes=(db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND sql LIKE '%USING fts5%'").all() as Array<{name:string}>).map(row=>row.name);
 const set=(on:0|1)=>{for(const name of indexes)db.prepare(`INSERT INTO "${name}"("${name}",rank) VALUES('secure-delete',${on})`).run();};
 db.pragma('secure_delete = ON');
 try{set(1);return work();}finally{try{set(0);}finally{db.pragma(`secure_delete = ${before===2?'FAST':before?'ON':'OFF'}`);}}
}
