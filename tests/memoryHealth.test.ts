import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Data health over canonical Memory: each planted defect is found, counted and
// exemplified; clean records pass; typing older News articles clears 'untyped'.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-memory-health-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const db=(store as any).db;
const object=(key:string,label:string,extra:Record<string,unknown>={})=>store.upsertWorldMemoryObject({canonicalKey:key,kind:'evidence',subtype:'note',displayLabel:label,description:'A readable description.',metadata:{fixture:true},...extra} as any);
try{
 const clean=store.readMemoryHealth();
 assert.equal(clean.checks.find(check=>check.id==='raw-json-description')!.count,0);
 object('fx:json','Quote board',{description:'{"basis":"retained_provider_response","data":{}}'});
 object('fx:dup-a','Weekly digest');object('fx:dup-b','Weekly digest');
 object('fx:code','QQQ',{kind:'entity',subtype:'market_instrument'});
 const article=object('fx:article','Port reopens',{subtype:''});
 db.prepare("UPDATE intel_world_memory_objects SET subtype='', metadata_json=json_set(metadata_json,'$.upstreamId','canonical-news-article:a1') WHERE id=?").run(article.id);
 const report=store.readMemoryHealth();
 const count=(id:string)=>report.checks.find(check=>check.id===id)!.count;
 assert.equal(count('raw-json-description'),1);
 assert.equal(report.checks.find(check=>check.id==='raw-json-description')!.examples[0].label,'Quote board');
 assert.equal(count('duplicate-title'),2);
 assert.match(report.checks.find(check=>check.id==='duplicate-title')!.examples[0].detail||'',/2× note/);
 assert.equal(count('bare-code-label'),1);
 assert.equal(count('untyped'),1);
 // The background pass (25 Nov 2026: what the Data health panel now reads) gives the same report, a few rows at a time.
 const {scanOperationalCounts}=await import('../src/platform/memory/server/attention/operationalScan');
 const scanned=(await scanOperationalCounts(db,{slice:2})).health!;
 assert.deepEqual([scanned.liveObjects,scanned.liveSources],[report.liveObjects,report.liveSources]);
 assert.deepEqual(scanned.checks.map(check=>[check.id,check.count,check.examples.map(example=>example.id).sort()]),report.checks.map(check=>[check.id,check.count,check.examples.map(example=>example.id).sort()]),
  'same checks, counts and examples as the synchronous report');
 assert.deepEqual(scanned.checks.find(check=>check.id==='duplicate-title')!.examples,report.checks.find(check=>check.id==='duplicate-title')!.examples);
 // New records per local day ride the same pass (18 Dec 2026: the overview's Memory panel). Independent expectation:
 // one record moved 3 days back and one moved 45 days back; the window is 30 local days with today last.
 {
  const {recentWindow,RECENT_DAYS}=await import('../src/platform/memory/server/attention/operationalScan');
  const now=Date.now(),daysAgo=(n:number)=>new Date(now-n*86_400_000).toISOString();
  const ids=(db.prepare("SELECT id FROM intel_world_memory_objects WHERE canonical_key IN ('fx:dup-a','fx:dup-b') ORDER BY canonical_key").all() as Array<{id:string}>).map(row=>row.id);
  db.prepare('UPDATE intel_world_memory_objects SET created_at=? WHERE id=?').run(daysAgo(3),ids[0]);
  db.prepare('UPDATE intel_world_memory_objects SET created_at=? WHERE id=?').run(daysAgo(45),ids[1]);
  // The app's own reference places are no records that somebody collected (21 Dec 2026: a first start showed 46,040 new).
  const place=object('registry:geonames:4347778','Baltimore',{kind:'location',subtype:'place'}),live=store.readMemoryHealth().liveObjects;
  const recent=(await scanOperationalCounts(db,{slice:2,now:()=>now})).recent!;
  assert.equal(recent.days.length,RECENT_DAYS);
  assert.deepEqual(recent.days.map(day=>day.day),recentWindow(now).days,'oldest first, today last');
  const local=(time:number)=>{const date=new Date(time);return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;};
  assert.equal(recent.days.at(-1)!.day,local(now));
  assert.equal(recent.days.find(day=>day.day===local(now-3*86_400_000))!.created,1,'the record made three days ago is on its own day');
  assert.equal(live,report.liveObjects+1);
  assert.equal(recent.created,live-2,'every live record but the 45-day-old one and the reference place is in the window');
  db.prepare('UPDATE intel_world_memory_objects SET deleted_at=? WHERE id=?').run(daysAgo(0),place.id);
  assert.equal(recent.days.reduce((sum,day)=>sum+day.created,0),recent.created);
 }
 // The kept count (20 Dec 2026): a start shows the last count at once, days that passed leave the window, and records
 // written since are added without reading the table again.
 {
  const {OperationalCountsCache,localRecordChecks,recentNow}=await import('../src/platform/memory/server/attention/operationalScan');
  let runs=0;const local=localRecordChecks(db),counter=()=>({...local,totals:()=>{runs++;return local.totals();}});
  const first=new OperationalCountsCache(db,counter);
  await first.refresh();
  assert.equal(runs,1,'the background reader counts when there is one');
  const again=new OperationalCountsCache(db,counter),shown=again.read(Date.now(),'changed');
  assert.ok(shown.counts,'a new start has the last count before any new one ends');
  assert.equal(shown.counting,false,'a fresh count is not repeated because records changed');
  assert.equal(runs,1);
  const kept=shown.counts!,before=recentNow(db,kept)!;
  assert.equal(before.created,kept.recent!.created);
  store.upsertWorldMemoryObject({canonicalKey:'fx:since-count',kind:'entity',subtype:'person',displayLabel:'Record after the count',confidence:1,reviewStatus:'unreviewed',sourceIds:[]} as never);
  const after=recentNow(db,kept)!;
  assert.equal(after.created,before.created+1);
  assert.equal(after.days.at(-1)!.created,before.days.at(-1)!.created+1,'the new record is on today');
  // Opening Data health looks at what changed at once, however fresh the kept count is.
  assert.equal(again.addedSince(kept),true,'the record written above is after the count');
  assert.equal(again.open(Date.now(),'changed').counting,true);
  await again.refresh();
  assert.equal(again.read().counts!.records,kept.records+1);
  assert.equal(again.addedSince(again.read().counts!),false);
  const later=recentNow(db,kept,Date.now()+40*86_400_000)!;
  assert.equal(later.days.length,before.days.length);
  assert.equal(later.created,0,'40 days later nothing of it is left in the window');
  const closed=()=>Promise.reject(new Error('closed')),broken=new OperationalCountsCache(db,()=>({pass:closed,changes:closed,totals:closed}));
  await broken.refresh();
  assert.ok(broken.read().counts,'without the reader the count still runs');
 }
 // Typing older News articles clears the untyped defect.
 assert.equal(store.typeNewsArticleRecords(2000),1);
 assert.equal(store.getWorldMemoryObject(article.id)!.subtype,'news_article');
 assert.equal(store.readMemoryHealth().checks.find(check=>check.id==='untyped')!.count,0);
 assert.equal(store.typeNewsArticleRecords(2000),0,'converges');
 console.log('Memory health: planted defects found, counted and exemplified; article typing converges');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
