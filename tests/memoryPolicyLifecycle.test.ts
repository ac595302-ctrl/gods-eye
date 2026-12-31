import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {EmbeddingProvider} from '../src/platform/memory/server/embedding/embeddingProvider';

// Item 5 (owner, 2026-10-27): stale vectors after a policy revert, edits,
// withdrawal/restore, grant revocation (sensitivity raised), cancellation and
// restart, on the real canonical schema. No leakage, duplication or resurrection.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-policy-lifecycle-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {createCanonicalMemoryPort}=await import('../src/platform/memory/server/embedding/canonicalMemoryPort');
const {EmbeddingIndexStore}=await import('../src/platform/memory/server/embedding/embeddingIndexStore');
const {EmbeddingIndexer}=await import('../src/platform/memory/server/embedding/embeddingIndexer');
const {createFixtureEmbeddingProvider}=await import('../src/platform/memory/server/embedding/embeddingProvider');
const {planFilesLocalModelMigration,applyFilesLocalModelMigration,revertFilesLocalModelMigration}=await import('../src/platform/memory/server/sources/filesLocalModelMigration');
const file=path.join(root,'workspace.sqlite');
const fixture=createFixtureEmbeddingProvider(256);
let store=new IntelRuntimeStore(file);
const open=(provider:EmbeddingProvider=fixture)=>{
 const db=(store as any).db;
 const port=createCanonicalMemoryPort({db,readRecord:query=>store.readMemoryRecord(query) as any,readOriginal:()=>{throw Error('no original');}});
 const index=new EmbeddingIndexStore(db,fixture.contract);
 const indexer=new EmbeddingIndexer(index,provider,port);indexer.setEnabled(true);
 return {db,indexer};
};
const SOURCE='wm_lifecycle_memo',OBJECT='obj-lifecycle-memo';
const query={modality:'text' as const,role:'query' as const,text:'Harbor pilot boarding schedule for the night tide'};
try{
 store.ingestWorldMemoryEnvelopeV2({schemaVersion:2,producerId:'research-source-retain',originClass:'raw_observation',idempotencyKey:'lifecycle:'+SOURCE,
  packet:{id:SOURCE,title:'Pilot schedule memo',sourceApp:'files',sourceKind:'app_data',scopeKey:'lifecycle:'+SOURCE,sensitivity:'internal',
   text:'Harbor pilot boarding schedule for the night tide, berth four.',metadata:{recordType:'memo'},
   policy:{retention:'indefinite',exportPolicy:'restricted',modelProcessing:'prohibited',piiClassification:'possible'}}} as any,{clientSubmission:false});
 store.upsertWorldMemoryObject({id:OBJECT,kind:'evidence',subtype:'memo',displayLabel:'Pilot schedule memo'} as any,{sourceId:SOURCE,role:'supports'});
 let {db,indexer}=open();
 const vectors=()=>(db.prepare("SELECT COUNT(*) n FROM memory_embedding_items WHERE source_id=?").get(SOURCE) as {n:number}).n;
 const found=async()=>(await indexer.search(query,{limit:5})).some(hit=>hit.objectId===OBJECT);

 await indexer.run(20);
 assert.equal(vectors(),0,'the old default prohibition is never embedded');

 // Owner decision F-066: reviewed apply → local meaning search may read it.
 const applied=applyFilesLocalModelMigration(db,planFilesLocalModelMigration(db).planHash);
 await indexer.run(20);
 assert.ok(vectors()>0);assert.ok(await found(),'local-only is eligible for the local model');

 // Revert: hidden at once, then swept; nothing remains derived from prohibited content.
 revertFilesLocalModelMigration(db,applied.receiptId);
 assert.equal(await found(),false,'revert wins immediately at query time');
 assert.equal((await indexer.run(20)).removed,1);
 assert.equal(vectors(),0,'stale vectors do not survive a policy revert');

 // Re-apply under a new reviewed plan; then an edit hides the old revision until re-indexed.
 applyFilesLocalModelMigration(db,planFilesLocalModelMigration(db).planHash);
 await indexer.run(20);
 const steady=vectors();assert.ok(steady>0&&await found());
 store.updateWorldMemorySource(SOURCE,{title:'Pilot schedule memo (revised)'});
 assert.equal(await found(),false,'an edited source never serves its old revision');
 await indexer.run(20);
 assert.ok(await found());assert.equal(vectors(),steady,'re-indexing replaces, never duplicates');

 // Grant revocation: raising sensitivity removes eligibility and the vectors.
 store.updateWorldMemorySource(SOURCE,{sensitivity:'restricted'});
 assert.equal(await found(),false);
 await indexer.run(20);assert.equal(vectors(),0);
 store.updateWorldMemorySource(SOURCE,{sensitivity:'internal'});
 await indexer.run(20);assert.ok(await found());

 // Withdrawal and restore: no resurrection of old vectors; restore re-indexes once.
 store.deleteWorldMemorySource(SOURCE,{reason:'lifecycle fixture'});
 assert.equal(await found(),false);
 await indexer.run(20);assert.equal(vectors(),0,'withdrawn research leaves no derived vectors');
 store.restoreWorldMemorySource(SOURCE);
 assert.equal(await found(),false,'restore does not resurrect deleted vectors');
 await indexer.run(20);
 assert.ok(await found());assert.equal(vectors(),steady);

 // Cancellation mid-run leaves nothing visible for new content; the next run completes it.
 // (A title-only edit reuses unchanged passage vectors, so it needs no model call.)
 store.ingestWorldMemoryEnvelopeV2({schemaVersion:2,producerId:'research-source-retain',originClass:'raw_observation',idempotencyKey:'lifecycle:new',
  packet:{id:'wm_lifecycle_new',title:'Dredging notice',sourceApp:'files',sourceKind:'app_data',scopeKey:'lifecycle:new',sensitivity:'internal',
   text:'Dredging notice for the harbor channel closes berth two overnight.',metadata:{recordType:'memo'},
   policy:{retention:'indefinite',exportPolicy:'restricted',modelProcessing:'local_only',piiClassification:'possible'}}} as any,{clientSubmission:false});
 store.upsertWorldMemoryObject({id:'obj-lifecycle-new',kind:'evidence',subtype:'memo',displayLabel:'Dredging notice'} as any,{sourceId:'wm_lifecycle_new',role:'supports'});
 const dredging=async()=>(await indexer.search({modality:'text',role:'query',text:'Dredging notice harbor channel berth two'},{limit:5})).some(hit=>hit.objectId==='obj-lifecycle-new');
 const controller=new AbortController();
 const cancelling:EmbeddingProvider={contract:fixture.contract,availability:()=>fixture.availability(),embed:async(inputs,signal,options)=>{controller.abort(Error('fixture stop'));signal?.throwIfAborted();return fixture.embed(inputs,signal,options);}};
 const stopped=await new EmbeddingIndexer((indexer as any).store,cancelling,(indexer as any).memory).run(20,controller.signal);
 assert.equal(stopped.stoppedEarly,true);
 assert.equal(await dredging(),false,'a cancelled run publishes nothing for unfinished content');
 await indexer.run(20);assert.ok(await dredging());

 // Restart over the same database: no redundant model work, same results.
 store.close();store=new IntelRuntimeStore(file);
 let calls=0;
 ({db,indexer}=open({contract:fixture.contract,availability:()=>fixture.availability(),embed:async(inputs,signal,options)=>{if(options?.priority!=='interactive')calls+=inputs.length;return fixture.embed(inputs,signal,options);}}));
 assert.equal((await indexer.run(20)).sources,0);assert.equal(calls,0,'restart does not re-embed unchanged sources');
 assert.ok(await found());assert.equal(vectors(),steady);
 console.log('Memory policy lifecycle: migration apply/revert sweep, edit, sensitivity revocation, withdrawal/restore, cancellation and restart — no leakage, duplication or resurrection.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
