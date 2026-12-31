import {createRequire} from 'node:module';
import type Database from 'better-sqlite3';
import type {MemoryProvenanceFilter} from '../../../../shared/memoryProvenance';
import {worldMemorySourceBlocksModelUseSql,type WorldMemoryModelUse} from '../worldMemoryReadPolicySql';
import {memoryProvenanceSql} from '../memoryProvenanceSql';
import {cosine,embeddingSpaceId,sha256,leadContentHash,validateEmbedding,type EmbeddingModality,type EmbeddingSpaceContract} from './embeddingSpace';
import {readVector,keepVector,searchVector} from './storedVector';
import {compactVectorTableNow,floatTableForSpace,vectorTableForSpace,vectorTableUsage,vectorValue} from './vectorChunkCompaction';

const require=createRequire(typeof __filename==='string'?__filename:import.meta.url);
export type EmbeddingItemStatus='indexed'|'skipped'|'failed';
export interface EmbeddingItemInput{sourceId:string;sourceRevision?:string;objectIds:string[];targetKind:'chunk'|'original'|'lead';targetId:string;modality:EmbeddingModality;locator:Record<string,unknown>;contentSha256:string}
/** Where a partially indexed source resumes: the phase (text passages, audio or
 * video windows) and the next unit index within it. */
export interface SourceProgress{phase:'text'|'audio'|'video';next:number;
 /** Which of a record's originals is in progress (records may attach several). */
 original?:number}
export interface EmbeddingHit{itemId:string;sourceId:string;sourceRevision:string;objectIds:string[];modality:EmbeddingModality;locator:Record<string,unknown>;score:number;contentSha256?:string}
interface EmbeddingSearchScope {
  sourceIds?: string[];
  provenance?: MemoryProvenanceFilter;
  modelUse?: WorldMemoryModelUse;
}
export interface EmbeddingSearchOptions extends EmbeddingSearchScope {
  limit: number;
  modalities?: EmbeddingModality[];
}
const FALLBACK_SCAN_LIMIT=20_000;
/** Candidates of the search table that the kept vectors put in order (storedVector.ts). */
const CANDIDATES=100;

/** Derived, rebuildable index over canonical Memory. It owns no research content:
 * rows hold canonical IDs, locators, a content hash and the vector. Deleting these
 * tables loses nothing that cannot be re-embedded from canonical sources/originals. */
export class EmbeddingIndexStore{
 readonly spaceId:string;
 private vecTable:string|null=null;
 private upgraded=false;
 private policyIndex:boolean|undefined;
 constructor(private db:Database.Database,readonly contract:EmbeddingSpaceContract){
  this.spaceId=embeddingSpaceId(contract);
  db.exec(`CREATE TABLE IF NOT EXISTS memory_embedding_spaces(space_id TEXT PRIMARY KEY,contract_json TEXT NOT NULL,dimensions INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'active',created_at TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS memory_embedding_items(item_id TEXT PRIMARY KEY,space_id TEXT NOT NULL,source_id TEXT NOT NULL,object_ids_json TEXT NOT NULL DEFAULT '[]',target_kind TEXT NOT NULL,target_id TEXT NOT NULL,modality TEXT NOT NULL,locator_json TEXT NOT NULL DEFAULT '{}',content_sha256 TEXT NOT NULL,vector BLOB,status TEXT NOT NULL,reason TEXT,indexed_at TEXT NOT NULL,UNIQUE(space_id,target_kind,target_id,content_sha256));
   CREATE INDEX IF NOT EXISTS idx_memory_embedding_items_source ON memory_embedding_items(space_id,source_id);
   CREATE TABLE IF NOT EXISTS memory_embedding_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  const columns=db.prepare('PRAGMA table_info(memory_embedding_items)').all()as{name:string}[];
  if(!columns.some(column=>column.name==='source_revision'))db.exec("ALTER TABLE memory_embedding_items ADD COLUMN source_revision TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TABLE IF NOT EXISTS memory_embedding_source_states(space_id TEXT NOT NULL,source_id TEXT NOT NULL,revision TEXT NOT NULL,status TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(space_id,source_id));`);
  // Resumable checkpoint for sources longer than one run's bounded budget.
  if(!(db.prepare('PRAGMA table_info(memory_embedding_source_states)').all()as{name:string}[]).some(column=>column.name==='progress_json'))
   db.exec("ALTER TABLE memory_embedding_source_states ADD COLUMN progress_json TEXT");
  db.prepare('INSERT OR IGNORE INTO memory_embedding_spaces(space_id,contract_json,dimensions,created_at) VALUES(?,?,?,?)').run(this.spaceId,JSON.stringify(contract),contract.dimensions,new Date().toISOString());
  this.vecTable=this.tryVectorTable();
  // Record -> vector row lookup (22 Nov 2026). Finding one record's vectors used to walk every vector row (record
  // IDs are stored as JSON): 1.2 s with a cold cache for the Reader's Related in Memory. Kept in step by upsert and
  // deleteRow; filled once from existing rows. Reads still re-check the row's own record list.
  db.exec(`CREATE TABLE IF NOT EXISTS memory_embedding_item_objects(object_id TEXT NOT NULL,item_rowid INTEGER NOT NULL,PRIMARY KEY(object_id,item_rowid)) WITHOUT ROWID;
   CREATE INDEX IF NOT EXISTS idx_memory_embedding_item_objects_row ON memory_embedding_item_objects(item_rowid);`);
  if(!db.prepare('SELECT 1 FROM memory_embedding_item_objects LIMIT 1').get()&&db.prepare('SELECT 1 FROM memory_embedding_items LIMIT 1').get())
   db.exec('INSERT OR IGNORE INTO memory_embedding_item_objects(object_id,item_rowid) SELECT j.value,i.rowid FROM memory_embedding_items i,json_each(i.object_ids_json) j WHERE j.type=\'text\'');
 }

 /** The reading half over a read-only connection, for the background reader (worldMemoryRead.worker.ts): it makes no table
  * and writes nothing. A search reads the whole search table; from a cold disk that is 15 to 18 seconds, in which the
  * server's own thread answered nothing (21 Dec 2026). */
 static reader(db:Database.Database,contract:EmbeddingSpaceContract):EmbeddingIndexStore{
  const store=Object.create(EmbeddingIndexStore.prototype) as EmbeddingIndexStore,table=vectorTableForSpace(embeddingSpaceId(contract));
  const has=(name:string)=>Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name));
  if(!has('memory_embedding_items'))throw Error('This store has no meaning index.');
  Object.assign(store,{db,contract,spaceId:embeddingSpaceId(contract),vecTable:null,upgraded:false});
  if(has(table)){
   try{db.prepare('SELECT vec_version()').get();}catch{(require('sqlite-vec') as {load(db:Database.Database):void}).load(db);}
   store.vecTable=table;
  }
  return store;
 }

 private tryVectorTable(){
  try{
   const vec=require('sqlite-vec') as {load?:(db:Database.Database)=>void};
   try{this.db.prepare('SELECT vec_version()').get();}catch{vec.load?.(this.db);}
   const table=vectorTableForSpace(this.spaceId);
   this.db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING vec0(embedding int8[${this.contract.dimensions}])`);
   return table;
  }catch{return null;}
 }

 /** The table of 32-bit floats from before December 2026, until vectorTableUpgrade.ts has moved its rows and dropped it. A row
  * is in one of the two tables. */
 private floatTable(){
  if(!this.vecTable||this.upgraded)return null;
  const table=floatTableForSpace(this.spaceId);
  if(this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))return table;
  this.upgraded=true;
  return null;
 }
 private tables(){const older=this.floatTable();return this.vecTable?older?[this.vecTable,older]:[this.vecTable]:[];}
 private stored(blob:Buffer){return readVector(blob,this.contract.dimensions);}

 get vectorBackend(){return this.vecTable?'sqlite-vec':'bounded-scan';}

 setting(key:string){return (this.db.prepare('SELECT value FROM memory_embedding_settings WHERE key=?').get(key) as {value:string}|undefined)?.value;}
 setSetting(key:string,value:string){this.db.prepare('INSERT INTO memory_embedding_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);}

 has(input:Pick<EmbeddingItemInput,'targetKind'|'targetId'|'contentSha256'>){
  return Boolean(this.db.prepare('SELECT 1 FROM memory_embedding_items WHERE space_id=? AND target_kind=? AND target_id=? AND content_sha256=?').get(this.spaceId,input.targetKind,input.targetId,input.contentSha256));
 }
 /** The source revision an item was indexed for (undefined when the item does not exist). */
 /** The source and revision an indexed text stands under, or undefined when it is not indexed. */
 itemOwner(input:Pick<EmbeddingItemInput,'targetKind'|'targetId'|'contentSha256'>){
  return this.db.prepare("SELECT source_id sourceId,source_revision revision FROM memory_embedding_items WHERE space_id=? AND target_kind=? AND target_id=? AND content_sha256=? AND status='indexed'").get(this.spaceId,input.targetKind,input.targetId,input.contentSha256) as {sourceId:string;revision:string}|undefined;
 }
 reuse(input:Pick<EmbeddingItemInput,'targetKind'|'targetId'|'contentSha256'>){
  const row=this.db.prepare("SELECT vector FROM memory_embedding_items WHERE space_id=? AND target_kind=? AND target_id=? AND content_sha256=? AND status='indexed'").get(this.spaceId,input.targetKind,input.targetId,input.contentSha256)as{vector:Buffer}|undefined;
  return row?.vector?this.stored(row.vector):null;
 }

 /** The same text under a new revision of its source: its vector and its records stay, one column moves. Writing the row
  * again cost eight pages for each of thousands of titles (1.9 MB/s while a scan ran, 1 Dec 2026). */
 moveRevision(input:Pick<EmbeddingItemInput,'targetKind'|'targetId'|'contentSha256'|'sourceRevision'>){
  return this.db.prepare("UPDATE memory_embedding_items SET source_revision=?,indexed_at=? WHERE space_id=? AND target_kind=? AND target_id=? AND content_sha256=? AND status='indexed'")
   .run(input.sourceRevision||'',new Date().toISOString(),this.spaceId,input.targetKind,input.targetId,input.contentSha256).changes>0;
 }

 /** Idempotent on (space, target, content hash). A new content hash for the same
 * target retires the previous rows so a revised source is never double-counted. */
 upsert(input:EmbeddingItemInput,vector:Float32Array|null,status:EmbeddingItemStatus='indexed',reason?:string){
  const checked=vector?validateEmbedding(vector,this.contract.dimensions):null,kept=checked?keepVector(checked):null;
  const itemId='embi_'+sha256(this.spaceId+'|'+input.targetKind+'|'+input.targetId+'|'+input.contentSha256).slice(0,32);
  this.db.transaction(()=>{
   const stale=this.db.prepare('SELECT rowid FROM memory_embedding_items WHERE space_id=? AND target_kind=? AND target_id=? AND content_sha256<>?').all(this.spaceId,input.targetKind,input.targetId,input.contentSha256) as {rowid:number}[];
   for(const row of stale)this.deleteRow(row.rowid);
   const previous=(this.db.prepare('SELECT vector FROM memory_embedding_items WHERE item_id=?').get(itemId) as {vector:Buffer|null}|undefined)?.vector??null;
   this.db.prepare(`INSERT INTO memory_embedding_items(item_id,space_id,source_id,object_ids_json,target_kind,target_id,modality,locator_json,content_sha256,vector,status,reason,indexed_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(item_id) DO UPDATE SET source_id=excluded.source_id,object_ids_json=excluded.object_ids_json,locator_json=excluded.locator_json,vector=excluded.vector,status=excluded.status,reason=excluded.reason,indexed_at=excluded.indexed_at`)
      .run(itemId,this.spaceId,input.sourceId,JSON.stringify(input.objectIds),input.targetKind,input.targetId,input.modality,JSON.stringify(input.locator),input.contentSha256,kept,status,reason||null,new Date().toISOString());
   this.db.prepare('UPDATE memory_embedding_items SET source_revision=? WHERE item_id=?').run(input.sourceRevision||'',itemId);
   const rowid=(this.db.prepare('SELECT rowid FROM memory_embedding_items WHERE item_id=?').get(itemId) as {rowid:number}).rowid;
   this.db.prepare('DELETE FROM memory_embedding_item_objects WHERE item_rowid=?').run(rowid);
   const link=this.db.prepare('INSERT OR IGNORE INTO memory_embedding_item_objects(object_id,item_rowid) VALUES(?,?)');
   for(const objectId of new Set(input.objectIds))link.run(objectId,rowid);
   if(this.vecTable){
    // sqlite-vec 0.1.x never reuses a deleted slot: every DELETE+INSERT appends 3 KB to the latest chunk. Re-upserting
    // an unchanged vector (a new source revision with the same text) leaked one slot per chunk per revision; on the
    // 26 Nov profile 1,336 chunks of 1,024 slots held 160k live vectors (about 88% dead). Keep an identical row.
    const row=BigInt(rowid),older=this.floatTable();
    const unchanged=kept!==null&&previous!==null&&previous.equals(kept)&&Boolean(this.db.prepare(`SELECT 1 FROM ${this.vecTable} WHERE rowid=?`).get(row));
    if(older)this.db.prepare(`DELETE FROM ${older} WHERE rowid=?`).run(row);
    if(!unchanged){
     this.db.prepare(`DELETE FROM ${this.vecTable} WHERE rowid=?`).run(row);
     if(kept)this.db.prepare(`INSERT INTO ${this.vecTable}(rowid,embedding) VALUES(?,${vectorValue(this.vecTable)})`).run(row,searchVector(this.stored(kept)));
    }
   }
  })();
  return itemId;
 }

 /** Slot use of the derived vector table: live vectors versus the slots its chunks allocate. */
 vectorIndexUsage(){
  if(!this.vecTable)return null;
  const {chunks,slots,live,allocatedBytes,liveBytes}=vectorTableUsage(this.db,this.vecTable,this.contract.dimensions);
  return {chunks,slots,live,allocatedBytes,liveBytes};
 }

 /** Compact the derived vector table now: every chunk that is not full has its live rows relocated (one short
  * transaction per chunk, see vectorChunkCompaction.ts). Freed pages return to SQLite's free list and are reused by
  * later writes; the file itself shrinks only with VACUUM. Item rows, rowids, vectors and links are unchanged. The
  * automatic, bounded run in the archive worker is compactVectorSpaces. */
 compactVectorIndex(){
  if(!this.vecTable)return null;
  const before=this.vectorIndexUsage()!;
  const relocation=compactVectorTableNow(this.db,this.vecTable);
  return {before,after:this.vectorIndexUsage()!,...relocation};
 }

 private deleteRow(rowid:number){
  for(const table of this.tables())this.db.prepare(`DELETE FROM ${table} WHERE rowid=?`).run(BigInt(rowid));
  this.db.prepare('DELETE FROM memory_embedding_items WHERE rowid=?').run(rowid);
  this.db.prepare('DELETE FROM memory_embedding_item_objects WHERE item_rowid=?').run(rowid);
 }

 /** Withdrawal/trash: remove every vector for a source. */
 removeSource(sourceId:string){
  const rows=this.db.prepare('SELECT rowid FROM memory_embedding_items WHERE space_id=? AND source_id=?').all(this.spaceId,sourceId) as {rowid:number}[];
  this.db.transaction(()=>{
   for(const row of rows)this.deleteRow(row.rowid);
   this.db.prepare('DELETE FROM memory_embedding_source_states WHERE space_id=? AND source_id=?').run(this.spaceId,sourceId);
  })();
  return rows.length;
 }

 /** Stable-ID pages of every source this space holds vectors or a checkpoint for,
  * so a sweep can drop sources that are no longer eligible. */
 indexedSourceIds(after:string,limit:number){
  return (this.db.prepare(`SELECT source_id FROM (SELECT source_id FROM memory_embedding_items WHERE space_id=@space UNION SELECT source_id FROM memory_embedding_source_states WHERE space_id=@space)
   WHERE source_id>@after ORDER BY source_id LIMIT @limit`).all({space:this.spaceId,after,limit:Math.max(1,Math.min(500,limit))})as{source_id:string}[]).map(row=>row.source_id);
 }

 sourceState(sourceId:string){
  const row=this.db.prepare('SELECT revision,status,progress_json FROM memory_embedding_source_states WHERE space_id=? AND source_id=?').get(this.spaceId,sourceId)as{revision:string;status:string;progress_json:string|null}|undefined;
  if(!row)return undefined;
  let progress:SourceProgress|undefined;
  try{progress=row.progress_json?JSON.parse(row.progress_json):undefined;}catch{progress=undefined;}
  return {revision:row.revision,status:row.status,progress};
 }
 /** When these sources were finished, for those that are. */
 completedAt(sourceIds:string[]):Map<string,string>{
  if(!sourceIds.length)return new Map();
  const rows=this.db.prepare(`SELECT source_id id,updated_at at FROM memory_embedding_source_states WHERE space_id=? AND status='complete' AND source_id IN (${sourceIds.map(()=>'?').join(',')})`).all(this.spaceId,...sourceIds) as Array<{id:string;at:string}>;
  return new Map(rows.map(row=>[row.id,row.at]));
 }
 /** When these sources' titles were indexed, for those that are. */
 leadsAt(sourceIds:string[]):Map<string,string>{
  if(!sourceIds.length)return new Map();
  const rows=this.db.prepare(`SELECT source_id id,MAX(indexed_at) at FROM memory_embedding_items WHERE space_id=? AND source_id IN (${sourceIds.map(()=>'?').join(',')}) AND target_kind='lead' GROUP BY source_id`).all(this.spaceId,...sourceIds) as Array<{id:string;at:string}>;
  return new Map(rows.map(row=>[row.id,row.at]));
 }
 /** 'partial' records where the next run resumes; old-revision vectors are retired
  * only when the new revision is complete (searches already ignore them). */
 finishSource(sourceId:string,revision:string,status:'complete'|'partial'|'failed',progress?:SourceProgress){
  this.db.transaction(()=>{
   if(status==='complete'){
    const stale=this.db.prepare("SELECT rowid FROM memory_embedding_items WHERE space_id=? AND source_id=? AND target_kind<>'lead' AND source_revision<>?").all(this.spaceId,sourceId,revision)as{rowid:number}[];
    for(const row of stale)this.deleteRow(row.rowid);
   }
   this.db.prepare(`INSERT INTO memory_embedding_source_states(space_id,source_id,revision,status,updated_at,progress_json) VALUES(?,?,?,?,?,?)
    ON CONFLICT(space_id,source_id) DO UPDATE SET revision=excluded.revision,status=excluded.status,updated_at=excluded.updated_at,progress_json=excluded.progress_json`)
    .run(this.spaceId,sourceId,revision,status,new Date().toISOString(),status==='partial'&&progress?JSON.stringify(progress):null);
  })();
 }

 /** Bind every provenance condition to the source of the scored passage. */
 private indexedSourceScope(scope: EmbeddingSearchScope) {
  const clauses = ["i.space_id = ?", "i.status = 'indexed'", "i.vector IS NOT NULL"];
  const params: unknown[] = [this.spaceId];
  if (scope.sourceIds !== undefined) {
   clauses.push('i.source_id IN (SELECT value FROM json_each(?))');
   params.push(JSON.stringify(scope.sourceIds));
  }
  if (scope.provenance || scope.modelUse) {
   // Checked per matched passage by source ID. As a set (IN SELECT ...) it read every source's policy metadata
   // (114 MB; 7.4 s cold) to scope a handful of passages.
   const sourceClauses = ['s.id = i.source_id', '+s.deleted_at IS NULL', memoryProvenanceSql(scope.provenance, 's', params)];
   if (scope.modelUse) sourceClauses.push(`NOT ${worldMemorySourceBlocksModelUseSql('s', scope.modelUse)}`);
   // Migration 63's covering index answers the model-use policy without reading source metadata.
   this.policyIndex??=Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_world_memory_sources_model_policy'").get());
   clauses.push(`EXISTS (SELECT 1 FROM intel_world_memory_sources s${this.policyIndex&&!scope.provenance?' INDEXED BY idx_world_memory_sources_model_policy':''} WHERE ${sourceClauses.join(' AND ')})`);
  }
  return {clauses,params};
 }

 /** One vector per record for comparing groups of records (name senses): the title-and-summary lead when present,
  * otherwise the mean of up to four stored passage vectors. One pass over the columns stored before the vectors,
  * then vectors only for matching rows. */
 recordVectors(objectIds:string[],usable?:(objectId:string,row:{sourceId:string;sourceRevision:string;contentSha256:string;lead:boolean})=>boolean):Map<string,Float32Array>{
  const wanted=new Set(objectIds.slice(0,200)),out=new Map<string,Float32Array>();
  if(!wanted.size)return out;
  type Row={vector:Buffer;source_id:string;source_revision:string;content_sha256:string;target_kind:string;label?:string;description?:string};
  const isUsable=(id:string,row:Row)=>!usable||usable(id,{sourceId:row.source_id,sourceRevision:row.source_revision,contentSha256:row.content_sha256,lead:row.target_kind==='lead'});
  const canonical=Boolean(this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='intel_world_memory_objects'").get());
  const lead=canonical?
   this.db.prepare(`SELECT i.vector,i.source_id,i.source_revision,i.content_sha256,i.target_kind,o.display_label label,o.description
     FROM memory_embedding_items i CROSS JOIN intel_world_memory_objects o ON o.id=?
     WHERE i.space_id=? AND i.target_kind='lead' AND i.target_id=? AND i.status='indexed' AND i.vector IS NOT NULL
      AND +o.deleted_at IS NULL AND o.review_status<>'rejected' AND COALESCE(o.quarantine_status,'clear')='clear'
      AND o.sensitivity IN ('public','internal') LIMIT 1`):
   this.db.prepare("SELECT vector,source_id,source_revision,content_sha256,target_kind FROM memory_embedding_items WHERE space_id=? AND target_kind='lead' AND target_id=? AND status='indexed' AND vector IS NOT NULL LIMIT 1");
  for(const id of wanted){
   const row=(canonical?lead.get(id,this.spaceId,id+'#lead'):lead.get(this.spaceId,id+'#lead')) as Row|undefined;
   // Compare the current text on the indexed primary-key join; a stale lead never informs graph or alert projections.
   if(row&&(!canonical||leadContentHash(row.label!,row.description!)===row.content_sha256)&&isUsable(id,row))out.set(id,this.stored(row.vector));
  }
  const missing=[...wanted].filter(id=>!out.has(id));
  if(!missing.length)return out;
  const links=this.db.prepare('SELECT item_rowid r FROM memory_embedding_item_objects WHERE object_id=? LIMIT 16');
  const read=this.db.prepare("SELECT vector,source_id,source_revision,content_sha256,target_kind FROM memory_embedding_items WHERE rowid=? AND space_id=? AND target_kind<>'lead' AND status='indexed' AND vector IS NOT NULL");
  for(const id of missing){
   const vectors:Float32Array[]=[];
   for(const {r} of links.all(id) as {r:number}[]){
    const row=read.get(r,this.spaceId) as Row|undefined;
    if(row&&isUsable(id,row))vectors.push(this.stored(row.vector));
    if(vectors.length===4)break;
   }
   if(!vectors.length)continue;
   const mean=new Float32Array(vectors[0].length);for(const v of vectors)for(let i=0;i<mean.length;i++)mean[i]+=v[i]/vectors.length;
   out.set(id,mean);
  }
  return out;
 }

 /** Stored passage vectors bound to one canonical object (for "similar records"). */
 objectVectors(objectId:string,limit:number,scope:EmbeddingSearchScope={}){
  const {clauses,params} = this.indexedSourceScope(scope);
  // Match the record on the columns stored before the vector first: status and vector sit after the 3 KB blob,
  // so filtering on them for every row read all vectors (48 MB; 9.7 s cold when a Reader opened Similar coverage).
  const rows=this.db.prepare(`WITH hit AS MATERIALIZED (SELECT item_rowid r FROM memory_embedding_item_objects WHERE object_id=?)
   SELECT i.source_id,i.source_revision,i.target_kind,i.content_sha256,i.vector FROM hit CROSS JOIN memory_embedding_items i ON i.rowid=hit.r
   WHERE i.space_id=? AND EXISTS(SELECT 1 FROM json_each(i.object_ids_json) WHERE value=?) AND ${clauses.join(' AND ')} ORDER BY (i.target_kind='lead') DESC,i.item_id LIMIT ?`).all(objectId,this.spaceId,objectId,...params,Math.max(1,Math.min(64,limit)))as{source_id:string;source_revision:string;target_kind:string;content_sha256:string;vector:Buffer}[];
  return rows.map(row=>({sourceId:row.source_id,sourceRevision:row.source_revision,lead:row.target_kind==='lead',contentSha256:row.content_sha256,vector:this.stored(row.vector)}));
 }

 /** Nearest neighbours in this space only. Callers re-check source eligibility. */
 search(query:Float32Array,options:EmbeddingSearchOptions):EmbeddingHit[]{
  const vector=validateEmbedding(query,this.contract.dimensions);
  const {clauses,params} = this.indexedSourceScope(options);
  if(options.modalities?.length){
   clauses.push('i.modality IN (SELECT value FROM json_each(?))');
   params.push(JSON.stringify(options.modalities));
  }
  const matching = `FROM memory_embedding_items i WHERE ${clauses.join(' AND ')}`;
  const map=(row:any,score:number):EmbeddingHit=>({itemId:row.item_id,sourceId:row.source_id,sourceRevision:row.source_revision,objectIds:JSON.parse(row.object_ids_json),modality:row.modality,locator:JSON.parse(row.locator_json),score,contentSha256:row.content_sha256});
  if(this.vecTable){
   const pool=Math.max(CANDIDATES,options.limit*2),k=Math.min(500,Math.max(options.limit*4,pool));
   // Unscoped queries keep the original fast path. Restrict rowids inside the
   // KNN query so out-of-scope vectors cannot take places in its candidate list.
   const hasScope = options.sourceIds !== undefined || options.provenance !== undefined || options.modelUse !== undefined || Boolean(options.modalities?.length);
   // status and vector are stored after the 3 KB blob; testing them here read every vector. The vec table holds
   // only stored vectors, and each hit is re-read with status='indexed' below.
   const scoped = clauses.filter(clause => clause !== "i.status = 'indexed'" && clause !== 'i.vector IS NOT NULL');
   const restrict = hasScope ? ` AND rowid IN (SELECT i.rowid FROM memory_embedding_items i WHERE ${scoped.join(' AND ')})` : '';
   // The search table finds candidates; the kept vectors give the order and the scores (storedVector.ts).
   const read=this.db.prepare("SELECT * FROM memory_embedding_items WHERE rowid=? AND space_id=? AND status='indexed'");
   const candidates=this.tables().flatMap(table=>{
    const near=this.db.prepare(`SELECT rowid FROM ${table} WHERE embedding MATCH ${vectorValue(table)} AND k=?${restrict}`)
     .all(table===this.vecTable?searchVector(vector):Buffer.from(vector.buffer),k,...(restrict?params:[])) as {rowid:number|bigint}[];
    const rows:{item:any;score:number}[]=[];
    for(const {rowid} of near){
     const item=read.get(Number(rowid),this.spaceId) as any;
     if(item?.vector&&rows.push({item,score:cosine(vector,this.stored(item.vector))})>=pool)break;
    }
    return rows;
   });
   return candidates.sort((left,right)=>right.score-left.score).slice(0,options.limit).map(({item,score})=>map(item,score));
  }
  const rows=this.db.prepare(`SELECT i.* ${matching} LIMIT ?`).all(...params,FALLBACK_SCAN_LIMIT) as any[];
  return rows.map(row=>map(row,cosine(vector,this.stored(row.vector))))
   .sort((left,right)=>right.score-left.score).slice(0,options.limit);
 }

 status(){
  const counts=this.db.prepare('SELECT modality,status,COUNT(*) count FROM memory_embedding_items WHERE space_id=? GROUP BY modality,status').all(this.spaceId) as {modality:string;status:string;count:number}[];
  const sources=(this.db.prepare('SELECT COUNT(DISTINCT source_id) count FROM memory_embedding_items WHERE space_id=?').get(this.spaceId) as {count:number}).count;
  const coverage=Object.fromEntries((this.db.prepare('SELECT status,COUNT(*) count FROM memory_embedding_source_states WHERE space_id=? GROUP BY status').all(this.spaceId) as {status:string;count:number}[]).map(row=>[row.status,row.count]));
  return {spaceId:this.spaceId,contract:this.contract,vectorBackend:this.vectorBackend,sources,counts,coverage};
 }
}
