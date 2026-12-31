import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanonicalMemoryPort,type ChangeCursor} from '../src/platform/memory/server/embedding/canonicalMemoryPort';
import {EmbeddingIndexStore} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {EmbeddingIndexer} from '../src/platform/memory/server/embedding/embeddingIndexer';
import {createFixtureEmbeddingProvider} from '../src/platform/memory/server/embedding/embeddingProvider';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-record-lead-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const db=(store as any).db;
try{
 const packet=store.ingestWorldMemoryPacket({id:'lead-dataset',title:'Fictional transport roster',sourceApp:'fixture',sourceKind:'app_data',text:'Synthetic train timetable archive.',sensitivity:'internal'});
 const ids=Array.from({length:2055},(_,i)=>'record-lead-'+String(i).padStart(5,'0'));
 const target=ids.at(-1)!;
 db.transaction(()=>{
  for(const id of ids)store.upsertWorldMemoryObject({id,kind:'evidence',displayLabel:id===target?'Cycling safety study':'Train timetable '+id,description:id===target?'Protected bicycle lanes reduce injury from collisions.':'Generic railway schedules.',reviewStatus:'verified'},{sourceId:packet.source.id});
 })();
 let reads=0,embeds=0;
 const provider=createFixtureEmbeddingProvider(256);
 const counting={...provider,embed:async(...args:Parameters<typeof provider.embed>)=>{if(args[2]?.priority!=='interactive')embeds+=args[0].length;return provider.embed(...args);}};
 const port=createCanonicalMemoryPort({db,readRecord:q=>{reads++;return store.readMemoryRecord(q) as any;},readOriginal:()=>{throw Error('No original');}});
 assert.equal(port.eligibleSources(50).find(source=>source.sourceId===packet.source.id)?.objectIds.length,100,'fixture crosses the large body-source guard');
 assert.equal(port.recordLeads!(ids.slice(0,401)).length,401,'lead record reads larger than 400 use correctly bound batches');
 const indexStore=new EmbeddingIndexStore(db,provider.contract);
 let indexer=new EmbeddingIndexer(indexStore,counting,port);indexer.setEnabled(true);
 const first=await indexer.runLeads(37);
 assert.equal(first.leads,37);assert.ok(!first.exhausted);
 // A restart resumes the lead checkpoint, and repeats neither the first vectors nor body reads.
 indexer=new EmbeddingIndexer(indexStore,counting,port);
 let exhausted=false,runs=0;
 while(!exhausted&&runs++<30){
  const run=await indexer.runLeads(120);
  assert.ok(run.leads<=120&&run.checked<=2000);
  exhausted=run.exhausted;
 }
 assert.ok(exhausted);assert.ok(indexer.leadPassCompletedAt()>0);
 assert.equal(reads,0,'lead indexing never decrypts passage text');
 const leadCount=()=>Number((db.prepare("SELECT COUNT(*) n FROM memory_embedding_items WHERE target_kind='lead'").get() as {n:number}).n);
 assert.ok(leadCount()>=ids.length);assert.equal(embeds,leadCount(),'one inference per distinct unchanged lead across restart');
 const quietScan=await indexer.runLeads(120);
 assert.deepEqual(quietScan,{leads:0,checked:2000,exhausted:false},'unchanged lead scan has a hard 2,000-ID window');
 indexer=new EmbeddingIndexer(indexStore,counting,port);
 const tail=await indexer.runLeads(120);
 assert.ok(tail.exhausted&&tail.checked<100&&tail.leads===0,'restart resumes even a scan window with no vectors to write');
 assert.equal(embeds,leadCount(),'quiet scan needs no model calls');
 const find=async()=>await indexer.search({modality:'text',role:'query',text:'Protected bicycle lanes reduce injury from collisions'},{limit:5});
 const hit=(await find()).find(row=>row.objectId===target);
 assert.ok(hit?.matches.some(match=>match.locator.lead),'record beyond source body bind cap is searchable with its own lead');
 assert.ok(indexStore.recordVectors([target]).has(target));
 await indexer.run(25);
 assert.equal((await find()).find(row=>row.objectId===target)?.matches[0].locator.lead,true,'finishing a source body does not retire independent record leads');

 indexer.markChangesFrom(new Date().toISOString());
 await new Promise(resolve=>setTimeout(resolve,5));
 store.upsertWorldMemoryObject({id:target,kind:'evidence',displayLabel:'Offshore turbine maintenance',description:'Service crews repair offshore wind generators.',reviewStatus:'verified'},{sourceId:packet.source.id});
 assert.ok(!(await find()).some(row=>row.objectId===target),'old title/summary lead is hidden immediately after a canonical edit');
 assert.equal(indexStore.recordVectors([target]).has(target),false,'raw projection cannot return a stale title/summary lead');
 assert.equal(indexer.recordVectors([target]).has(target),false,'name-sense ranking cannot use a stale lead');
 const changed=await indexer.runChanged(25);
 assert.ok(changed.indexed>=1,'record-only edit refreshes its lead independently of the already-complete source body');
 const refreshed=await indexer.search({modality:'text',role:'query',text:'Service crews repair offshore wind generators'},{limit:5});
 assert.ok(refreshed.some(row=>row.objectId===target&&row.matches.some(match=>match.locator.lead)));
 db.prepare("UPDATE intel_world_memory_objects SET review_status='rejected' WHERE id=?").run(target);
 assert.ok(!(await indexer.search({modality:'text',role:'query',text:'Service crews repair offshore wind generators'},{limit:5})).some(row=>row.objectId===target),'rejected record cannot keep serving its lead');

 // Source and record ties must preserve every row even across small change pages. Include repeated labels
 // (with case variants) to exercise the record index's second and third ordering keys.
 const stamp='2099-01-01T00:00:00.000Z';
 const tieSources:string[]=[];
 for(let i=0;i<45;i++){
  const receipt=store.ingestWorldMemoryPacket({id:'tie-'+i,title:'Fixture source '+i,sourceApp:'fixture',sourceKind:'app_data',text:'Fixture.',sensitivity:'internal'});
  tieSources.push(receipt.source.id);
 }
 db.prepare("UPDATE intel_world_memory_sources SET updated_at=? WHERE id LIKE 'tie-%'").run(stamp);
 db.prepare("UPDATE intel_world_memory_objects SET updated_at=?,display_label=CASE WHEN rowid%2=0 THEN 'Repeated label' ELSE 'REPEATED LABEL' END WHERE id LIKE 'record-lead-%'").run(stamp);
 let cursor:ChangeCursor={sources:stamp,objects:stamp},more=true,windows=0;
 const seenObjects=new Set<string>(),seenSources=new Set<string>();
 while(more&&windows++<130){
  const page=port.changedSources!(cursor,17);
  for(const id of page.objectIds||[]){assert.ok(!seenObjects.has(id),'a record change cursor repeats an already-consumed row');seenObjects.add(id);}
  for(const id of page.sourceIds)if(tieSources.includes(id))seenSources.add(id);
  cursor=page.next;more=page.more;
 }
 assert.ok(!more,'tie-heavy change scan makes complete bounded progress');
 assert.deepEqual([...seenObjects].sort(),ids);
 assert.deepEqual([...seenSources].sort(),tieSources.sort());
 console.log('Record lead coverage: large source, restart, binding batches, exact current record edit and review, tie-safe bounded change pages.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
