import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import {EMBEDDINGGEMMA_2_CONTRACT,validateEmbedding} from '../src/platform/memory/server/embedding/embeddingSpace';
import {EmbeddingIndexStore,type EmbeddingItemInput} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {keepVector,readVector,searchVector} from '../src/platform/memory/server/embedding/storedVector';
import {floatTableForSpace,vectorTableForSpace} from '../src/platform/memory/server/embedding/vectorChunkCompaction';
import {upgradeVectorTables} from '../src/platform/memory/server/embedding/vectorTableUpgrade';

// Vectors kept as 32-bit floats move to 16-bit numbers and an 8-bit search table. Expected orders and scores are computed
// here from the original floats. The vectors stand in for real ones: unit length, a few large values, groups that lie close.
const DIMS=768,contract=EMBEDDINGGEMMA_2_CONTRACT,TOTAL=3000,GROUPS=60;
let seed=7;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32;};
const gauss=()=>Math.sqrt(-2*Math.log(random()+1e-12))*Math.cos(2*Math.PI*random());
const centres=Array.from({length:GROUPS},()=>Float32Array.from({length:DIMS},(_,at)=>gauss()*(at%190===0?6:1)));
const near=(group:number,spread:number)=>validateEmbedding(Float32Array.from(centres[group],value=>value+gauss()*spread),DIMS);
const vectors=Array.from({length:TOTAL},(_,n)=>near(n%GROUPS,.9));
const dot=(a:Float32Array,b:Float32Array)=>{let sum=0;for(let at=0;at<DIMS;at++)sum+=a[at]*b[at];return sum;};
const exact=(query:Float32Array,limit:number)=>vectors.map((vector,n)=>({id:'src_'+n,score:dot(query,vector)})).sort((a,b)=>b.score-a.score).slice(0,limit);
const item=(n:number):EmbeddingItemInput=>({sourceId:'src_'+n,sourceRevision:'r0',objectIds:['obj_'+n],targetKind:'chunk',targetId:'src_'+n+'#0',modality:'text',locator:{chunk:0},contentSha256:'text_'+n});

// 1. The kept form: 1,536 bytes, within 1/32,767 per value, and keeping a read vector again changes nothing.
for(const vector of vectors.slice(0,200)){
 const kept=keepVector(vector),read=readVector(kept,DIMS);
 assert.equal(kept.byteLength,DIMS*2);
 assert.equal(searchVector(vector).byteLength,DIMS);
 assert.ok(read.every((value,at)=>Math.abs(value-vector[at])<1/20000));
 assert.ok(keepVector(validateEmbedding(read,DIMS)).equals(kept));
 assert.ok(readVector(Buffer.from(vector.buffer,vector.byteOffset,vector.byteLength),DIMS).every((value,at)=>value===vector[at]),'older rows read as they are');
}
assert.throws(()=>readVector(Buffer.alloc(700),DIMS));

const folder=mkdtempSync(path.join(tmpdir(),'ge-vec-upgrade-')),file=path.join(folder,'workspace.sqlite');
try{
 // 2. A store as it was before: float items and a float search table.
 let db=new Database(file);db.pragma('journal_mode=WAL');sqliteVec.load(db);
 let store=new EmbeddingIndexStore(db,contract);
 const older=floatTableForSpace(store.spaceId),next=vectorTableForSpace(store.spaceId);
 db.transaction(()=>{for(let n=0;n<TOTAL;n++)store.upsert(item(n),vectors[n]);})();
 const rowOf=new Map((db.prepare('SELECT rowid,source_id FROM memory_embedding_items').all() as {rowid:number;source_id:string}[]).map(row=>[row.source_id,row.rowid]));
 db.exec(`DROP TABLE ${next};CREATE VIRTUAL TABLE ${older} USING vec0(embedding float[${DIMS}])`);
 db.transaction(()=>{for(let n=0;n<TOTAL;n++){const bytes=Buffer.from(vectors[n].buffer,vectors[n].byteOffset,vectors[n].byteLength),row=BigInt(rowOf.get('src_'+n)!);
  db.prepare('UPDATE memory_embedding_items SET vector=? WHERE rowid=?').run(bytes,row);db.prepare(`INSERT INTO ${older}(rowid,embedding) VALUES(?,?)`).run(row,bytes);}})();
 db.pragma('wal_checkpoint(TRUNCATE)');db.close();
 const before=statSync(file).size;

 db=new Database(file);store=new EmbeddingIndexStore(db,contract);
 const queries=Array.from({length:40},(_,n)=>near(n%GROUPS,.7));
 const holds=(label:string)=>{for(const query of queries){const expected=exact(query,10),found=store.search(query,{limit:10});
  // The same ten; two whose scores differ by less than a 16-bit step may change places.
  assert.deepEqual(found.map(hit=>hit.sourceId).sort(),expected.map(hit=>hit.id).sort(),label);
  found.forEach((hit,at)=>assert.ok(Math.abs(hit.score-expected[at].score)<1e-4,label+': scores'));}};
 const count=(table:string)=>Number((db.prepare(`SELECT COUNT(*) n FROM ${table}_rowids`).get() as {n:number}).n);
 holds('before the upgrade, from the old table alone');

 // 3. A stop in the middle leaves every row in exactly one table, and searches exact.
 const stop=new AbortController();let slices=0;
 const timer=setInterval(()=>{if(++slices>3)stop.abort();},1);
 const part=await upgradeVectorTables(db,{signal:stop.signal,sliceRows:50,pauseMs:2});clearInterval(timer);
 assert.equal(part.complete,false);
 assert.ok(part.moved>0&&part.moved<TOTAL);
 assert.equal(count(older)+count(next),TOTAL);
 assert.equal(Number((db.prepare(`SELECT COUNT(*) n FROM ${older}_rowids a JOIN ${next}_rowids b ON a.rowid=b.rowid`).get() as {n:number}).n),0);
 holds('in the middle');
 // A changed and a removed vector, one of them still in the old table.
 const last=TOTAL-1,first=0;
 vectors[last]=near(5,.9);store.upsert(item(last),vectors[last]);vectors[first]=near(6,.9);store.upsert(item(first),vectors[first]);
 assert.equal(count(older)+count(next),TOTAL);
 holds('after changes in the middle');
 store.removeSource('src_7');const removed=vectors[7];vectors[7]=new Float32Array(DIMS);
 assert.equal(count(older)+count(next),TOTAL-1);
 holds('after a removal in the middle');

 // 4. The next run ends it, and a later one has nothing to do.
 let longest=0;const started=performance.now();
 const rest=await upgradeVectorTables(db,{pauseMs:1});
 longest=performance.now()-started;
 assert.equal(rest.complete,true);assert.equal(rest.tablesDropped,1);
 assert.equal(db.prepare('SELECT 1 FROM sqlite_schema WHERE name LIKE ?').get(older+'%'),undefined,'the old table is gone');
 assert.equal(count(next),TOTAL-1);
 assert.deepEqual(await upgradeVectorTables(db),{moved:0,tablesDropped:0,complete:true});
 const odd=db.prepare(`SELECT COUNT(*) n FROM memory_embedding_items WHERE length(vector)<>${DIMS*2}`).get() as {n:number};
 assert.equal(odd.n,0,'every item holds the small form');
 holds('after the upgrade');
 assert.equal(store.reuse({targetKind:'chunk',targetId:'src_9#0',contentSha256:'text_9'})!.length,DIMS);
 store.upsert(item(7),removed);vectors[7]=removed;
 holds('after an insert');
 // Scoped search keeps its scope.
 assert.deepEqual(store.search(queries[0],{limit:3,sourceIds:['src_1','src_2','src_3']}).map(hit=>hit.sourceId).sort(),['src_1','src_2','src_3']);
 db.exec('VACUUM');db.pragma('wal_checkpoint(TRUNCATE)');
 assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
 db.close();
 const after=statSync(file).size;
 assert.ok(after<before*.45,`${before} -> ${after} bytes`);
 db=new Database(file);store=new EmbeddingIndexStore(db,contract);holds('after a restart');db.close();
 console.log(`vectorTableUpgrade: ok (${(before/1e6).toFixed(1)} MB -> ${(after/1e6).toFixed(1)} MB; rest of ${rest.moved} rows in ${longest.toFixed(0)} ms)`);
}finally{rmSync(folder,{recursive:true,force:true});}
