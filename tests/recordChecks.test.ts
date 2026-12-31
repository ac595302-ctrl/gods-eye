import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// What each record has is kept, and a count reads the changed records only. The kept counts must equal the counts that
// read every record (one statement per type and check: readTypeCoverage and readMemoryHealth) after every kind of change.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-record-checks-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {OperationalCountsCache,localRecordChecks}=await import('../src/platform/memory/server/attention/operationalScan');
const {RECORD_TYPES,readTypeCoverage,resetTypeCoverageCache}=await import('../src/platform/memory/server/types/recordTypes');
const {newestRecord}=await import('../src/platform/memory/server/attention/recordChecks');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')),db=(store as any).db;
const object=(key:string,label:string,extra:Record<string,unknown>={})=>store.upsertWorldMemoryObject({canonicalKey:key,kind:'evidence',subtype:'note',displayLabel:label,description:'A readable description.',metadata:{},...extra} as any);
const source=(name:string,metadata:Record<string,unknown>={})=>store.ingestWorldMemoryPacket({title:name,text:`The text of ${name}.`,sourceApp:'files',sourceKind:'manual_packet',metadata,scopeKey:name} as any).source;
const link=(from:string,to:string,relationType:string)=>store.upsertWorldMemoryRelation({sourceObjectId:from,targetObjectId:to,relationType,confidence:.7} as any);
try{
 // The types do not overlap: a record has one type, so one number can hold what it has.
 const claimed=RECORD_TYPES.flatMap(type=>type.kinds.flatMap(kind=>(type.subtypes||['*']).map(subtype=>kind+':'+subtype)));
 assert.equal(new Set(claimed).size,claimed.length);
 for(const kind of new Set(RECORD_TYPES.flatMap(type=>type.kinds)))assert.ok(!claimed.includes(kind+':*')||claimed.filter(item=>item.startsWith(kind+':')).length===1,`${kind} without a subtype is one type only`);

 const local=localRecordChecks(db),steps={pass:0,changes:0,totals:0,rows:0};
 const reader={pass:(input:any)=>{steps.pass++;return local.pass(input);},changes:async(input:any)=>{steps.changes++;const part=await local.changes(input);steps.rows+=part.checked;return part;},totals:()=>{steps.totals++;return local.totals();}};
 const cache=new OperationalCountsCache(db,()=>reader);
 const same=(why:string)=>{
  resetTypeCoverageCache();
  const kept=cache.read().counts!,health=store.readMemoryHealth();
  assert.deepEqual(kept.coverage,readTypeCoverage(db),`coverage ${why}`);
  assert.deepEqual([kept.records,kept.health!.liveSources],[health.liveObjects,health.liveSources],`records and sources ${why}`);
  assert.deepEqual(kept.health!.checks.map(check=>[check.id,check.count]),health.checks.map(check=>[check.id,check.count]),`checks ${why}`);
 };
 const receipt=source('receipt one'),other=source('receipt two',{publishedAt:'2026-12-01T10:00:00Z',publisher:'Example Press',normalizedUrl:'https://example.org/a'});
 const person=object('fx:person','Ana Prueba',{kind:'entity',subtype:'person'}),company=object('fx:company','Prueba Holdings',{kind:'entity',subtype:'organization'});
 const receiptOf=(objectId:string,sourceId:string)=>db.prepare("INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,confidence,extraction_method,provenance_json,created_at,updated_at) VALUES(?,?,'primary',1,'test','{}',?,?)").run(objectId,sourceId,new Date().toISOString(),new Date().toISOString());
 const article=object('fx:article','Port reopens',{subtype:'news_article',metadata:{originSourceId:other.id}}),topic=object('fx:topic','Ports',{kind:'entity',subtype:'topic'});
 receiptOf(article.id,other.id);
 for(let n=0;n<40;n++)object('fx:place-'+n,'Place '+n%30,{kind:'location',subtype:'place',metadata:n%3?{latitude:n,longitude:n}:{}});
 await cache.refresh();
 same('after the first count');
 assert.ok(steps.pass>=1);
 const passes=steps.pass,article0=()=>cache.read().counts!.coverage.find(type=>type.type==='article')!.requirements;
 assert.equal(article0().find(item=>item.key==='published')!.met,1,'the date comes from the article\'s own source');
 assert.equal(article0().find(item=>item.key==='named')!.met,0);

 // Each change is found without reading the other records again.
 const change=async(why:string,act:()=>unknown,most:number)=>{steps.rows=0;act();await cache.refresh();same(why);assert.ok(steps.rows<=most,`${why}: ${steps.rows} of ${newestRecord(db)} records looked at`);};
 // The first look goes back five seconds, so in this test it sees everything. Later than that, it sees the change only.
 const settle=()=>{const old=new Date(Date.now()-60_000).toISOString();for(const table of ['objects','relations','sources']){db.prepare(`UPDATE intel_world_memory_${table} SET updated_at=?`).run(old);db.prepare(`UPDATE intel_world_memory_${table} SET deleted_at=? WHERE deleted_at IS NOT NULL`).run(old);}};
 const quiet=async()=>{settle();const row=db.prepare("SELECT value FROM memory_storage_settings WHERE key='cursor.record-checks'").get();const next=JSON.parse(row.value);next.marks.since=new Date(Date.now()-30_000).toISOString();db.prepare("UPDATE memory_storage_settings SET value=? WHERE key='cursor.record-checks'").run(JSON.stringify(next));(cache as any).kept=next;};
 let named:any;
 await quiet();await change('after a link',()=>{named=link(article.id,person.id,'mentions');},2);
 assert.equal(article0().find(item=>item.key==='named')!.met,1);
 await quiet();await change('after a new record',()=>object('fx:new','Weekly digest'),1);
 await quiet();await change('after a second record with that title',()=>object('fx:new-2','Weekly digest'),1);
 await quiet();await change('after a renamed record',()=>object('fx:new-2','Monthly digest'),1);
 await quiet();await change('after a removed link',()=>store.deleteWorldMemoryRelation(named.id,'test'),2);
 assert.equal(article0().find(item=>item.key==='named')!.met,0);
 link(article.id,company.id,'mentions');link(article.id,topic.id,'tagged_with');await cache.refresh();same('after two links');
 await quiet();await change('after a removed record',()=>store.deleteWorldMemoryObject(company.id,{reason:'test'}),3);
 assert.equal(article0().find(item=>item.key==='named')!.met,0,'a link to a removed record does not count');
 // The other end of a link, a record alone, and a record that leaves and returns with what it was made from.
 const subject=object('fx:subject','Harbours',{kind:'entity',subtype:'topic'}),alone=object('fx:alone','Alone'),parent=object('fx:parent','Parent file');
 const derived=object('fx:derived','Derived firm',{kind:'entity',subtype:'organization',metadata:{parentRecords:[{objectId:parent.id}]}});
 await cache.refresh();
 const tagged=()=>cache.read().counts!.coverage.find(type=>type.type==='topic')!.requirements.find(item=>item.key==='tagged')!.met,taggedBefore=tagged();
 await quiet();await change('after a tag',()=>link(article.id,subject.id,'tagged_with'),2);
 assert.equal(tagged(),taggedBefore+1);
 link(article.id,derived.id,'mentions');await cache.refresh();
 assert.equal(article0().find(item=>item.key==='named')!.met,1);
 await quiet();await change('after a lone record is removed',()=>store.deleteWorldMemoryObject(alone.id,{reason:'test'}),1);
 // A record that is withdrawn with its parent keeps its links as they are: only the record itself changes.
 const withdraw=(at:string|null)=>db.prepare("UPDATE intel_world_memory_objects SET deleted_at=?,deleted_reason=?,updated_at=?,revision=revision+1 WHERE id=?").run(at,at&&'parent_withdrawn',new Date().toISOString(),derived.id);
 await quiet();await change('after a record leaves with its parent',()=>withdraw(new Date().toISOString()),2);
 assert.equal(article0().find(item=>item.key==='named')!.met,0);
 await quiet();await change('after it returns',()=>withdraw(null),2);
 assert.equal(article0().find(item=>item.key==='named')!.met,1);
 // A source that says more now, with no change of the record.
 await quiet();await change('after a source changed',()=>db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_remove(metadata_json,'$.publishedAt'),updated_at=? WHERE id=?").run(new Date().toISOString(),other.id),1);
 // An import brings a record and a link with the times they had elsewhere.
 const past='2026-01-01T00:00:00.000Z',event=object('fx:event','Strike',{kind:'event',subtype:'reader_reported_event'});await cache.refresh();
 await quiet();await change('after an imported record',()=>db.prepare('UPDATE intel_world_memory_objects SET updated_at=? WHERE id=?').run(past,object('fx:imported','Imported').id),1);
 await quiet();await change('after an imported link',()=>db.prepare('UPDATE intel_world_memory_relations SET updated_at=? WHERE id=?').run(past,link(event.id,person.id,'involves').id),2);
 const saved=object('fx:saved','Saved view',{subtype:'report',metadata:{originSourceId:receipt.id}});
 receiptOf(saved.id,receipt.id);
 const file=source('a file'),record=object('source-record:'+file.id,'A file',{subtype:'report',metadata:{originSourceId:file.id}});
 await cache.refresh();same('with a saved view and its source');
 // A record named after its source, without a row in the table of links to sources; and a link to a source alone.
 await quiet();await change('after the source of a file is withdrawn',()=>db.prepare('UPDATE intel_world_memory_sources SET deleted_at=? WHERE id=?').run(new Date().toISOString(),file.id),1);
 await quiet();await change('after a record gets a source',()=>receiptOf(record.id,receipt.id),1);
 await quiet();await change('after a removed source',()=>store.deleteWorldMemorySource(receipt.id,{reason:'test'}),4);
 await quiet();await change('after a record deleted for good',()=>store.deleteWorldMemoryObject(topic.id,{hard:true} as any),3);
 assert.equal(steps.pass,passes,'no change made the count read every record again');

 // Nothing changed: no read at all while the marker is the same, also after a restart.
 cache.read(Date.now(),'m1');await (cache as any).running;(cache as any).marker='m1';
 const counts=steps.totals;
 assert.equal(cache.read(Date.now()+3_600_000*24,'m1').counting,false,'an unchanged Memory is not counted again, however old the count is');
 cache.read(Date.now()+3_600_000,'m2');await (cache as any).running;
 assert.equal(steps.totals,counts+1,'a changed one is, when somebody reads the counts and 15 minutes have passed');
 const restarted=new OperationalCountsCache(db,()=>reader);
 assert.equal(restarted.read(Date.now()+3_600_000,'m2').counting,false,'the marker is kept with the counts');
 assert.equal(restarted.open(Date.now(),'m2').counting,false);

 // The first comparison goes on where it stopped, waits while no window can be seen, and starts again when the store was rewritten.
 db.exec('DELETE FROM intel_world_memory_record_checks');db.prepare("DELETE FROM memory_storage_settings WHERE key LIKE 'cursor.%'").run();
 let seen=true;const from:number[]=[];
 const slow={...local,pass:async(input:{after:number})=>{from.push(input.after);const {readRecordCheckPass}=await import('../src/platform/memory/server/attention/recordChecks');const part=readRecordCheckPass(db,{...input,budgetMs:0,slice:10});if(from.length===2)seen=false;return part;}};
 const first=new OperationalCountsCache(db,()=>slow,{visible:()=>seen,plugged:()=>false});
 assert.equal(first.read(Date.now(),'x').counting,true,'the first count runs on battery too: there is nothing to show without it');
 await (first as any).running;
 assert.equal(first.read(Date.now(),'x').counts,null);assert.equal(first.read(Date.now(),'x').counting,false,'it waits while the app is hidden');
 assert.deepEqual(from,[0,10]);
 seen=true;const next=new OperationalCountsCache(db,()=>slow,{visible:()=>seen,plugged:()=>false});
 next.read(Date.now(),'x');await (next as any).running;
 assert.equal(from[2],20,'a restart goes on from there');assert.ok(next.read(Date.now(),'x').counts);
 // Counted before, and the rules are new: the figures stay until the computer is plugged in, unless the operator asks.
 const progress=JSON.parse(db.prepare("SELECT value FROM memory_storage_settings WHERE key='cursor.record-checks'").get().value);
 db.prepare("UPDATE memory_storage_settings SET value=? WHERE key='cursor.record-checks'").run(JSON.stringify({...progress,done:false,through:0}));
 const battery=new OperationalCountsCache(db,()=>slow,{visible:()=>true,plugged:()=>false}),old=battery.read(Date.now()+3_600_000,'y');
 assert.ok(old.counts&&!old.counting);
 battery.ask();assert.equal(battery.read(Date.now(),'y').counting,true);await (battery as any).running;
 // Row numbers changed (a rewrite of the file): the kept rows are of other records now, so they are made again.
 (cache as any).loaded=false;await cache.refresh();
 db.prepare('UPDATE intel_world_memory_objects SET rowid=rowid+1000').run();
 const again=steps.pass;await cache.refresh();same('after a rewrite of the store');
 assert.ok(steps.pass>again);
 console.log('Record checks: kept counts equal the counts over every record after each kind of change');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
