import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {MAX_LEVEL,MemoryGraphTiles,principalAxes} from '../src/platform/memory/server/graph/memoryGraphTiles';

// SYNTHETIC records: three clusters of meaning vectors (16 dimensions), plus records without a vector.
const db=new Database(':memory:');
db.exec("CREATE TABLE intel_world_memory_objects(id TEXT PRIMARY KEY,kind TEXT,display_label TEXT,deleted_at TEXT,quarantine_status TEXT,review_status TEXT NOT NULL DEFAULT 'unreviewed')");
db.exec("CREATE TABLE intel_world_memory_relations(id TEXT PRIMARY KEY,source_object_id TEXT NOT NULL,target_object_id TEXT NOT NULL,relation_type TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'draft',deleted_at TEXT,metadata_json TEXT NOT NULL DEFAULT '{}')");
const vectors=new Map<string,Float32Array>();let marker=1,clock=1_000_000;
const centres=[[5,0,0],[0,5,0],[0,0,5]];
const rand=(seed:number)=>{let s=seed;return()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296-.5;};};
const r=rand(7);
const add=(id:string,cluster:number|null,kind='evidence')=>{
 db.prepare('INSERT INTO intel_world_memory_objects(id,kind,display_label) VALUES(?,?,?)').run(id,kind,'Record '+id);
 if(cluster!==null){const v=new Float32Array(16);centres[cluster].forEach((c,k)=>{v[k]=c;});for(let i=0;i<16;i++)v[i]+=r()*.6;vectors.set(id,v);}
};
for(let i=0;i<900;i++)add('r'+i,i%3,i%10===0?'entity':'evidence');
add('loose',null);
// SYNTHETIC relationships: within cluster 0 (r9-r3, r3-r6), across clusters (r9-r1, r9-r2 as a reported cause), one withdrawn.
const relate=(id:string,a:string,b:string,type='linked_to',deleted:string|null=null)=>db.prepare('INSERT INTO intel_world_memory_relations(id,source_object_id,target_object_id,relation_type,deleted_at) VALUES(?,?,?,?,?)').run(id,a,b,type,deleted);
relate('l1','r9','r3');relate('l2','r3','r6');db.prepare("UPDATE intel_world_memory_relations SET metadata_json='{\"basis\":\"source_supported_model_event\"}' WHERE id='l2'").run();relate('l3','r9','r1');relate('l4','r9','r2','contributes_to');relate('l5','r1','r4','linked_to','2026-11-01');
const owner={db,
 records:(after:number,limit:number)=>db.prepare("SELECT rowid,id,kind,display_label label FROM intel_world_memory_objects WHERE rowid>? AND deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear' AND review_status!='rejected' ORDER BY rowid LIMIT ?").all(after,limit) as Array<{rowid:number;id:string;kind:string;label:string}>,
 vectors:(ids:string[])=>new Map(ids.flatMap(id=>vectors.has(id)?[[id,vectors.get(id)!] as const]:[])),
 marker:()=>String(marker),now:()=>clock};

// Principal axes recover the spread of the three clusters.
const {basis}=principalAxes([...vectors.values()].slice(0,300));
assert.equal(basis.length,3);for(const b of basis)assert.ok(Math.abs(Math.hypot(...b)-1)<1e-6,'unit axes');

const tiles=new MemoryGraphTiles(owner);
assert.equal(tiles.status().state,'empty');
await tiles.ensure();
let status=tiles.status();
assert.equal(status.state,'ready');assert.equal(status.positioned,900);assert.equal(status.unpositioned,1,'a record without a vector is counted, not placed');
const pos=(id:string)=>db.prepare('SELECT x,y,z FROM memory_graph_layout WHERE object_id=?').get(id) as {x:number;y:number;z:number};
for(const row of db.prepare('SELECT x,y,z FROM memory_graph_layout').all() as Array<{x:number;y:number;z:number}>)assert.ok(Math.abs(row.x)<=1&&Math.abs(row.y)<=1&&Math.abs(row.z)<=.25);
// Same cluster lands together; different clusters apart.
const dist=(a:string,b:string)=>{const p=pos(a),q=pos(b);return Math.hypot(p.x-q.x,p.y-q.y);};
assert.ok(dist('r0','r3')<dist('r0','r1')/2,'similar meaning sits closer than different meaning');

// Every level's cells account for every placed record.
for(let level=0;level<=MAX_LEVEL;level++)assert.equal(Number((db.prepare('SELECT SUM(count) n FROM memory_graph_cells WHERE level=?').get(level) as {n:number}).n),900);
const whole=tiles.tile({level:2,x0:-1,y0:-1,x1:1,y1:1});
assert.equal(whole.kind,'cells');if(whole.kind!=='cells')throw 0;
assert.equal(whole.cells.reduce((s,c)=>s+c.count,0),900);assert.ok(whole.cells.every(c=>c.top.id&&c.top.label.startsWith('Record')));
assert.equal(whole.cells.reduce((s,c)=>s+(c.kinds.entity||0),0),90,'counts by kind are kept');

// A small box returns the records themselves, re-checked as live.
const p0=pos('r0'),near=tiles.tile({mode:'records',level:MAX_LEVEL,x0:p0.x-.02,y0:p0.y-.02,x1:p0.x+.02,y1:p0.y+.02});
assert.equal(near.kind,'records');if(near.kind!=='records')throw 0;assert.ok(near.records.some(r=>r.id==='r0'));
db.prepare("UPDATE intel_world_memory_objects SET deleted_at='now' WHERE id='r0'").run();
const after=tiles.tile({mode:'records',level:MAX_LEVEL,x0:p0.x-.02,y0:p0.y-.02,x1:p0.x+.02,y1:p0.y+.02});
assert.ok(after.kind==='records'&&!after.records.some(r=>r.id==='r0'),'a withdrawn record is not served from the layout');

// New records: refresh places them under the same basis and never moves those already placed.
const before=pos('r5');marker++;add('new1',0);clock+=3000; // status reuses the marker for two seconds
assert.equal(tiles.status().state,'stale');
// A refresh waits until two minutes after the last build; then it runs.
await tiles.ensure();assert.equal(tiles.status().state,'stale','a refresh within two minutes of the last build waits');
clock+=MemoryGraphTiles.REFRESH_INTERVAL_MS;
await tiles.ensure();status=tiles.status();
assert.equal(status.state,'ready');assert.deepEqual(pos('r5'),before,'a refresh keeps existing positions');
assert.ok(pos('new1'),'the new record is placed');assert.equal(db.prepare("SELECT 1 FROM memory_graph_layout WHERE object_id='r0'").get(),undefined,'withdrawn records leave the layout on refresh');
assert.equal(status.positioned,900);
assert.throws(()=>tiles.tile({level:1,x0:NaN,y0:0,x1:1,y1:1}),/finite box/);

// Links: recorded relationships only. Four live ones between placed records; the withdrawn one is not counted.
const linked=tiles.status();assert.equal(linked.links,4,'live relationships with both ends placed');
const coarse=tiles.tile({level:3,x0:-1,y0:-1,x1:1,y1:1});if(coarse.kind!=='cells')throw 0;
assert.equal(coarse.linksAvailable,true);
const n3=1<<3,keyOf=(id:string)=>{const p=pos(id);const c=(v:number)=>Math.min(n3-1,Math.max(0,Math.floor((v+1)/2*n3)));return c(p.x)*n3+c(p.y);};
const pairKey=(a:number,b:number)=>a<b?a+':'+b:b+':'+a;
const across=coarse.links.find(link=>pairKey(link.a,link.b)===pairKey(keyOf('r9'),keyOf('r2')));
assert.ok(across&&across.causal===1,'a reported cause is counted as causal between its two cells');
assert.ok(coarse.links.every(link=>link.a!==link.b),'links inside one cell are not drawn');
const p5=pos('r1'),p6=pos('r4');
const both=tiles.tile({mode:'records',level:MAX_LEVEL,x0:Math.min(p5.x,p6.x)-.01,y0:Math.min(p5.y,p6.y)-.01,x1:Math.max(p5.x,p6.x)+.01,y1:Math.max(p5.y,p6.y)+.01});
if(both.kind!=='records')throw 0;assert.ok(!both.links.some(link=>link.source==='r1'&&link.target==='r4'),'a withdrawn relationship is never drawn');
const pa=pos('r3'),pb=pos('r6');
const pair=tiles.tile({mode:'records',level:MAX_LEVEL,x0:Math.min(pa.x,pb.x)-.01,y0:Math.min(pa.y,pb.y)-.01,x1:Math.max(pa.x,pb.x)+.01,y1:Math.max(pa.y,pb.y)+.01});
if(pair.kind!=='records')throw 0;assert.ok(pair.links.some(link=>link.source==='r3'&&link.target==='r6'&&link.type==='linked_to'),'links among the records in a tile are served');
assert.equal(pair.links.find(link=>link.source==='r3'&&link.target==='r6')!.model,1,'a model-extracted, unconfirmed link is marked so it can be drawn apart');
db.prepare("UPDATE intel_world_memory_relations SET status='verified' WHERE id='l2'").run();
const confirmed=tiles.tile({mode:'records',level:MAX_LEVEL,x0:Math.min(pa.x,pb.x)-.01,y0:Math.min(pa.y,pb.y)-.01,x1:Math.max(pa.x,pb.x)+.01,y1:Math.max(pa.y,pb.y)+.01});
if(confirmed.kind!=='records')throw 0;assert.equal(confirmed.links.find(link=>link.source==='r3'&&link.target==='r6')!.model,undefined,'once confirmed it draws like any recorded link');
console.log('Whole-Memory graph tiles place, aggregate and stream records and their recorded links.');
