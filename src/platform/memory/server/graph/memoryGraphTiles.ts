import crypto from 'node:crypto';
import type Database from 'better-sqlite3';

/** Whole-Memory graph streaming (node roadmap §3 item 4, 22 Nov 2026). Every record gets a stable position from its
 * meaning vector, projected onto the three main directions of a fixed sample (PCA), so a position never depends on
 * which other records are loaded. Positions are aggregated into a pyramid of grid cells, one grid per zoom level, and
 * the map asks only for the cells or records inside its view: the work per view is bounded however large Memory is.
 * The layout is a rebuildable projection: it holds positions and counts, never record content, and every record a
 * tile returns is re-checked against current liveness. No model call; local CPU only. */
export const GRAPH_TILE_CONTRACT='gods-eye.memory-graph-tiles/v1';
export const MAX_LEVEL=9; // 512 x 512 cells over the world square [-1,1]²
const SAMPLE=4000,BATCH=200,MAX_CELLS=4096,MAX_RECORDS=5000;
/** Links (22 Nov): recorded relationships only, never meaning distance. Cell links are counted per level at build time;
 * a level whose distinct cell pairs exceed the cap is marked and serves no cell links rather than a biased subset. */
const MAX_CELL_PAIRS=250_000,MAX_TILE_LINKS=3000,MAX_RECORD_LINKS=8000;

export interface GraphTileOwner{
 db:Database.Database;
 /** Live records in rowid order after a cursor (deleted, quarantined and rejected records excluded). */
 records(afterRowid:number,limit:number):Array<{rowid:number;id:string;kind:string;label:string}>;
 /** Meaning vectors for up to 200 records (missing ones are simply absent). */
 vectors(ids:string[]):Map<string,Float32Array>;
 /** Changes whenever retained records or their vectors change; cheap. */
 marker():string;
 now?:()=>number;
}
export interface TileStatus{contract:typeof GRAPH_TILE_CONTRACT;state:'empty'|'building'|'ready'|'stale';layoutRevision:string|null;
 positioned:number;unpositioned:number;levels:number;builtAt:string|null;progress?:number;
 /** Live recorded relationships with both ends placed. */ links:number;
 /** How positions are made, for display. */ basis:string;
 /** Set when too few records have meaning vectors: the view waits for indexing instead of reporting a failure. */
 needs?:'vectors';vectorsFound?:number;vectorsNeeded?:number}
export type TileCell={cx:number;cy:number;x:number;y:number;z:number;count:number;kinds:Record<string,number>;top:{id:string;label:string;kind:string}};
export type TileRecord={id:string;label:string;kind:string;x:number;y:number;z:number};
/** Between two cells at the tile's level (keys are cx*2^level+cy); count is how many recorded relationships join them. */
export type TileCellLink={a:number;b:number;count:number;causal:number};
/** Between two records both in the tile; type is the recorded relation type. */
/** `model`: extracted by a model and not yet confirmed, so a view can draw it apart from identifier and membership links. */
export type TileRecordLink={source:string;target:string;type:string;model?:1};

const CELLS_COLUMNS='level INTEGER NOT NULL,cx INTEGER NOT NULL,cy INTEGER NOT NULL,x REAL NOT NULL,y REAL NOT NULL,z REAL NOT NULL,count INTEGER NOT NULL,kinds_json TEXT NOT NULL,top_id TEXT NOT NULL,top_label TEXT NOT NULL,top_kind TEXT NOT NULL,PRIMARY KEY(level,cx,cy)';
const LINKS_COLUMNS='level INTEGER NOT NULL,a INTEGER NOT NULL,b INTEGER NOT NULL,count INTEGER NOT NULL,causal INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(level,a,b)';
const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
/** The fewest sampled meaning vectors that give a usable layout basis. */
const MIN_SAMPLE=8;
const cellOf=(v:number,level:number)=>{const n=1<<level;return Math.min(n-1,Math.max(0,Math.floor((v+1)/2*n)));};

/** The top three principal directions of a sample, by power iteration with deflation (deterministic start). */
export function principalAxes(sample:Float32Array[],axes=3){
 const steps=principalAxisSteps(sample,axes);let next=steps.next();while(!next.done)next=steps.next();return next.value;
}
/** The same work in steps (one power iteration each), so a large build can yield between them. */
export async function principalAxesInSteps(sample:Float32Array[],pause:()=>Promise<void>,axes=3){
 const steps=principalAxisSteps(sample,axes);let next=steps.next();while(!next.done){await pause();next=steps.next();}return next.value;
}
function* principalAxisSteps(sample:Float32Array[],axes:number):Generator<void,{mean:Float64Array;basis:Float64Array[]}>{
 const d=sample[0].length,mean=new Float64Array(d);
 for(const v of sample)for(let i=0;i<d;i++)mean[i]+=v[i]/sample.length;
 const centred=sample.map(v=>{const c=new Float64Array(d);for(let i=0;i<d;i++)c[i]=v[i]-mean[i];return c;});
 const basis:Float64Array[]=[];
 for(let k=0;k<axes;k++){
  let w=new Float64Array(d);for(let i=0;i<d;i++)w[i]=Math.sin((i+1)*(k+1)*12.9898)%1||.5;
  for(let iter=0;iter<60;iter++){
   const next=new Float64Array(d);
   for(const c of centred){let dot=0;for(let i=0;i<d;i++)dot+=c[i]*w[i];for(let i=0;i<d;i++)next[i]+=dot*c[i];}
   for(const b of basis){let dot=0;for(let i=0;i<d;i++)dot+=next[i]*b[i];for(let i=0;i<d;i++)next[i]-=dot*b[i];}
   let norm=0;for(let i=0;i<d;i++)norm+=next[i]*next[i];norm=Math.sqrt(norm)||1;
   for(let i=0;i<d;i++)next[i]/=norm;w=next;
   yield;
  }
  basis.push(w);
 }
 return {mean,basis};
}

export class MemoryGraphTiles{
 private building:Promise<void>|null=null;private progress=0;private hasRelations=false;private markerCache:{at:number;value:string}|null=null;
 /** Why the last build stopped, shown until a later build succeeds. */
 lastError='';
 /** Too few meaning vectors at this marker: no new build is tried until records or vectors change, so a polling
  * view does not re-read the whole table each second (it did, 7 Dec: the sample pass reads every page when no
  * record has a vector). */
 private waiting:{marker:string;found:number;at:number}|null=null;
 static readonly VECTOR_RETRY_MS=30_000;
 constructor(private owner:GraphTileOwner){
  owner.db.exec(`CREATE TABLE IF NOT EXISTS memory_graph_layout(object_id TEXT PRIMARY KEY,x REAL NOT NULL,y REAL NOT NULL,z REAL NOT NULL,kind TEXT NOT NULL,label TEXT NOT NULL,revision TEXT NOT NULL) WITHOUT ROWID;
   CREATE INDEX IF NOT EXISTS idx_memory_graph_layout_xy ON memory_graph_layout(x,y);
   CREATE TABLE IF NOT EXISTS memory_graph_cells(${CELLS_COLUMNS}) WITHOUT ROWID;
   CREATE TABLE IF NOT EXISTS memory_graph_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS memory_graph_cell_links(${LINKS_COLUMNS}) WITHOUT ROWID;`);
  this.hasRelations=Boolean(owner.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_world_memory_relations'").get());
 }
 private meta(key:string){return (this.owner.db.prepare('SELECT value FROM memory_graph_meta WHERE key=?').get(key) as {value:string}|undefined)?.value??null;}
 private setMeta(key:string,value:string){this.owner.db.prepare('INSERT INTO memory_graph_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);}

 status():TileStatus{
  // Counts are stored by the last build: counting a million-row table on every status poll blocked for ~0.1 s each.
  const revision=this.meta('revision'),positioned=Number(this.meta('positioned')??(this.owner.db.prepare('SELECT COUNT(*) n FROM memory_graph_layout').get() as {n:number}).n);
  // The marker is reused for two seconds: a view polls status every second while a layout builds.
  const now=(this.owner.now||Date.now)();if(!this.markerCache||now-this.markerCache.at>2000)this.markerCache={at:now,value:this.owner.marker()};
  const unpositioned=Number(this.meta('unpositioned')||0),stale=revision!==null&&this.meta('marker')!==this.markerCache.value;
  return {contract:GRAPH_TILE_CONTRACT,state:this.building?'building':revision===null?'empty':stale?'stale':'ready',layoutRevision:revision,positioned,unpositioned,levels:MAX_LEVEL+1,
   links:Number(this.meta('links')||0),
   builtAt:this.meta('builtAt'),...(this.building?{progress:this.progress}:{}),basis:'Meaning vectors projected onto their three main directions; near means similar in meaning, not linked.',
   ...(!this.building&&revision===null&&this.waiting?{needs:'vectors' as const,vectorsFound:this.waiting.found,vectorsNeeded:MIN_SAMPLE}:{})};
 }

 /** Builds or refreshes the layout once; concurrent callers share the same run. Yields between batches. */
 /** At most one refresh every two minutes: while meaning search indexes a backlog, every new vector changes the
  * marker, and back-to-back refreshes of the whole layout would run continuously (seen on the operator profile,
  * 22 Nov). A first build, or `force`, never waits. */
 static readonly REFRESH_INTERVAL_MS=120_000;
 ensure(signal?:AbortSignal,force=false){
  if(this.building)return this.building;
  const status=this.status();
  if(status.state==='ready')return Promise.resolve();
  const built=status.builtAt?Date.parse(status.builtAt):NaN,now=(this.owner.now||Date.now)();
  if(!force&&status.state==='stale'&&Number.isFinite(built)&&now-built<MemoryGraphTiles.REFRESH_INTERVAL_MS)return Promise.resolve();
  if(!force&&status.state==='empty'&&this.waiting&&(this.waiting.marker===this.markerCache?.value||now-this.waiting.at<MemoryGraphTiles.VECTOR_RETRY_MS))return Promise.resolve();
  this.building=this.build(signal).then(()=>{this.lastError='';},error=>{this.lastError=error instanceof Error?error.message:'The layout could not be built.';throw error;}).finally(()=>{this.building=null;this.progress=0;});
  return this.building;
 }

 private async build(signal?:AbortSignal){
  const {db}=this.owner,yieldNow=()=>new Promise<void>(resolve=>setImmediate(resolve));
  const marker=this.owner.marker();
  // How many records there are, for the sampling stride and progress only: the highest rowid, read from the index end.
  // An exact COUNT with a filter scanned every record (0.3–0.5 s at 1M) while other requests waited.
  const estimate=()=>Number((db.prepare('SELECT MAX(rowid) n FROM intel_world_memory_objects').get() as {n:number|null}).n||0);
  // Basis: kept while it exists, so refreshing for new records never moves the records already placed.
  // Version 2 (22 Nov): outliers are compressed smoothly instead of clamped, which had piled them up at the edge.
  let basisJson=this.meta('basis');
  if(basisJson&&JSON.parse(basisJson).version!==2){basisJson=null;db.prepare('DELETE FROM memory_graph_layout').run();}
  if(!basisJson){
   const total=estimate();
   // Every k-th live record, read in pages of at most 5,000 rows (a 50,000-row read blocked for 0.6 s at 1M records).
   const every=Math.max(1,Math.floor(total/SAMPLE)),sample:Float32Array[]=[];let seen=0;
   for(let cursor=0;sample.length<SAMPLE;){
    const rows=this.owner.records(cursor,Math.min(5000,BATCH*every));if(!rows.length)break;cursor=rows.at(-1)!.rowid;
    const picked=rows.filter(()=>seen++%every===0).map(row=>row.id);
    for(const vector of this.owner.vectors(picked).values())sample.push(vector);
    signal?.throwIfAborted();await yieldNow();
   }
   if(sample.length<MIN_SAMPLE){this.waiting={marker,found:sample.length,at:(this.owner.now||Date.now)()};throw fail('Too few records have meaning vectors to lay out Memory yet. Turn on meaning search and let it index first.',409);}
   this.waiting=null;
   const {mean,basis}=await principalAxesInSteps(sample,yieldNow);
   // Scale each axis by a robust spread (2nd to 98th percentile of the sample) so the world square is used.
   const project=(v:Float32Array)=>basis.map(b=>{let s=0;for(let i=0;i<v.length;i++)s+=(v[i]-mean[i])*b[i];return s;});
   const coords=sample.map(project),spread=[0,1,2].map(axis=>{const sorted=coords.map(c=>c[axis]).sort((a,b)=>a-b);
    return {centre:sorted[Math.floor(sorted.length*.5)],half:Math.max(1e-9,(sorted[Math.floor(sorted.length*.98)]-sorted[Math.floor(sorted.length*.02)])/2)};});
   basisJson=JSON.stringify({version:2,mean:[...mean],basis:basis.map(b=>[...b]),spread});
   this.setMeta('basis',basisJson);
  }
  const {mean,basis,spread}=JSON.parse(basisJson) as {mean:number[];basis:number[][];spread:Array<{centre:number;half:number}>};
  const revision=crypto.createHash('sha256').update(basisJson).digest('hex').slice(0,16);
  // Median-centred, scaled by the middle 96% of the sample, then compressed with tanh: the bulk spreads evenly and
  // far outliers approach the edge without piling up on it.
  const place=(v:Float32Array)=>basis.map((b,axis)=>{let s=0;for(let i=0;i<v.length;i++)s+=(v[i]-mean[i])*b[i];const {centre,half}=spread[axis];
   const t=Math.tanh((s-centre)/half*1.1);return axis===2?t*.25:t*.95;});
  // Positions: every live record not yet placed under this basis; records gone since are removed.
  const live=new Set<string>();let unpositioned=0;
  const upsert=db.prepare('INSERT INTO memory_graph_layout(object_id,x,y,z,kind,label,revision) VALUES(?,?,?,?,?,?,?) ON CONFLICT(object_id) DO UPDATE SET kind=excluded.kind,label=excluded.label,x=CASE WHEN revision=excluded.revision THEN x ELSE excluded.x END,y=CASE WHEN revision=excluded.revision THEN y ELSE excluded.y END,z=CASE WHEN revision=excluded.revision THEN z ELSE excluded.z END,revision=excluded.revision');
  const placedAlready=db.prepare('SELECT 1 FROM memory_graph_layout WHERE object_id=? AND revision=?');
  const total=Math.max(1,estimate());
  for(let cursor=0;;){
   const rows=this.owner.records(cursor,BATCH);if(!rows.length)break;cursor=rows.at(-1)!.rowid;
   for(const row of rows)live.add(row.id);
   const missing=rows.filter(row=>!placedAlready.get(row.id,revision));
   const vectors=missing.length?this.owner.vectors(missing.map(row=>row.id)):new Map();
   db.transaction(()=>{for(const row of missing){const v=vectors.get(row.id);if(!v){unpositioned++;continue;}const [x,y,z]=place(v);upsert.run(row.id,x,y,z,row.kind,row.label.slice(0,200),revision);}
    for(const row of rows.filter(row=>!missing.includes(row)))db.prepare('UPDATE memory_graph_layout SET kind=?,label=? WHERE object_id=?').run(row.kind,row.label.slice(0,200),row.id);})();
   this.progress=Math.min(.95,live.size/total*.9);
   signal?.throwIfAborted();await yieldNow();
  }
  // The passes below read in pages and yield between them, so a large Memory never blocks other requests for long
  // (an open iterator would also keep the connection busy for every other statement).
  const PAGE=5000;
  const remove=db.prepare('DELETE FROM memory_graph_layout WHERE object_id=?'),idPage=db.prepare('SELECT object_id FROM memory_graph_layout WHERE object_id>? ORDER BY object_id LIMIT ?');
  for(let after='';;){const page=idPage.all(after,PAGE) as Array<{object_id:string}>;if(!page.length)break;after=page.at(-1)!.object_id;
   db.transaction(()=>{for(const row of page)if(!live.has(row.object_id))remove.run(row.object_id);})();signal?.throwIfAborted();await yieldNow();}
  // Cells for every level in one pass over the positions. Each cell keeps sums, counts by kind and, as its
  // exemplar, the record nearest the cell's geometric centre (no per-cell lists, so memory stays bounded).
  type Cell={cx:number;cy:number;sx:number;sy:number;sz:number;count:number;kinds:Record<string,number>;best:{d:number;id:string;label:string;kind:string}};
  let placed=0;
  const levels:Array<Map<number,Cell>>=Array.from({length:MAX_LEVEL+1},()=>new Map());
  const layoutPage=db.prepare('SELECT object_id id,x,y,z,kind,label FROM memory_graph_layout WHERE object_id>? ORDER BY object_id LIMIT ?');
  for(let after='';;){const page=layoutPage.all(after,PAGE) as Array<{id:string;x:number;y:number;z:number;kind:string;label:string}>;if(!page.length)break;after=page.at(-1)!.id;
  for(const row of page){placed++;
   for(let level=0;level<=MAX_LEVEL;level++){
    const n=1<<level,cx=cellOf(row.x,level),cy=cellOf(row.y,level),key=cx*n+cy,map=levels[level];
    const centreX=(cx+.5)/n*2-1,centreY=(cy+.5)/n*2-1,d=(row.x-centreX)**2+(row.y-centreY)**2;
    let cell=map.get(key);
    if(!cell){cell={cx,cy,sx:0,sy:0,sz:0,count:0,kinds:{},best:{d,id:row.id,label:row.label,kind:row.kind}};map.set(key,cell);}
    cell.sx+=row.x;cell.sy+=row.y;cell.sz+=row.z;cell.count++;cell.kinds[row.kind]=(cell.kinds[row.kind]||0)+1;
    if(d<cell.best.d)cell.best={d,id:row.id,label:row.label,kind:row.kind};
   }
  }
  signal?.throwIfAborted();await yieldNow();}
  // Cells and links are written into staging tables in pages and swapped in at the end, so a view never reads a
  // half-written pyramid.
  db.exec(`DROP TABLE IF EXISTS memory_graph_cells_next;CREATE TABLE memory_graph_cells_next(${CELLS_COLUMNS}) WITHOUT ROWID;
   DROP TABLE IF EXISTS memory_graph_cell_links_next;CREATE TABLE memory_graph_cell_links_next(${LINKS_COLUMNS}) WITHOUT ROWID;`);
  {const insert=db.prepare('INSERT INTO memory_graph_cells_next(level,cx,cy,x,y,z,count,kinds_json,top_id,top_label,top_kind) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
   // Written straight from each level's map in pages; each level's map is released once written.
   for(let level=0;level<=MAX_LEVEL;level++){let batch:Cell[]=[];
    const flush=async()=>{const rows=batch;batch=[];db.transaction(()=>{for(const cell of rows)insert.run(level,cell.cx,cell.cy,cell.sx/cell.count,cell.sy/cell.count,cell.sz/cell.count,cell.count,JSON.stringify(cell.kinds),cell.best.id,cell.best.label,cell.best.kind);})();await yieldNow();};
    for(const cell of levels[level].values()){batch.push(cell);if(batch.length>=PAGE)await flush();}
    if(batch.length)await flush();levels[level]=new Map();}}
  // Cell links: one pass over live relationships whose two records are placed. Self-links within a cell are not drawn.
  // Numeric pair keys (a·n²+b) and plain counters: string keys with an object per pair made millions of small
  // allocations at 1M records, and their garbage collection stalled the server for over a second.
  let links=0;const pairs:Array<{count:Map<number,number>;causal:Map<number,number>}|null>=Array.from({length:MAX_LEVEL+1},()=>({count:new Map(),causal:new Map()}));
  if(this.hasRelations){
   // NOT INDEXED: a rowid range read in order (the planner otherwise picks the deleted_at index and sorts every link).
   const relationPage=db.prepare(`SELECT r.rowid rid,ls.x sx,ls.y sy,lt.x tx,lt.y ty,r.relation_type type FROM intel_world_memory_relations r NOT INDEXED
     JOIN memory_graph_layout ls ON ls.object_id=r.source_object_id JOIN memory_graph_layout lt ON lt.object_id=r.target_object_id
     WHERE r.rowid>? AND r.deleted_at IS NULL AND r.source_object_id!=r.target_object_id ORDER BY r.rowid LIMIT ?`);
   for(let after=0;;){const page=relationPage.all(after,PAGE) as Array<{rid:number;sx:number;sy:number;tx:number;ty:number;type:string}>;if(!page.length)break;after=page.at(-1)!.rid;
   for(const row of page){
    links++;const causal=row.type==='contributes_to'||row.type==='causes'?1:0;
    for(let level=0;level<=MAX_LEVEL;level++){
     const map=pairs[level];if(!map)continue;
     const n=1<<level,a=cellOf(row.sx,level)*n+cellOf(row.sy,level),b=cellOf(row.tx,level)*n+cellOf(row.ty,level);if(a===b)continue;
     const key=a<b?a*n*n+b:b*n*n+a,count=map.count.get(key);
     if(count!==undefined){map.count.set(key,count+1);if(causal)map.causal.set(key,(map.causal.get(key)||0)+1);}
     else if(map.count.size<MAX_CELL_PAIRS){map.count.set(key,1);if(causal)map.causal.set(key,1);}else pairs[level]=null;
    }
   }
   signal?.throwIfAborted();await yieldNow();}
  }
  {const insert=db.prepare('INSERT INTO memory_graph_cell_links_next(level,a,b,count,causal) VALUES(?,?,?,?,?)');
   for(let level=0;level<=MAX_LEVEL;level++){const map=pairs[level];if(!map)continue;const n2=(1<<level)*(1<<level);let batch:number[]=[];
    const flush=async()=>{const keys=batch;batch=[];db.transaction(()=>{for(const key of keys)insert.run(level,Math.floor(key/n2),key%n2,map.count.get(key)!,map.causal.get(key)||0);})();await yieldNow();};
    for(const key of map.count.keys()){batch.push(key);if(batch.length>=PAGE)await flush();}
    if(batch.length)await flush();map.count.clear();map.causal.clear();}}
  // Swap: the finished pyramid and links replace the old ones in one transaction.
  db.exec('DROP TABLE IF EXISTS memory_graph_cells_retired;DROP TABLE IF EXISTS memory_graph_cell_links_retired;');
  db.transaction(()=>{db.exec(`ALTER TABLE memory_graph_cells RENAME TO memory_graph_cells_retired;ALTER TABLE memory_graph_cells_next RENAME TO memory_graph_cells;
   ALTER TABLE memory_graph_cell_links RENAME TO memory_graph_cell_links_retired;ALTER TABLE memory_graph_cell_links_next RENAME TO memory_graph_cell_links;`);})();
  // The old pyramid is emptied in pages before it is dropped: dropping a large table at once blocked for 0.9 s.
  for(const [table,key] of [['memory_graph_cells_retired','level,cx,cy'],['memory_graph_cell_links_retired','level,a,b']] as const){
   const page=db.prepare(`DELETE FROM ${table} WHERE (${key}) IN (SELECT ${key} FROM ${table} LIMIT ${PAGE})`);
   while(page.run().changes>0)await yieldNow();
   db.exec(`DROP TABLE ${table}`);
  }
  this.setMeta('linkLevels',JSON.stringify(pairs.map(map=>map!==null)));this.setMeta('links',String(links));this.setMeta('positioned',String(placed));
  this.setMeta('revision',revision);this.setMeta('marker',marker);this.markerCache=null;this.setMeta('unpositioned',String(unpositioned));this.setMeta('builtAt',new Date((this.owner.now||Date.now)()).toISOString());
 }

 /** Cells at a level inside a box, or (mode records) the records themselves, each re-checked as live now. The map
  * asks for records once the cells in its view hold few enough to draw; more than 5,000 are refused as truncated. */
 tile(input:{mode?:'cells'|'records';level:number;x0:number;y0:number;x1:number;y1:number}):{kind:'cells';level:number;cells:TileCell[];links:TileCellLink[];linksAvailable:boolean;truncated:boolean;revision:string|null}|{kind:'records';records:TileRecord[];links:TileRecordLink[];linksTruncated:boolean;truncated:boolean;revision:string|null}{
  const level=Math.max(0,Math.min(MAX_LEVEL,Math.floor(Number(input.level)||0)));
  const [x0,x1]=[Number(input.x0),Number(input.x1)].sort((a,b)=>a-b),[y0,y1]=[Number(input.y0),Number(input.y1)].sort((a,b)=>a-b);
  if(![x0,x1,y0,y1].every(Number.isFinite))throw fail('A tile needs a finite box.');
  const revision=this.meta('revision');
  const {db}=this.owner;
  if(input.mode==='records'){
   if(revision===null)return {kind:'records',records:[],links:[],linksTruncated:false,truncated:false,revision};
   const rows=db.prepare(`SELECT l.object_id id,l.label,l.kind,l.x,l.y,l.z FROM memory_graph_layout l JOIN intel_world_memory_objects o ON o.id=l.object_id
    WHERE l.x BETWEEN ? AND ? AND l.y BETWEEN ? AND ? AND +o.deleted_at IS NULL AND COALESCE(o.quarantine_status,'clear')='clear' AND o.review_status!='rejected' LIMIT ?`).all(x0,x1,y0,y1,MAX_RECORDS+1) as TileRecord[];
   const records=rows.slice(0,MAX_RECORDS),ids=JSON.stringify(records.map(row=>row.id));
   // Links among the records in this tile, read live (a withdrawn or rejected relationship is never drawn).
   const links=this.hasRelations&&records.length?(db.prepare(`SELECT source_object_id source,target_object_id target,relation_type type,CASE WHEN status!='verified' AND (json_extract(metadata_json,'$.basis') GLOB 'source_supported_model_*' OR json_extract(metadata_json,'$.modelRoute') IS NOT NULL) THEN 1 END model FROM intel_world_memory_relations
    WHERE +deleted_at IS NULL AND COALESCE(status,'')!='rejected' AND source_object_id!=target_object_id
     AND source_object_id IN (SELECT value FROM json_each(?)) AND target_object_id IN (SELECT value FROM json_each(?)) LIMIT ?`).all(ids,ids,MAX_RECORD_LINKS+1) as TileRecordLink[]).map(link=>link.model?link:{source:link.source,target:link.target,type:link.type}):[];
   return {kind:'records',records,links:links.slice(0,MAX_RECORD_LINKS),linksTruncated:links.length>MAX_RECORD_LINKS,truncated:rows.length>MAX_RECORDS,revision};
  }
  if(revision===null)return {kind:'cells',level,cells:[],links:[],linksAvailable:false,truncated:false,revision};
  const [c0,c1,r0,r1]=[cellOf(x0,level),cellOf(x1,level),cellOf(y0,level),cellOf(y1,level)];
  const rows=db.prepare('SELECT cx,cy,x,y,z,count,kinds_json,top_id,top_label,top_kind FROM memory_graph_cells WHERE level=? AND cx BETWEEN ? AND ? AND cy BETWEEN ? AND ? LIMIT ?')
   .all(level,c0,c1,r0,r1,MAX_CELLS+1) as Array<{cx:number;cy:number;x:number;y:number;z:number;count:number;kinds_json:string;top_id:string;top_label:string;top_kind:string}>;
  const kept=rows.slice(0,MAX_CELLS),n=1<<level,keys=JSON.stringify(kept.map(row=>row.cx*n+row.cy));
  const linksAvailable=Boolean((JSON.parse(this.meta('linkLevels')||'[]') as boolean[])[level]);
  // The strongest links whose two cells are both in this tile.
  // One index seek per cell in view (a is the smaller key of each pair); the other end is checked here. Two IN lists in
  // SQL let the planner scan the whole level (1.8 s for 4,096 cells at 20,000 records, measured 22 Nov).
  const inView=new Set(kept.map(row=>row.cx*n+row.cy));
  const links=linksAvailable&&kept.length?(db.prepare('SELECT a,b,count,causal FROM memory_graph_cell_links WHERE level=? AND a IN (SELECT value FROM json_each(?))').all(level,keys) as TileCellLink[])
   .filter(link=>inView.has(link.b)).sort((x,y)=>y.count-x.count).slice(0,MAX_TILE_LINKS):[];
  return {kind:'cells',level,truncated:rows.length>MAX_CELLS,revision,links,linksAvailable,cells:kept.map(row=>({cx:row.cx,cy:row.cy,x:row.x,y:row.y,z:row.z,count:row.count,kinds:JSON.parse(row.kinds_json),top:{id:row.top_id,label:row.top_label,kind:row.top_kind}}))};
 }
}
