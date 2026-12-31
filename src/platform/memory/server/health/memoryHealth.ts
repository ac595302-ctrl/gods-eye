import type Database from 'better-sqlite3';

/** Data health checks over canonical Memory, in the spirit of dataset health checks:
 * each check names a defect class, how many live records have it, and examples, so
 * poorly packaged data is found by the system, not by browsing. Read-only and bounded. */
export type MemoryHealthSeverity='defect'|'warning';
export interface MemoryHealthCheck{id:string;title:string;severity:MemoryHealthSeverity;count:number;examples:Array<{id:string;label:string;detail?:string}>;fix:string}
export interface MemoryHealthReport{checkedAt:string;liveObjects:number;liveSources:number;checks:MemoryHealthCheck[]}

const EXAMPLES=5;
export const LIVE="o.deleted_at IS NULL AND COALESCE(o.quarantine_status,'clear')='clear'";

function check(db:Database.Database,input:{id:string;title:string;severity:MemoryHealthSeverity;fix:string;where:string;detail?:string}):MemoryHealthCheck{
 const count=(db.prepare(`SELECT count(*) n FROM intel_world_memory_objects o WHERE ${LIVE} AND (${input.where})`).get() as {n:number}).n;
 const examples=count?(db.prepare(`SELECT o.id,o.display_label label${input.detail?`,${input.detail} detail`:''} FROM intel_world_memory_objects o WHERE ${LIVE} AND (${input.where}) ORDER BY o.updated_at DESC LIMIT ${EXAMPLES}`).all() as Array<{id:string;label:string;detail?:string}>):[];
 return {id:input.id,title:input.title,severity:input.severity,count,examples,fix:input.fix};
}

/** The records the duplicate-title check groups (exported so the background scan groups the same rows). */
export const DUPLICATE_TITLE_SCOPE=`${LIVE} AND o.kind<>'source' AND COALESCE(o.subtype,'') NOT IN ('activity_record')`;
export const EXAMPLE_LIMIT=EXAMPLES;
/** The duplicate-title check from same-type title groups (largest first). */
export function duplicateTitleCheck(groups:Array<{subtype:string;label:string;n:number;id:string}>):MemoryHealthCheck{
 const shared=groups.filter(row=>row.n>1).sort((a,b)=>b.n-a.n);
 return {id:'duplicate-title',title:'Records of the same type share a title',severity:'warning',count:shared.reduce((sum,row)=>sum+row.n,0),
  examples:shared.slice(0,EXAMPLES).map(row=>({id:row.id,label:row.label,detail:`${row.n}× ${row.subtype||'untyped'}`})),
  fix:'Open them to see whether they are the same thing or different things with the same name.'};
}
/** Same-type title groups, by one grouped scan (not a pairwise comparison). */
function duplicateTitles(db:Database.Database):MemoryHealthCheck{
 return duplicateTitleCheck(db.prepare(`SELECT COALESCE(o.subtype,'') subtype,o.display_label label,count(*) n,min(o.id) id FROM intel_world_memory_objects o WHERE ${DUPLICATE_TITLE_SCOPE}
  GROUP BY COALESCE(o.subtype,''),o.display_label HAVING count(*)>1 ORDER BY n DESC`).all() as Array<{subtype:string;label:string;n:number;id:string}>);
}
/** The per-record checks (the duplicate-title check groups across records and stays whole-table). Exported so a
 * background scan can count the defect checks a slice of rows at a time. */
export interface MemoryHealthCheckDefinition{id:string;title:string;severity:MemoryHealthSeverity;fix:string;where:string;detail?:string}
export const MEMORY_HEALTH_CHECKS:MemoryHealthCheckDefinition[]=[
  {id:'raw-json-description',title:'Description is unreadable data',severity:'defect',
   where:`ltrim(o.description) LIKE '{%' OR ltrim(o.description) LIKE '[{%' OR o.description LIKE '%"basis": "%' OR o.description LIKE '%":{"%'`,
   fix:'Open the record to check it. The original is kept with its source.'},
  {id:'missing-title',title:'Record has no readable title',severity:'defect',
   where:`trim(COALESCE(o.display_label,''))='' OR lower(trim(o.display_label)) IN ('untitled','file','note','app snapshot','saved work','record','unknown')`,
   fix:'Open the record to see what it holds.'},
  {id:'untyped',title:'Record has no type',severity:'defect',
   where:`trim(COALESCE(o.subtype,''))='' AND o.kind NOT IN ('source')`,detail:'o.kind',
   fix:'Open the record to check what it is.'},
  {id:'unsourced',title:'Record has no source',severity:'warning',
   where:`NOT EXISTS(SELECT 1 FROM intel_world_memory_object_sources os WHERE os.object_id=o.id) AND NOT EXISTS(SELECT 1 FROM intel_world_memory_promotion_decisions d WHERE d.canonical_target_id=o.id AND d.candidate_type='object') AND o.kind NOT IN ('topic')`,detail:'o.subtype',
   fix:'Nothing shows where it came from. Open the record before you rely on it.'},
  {id:'bare-code-label',title:'Name is only a code',severity:'warning',
   where:`o.display_label GLOB '[A-Z0-9^.=-]*' AND length(o.display_label)<=10 AND o.display_label NOT GLOB '*[a-z]*' AND COALESCE(json_extract(o.metadata_json,'$.providerReportedName'),'')='' AND o.kind<>'source' AND COALESCE(o.subtype,'') NOT IN ('topic','hashtag')`,detail:'o.subtype',
   fix:'No readable name is known. Open the record to see what the code stands for.'},
];

/** The whole report in one synchronous pass. On a cold store its first full read of the records table takes seconds
 * (13 s on a clone of the operator's 63k-record store, 25 Nov 2026), so views read the background scan's copy
 * (operationalScan.ts) instead; this stays for tests and small stores. */
export function readMemoryHealth(db:Database.Database,now=new Date()):MemoryHealthReport{
 const liveObjects=(db.prepare(`SELECT count(*) n FROM intel_world_memory_objects o WHERE ${LIVE}`).get() as {n:number}).n;
 const liveSources=(db.prepare('SELECT count(*) n FROM intel_world_memory_sources WHERE deleted_at IS NULL').get() as {n:number}).n;
 const checks:MemoryHealthCheck[]=[
  ...MEMORY_HEALTH_CHECKS.map(definition=>check(db,definition)),
  duplicateTitles(db),
 ];
 return {checkedAt:now.toISOString(),liveObjects,liveSources,checks};
}
