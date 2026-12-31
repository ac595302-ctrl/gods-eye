import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {MemoryGraphTiles} from '../src/platform/memory/server/graph/memoryGraphTiles';

// SYNTHETIC records without meaning vectors. The whole-Memory view polls status each second; with too few vectors the
// layout must wait for indexing (said plainly in the status) instead of re-reading every record on each poll.
const db=new Database(':memory:');
db.exec("CREATE TABLE intel_world_memory_objects(id TEXT PRIMARY KEY,kind TEXT,display_label TEXT,deleted_at TEXT,quarantine_status TEXT,review_status TEXT NOT NULL DEFAULT 'unreviewed')");
for(let i=0;i<500;i++)db.prepare('INSERT INTO intel_world_memory_objects(id,kind,display_label) VALUES(?,?,?)').run('r'+i,'evidence','Record '+i);
const vectors=new Map<string,Float32Array>();let marker=1,clock=1_000_000,pages=0;
const owner={db,
 records:(after:number,limit:number)=>{pages++;return db.prepare("SELECT rowid,id,kind,display_label label FROM intel_world_memory_objects WHERE rowid>? AND deleted_at IS NULL ORDER BY rowid LIMIT ?").all(after,limit) as {rowid:number;id:string;kind:string;label:string}[];},
 vectors:(ids:string[])=>new Map(ids.flatMap(id=>vectors.has(id)?[[id,vectors.get(id)!] as const]:[])),
 marker:()=>String(marker),now:()=>clock};
const tiles=new MemoryGraphTiles(owner as never);

await assert.rejects(tiles.ensure(),/Too few records have meaning vectors/);
const first=pages;assert.ok(first>0,'the first attempt reads the records');
const waiting=tiles.status();
assert.equal(waiting.state,'empty');assert.equal(waiting.needs,'vectors');assert.equal(waiting.vectorsFound,0);assert.equal(waiting.vectorsNeeded,8);

// Polling again with nothing changed reads nothing.
for(let i=0;i<5;i++){clock+=1000;await tiles.ensure();}
assert.equal(pages,first,'no record pages are read while nothing changed');
// A change within 30 seconds still waits; after 30 seconds a changed marker tries again.
marker++;clock+=3000;await tiles.ensure();assert.equal(pages,first,'a change inside the retry floor waits');
for(let i=0;i<40;i++){const v=new Float32Array(8);v[i%8]=1+i/40;v[(i+3)%8]=.5;vectors.set('r'+i*12,v);}
marker++;clock+=31_000;await tiles.ensure();
assert.ok(pages>first,'a later change tries the layout again');
const built=tiles.status();assert.equal(built.needs,undefined,'the status no longer says it waits once vectors exist');assert.equal(built.state,'ready');
assert.equal(built.positioned,40);
console.log('whole-Memory layout waits for meaning vectors without re-reading records each poll');
