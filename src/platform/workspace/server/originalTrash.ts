import type Database from 'better-sqlite3';
import type {RetainedOriginal} from '../shared/originals';

type Db={prepare(sql:string):Pick<Database.Statement,'all'|'get'|'run'>};
/** Marks source files as in Trash, or takes the mark away, on the caller's own connection. Their bytes stay until they
 * are deleted forever (OriginalStore.remove). Returns how many changed. */
export function trashOriginalRows(db:Db,ids:string[],trashed:boolean,now=new Date().toISOString()):number{
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='workspace_originals'").get())return 0;
 const read=db.prepare('SELECT metadata FROM workspace_originals WHERE id=?'),write=db.prepare('UPDATE workspace_originals SET metadata=? WHERE id=?');
 let changed=0;
 for(const id of ids){
  const row=read.get(id) as {metadata:string}|undefined;if(!row)continue;
  const original=JSON.parse(row.metadata) as RetainedOriginal;
  if(Boolean(original.trashedAt)===trashed)continue;
  if(trashed)original.trashedAt=now;else delete original.trashedAt;
  write.run(JSON.stringify(original),id);changed++;
 }
 return changed;
}
/** Every file the operator keeps that is not in Trash. A record's own stored body is not a file of its own. */
export function keptOriginalIds(db:Db):Array<{id:string;bytes:number}>{
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='workspace_originals'").get())return [];
 return db.prepare("SELECT id,bytes FROM workspace_originals WHERE json_extract(metadata,'$.trashedAt') IS NULL AND json_extract(metadata,'$.role') IS NULL ORDER BY rowid").all() as Array<{id:string;bytes:number}>;
}
