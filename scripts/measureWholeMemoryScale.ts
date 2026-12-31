/** Whole Memory scale measurement (22 Nov 2026). Builds the real tile module over an isolated SYNTHETIC store on a
 * scratch file (never the operator's Memory) and reports build, refresh and per-view read costs.
 * Usage: node --import tsx scripts/measureWholeMemoryScale.ts <scratch-dir> <records> [relationsPerRecord=2] [dims=384]
 * Vectors are generated on demand from each id (deterministic), so the measurement holds no vector store in memory. */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {MemoryGraphTiles,MAX_LEVEL} from '../src/platform/memory/server/graph/memoryGraphTiles';

const [dir,countArg,relArg,dimArg]=process.argv.slice(2);
if(!dir||!countArg)throw Error('Usage: measureWholeMemoryScale.ts <scratch-dir> <records> [relationsPerRecord] [dims]');
const N=Number(countArg),REL=Number(relArg||2),DIMS=Number(dimArg||384),CLUSTERS=24;
fs.mkdirSync(dir,{recursive:true});
const file=path.join(dir,`whole-memory-${N}.sqlite`);
for(const suffix of ['','-wal','-shm'])fs.rmSync(file+suffix,{force:true});
const db=new Database(file);db.pragma('journal_mode=WAL');db.pragma('synchronous=NORMAL');
db.exec(`CREATE TABLE intel_world_memory_objects(id TEXT PRIMARY KEY,kind TEXT,display_label TEXT,deleted_at TEXT,quarantine_status TEXT,review_status TEXT NOT NULL DEFAULT 'unreviewed');
 CREATE TABLE intel_world_memory_relations(id TEXT PRIMARY KEY,source_object_id TEXT NOT NULL,target_object_id TEXT NOT NULL,relation_type TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'draft',deleted_at TEXT);
 CREATE INDEX idx_rel_source ON intel_world_memory_relations(source_object_id);CREATE INDEX idx_rel_target ON intel_world_memory_relations(target_object_id);`);
const kinds=['source','person','organization','event','place','topic'];
const hash=(text:string)=>{let h=2166136261;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;};
const rng=(seed:number)=>{let s=seed||1;return()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296-.5;};};
const centres=Array.from({length:CLUSTERS},(_,c)=>{const r=rng(c+7),v=new Float32Array(DIMS);for(let i=0;i<DIMS;i++)v[i]=r()*6;return v;});
const vectorOf=(id:string)=>{const h=hash(id),r=rng(h),c=centres[h%CLUSTERS],v=new Float32Array(DIMS);for(let i=0;i<DIMS;i++)v[i]=c[i]+r()*2.2;return v;};
const insertMany=(from:number,to:number)=>{
 const insert=db.prepare('INSERT INTO intel_world_memory_objects(id,kind,display_label) VALUES(?,?,?)');
 const relate=db.prepare('INSERT INTO intel_world_memory_relations(id,source_object_id,target_object_id,relation_type) VALUES(?,?,?,?)');
 db.transaction(()=>{for(let i=from;i<to;i++){const id='rec-'+i;insert.run(id,kinds[i%6],`Synthetic record ${i}`);
  const r=rng(i+99);for(let k=0;k<REL;k++){const j=Math.floor((r()+.5)*to);if(j!==i&&j<i)relate.run(`rel-${i}-${k}`,id,'rec-'+j,k===0&&i%40===0?'contributes_to':'linked_to');}}})();
};
const t0=performance.now();insertMany(0,N);const seedMs=performance.now()-t0;
let marker=1;
// --stalls: which yield point ends each stretch over 200 ms without yielding.
const stalls:Array<{ms:number;at:string}>=[];
if(process.argv.includes('--stalls')){const original=globalThis.setImmediate;let lastRun=performance.now();
 (globalThis as unknown as {setImmediate:unknown}).setImmediate=((fn:(...args:unknown[])=>void,...args:unknown[])=>{const now=performance.now();
  if(now-lastRun>200)stalls.push({ms:Math.round(now-lastRun),at:String(new Error().stack).split('\n').slice(2,6).map(line=>line.trim().replace(/^at /,'').replace(/\(.*\/(src|scripts)\//,'($1/')).join(' < ')});
  return original(()=>{lastRun=performance.now();fn(...args);});});}
// --trace: name every statement over 100 ms, so a stall is attributed rather than guessed.
const slow:Array<{ms:number;sql:string}>=[];
if(process.argv.includes('--trace')){const prepare=db.prepare.bind(db);(db as unknown as {prepare:typeof prepare}).prepare=((sql:string)=>{const statement=prepare(sql);
 for(const method of ['all','get','run'] as const){const original=(statement as unknown as Record<string,(...args:unknown[])=>unknown>)[method].bind(statement);
  (statement as unknown as Record<string,unknown>)[method]=(...args:unknown[])=>{const start=performance.now();const value=original(...args);const ms=performance.now()-start;if(ms>100)slow.push({ms:Math.round(ms),sql:sql.replace(/\s+/g,' ').slice(0,140)});return value;};}
 return statement;}) as typeof prepare;}
const tiles=new MemoryGraphTiles({db,marker:()=>String(marker),vectors:ids=>new Map(ids.map(id=>[id,vectorOf(id)] as const)),
 records:(after,limit)=>db.prepare("SELECT rowid,id,kind,display_label label FROM intel_world_memory_objects WHERE rowid>? AND deleted_at IS NULL ORDER BY rowid LIMIT ?").all(after,limit) as Array<{rowid:number;id:string;kind:string;label:string}>});
const heap=()=>Math.round(process.memoryUsage().rss/1048576);
const rssBefore=heap();let peak=rssBefore;const sampler=setInterval(()=>{peak=Math.max(peak,heap());},50);
// The longest stretch the event loop is blocked while building: what other requests would wait behind.
let lagMax=0,lagLast=performance.now(),lagOn=true;const lagTick=()=>{const now=performance.now();lagMax=Math.max(lagMax,now-lagLast);lagLast=now;if(lagOn)setTimeout(lagTick,1);};setTimeout(lagTick,1);
const b0=performance.now();await tiles.ensure();const buildMs=performance.now()-b0;lagOn=false;const buildBlockMs=Math.round(lagMax);
clearInterval(sampler);
const time=(fn:()=>unknown,runs=5)=>{const samples:number[]=[];let last:unknown;for(let k=0;k<runs;k++){const s=performance.now();last=fn();samples.push(performance.now()-s);}samples.sort((a,b)=>a-b);return {ms:Number(samples[Math.floor(runs/2)].toFixed(2)),coldMs:Number(samples[0].toFixed(2)),last};};
const reads:Record<string,unknown>={};
// Views the size the map requests at each zoom (a 1,500 px wide canvas, 46 px per cell, the request padded by 25% each
// side), centred where records are, plus the whole square at a coarse level.
const at=db.prepare('SELECT x,y FROM memory_graph_layout WHERE object_id=?').get('rec-'+Math.floor(N/3)) as {x:number;y:number};
for(const level of [0,3,6,MAX_LEVEL]){const half=Math.min(1,(2*1500/((1<<level)*46))*.75);
 const r=time(()=>tiles.tile({level,x0:at.x-half,y0:at.y-half,x1:at.x+half,y1:at.y+half}));const value=r.last as {cells:{count:number}[];links:unknown[];linksAvailable:boolean;truncated:boolean};
 reads[`cells, level ${level} view`]={medianMs:r.ms,coldMs:r.coldMs,cells:value.cells.length,records:value.cells.reduce((s,c)=>s+c.count,0),links:value.links.length,linksAvailable:value.linksAvailable,truncated:value.truncated};}
{const r=time(()=>tiles.tile({level:MAX_LEVEL,x0:-1,y0:-1,x1:1,y1:1}));const value=r.last as {cells:unknown[];links:unknown[];truncated:boolean};reads['cells, deepest level, whole square (worst case)']={medianMs:r.ms,cells:value.cells.length,links:value.links.length,truncated:value.truncated};}
// Records views: the box the map would ask for once 2,500 or fewer records are in it.
for(const half of [.03,.012]){const r=time(()=>tiles.tile({mode:'records',level:MAX_LEVEL,x0:at.x-half,y0:at.y-half,x1:at.x+half,y1:at.y+half}));const value=r.last as {records:unknown[];links:unknown[];truncated:boolean};
 reads[`records, ${(half*2).toFixed(3)} wide view`]={medianMs:r.ms,coldMs:r.coldMs,records:value.records.length,links:value.links.length,truncated:value.truncated};}
// Refresh: 1% new records arrive; existing places stay, the new ones are placed and cells/links recomputed.
insertMany(N,Math.round(N*1.01));marker++;lagMax=0;lagLast=performance.now();lagOn=true;setTimeout(lagTick,1);const r0=performance.now();await tiles.ensure();const refreshMs=performance.now()-r0;lagOn=false;const refreshBlockMs=Math.round(lagMax);
const status=tiles.status();db.pragma('wal_checkpoint(TRUNCATE)');
const sizeMb=Number((fs.statSync(file).size/1048576).toFixed(1));
const layoutMb=Number(((db.prepare("SELECT SUM(pgsize) n FROM dbstat WHERE name LIKE 'memory_graph_%' OR name LIKE 'sqlite_autoindex_memory_graph%' OR name LIKE 'idx_memory_graph%'").get() as {n:number}|undefined)?.n||0)/1048576).toFixed(1);
console.log(JSON.stringify({synthetic:true,records:N,relationsPerRecord:REL,dims:DIMS,seedMs:Math.round(seedMs),buildMs:Math.round(buildMs),longestBlockDuringBuildMs:buildBlockMs,refreshAfter1PercentMs:Math.round(refreshMs),longestBlockDuringRefreshMs:refreshBlockMs,
 positioned:status.positioned,links:status.links,...(slow.length?{slowStatements:slow.slice(0,20)}:{}),...(stalls.length?{stalls:stalls.slice(0,12)}:{}),rssBeforeMb:rssBefore,peakRssDuringBuildMb:peak,databaseMb:sizeMb,layoutTablesMb:Number(layoutMb),reads},null,1));
db.close();
for(const suffix of ['','-wal','-shm'])fs.rmSync(file+suffix,{force:true});
