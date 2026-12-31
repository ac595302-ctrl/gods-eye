/** Background count scale measurement (23 Nov 2026). Builds an isolated SYNTHETIC store on a scratch file (never the
 * operator's Memory) with N records shaped like real ones (people, organisations, events, articles; metadata of a few
 * hundred bytes; two links each), then times the background coverage and health scan: total time and the longest
 * stretch without yielding (what a waiting request would feel). A second pass runs on a fresh APFS clone of the file,
 * so its pages start outside the cache (cold). Usage: node --import tsx scripts/measureOperationalScan.ts <dir> <records> */
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const [dir,countArg]=process.argv.slice(2);
if(!dir||!countArg)throw Error('Usage: measureOperationalScan.ts <scratch-dir> <records>');
const N=Number(countArg);
fs.mkdirSync(dir,{recursive:true});
const root=fs.mkdtempSync(path.join(dir,'opscan-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {scanOperationalCounts}=await import('../src/platform/memory/server/attention/operationalScan');
const Database=(await import('better-sqlite3')).default;
const file=path.join(root,'workspace.sqlite');
const store=new IntelRuntimeStore(file);
const template=store.upsertWorldMemoryObject({canonicalKey:'template',kind:'entity',subtype:'person',displayLabel:'Template',description:'',metadata:{}} as any);
store.close();
const db=new Database(file);db.pragma('journal_mode=WAL');db.pragma('synchronous=OFF');
const columns=(db.prepare('PRAGMA table_info(intel_world_memory_objects)').all() as Array<{name:string}>).map(row=>row.name);
const set:Record<string,string>={id:"'wm_syn_'||i",canonical_key:"'syn:'||i",display_label:"'Synthetic record '||i",
 kind:"CASE i%4 WHEN 0 THEN 'entity' WHEN 1 THEN 'entity' WHEN 2 THEN 'event' ELSE 'source' END",
 subtype:"CASE i%4 WHEN 0 THEN 'person' WHEN 1 THEN 'organization' WHEN 2 THEN 'reader_reported_event' ELSE 'news_article' END",
 metadata_json:`json_object('publishedAt',CASE WHEN i%7=0 THEN NULL ELSE '2026-11-'||(1+i%28) END,'reportedTime',CASE WHEN i%5=0 THEN 'Monday' ELSE '2026-03-'||(1+i%28) END,
  'sourceUrl','https://example.test/'||i,'aliases',json_array('Alias '||i),'summary',substr(hex(randomblob(160)),1,320),'imageUrl',CASE WHEN i%3=0 THEN NULL ELSE 'https://example.test/i/'||i||'.jpg' END)`,
 created_at:"strftime('%Y-%m-%dT%H:%M:%fZ','now')",updated_at:"strftime('%Y-%m-%dT%H:%M:%fZ','now')"};
const select=columns.map(name=>set[name]??`t.${name}`).join(',');
const seedStarted=performance.now();
for(let from=1;from<=N;from+=50_000){const to=Math.min(N,from+49_999);
 db.exec(`WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i+1 FROM n WHERE i<${to})
  INSERT INTO intel_world_memory_objects(${columns.join(',')}) SELECT ${select} FROM n,(SELECT * FROM intel_world_memory_objects WHERE id='${template.id}') t;`);}
const relColumns=(db.prepare('PRAGMA table_info(intel_world_memory_relations)').all() as Array<{name:string,notnull:number,dflt_value:unknown}>);
const relSet:Record<string,string>={id:"'wmrel_syn_'||i||'_'||k",relation_key:"'syn:'||i||':'||k",source_object_id:"'wm_syn_'||i",target_object_id:"'wm_syn_'||(1+(i*7919+k*104729)%"+N+")",
 relation_type:"CASE k WHEN 0 THEN 'mentions' ELSE 'participates_in' END",direction:"'directed'",label:"'link'",description:"''",confidence:'0.5',status:"'draft'",evidence_json:"'[]'",metadata_json:"'{}'",
 epistemic_status:"'provisional'",validation_status:"'valid'",quarantine_status:"'clear'",created_at:"strftime('%Y-%m-%dT%H:%M:%fZ','now')",updated_at:"strftime('%Y-%m-%dT%H:%M:%fZ','now')",revision:'1'};
const relNames=relColumns.filter(column=>relSet[column.name]).map(column=>column.name);
for(let from=1;from<=N;from+=50_000){const to=Math.min(N,from+49_999);
 db.exec(`WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i+1 FROM n WHERE i<${to}),kk(k) AS (VALUES(0),(1))
  INSERT OR IGNORE INTO intel_world_memory_relations(${relNames.join(',')}) SELECT ${relNames.map(name=>relSet[name]).join(',')} FROM n,kk WHERE (1+(i*7919+k*104729)%${N})<>i;`);}
const seedMs=performance.now()-seedStarted;
db.pragma('wal_checkpoint(TRUNCATE)');db.close();

async function measure(target:string,label:string){
 const handle=new Database(target);
 // Name every statement over 50 ms, so a block is attributed rather than guessed.
 const slow:Array<{ms:number;sql:string}>=[];const prepare=handle.prepare.bind(handle);
 (handle as unknown as {prepare:unknown}).prepare=(sql:string)=>{const statement=prepare(sql);const get=statement.get.bind(statement);
  (statement as unknown as {get:unknown}).get=(...args:unknown[])=>{const at=performance.now();const row=get(...args);const ms=performance.now()-at;if(ms>50)slow.push({ms:Math.round(ms),sql:sql.replace(/\s+/g,' ').slice(0,260)});return row;};return statement;};
 const gaps:number[]=[];const original=globalThis.setImmediate;let last=performance.now();
 (globalThis as unknown as {setImmediate:unknown}).setImmediate=((fn:(...args:unknown[])=>void,...args:unknown[])=>{gaps.push(performance.now()-last);return original(()=>{last=performance.now();fn(...args);});});
 const started=performance.now();last=started;
 const counts=await scanOperationalCounts(handle);
 const total=performance.now()-started;gaps.push(performance.now()-last);
 (globalThis as unknown as {setImmediate:unknown}).setImmediate=original;
 handle.close();
 const sorted=[...gaps].sort((a,b)=>a-b);
 return {label,records:counts.records,totalMs:Math.round(total),slices:gaps.length,longestBlockMs:+sorted.at(-1)!.toFixed(1),p99BlockMs:+sorted[Math.floor(sorted.length*.99)].toFixed(1),
  eventMissingDate:counts.coverage.find(type=>type.type==='event')?.requirements.find(item=>item.key==='date')?.missing,slow:slow.slice(0,6)};
}
const warm=await measure(file,'warm (just written)');
const clone=path.join(root,'cold.sqlite');execFileSync('cp',['-c',file,clone]);
const cold=await measure(clone,'cold (fresh APFS clone)');
const bytes=fs.statSync(file).size;
console.log(JSON.stringify({synthetic:true,records:N,seedMs:Math.round(seedMs),dbMB:Math.round(bytes/1048576),warm,cold}));
fs.rmSync(root,{recursive:true,force:true});
