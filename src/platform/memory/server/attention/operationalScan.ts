import type Database from 'better-sqlite3';
import {LIVE} from '../health/memoryHealth';
import {yieldToForeground} from '../../../../server/foregroundPriority';
import {backgroundEnergy,windowVisible} from '../../../../server/power/backgroundEnergy';
import {COLLECTED,RECORD_CHECK_RULES,clearRecordChecks,ensureRecordChecks,newestRecord,readRecordCheckChanges,readRecordCheckPass,readRecordCheckTotals,recentWindow,recordCheckMarks,recordRow,writeRecordChecks,type OperationalCounts,type RecentRecords,type RecordCheckMarks} from './recordChecks';

/** Counts over every record: coverage per record type, data health (23 and 25 Nov 2026) and new records a day. No request
 * reads the whole table for them: what each record has is kept (recordChecks.ts), and a count looks only at the records
 * that changed since the last one. Results are a snapshot with the time they were counted; views say how old they are. */
export {RECENT_DAYS,recentWindow} from './recordChecks';
export type {OperationalCounts,RecentRecords} from './recordChecks';
/** The kept count for now: days that left the window go, new days start at zero, and the rows written since the count
 * are added. Those rows are the newest of the table (already in memory), at most `limit` of them. */
export function recentNow(db:Database.Database,counts:OperationalCounts,now=Date.now(),limit=20_000):RecentRecords|undefined{
 if(!counts.recent)return undefined;
 const window=recentWindow(now),byDay=new Map(counts.recent.days.map(day=>[day.day,day.created]));
 if(counts.lastRow!==undefined)for(const row of db.prepare(`SELECT date(created_at,'localtime') day,count(*) n FROM (SELECT o.created_at FROM intel_world_memory_objects o NOT INDEXED WHERE o.rowid>? AND ${LIVE} AND ${COLLECTED} LIMIT ?) WHERE created_at>=? GROUP BY 1`).all(counts.lastRow,limit,window.since) as Array<{day:string|null;n:number}>)if(row.day)byDay.set(row.day,(byDay.get(row.day)||0)+row.n);
 const days=window.days.map(day=>({day,created:byDay.get(day)||0}));
 return {since:window.since,days,created:days.reduce((sum,day)=>sum+day.created,0)};
}
/** The three reads of a count, on the background reader's connection when there is one, else in short steps here. */
export interface RecordCheckReader{
 pass(input:{after:number}):Promise<ReturnType<typeof readRecordCheckPass>>;
 changes(input:{marks:RecordCheckMarks;after:number}):Promise<ReturnType<typeof readRecordCheckChanges>>;
 totals():Promise<OperationalCounts>;
}
const STEP_MS=40;
export const localRecordChecks=(db:Database.Database,options:{slice?:number;now?:()=>number}={}):RecordCheckReader=>({
 pass:async input=>readRecordCheckPass(db,{...input,budgetMs:STEP_MS,slice:options.slice}),
 changes:async input=>readRecordCheckChanges(db,{...input,budgetMs:STEP_MS,now:options.now?.()}),
 totals:async()=>readRecordCheckTotals(db,{now:options.now?.()}),
});
/** Every record compared with what is kept of it, then the counts. For tests and checks of the kept rows: the app counts
 * through OperationalCountsCache. */
export async function scanOperationalCounts(db:Database.Database,input:{slice?:number;signal?:AbortSignal;now?:()=>number}={}):Promise<OperationalCounts>{
 const reader=localRecordChecks(db,input);ensureRecordChecks(db);
 for(let after=0;;){
  input.signal?.throwIfAborted();
  const part=await reader.pass({after});after=part.through;
  if(part.changes.length)writeRecordChecks(db,part.changes,()=>undefined);
  if(part.done)break;
  await new Promise<void>(resolve=>setImmediate(resolve));
 }
 return reader.totals();
}

/** Two rows of Memory's own settings: the last counts, so that a start shows them at once (20 Dec 2026), and how far the
 * kept rows are, so that a restart goes on from there instead of from the first record. */
const KEPT_KEY='cursor.operational-counts',PROGRESS_KEY='cursor.record-checks';
interface CountProgress{rules:string;/** The first pass: how far it is, and whether it ended. */through:number;done:boolean;/** When every record was last compared. */fullAt?:string;/** Where the weekly comparison is. */recheck?:number;
 marks:RecordCheckMarks;/** The newest record then: another row number for it means that the store was rewritten. */anchor?:{row:number;id:string};/** The change marker of the last count. */marker?:string}
const hasSettings=(db:Database.Database)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_storage_settings'").get());
function setting<T>(db:Database.Database,key:string):T|null{
 try{const row=hasSettings(db)?db.prepare('SELECT value FROM memory_storage_settings WHERE key=?').get(key) as {value:string}|undefined:undefined;return row?JSON.parse(row.value) as T:null;}catch{return null;}
}
function keepSetting(db:Database.Database,key:string,value:unknown){
 if(hasSettings(db))db.prepare('INSERT INTO memory_storage_settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').run(key,JSON.stringify(value),new Date().toISOString());
}
export function keptCounts(db:Database.Database):OperationalCounts|null{
 const value=setting<OperationalCounts>(db,KEPT_KEY);
 return value&&Array.isArray(value.coverage)&&Array.isArray(value.defects)&&Number.isFinite(Date.parse(value.countedAt))?value:null;
}
const RECHECK_MS=7*86_400_000,RECHECK_STEPS=8;

/** One count at a time, and the last one is shown while the next runs. A count runs only when somebody reads its result:
 * there is no timer. The first one compares every record (seconds to a minute on a large store, in steps that end after
 * about 0.1 s, each kept); every later one looks at the changed records and adds the kept rows up. */
export class OperationalCountsCache{
 private value:OperationalCounts|null=null;private running:Promise<void>|null=null;private stale=false;private asked=false;private error='';private marker='';private loaded=false;private kept:CountProgress|null=null;
 constructor(private readonly db:Database.Database,private readonly reader?:()=>RecordCheckReader|null|undefined,private readonly options:{changedAgeMs?:number;visible?:()=>boolean;plugged?:()=>boolean;pause?:()=>Promise<void>}={}){}
 private load(){
  if(this.loaded)return;this.loaded=true;
  this.value??=keptCounts(this.db);this.kept=setting<CountProgress>(this.db,PROGRESS_KEY);
  if(this.kept?.done)this.marker=this.kept.marker||'';
 }
 /** The current snapshot (possibly null while the first count runs). A new count starts when an operator action marked it
  * stale, or when records changed (the marker) and it is 15 minutes old. */
 read(now=Date.now(),marker=''):{counts:OperationalCounts|null;counting:boolean;error?:string}{
  this.load();
  const age=this.value?now-Date.parse(this.value.countedAt):Infinity,done=Boolean(this.kept?.done),changed=!marker||marker!==this.marker||!done;
  if(!this.running&&(done||this.mayWalk())&&(!this.value||this.stale||(changed&&age>(this.options.changedAgeMs??15*60_000))))this.start(marker);
  return {counts:this.value,counting:Boolean(this.running),...(this.error?{error:this.error}:{})};
 }
 markStale(){this.stale=true;}
 /** The operator asked for a count: it runs on battery too. */
 ask(){this.stale=true;this.asked=true;}
 /** The Data health panel opened: what changed is looked at now, so the panel never passes old figures off as new. */
 open(now=Date.now(),marker=''){
  this.load();
  if(!marker||marker!==this.marker)this.stale=true;
  return this.read(now,marker);
 }
 /** Whether records were added after this count. One index lookup. */
 addedSince(counts:OperationalCounts){return newestRecord(this.db)>(counts.lastRow??0);}
 async refresh(){if(this.running)await this.running;this.load();this.asked=true;this.start('');await this.running;}
 /** A pass over every record waits until a window can be seen and, unless nothing was ever counted, for the charger. */
 private mayWalk(){return this.asked||((this.options.visible??windowVisible)()&&(!this.value||(this.options.plugged??(()=>backgroundEnergy()==='normal'))()));}
 private start(marker:string){
  this.stale=false;
  this.running=this.count(marker).then(value=>{this.error='';if(value)this.value=value;})
   .catch(reason=>{this.error=reason instanceof Error?reason.message:'Counting failed.';}).finally(()=>{this.running=null;this.asked=false;});
 }
 private async count(marker:string):Promise<OperationalCounts|null>{
  const db=this.db,started=Date.now(),local=localRecordChecks(db),remote=this.reader?.(),pause=this.options.pause??yieldToForeground;
  // The reader closed or stopped: the same short step here.
  const reader:RecordCheckReader=remote?{pass:input=>remote.pass(input).catch(()=>local.pass(input)),changes:input=>remote.changes(input).catch(()=>local.changes(input)),totals:()=>remote.totals().catch(()=>local.totals())}:local;
  ensureRecordChecks(db);
  let now=this.kept;
  const row=now?.anchor&&recordRow(db,now.anchor.id);
  if(!now||now.rules!==RECORD_CHECK_RULES||(row!==undefined&&row!==now.anchor!.row)){clearRecordChecks(db);now={rules:RECORD_CHECK_RULES,through:0,done:false,marks:recordCheckMarks(db)};}
  const keep=(next:CountProgress,changes:Parameters<typeof writeRecordChecks>[1])=>writeRecordChecks(db,changes,()=>{now=next;this.kept=next;keepSetting(db,PROGRESS_KEY,next);});
  while(!now.done){
   if(!this.mayWalk())return null;
   const part=await reader.pass({after:now.through});
   keep({...now,through:part.through,done:part.done,...(part.done?{fullAt:new Date().toISOString()}:{})},part.changes);
   await pause();
  }
  // Each week the kept rows are compared with the records once more, a second of work with each count.
  if(now.recheck!==undefined||Date.now()-Date.parse(now.fullAt||'')>RECHECK_MS)for(let step=0;step<RECHECK_STEPS&&this.mayWalk();step++){
   const part=await reader.pass({after:now.recheck??0}),{recheck:_done,...rest}:CountProgress=now;
   keep(part.done?{...rest,fullAt:new Date().toISOString()}:{...now,recheck:part.through},part.changes);
   if(part.done)break;
   await pause();
  }
  for(let after=0,marks:RecordCheckMarks|undefined;;await pause()){
   const part=await reader.changes({marks:now.marks,after});marks??=part.marks;after=part.more;
   if(after){if(part.changes.length)keep(now,part.changes);continue;}
   const anchor=newestRecord(db,true);
   keep({...now,marks,marker,...(anchor?{anchor}:{})},part.changes);break;
  }
  const value={...await reader.totals(),durationMs:Date.now()-started};
  this.marker=marker;
  try{keepSetting(db,KEPT_KEY,value);}catch{/* the next count is kept */}
  return value;
 }
}
