import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import Database from 'better-sqlite3';
import {EMBEDDINGGEMMA_2_CONTRACT} from '../src/platform/memory/server/embedding/embeddingSpace';
import {EmbeddingIndexStore,type EmbeddingItemInput} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {readVector,searchVector} from '../src/platform/memory/server/embedding/storedVector';

// The vector table is derived from memory_embedding_items.vector. sqlite-vec 0.1.x allocates chunks of 1,024 slots and
// inserts only into the newest chunk. A slot freed in a closed (older) chunk is reused only if that whole chunk empties
// and is dropped, so rows that never change pin old chunks while rewritten rows move forward. These expectations
// count chunks directly from its shadow tables in the app's real pattern: new articles keep arriving while existing
// articles receive new source revisions with unchanged text.
const DIMS=256;const contract={...EMBEDDINGGEMMA_2_CONTRACT,dimensions:DIMS as 256};
const FIRST=1100,ARRIVALS=1024,PASSES=3,TOTAL=FIRST+PASSES*ARRIVALS,CHUNKS=Math.ceil(TOTAL/1024);
const item=(n:number,revision:string):EmbeddingItemInput=>({sourceId:'src_'+n,sourceRevision:revision,objectIds:['obj_'+n],targetKind:'chunk',targetId:'src_'+n+'#0',modality:'text',locator:{chunk:0},contentSha256:'text_'+n});
// Distinct deterministic vectors (no exact ties, whose order would depend on slot position).
const vectorFor=(n:number,variant=0)=>{const bytes=createHash('sha256').update(n+':'+variant).digest();return Float32Array.from({length:DIMS},(_,i)=>bytes.readUInt16LE((i%16)*2)/65535-0.5+i*1e-4);};
const tableOf=(db:Database.Database)=>(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'memory_embedding_vec8_%' AND sql LIKE '%vec0%'").get() as {name:string}).name;
const usage=(db:Database.Database,table:string)=>({
 live:Number((db.prepare(`SELECT count(*) n FROM ${table}_rowids`).get() as {n:number}).n),
 chunks:Number((db.prepare(`SELECT count(*) n FROM ${table}_chunks`).get() as {n:number}).n),
});
const itemDigest=(db:Database.Database)=>createHash('sha256').update(JSON.stringify(db.prepare('SELECT rowid,item_id,source_id,source_revision,content_sha256,hex(vector) v,status FROM memory_embedding_items ORDER BY rowid').all())).digest('hex');
const toVector=(blob:Buffer)=>readVector(blob,DIMS);
const indexed=(blob:Buffer)=>searchVector(toVector(blob));

/** Runs the arrival/revision pattern. `rewrite` re-indexes one existing record whose text did not change. */
function simulate(store:EmbeddingIndexStore,rewrite:(n:number,revision:string)=>void){
 for(let n=0;n<FIRST;n++)store.upsert(item(n,'r0'),vectorFor(n));
 let next=FIRST;
 for(let pass=1;pass<=PASSES;pass++){
  for(let k=0;k<ARRIVALS;k++,next++)store.upsert(item(next,'r0'),vectorFor(next));
  for(let n=0;n<next;n+=2)rewrite(n,'r'+pass);
 }
}

// 1. Current code: re-indexing unchanged vectors keeps their slots, so chunks = ceil(live/1024).
{
 const db=new Database(':memory:');const store=new EmbeddingIndexStore(db,contract);
 assert.equal(store.vectorBackend,'sqlite-vec');
 const table=tableOf(db);
 simulate(store,(n,revision)=>store.upsert(item(n,revision),vectorFor(n)));
 assert.deepEqual(usage(db,table),{live:TOTAL,chunks:CHUNKS});
 assert.deepEqual(store.vectorIndexUsage(),{chunks:CHUNKS,slots:CHUNKS*1024,live:TOTAL,allocatedBytes:CHUNKS*1024*DIMS,liveBytes:TOTAL*DIMS});
 // Revisions still move forward on the item rows that were re-indexed, and only on those.
 const revision=(n:number)=>(db.prepare('SELECT source_revision r FROM memory_embedding_items WHERE source_id=?').get('src_'+n) as {r:string}).r;
 assert.equal(revision(0),'r3');assert.equal(revision(1),'r0');
 // A changed vector for the same content hash replaces the indexed vector.
 store.upsert(item(3,'r4'),vectorFor(5,2));
 const row3=db.prepare("SELECT rowid,vector FROM memory_embedding_items WHERE source_id='src_3'").get() as {rowid:number;vector:Buffer};
 assert.ok((db.prepare(`SELECT embedding FROM ${table} WHERE rowid=?`).get(BigInt(row3.rowid)) as {embedding:Buffer}).embedding.equals(indexed(row3.vector)));
 assert.ok(store.search(toVector(row3.vector),{limit:TOTAL}).some(hit=>hit.sourceId==='src_3'&&hit.score>0.999));
 // A vector row missing from the index is restored even when the item bytes are unchanged.
 const row7=(db.prepare("SELECT rowid FROM memory_embedding_items WHERE source_id='src_7'").get() as {rowid:number}).rowid;
 db.prepare(`DELETE FROM ${table} WHERE rowid=?`).run(BigInt(row7));
 store.upsert(item(7,'r4'),vectorFor(7));
 assert.ok(db.prepare(`SELECT 1 FROM ${table} WHERE rowid=?`).get(BigInt(row7)));
 db.close();
}

// 2. A fixture profile written by the old code path (DELETE+INSERT on every re-index), then restart, compaction and
// restart again: identical item rows and search results, and the fragmented chunks are gone.
{
 const folder=mkdtempSync(path.join(tmpdir(),'ge-vec-slots-'));const file=path.join(folder,'workspace.sqlite');
 try{
  let db=new Database(file);db.pragma('journal_mode=WAL');
  let store=new EmbeddingIndexStore(db,contract);const table=tableOf(db);
  simulate(store,(n,revision)=>{
   const row=db.prepare('SELECT rowid,vector FROM memory_embedding_items WHERE source_id=?').get('src_'+n) as {rowid:number;vector:Buffer};
   db.prepare('UPDATE memory_embedding_items SET source_revision=? WHERE rowid=?').run(revision,row.rowid);
   db.prepare(`DELETE FROM ${table} WHERE rowid=?`).run(BigInt(row.rowid));
   db.prepare(`INSERT INTO ${table}(rowid,embedding) VALUES(?,vec_int8(?))`).run(BigInt(row.rowid),indexed(row.vector));
  });
  const leaked=usage(db,table);
  assert.equal(leaked.live,TOTAL);
  assert.ok(leaked.chunks>CHUNKS,`the old path fragments the table: ${leaked.chunks} chunks for ${CHUNKS} chunks of live rows`);
  const digestBefore=itemDigest(db);
  const queries=[0,4,9,17,29,700,1099,2500,TOTAL-1].map(n=>vectorFor(n,1));
  const resultsBefore=JSON.stringify(queries.map(q=>store.search(q,{limit:5})));
  db.close();
  db=new Database(file);store=new EmbeddingIndexStore(db,contract);
  const result=store.compactVectorIndex()!;
  assert.equal(result.before.chunks,leaked.chunks);assert.equal(result.after.chunks,CHUNKS);
  assert.equal(result.before.live,TOTAL);assert.equal(result.after.live,TOTAL);
  db.close();
  db=new Database(file);store=new EmbeddingIndexStore(db,contract);
  assert.equal(itemDigest(db),digestBefore,'canonical item rows are unchanged by compaction');
  assert.equal(JSON.stringify(queries.map(q=>store.search(q,{limit:5}))),resultsBefore,'search results survive compaction and restart');
  assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
  assert.ok(Number(db.pragma('freelist_count',{simple:true}))>=(leaked.chunks-CHUNKS)*(1024*DIMS)/4096,'freed chunk pages are on the free list for reuse');
  console.log(`old path: ${leaked.chunks} chunks for ${TOTAL} live vectors; compacted: ${result.after.chunks}`);
  db.close();
 }finally{rmSync(folder,{recursive:true,force:true});}
}

console.log('memoryEmbeddingVectorSlots: ok');
