import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {REQUIREMENT_BIT,MOST_REQUIREMENTS,coverageTypes,recordStateSql} from '../types/recordTypes';
import {DUPLICATE_TITLE_SCOPE,EXAMPLE_LIMIT,MEMORY_HEALTH_CHECKS,duplicateTitleCheck,type MemoryHealthCheck} from '../health/memoryHealth';
import {sourceAppCountsComplete} from '../storage/sourceAppCounts';
import type {TypeCoverage} from '../../../../shared/recordTypeContract';

/** Record checks (22 Dec 2026): what every live record has and lacks, kept one small row a record and brought up to date
 * from the records that changed. The counts over all of Memory (coverage, data health, new records a day) are then added
 * up from these rows. Before, each count read every record again with about 21 statements a slice, a quarter of an hour
 * after the last one for as long as the overview was open and news came in.
 *
 * Owner: canonical Unified Memory (this database); a projection of its records, never a second copy: numbers only.
 * Identity: the record's row number. `state` is the number of recordStateSql() (types/recordTypes.ts) with one bit per
 * health check, "collected" and the local day it was made above it; `title` is a hash of type and title (0: not grouped).
 * Bounds: at most one row of about 20 bytes per live record. Invalidation: the change marks of RecordCheckMarks, a new
 * rule signature, or renumbered rows (the newest record of then has another row now) start again from the first record; each week the
 * rows are compared with the records once more. Recovery: drop the table, and the next count fills it. */
/** Data health: the same checks and counts as readMemoryHealth. */
export interface OperationalHealth{liveObjects:number;liveSources:number;checks:MemoryHealthCheck[]}
/** New live records per local day, for the last RECENT_DAYS days with today last (18 Dec 2026: the overview's Memory
 * panel). The app's own reference places and countries
 * (registry keys) are left out: a first start loads about 42,000 of them, and nobody collected those. */
export const COLLECTED="substr(ifnull(o.canonical_key,''),1,9)<>'registry:'";
export const RECENT_DAYS=30;
export interface RecentRecords{since:string;days:Array<{day:string;created:number}>;created:number}
export interface OperationalCounts{countedAt:string;records:number;coverage:TypeCoverage[];defects:Array<{id:string;title:string;fix:string;count:number}>;durationMs:number;health?:OperationalHealth;recent?:RecentRecords;/** The last record row this count read. */lastRow?:number}
const localDay=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
/** The local days of the window, oldest first, and the instant the first one starts. */
export function recentWindow(now:number,days=RECENT_DAYS){
 const start=new Date(now);start.setHours(0,0,0,0);start.setDate(start.getDate()-(days-1));
 return {since:start.toISOString(),days:Array.from({length:days},(_item,index)=>{const day=new Date(start);day.setDate(start.getDate()+index);return localDay(day);})};
}
const CHECK_BIT=REQUIREMENT_BIT+MOST_REQUIREMENTS,COLLECTED_BIT=CHECK_BIT+MEMORY_HEALTH_CHECKS.length,DAY_BIT=COLLECTED_BIT+1;
const COLUMNS=`${MEMORY_HEALTH_CHECKS.map((check,index)=>`(CASE WHEN ${check.where} THEN ${2**(CHECK_BIT+index)} ELSE 0 END)`).join('+')}+(CASE WHEN ${COLLECTED} THEN ${2**COLLECTED_BIT} ELSE 0 END) flags,
 CAST(julianday(date(o.created_at,'localtime'))-2440587.5 AS INTEGER) day,CASE WHEN ${DUPLICATE_TITLE_SCOPE} THEN COALESCE(o.subtype,'')||char(1)||o.display_label END title`;
/** Changes with the rules, so a new version of the app counts again by its own rules. */
export const RECORD_CHECK_RULES=createHash('sha256').update(recordStateSql(COLUMNS,'')).digest('hex').slice(0,16);
/** One changed row: record row, state, title. State 0: no live record there. */
export type RecordCheckChange=[number,number,number];
export interface RecordCheckMarks{since:string;object:number;relation:number;link:number;decision:number}
const TABLE='intel_world_memory_record_checks';
const OBJECTS='intel_world_memory_objects',RELATIONS='intel_world_memory_relations',SOURCES='intel_world_memory_sources',LINKS='intel_world_memory_object_sources',DECISIONS='intel_world_memory_promotion_decisions';

export function ensureRecordChecks(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE}(object_row INTEGER PRIMARY KEY,state INTEGER NOT NULL,title INTEGER NOT NULL);
  CREATE TRIGGER IF NOT EXISTS trg_wm_record_checks_ad AFTER DELETE ON ${OBJECTS} BEGIN DELETE FROM ${TABLE} WHERE object_row=OLD.rowid; END`);
}
/** 53 bits, never 0: two titles of a store of a million share one with a chance of about one in 20,000. */
function titleHash(text:string){
 let a=0xdeadbeef,b=0x41c6ce57;
 for(let index=0;index<text.length;index++){const code=text.charCodeAt(index);a=Math.imul(a^code,2654435761);b=Math.imul(b^code,1597334677);}
 a=Math.imul(a^(a>>>16),2246822507)^Math.imul(b^(b>>>13),3266489909);b=Math.imul(b^(b>>>16),2246822507)^Math.imul(a^(a>>>13),3266489909);
 return 4294967296*(2097151&b)+(a>>>0)||1;
}
type Row={objectRow:number;state:number;flags:number;day:number|null;title:string|null};
const checked=(row:Row):RecordCheckChange=>[row.objectRow,row.state+row.flags+Math.max(0,Math.min(65_535,row.day||0))*2**DAY_BIT,row.title===null?0:titleHash(row.title)];
const newest=(db:Database.Database,table:string)=>Number((db.prepare(`SELECT max(rowid) n FROM ${table}`).get() as {n:number|null}).n||0);
/** The newest record's row, or the row with its ID. */
export function newestRecord(db:Database.Database):number;export function newestRecord(db:Database.Database,withId:true):{row:number;id:string}|undefined;
export function newestRecord(db:Database.Database,withId?:true){return withId?db.prepare(`SELECT rowid row,id FROM ${OBJECTS} ORDER BY rowid DESC LIMIT 1`).get() as {row:number;id:string}|undefined:newest(db,OBJECTS);}
/** Where this record is now. A rewrite of the store may give its rows new numbers, and then the kept rows are of others. */
export const recordRow=(db:Database.Database,id:string)=>(db.prepare(`SELECT rowid row FROM ${OBJECTS} WHERE id=?`).get(id) as {row:number}|undefined)?.row;

/** What differs from the kept rows among these live records and the kept rows of the same places. */
function differing(rows:Row[],kept:Array<{objectRow:number;state:number;title:number}>){
 const was=new Map(kept.map(row=>[row.objectRow,row])),changes:RecordCheckChange[]=[];
 for(const row of rows){const next=checked(row),old=was.get(next[0]);was.delete(next[0]);if(!old||old.state!==next[1]||old.title!==next[2])changes.push(next);}
 for(const gone of was.keys())changes.push([gone,0,0]);
 return changes;
}
const TARGET_MS=40,SMALLEST=25,LARGEST=4000;
/** Compares the records from `after` on with the kept rows, in slices, for about `budgetMs`. */
export function readRecordCheckPass(db:Database.Database,input:{after:number;budgetMs?:number;slice?:number}){
 const started=performance.now(),last=newest(db,OBJECTS),statement=db.prepare(recordStateSql(COLUMNS,'o.rowid>@from AND o.rowid<=@to')),
  kept=db.prepare(`SELECT object_row objectRow,state,title FROM ${TABLE} WHERE object_row>@from AND object_row<=@to`);
 let through=input.after,size=input.slice||500;const changes:RecordCheckChange[]=[];
 while(through<last){
  const at=performance.now(),window={from:through,to:through+size};
  changes.push(...differing(statement.all(window) as Row[],kept.all(window) as Array<{objectRow:number;state:number;title:number}>));
  through=Math.min(last,through+size);
  const took=performance.now()-at;
  size=took>TARGET_MS?Math.max(SMALLEST,Math.floor(size/2)):took<TARGET_MS/4?Math.min(LARGEST,size*2):size;
  if(performance.now()-started>=(input.budgetMs??120))break;
 }
 return {changes,through,last,done:through>=last};
}
/** The marks that the next look for changes starts from. The time is a little before now: a write may have taken its
 * time before this read and ended after it. */
export function recordCheckMarks(db:Database.Database,now=Date.now()):RecordCheckMarks{
 return {since:new Date(now-5_000).toISOString(),object:newest(db,OBJECTS),relation:newest(db,RELATIONS),link:newest(db,LINKS),decision:newest(db,DECISIONS)};
}
/** The rows of the records that may have changed since these marks, each found through an index: the records themselves,
 * both ends of a changed link, the records of a changed or new source, and what a removed or restored record is linked to. */
const CHANGED=`WITH
 sources(id) AS (SELECT id FROM ${SOURCES} INDEXED BY idx_intel_world_memory_sources_deleted WHERE deleted_at IS NULL AND updated_at>=@since
  UNION SELECT id FROM ${SOURCES} INDEXED BY idx_intel_world_memory_sources_deleted WHERE deleted_at>=@since),
 turned(id) AS (SELECT id FROM ${OBJECTS} INDEXED BY idx_world_memory_objects_deleted WHERE deleted_at>=@since
  UNION SELECT o.id FROM ${OBJECTS} o INDEXED BY idx_world_memory_objects_live_updated LEFT JOIN ${TABLE} kept ON kept.object_row=o.rowid
   WHERE o.deleted_at IS NULL AND o.updated_at>=@since AND o.rowid<=@object AND kept.object_row IS NULL),
 ends(id) AS (SELECT source_object_id FROM ${RELATIONS} INDEXED BY idx_world_memory_relations_live_updated WHERE deleted_at IS NULL AND updated_at>=@since
  UNION SELECT target_object_id FROM ${RELATIONS} INDEXED BY idx_world_memory_relations_live_updated WHERE deleted_at IS NULL AND updated_at>=@since
  UNION SELECT source_object_id FROM ${RELATIONS} INDEXED BY idx_world_memory_relations_deleted WHERE deleted_at>=@since
  UNION SELECT target_object_id FROM ${RELATIONS} INDEXED BY idx_world_memory_relations_deleted WHERE deleted_at>=@since
  UNION SELECT source_object_id FROM ${RELATIONS} WHERE rowid>@relation UNION SELECT target_object_id FROM ${RELATIONS} WHERE rowid>@relation
  UNION SELECT object_id FROM ${LINKS} WHERE rowid>@link
  UNION SELECT os.object_id FROM sources CROSS JOIN ${LINKS} os INDEXED BY idx_world_memory_object_sources_source ON os.source_id=sources.id
  UNION SELECT o.id FROM sources CROSS JOIN ${OBJECTS} o ON o.canonical_key='source-record:'||sources.id
  UNION SELECT r.target_object_id FROM turned CROSS JOIN ${RELATIONS} r INDEXED BY idx_world_memory_relations_source ON r.source_object_id=turned.id
  UNION SELECT r.source_object_id FROM turned CROSS JOIN ${RELATIONS} r INDEXED BY idx_world_memory_relations_target ON r.target_object_id=turned.id
  UNION SELECT canonical_target_id FROM ${DECISIONS} WHERE rowid>@decision AND canonical_target_id IS NOT NULL)
 SELECT rowid objectRow FROM ${OBJECTS} INDEXED BY idx_world_memory_objects_live_updated WHERE deleted_at IS NULL AND updated_at>=@since
 UNION SELECT rowid FROM ${OBJECTS} INDEXED BY idx_world_memory_objects_deleted WHERE deleted_at>=@since
 UNION SELECT rowid FROM ${OBJECTS} NOT INDEXED WHERE rowid>@object
 UNION SELECT o.rowid FROM ends CROSS JOIN ${OBJECTS} o ON o.id=ends.id ORDER BY 1`;
export function readRecordCheckChanges(db:Database.Database,input:{marks:RecordCheckMarks;after?:number;budgetMs?:number;now?:number}){
 return db.transaction(()=>{
  const started=performance.now(),next=recordCheckMarks(db,input.now),after=input.after||0;
  const rows=(db.prepare(CHANGED).all(input.marks) as Array<{objectRow:number}>).map(row=>row.objectRow).filter(row=>row>after);
  const statement=db.prepare(recordStateSql(COLUMNS,'o.rowid IN (SELECT value FROM json_each(@rows))')),kept=db.prepare(`SELECT object_row objectRow,state,title FROM ${TABLE} WHERE object_row IN (SELECT value FROM json_each(@rows))`);
  const changes:RecordCheckChange[]=[];let at=0;
  while(at<rows.length&&(at===0||performance.now()-started<(input.budgetMs??120))){
   const part={rows:JSON.stringify(rows.slice(at,at+200))};
   changes.push(...differing(statement.all(part) as Row[],kept.all(part) as Array<{objectRow:number;state:number;title:number}>));at+=200;
  }
  return {changes,checked:Math.min(at,rows.length),more:at<rows.length?rows[at-1]:0,marks:next};
 })();
}
/** Adds the kept rows up. Reads the small table and at most a few dozen records for the examples. */
export function readRecordCheckTotals(db:Database.Database,input:{now?:number;durationMs?:number}={}):OperationalCounts{
 return db.transaction(()=>{
  const now=input.now??Date.now(),window=recentWindow(now),byDay=new Map<string,number>();
  const types=coverageTypes().map(type=>({...type,records:0,met:new Array(type.requirements.length).fill(0) as number[]})),checks=MEMORY_HEALTH_CHECKS.map(()=>0);
  let records=0;
  for(const row of db.prepare(`SELECT state,count(*) n FROM ${TABLE} GROUP BY state`).all() as Array<{state:number;n:number}>){
   const bit=(index:number)=>Math.floor(row.state/2**index)%2===1;
   records+=row.n;
   const type=types[Math.floor(row.state/2)%16-1];
   if(type){type.records+=row.n;for(let index=0;index<type.met.length;index++)if(bit(REQUIREMENT_BIT+index))type.met[index]+=row.n;}
   for(let index=0;index<checks.length;index++)if(bit(CHECK_BIT+index))checks[index]+=row.n;
   if(bit(COLLECTED_BIT)){const day=new Date(Math.floor(row.state/2**DAY_BIT)*86_400_000).toISOString().slice(0,10);if(day>=window.days[0])byDay.set(day,(byDay.get(day)||0)+row.n);}
  }
  const found=(ids:number[],columns:string)=>db.prepare(`SELECT o.id,o.display_label label${columns} FROM ${OBJECTS} o WHERE o.rowid IN (SELECT value FROM json_each(?)) ORDER BY o.updated_at DESC LIMIT ${EXAMPLE_LIMIT}`).all(JSON.stringify(ids)) as Array<{id:string;label:string;detail?:string}>;
  const newestWith=db.prepare(`SELECT object_row n FROM ${TABLE} WHERE (state>>?)&1=1 ORDER BY object_row DESC LIMIT 50`).pluck();
  const health:MemoryHealthCheck[]=MEMORY_HEALTH_CHECKS.map((check,index)=>({id:check.id,title:check.title,severity:check.severity,fix:check.fix,count:checks[index],
   examples:checks[index]?found(newestWith.all(CHECK_BIT+index) as number[],check.detail?`,${check.detail} detail`:''):[]}));
  const shared=db.prepare(`SELECT title,count(*) n,min(object_row) first FROM ${TABLE} WHERE title<>0 GROUP BY title HAVING n>1 ORDER BY n DESC,first`).all() as Array<{title:number;n:number;first:number}>;
  const named=db.prepare(`SELECT o.id,o.display_label label,COALESCE(o.subtype,'') subtype FROM ${OBJECTS} o WHERE o.rowid=?`);
  const titles=duplicateTitleCheck(shared.slice(0,EXAMPLE_LIMIT).flatMap(group=>{const row=named.get(group.first) as {id:string;label:string;subtype:string}|undefined;return row?[{...row,n:group.n}]:[];}));
  titles.count=shared.reduce((sum,group)=>sum+group.n,0);
  // The tally by app is kept with each write; until an existing store is counted, the index of live sources is.
  const liveSources=Number((db.prepare(sourceAppCountsComplete(db)?'SELECT COALESCE(sum(n),0) n FROM intel_world_memory_source_apps':`SELECT count(*) n FROM ${SOURCES} INDEXED BY idx_world_memory_sources_live_id WHERE deleted_at IS NULL`).get() as {n:number}).n);
  const days=window.days.map(day=>({day,created:byDay.get(day)||0}));
  return {countedAt:new Date(now).toISOString(),lastRow:newest(db,OBJECTS),records,durationMs:input.durationMs||0,health:{liveObjects:records,liveSources,checks:[...health,titles]},
   recent:{since:window.since,days,created:days.reduce((sum,day)=>sum+day.created,0)},
   coverage:types.map(type=>({type:type.type,label:type.label,plural:type.plural,records:type.records,requirements:type.requirements.map((item,index)=>({...item,met:type.met[index],missing:type.records-type.met[index]}))})),
   defects:health.filter(check=>check.severity==='defect').map(({id,title,fix,count})=>({id,title,fix,count}))};
 })();
}
/** Writes changed rows with the place they bring the count to, in one transaction. */
export function writeRecordChecks(db:Database.Database,changes:RecordCheckChange[],after:()=>void){
 const put=db.prepare(`INSERT INTO ${TABLE}(object_row,state,title) VALUES(?,?,?) ON CONFLICT(object_row) DO UPDATE SET state=excluded.state,title=excluded.title`),drop=db.prepare(`DELETE FROM ${TABLE} WHERE object_row=?`);
 db.transaction(()=>{for(const [row,state,title] of changes)if(state)put.run(row,state,title);else drop.run(row);after();})();
}
export const clearRecordChecks=(db:Database.Database)=>db.exec(`DELETE FROM ${TABLE}`);
