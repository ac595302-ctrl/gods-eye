import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import Database from 'better-sqlite3';
import {EMBEDDINGGEMMA_2_CONTRACT} from '../src/platform/memory/server/embedding/embeddingSpace';
import {EmbeddingIndexStore,type EmbeddingItemInput} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {readVector,searchVector} from '../src/platform/memory/server/embedding/storedVector';
import {compactVectorSpaces,compactVectorTable,needsVectorCompaction,vectorTableUsage,VECTOR_COMPACTION_DEFAULTS} from '../src/platform/memory/server/embedding/vectorChunkCompaction';
import {vectorCompactionDiagnostic} from '../src/platform/memory/server/embedding/vectorCompactionDiagnostic';
import {scheduleQuietMaintenance,type QuietMaintenanceOutcome} from '../src/platform/memory/server/quietMaintenance';

// Automatic compaction of the derived vector table (27 Nov 2026). The fixture is written by the old re-index path
// (DELETE + INSERT of the vec row on every re-index), which fragments sqlite-vec's 1,024-slot chunks. Expectations are
// computed from the item rows (the canonical copy) and from chunk arithmetic, not from the compaction code.
const DIMS=256;const contract={...EMBEDDINGGEMMA_2_CONTRACT,dimensions:DIMS as 256};
const SLOT_BYTES=DIMS;
const indexed=(blob:Buffer)=>searchVector(readVector(blob,DIMS));
const item=(n:number,revision:string):EmbeddingItemInput=>({sourceId:'src_'+n,sourceRevision:revision,objectIds:['obj_'+n],targetKind:'chunk',targetId:'src_'+n+'#0',modality:'text',locator:{chunk:0},contentSha256:'text_'+n});
const vectorFor=(n:number,variant=0)=>{const bytes=createHash('sha256').update(n+':'+variant).digest();return Float32Array.from({length:DIMS},(_,i)=>bytes.readUInt16LE((i%16)*2)/65535-0.5+i*1e-4);};
const tableOf=(db:Database.Database)=>(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'memory_embedding_vec8_%' AND sql LIKE '%vec0%'").get() as {name:string}).name;
const itemDigest=(db:Database.Database)=>createHash('sha256').update(JSON.stringify(db.prepare('SELECT rowid,item_id,source_id,source_revision,content_sha256,hex(vector) v,status FROM memory_embedding_items ORDER BY rowid').all())).digest('hex');
/** Every stored item vector is in the index under its rowid with identical bytes, and nothing else is. */
function assertIndexMatchesItems(db:Database.Database,table:string,label:string){
 const items=db.prepare("SELECT rowid,vector FROM memory_embedding_items WHERE vector IS NOT NULL ORDER BY rowid").all() as Array<{rowid:number;vector:Buffer}>;
 const present=db.prepare(`SELECT rowid FROM ${table}_rowids ORDER BY rowid`).all() as Array<{rowid:number}>;
 assert.deepEqual(present.map(row=>Number(row.rowid)),items.map(row=>row.rowid),`${label}: the index holds exactly the stored item vectors`);
 const read=db.prepare(`SELECT embedding FROM ${table} WHERE rowid=?`);
 for(const row of items)assert.ok((read.get(BigInt(row.rowid)) as {embedding:Buffer}).embedding.equals(indexed(row.vector)),`${label}: vector bytes of row ${row.rowid}`);
}
/** Old path: every re-index deleted and re-inserted the vector row, even unchanged. */
function writeOldChurnFixture(file:string,records:number,passes:number){
 const db=new Database(file);db.pragma('journal_mode=WAL');
 const store=new EmbeddingIndexStore(db,contract);const table=tableOf(db);
 db.transaction(()=>{for(let n=0;n<records;n++)store.upsert(item(n,'r0'),vectorFor(n));})();
 const rows=db.prepare('SELECT rowid,vector FROM memory_embedding_items ORDER BY rowid').all() as Array<{rowid:number;vector:Buffer}>;
 for(let pass=1;pass<=passes;pass++)db.transaction(()=>{
  for(const row of rows)if(row.rowid%5){ // 4 of 5 records got a new source revision with the same text
   db.prepare('UPDATE memory_embedding_items SET source_revision=? WHERE rowid=?').run('r'+pass,row.rowid);
   db.prepare(`DELETE FROM ${table} WHERE rowid=?`).run(BigInt(row.rowid));
   db.prepare(`INSERT INTO ${table}(rowid,embedding) VALUES(?,vec_int8(?))`).run(BigInt(row.rowid),indexed(row.vector));
  }
 })();
 return {db,store,table};
}
const folder=mkdtempSync(path.join(tmpdir(),'ge-vec-compact-'));
const keepAlive=setInterval(()=>{},1000);
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
try{
 // 1. As the server runs it (compactVectorSpaces on the store's connection, after a restart): below the default 64 MiB
 // it does nothing; with the fixture's thresholds it compacts to dense chunks with identical items, vectors and search
 // results.
 {
  const file=path.join(folder,'worker.sqlite');const RECORDS=3000;
  const {db,store,table}=writeOldChurnFixture(file,RECORDS,3);
  void store;
  const before=vectorTableUsage(db,table,DIMS);
  assert.equal(before.live,RECORDS);
  const minimum=Math.ceil(RECORDS/1024);
  // Rows that never change (1 in 5) pin the first chunks at 20% live; the rewritten 80% sit in newer chunks, and a chunk
  // that the next pass empties completely is dropped. So: 3 pinned chunks plus ceil(2,400/1,024) = 3 chunks.
  assert.equal(before.chunks,minimum+Math.ceil(RECORDS*0.8/1024),`the old path fragments the table: ${before.chunks} chunks for ${minimum} chunks of live rows`);
  assert.equal(before.deadBytes,(before.chunks*1024-RECORDS)*SLOT_BYTES);
  assert.ok(before.deadRatio>0.3&&before.deadBytes<16*1024*1024);
  assert.equal(needsVectorCompaction(before),false,'a fixture this small is below the default 16 MiB floor');
  const digest=itemDigest(db);
  const queries=[0,1,7,500,1999,2999].map(n=>vectorFor(n,1));
  const results=JSON.stringify(queries.map(q=>store.search(q,{limit:8})));
  db.close();const reopened=new Database(file);reopened.pragma('busy_timeout=5000');
  const skipped=await compactVectorSpaces(reopened);
  assert.equal(skipped.spaces.length,1);assert.equal(skipped.spaces[0].action,'below-threshold');
  assert.equal(vectorTableUsage(reopened,table,DIMS).chunks,before.chunks,'nothing changed below the threshold');
  const ran=await compactVectorSpaces(reopened,{minDeadBytes:256*1024,maxLiveRatio:1,pauseMs:0});
  const space=ran.spaces[0];
  assert.equal(space.action,'compacted');assert.equal(space.complete,true);
  const after=vectorTableUsage(reopened,table,DIMS);
  assert.equal(after.live,RECORDS);
  assert.ok(after.chunks<=minimum+1,`dense after compaction: ${after.chunks} chunks for ${RECORDS} vectors`);
  assert.ok(ran.freelistPages*ran.pageSize>=(before.chunks-after.chunks-1)*1024*SLOT_BYTES,'freed chunks are on the free list for reuse');
  assert.equal(itemDigest(reopened),digest,'canonical item rows are unchanged');
  assertIndexMatchesItems(reopened,table,'after compaction');
  const restarted=new EmbeddingIndexStore(reopened,contract);
  assert.equal(JSON.stringify(queries.map(q=>restarted.search(q,{limit:8}))),results,'search results are unchanged');
  assert.equal(reopened.pragma('integrity_check',{simple:true}),'ok');
  const again=await compactVectorSpaces(reopened,{minDeadBytes:256*1024,maxLiveRatio:1,pauseMs:0});
  assert.equal(again.spaces[0].action,'below-threshold','a compacted table is not compacted again');
  // The diagnostic carries before/after usage for a compacting run and the first check; later quiet checks are silent.
  const line=vectorCompactionDiagnostic({reason:'idle',run:2,waitedMs:0,ranMs:ran.ms,result:ran}) as any;
  assert.equal(line.kind,'vector-compaction');assert.equal(line.spaces[0].before.chunks,before.chunks);assert.equal(line.spaces[0].after.chunks,after.chunks);
  assert.equal(vectorCompactionDiagnostic({reason:'idle',run:3,waitedMs:0,ranMs:1,result:again}),null);
  assert.equal((vectorCompactionDiagnostic({reason:'idle',run:1,waitedMs:0,ranMs:1,result:again}) as any).spaces[0].action,'below-threshold');
  console.log(`server path: ${before.chunks} chunks (${(before.deadRatio*100).toFixed(0)}% dead) -> ${after.chunks} for ${RECORDS} vectors, ${space.relocatedRows} rows relocated`);
  reopened.close();
 }
 // 2. The app keeps writing (new vectors, changed vectors, withdrawn sources) on the same connection between slices,
 // as requests do on the server's event loop: the index still matches the item rows exactly.
 {
  const file=path.join(folder,'concurrent.sqlite');const RECORDS=2500;
  const {db,store,table}=writeOldChurnFixture(file,RECORDS,3);db.pragma('busy_timeout=5000');
  const before=vectorTableUsage(db,table,DIMS);
  const pending=compactVectorSpaces(db,{minDeadBytes:256*1024,maxLiveRatio:1,pauseMs:3,sliceRows:32});
  let done=false;void pending.finally(()=>{done=true;});
  let next=RECORDS,writes=0;
  while(!done||writes<30){
   store.upsert(item(next,'r0'),vectorFor(next));next++;                      // a new record
   store.upsert(item(writes*7%RECORDS,'r9'),vectorFor(writes*7%RECORDS,9));   // a changed vector for existing text
   if(writes%10===3)store.removeSource('src_'+(writes*13%RECORDS));            // a withdrawal
   writes++;await sleep(2);
  }
  const ran=await pending;
  assert.equal(ran.spaces[0].action,'compacted');
  assertIndexMatchesItems(db,table,'after concurrent writes');
  const after=vectorTableUsage(db,table,DIMS);
  assert.ok(after.chunks<before.chunks,`chunks ${before.chunks} -> ${after.chunks}`);
  assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
  console.log(`concurrent: ${writes} app write rounds during compaction; ${before.chunks} -> ${after.chunks} chunks`);
  db.close();
 }
 // 3. A stop between chunks leaves a consistent index; the next run finishes the work.
 {
  const file=path.join(folder,'stopped.sqlite');
  const {db,store,table}=writeOldChurnFixture(file,2000,3);
  const query=vectorFor(42,1),results=JSON.stringify(store.search(query,{limit:10}));
  const controller=new AbortController();
  const oldest=db.prepare(`SELECT chunk_id c,count(*) n FROM ${table}_rowids GROUP BY chunk_id ORDER BY chunk_id LIMIT 1`).get() as {c:number;n:number};
  const partial=await compactVectorTable(db,table,{maxLiveRatio:1,pauseMs:0,sliceRows:1024,signal:controller.signal,onSlice:()=>controller.abort()});
  assert.deepEqual([partial.relocatedRows,partial.slices,partial.complete,partial.stoppedBy],[oldest.n,1,false,'signal'],'stopped after the first slice: the oldest chunk\'s live rows');
  assert.equal(db.prepare(`SELECT 1 FROM ${table}_chunks WHERE chunk_id=?`).get(oldest.c),undefined,'the emptied chunk was dropped');
  assertIndexMatchesItems(db,table,'after a stop');
  const timed=await compactVectorTable(db,table,{maxLiveRatio:1,pauseMs:0,deadline:Date.now()-1});
  assert.deepEqual([timed.relocatedChunks,timed.complete,timed.stoppedBy],[0,false,'deadline']);
  const rest=await compactVectorTable(db,table,{maxLiveRatio:1,pauseMs:0});
  assert.equal(rest.complete,true);
  assert.ok(vectorTableUsage(db,table,DIMS).chunks<=Math.ceil(2000/1024)+1);
  assertIndexMatchesItems(db,table,'after the resumed run');
  assert.equal(JSON.stringify(store.search(query,{limit:10})),results);
  db.close();
 }
 // 4. The default policy relocates only chunks at most 80% live: a nearly full chunk is not rewritten for a few slots.
 {
  assert.equal(VECTOR_COMPACTION_DEFAULTS.maxLiveRatio,0.8);
  const db=new Database(':memory:');const store=new EmbeddingIndexStore(db,contract);const table=tableOf(db);
  for(let n=0;n<3072;n++)store.upsert(item(n,'r0'),vectorFor(n));                // chunks 1-3 full
  for(let n=0;n<1024;n++)if(n%10===0)store.removeSource('src_'+n);               // chunk 1: 90% live
  for(let n=1024;n<2048;n++)if(n%2===0)store.removeSource('src_'+n);             // chunk 2: 50% live
  const chunkIds=()=>(db.prepare(`SELECT chunk_id FROM ${table}_chunks ORDER BY chunk_id`).all() as Array<{chunk_id:number}>).map(row=>row.chunk_id);
  assert.deepEqual(chunkIds(),[1,2,3]);
  const result=await compactVectorTable(db,table,{pauseMs:0});
  assert.equal(result.slices,512/VECTOR_COMPACTION_DEFAULTS.sliceRows);
  assert.equal(result.relocatedChunks,1);assert.equal(result.relocatedRows,512);
  assert.deepEqual(chunkIds().slice(0,2),[1,3],'only the half-empty chunk was relocated');
  assertIndexMatchesItems(db,table,'default policy');
  db.close();
 }
 // 5. The quiet-moment scheduler: waits for `after`, runs when quiet (or at the deadline when never quiet), runs again
 // soon when work is left, waits a full interval after a failure, and stop() aborts a running job.
 {
  const timing={firstDelayMs:30,quietMs:40,latestMs:300,intervalMs:10_000,soonMs:50,pollMs:5};
  let releaseAfter!:()=>void;const after=new Promise<void>(resolve=>{releaseAfter=resolve;});
  const outcomes:QuietMaintenanceOutcome<{left:boolean}>[]=[];let calls=0;
  const idleSince=Date.now();
  const handle=scheduleQuietMaintenance({...timing,after,lastActivityAt:()=>idleSince,moreWork:result=>result.left,onSettled:outcome=>outcomes.push(outcome),run:async()=>{calls++;return {left:calls===1};}});
  await sleep(120);assert.equal(calls,0,'nothing runs before the start-up checkpoint settles');
  releaseAfter();await sleep(200);
  assert.equal(calls,2,'first run when quiet, a second soon after because work was left');
  assert.equal(outcomes[0].reason,'idle');
  await sleep(150);assert.equal(calls,2,'no third run before the interval');
  handle.stop();
  // Never quiet: the deadline starts it. A failure is reported and the next run waits a full interval.
  let failing=0;const failed:QuietMaintenanceOutcome<unknown>[]=[];const busyStart=Date.now();
  const busy=scheduleQuietMaintenance({...timing,lastActivityAt:()=>Date.now(),onSettled:outcome=>failed.push(outcome),run:async()=>{failing++;throw Error('worker failed');}});
  await sleep(timing.firstDelayMs+timing.latestMs+150);
  assert.equal(failing,1);assert.equal(failed[0].reason,'deadline');assert.equal((failed[0].error as Error).message,'worker failed');
  assert.ok(Date.now()-busyStart>=timing.firstDelayMs+timing.latestMs);
  busy.stop();
  let aborted=false;
  const long=scheduleQuietMaintenance({...timing,lastActivityAt:()=>0,run:signal=>new Promise(resolve=>signal.addEventListener('abort',()=>{aborted=true;resolve(null);}))});
  await sleep(100);assert.equal(long.running,true);long.stop();assert.equal(aborted,true);
 }
}finally{clearInterval(keepAlive);rmSync(folder,{recursive:true,force:true});}
console.log('memoryVectorCompactionAuto: ok');
