import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {EmbeddingIndexStore} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {EmbeddingIndexer} from '../src/platform/memory/server/embedding/embeddingIndexer';
import {createFixtureEmbeddingProvider, type EmbeddingProvider} from '../src/platform/memory/server/embedding/embeddingProvider';
import type {CanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';

// The port advances its change cursor as the real change reader does. A changed long source must resume before
// that cursor moves, including after a restart. All vectors are deterministic local fixtures.
const fixture=createFixtureEmbeddingProvider(256);
const old={sources:'2026-01-01',objects:'2026-01-01'},next={sources:'2026-01-02',objects:'2026-01-02'};
const rows=['long','short'].map(sourceId=>({sourceId,title:sourceId,objectIds:[`obj-${sourceId}`],revision:'r1'}));
let broken=false;
const port={
 eligibleSources:()=>[],
 eligibleSourcesByIds:(ids:string[])=>rows.filter(row=>ids.includes(row.sourceId)),
 changedSources:(cursor:typeof old)=>({sourceIds:cursor.sources===old.sources?rows.map(row=>row.sourceId):[],next,more:false}),
 sourceText:(sourceId:string,_objectId:string,range={from:0,max:64})=>{
  if(broken&&sourceId==='long')return {chunks:[],next:range.from,hasMore:true};
  const count=sourceId==='long'?150:1,end=Math.min(count,range.from+range.max);
  return {chunks:Array.from({length:end-range.from},(_,i)=>({chunkId:`${sourceId}:${range.from+i}`,chunkIndex:range.from+i,text:`Passage ${sourceId} ${range.from+i}`})),next:end,hasMore:end<count};
 },
 original:()=>null,activeSourceIds:(ids:string[])=>new Set(ids),sourceVersions:(ids:string[])=>new Map(ids.map(id=>[id,'r1'])),
} as CanonicalMemoryPort;

{
 const db=new Database(':memory:'),store=new EmbeddingIndexStore(db,fixture.contract);
 let indexer=new EmbeddingIndexer(store,fixture,port);indexer.setEnabled(true);indexer.markChangesFrom(old.sources);
 const cursor=()=>JSON.parse(store.setting('changeCursor:'+store.spaceId)!);
 const first=await indexer.runChanged(25);
 assert.equal(first.partial,1);assert.equal(first.more,true);assert.deepEqual(cursor(),old);
 assert.equal(store.sourceState('short')?.status,'complete');
 indexer=new EmbeddingIndexer(store,fixture,port);
 const second=await indexer.runChanged(25);
 assert.equal(second.partial,1);assert.deepEqual(cursor(),old,'restart retains the original change point');
 const third=await indexer.runChanged(25);
 assert.equal(third.partial,0);assert.equal(third.more,false);assert.deepEqual(cursor(),next);
 assert.equal(store.sourceState('long')?.status,'complete');
 assert.equal((db.prepare("SELECT COUNT(*) n FROM memory_embedding_items WHERE source_id='long' AND status='indexed'").get() as {n:number}).n,150);
 const quiet=await indexer.runChanged(25);assert.equal(quiet.sources,0,'completed IDs are not embedded again');
 db.close();
}

// A bad paging adapter cannot hold the oldest cursor in a fast loop forever. Its failure remains visible in the
// report and source state; the cursor can proceed and a later full pass can recheck the failed source.
{
 const db=new Database(':memory:'),store=new EmbeddingIndexStore(db,fixture.contract),indexer=new EmbeddingIndexer(store,fixture,port);
 indexer.setEnabled(true);indexer.markChangesFrom(old.sources);broken=true;
 assert.equal((await indexer.runChanged(25)).partial,1);
 const stalled=await indexer.runChanged(25);
 assert.equal(stalled.partial,0);assert.equal(stalled.failed,1);assert.match(stalled.errors[0],/could not advance/);
 assert.equal(store.sourceState('long')?.status,'failed');assert.deepEqual(JSON.parse(store.setting('changeCursor:'+store.spaceId)!),next);
 broken=false;db.close();
}

// Retryable queue, unavailable-worker and timeout errors keep all changed IDs behind the old cursor.
for(const code of [429,503,504]){
 const db=new Database(':memory:'),store=new EmbeddingIndexStore(db,fixture.contract);let fail=true;
 const provider:EmbeddingProvider={contract:fixture.contract,availability:()=>fixture.availability(),embed:async(inputs,signal,options)=>{
  if(fail){fail=false;throw Object.assign(Error(`fixture ${code}`),{statusCode:code});}
  return fixture.embed(inputs,signal,options);
 }};
 const indexer=new EmbeddingIndexer(store,provider,port);indexer.setEnabled(true);indexer.markChangesFrom(old.sources);
 const failed=await indexer.runChanged(25);
 assert.equal(failed.stoppedEarly,true);assert.equal(failed.failed,1);assert.deepEqual(JSON.parse(store.setting('changeCursor:'+store.spaceId)!),old);
 for(let pass=0;pass<4;pass++){const result=await indexer.runChanged(25);if(!result.more)break;}
 assert.equal(store.sourceState('long')?.status,'complete',String(code));assert.equal(store.sourceState('short')?.status,'complete',String(code));
 assert.deepEqual(JSON.parse(store.setting('changeCursor:'+store.spaceId)!),next);db.close();
}

// A large batch stops at the first pressured source instead of proceeding into subsequent 25-source slices.
{
 const db=new Database(':memory:'),store=new EmbeddingIndexStore(db,fixture.contract);let attempts=0;
 const many=Array.from({length:30},(_,i)=>({sourceId:`s${i}`,title:`s${i}`,objectIds:[`o${i}`],revision:'r1'}));
 const largePort={...port,changedSources:()=>({sourceIds:many.map(row=>row.sourceId),next,more:false}),eligibleSourcesByIds:(ids:string[])=>many.filter(row=>ids.includes(row.sourceId))};
 const provider:EmbeddingProvider={contract:fixture.contract,availability:()=>fixture.availability(),embed:async()=>{attempts++;throw Object.assign(Error('busy'),{statusCode:429});}};
 const indexer=new EmbeddingIndexer(store,provider,largePort);indexer.setEnabled(true);indexer.markChangesFrom(old.sources);
 const result=await indexer.runChanged(100);assert.equal(result.stoppedEarly,true);assert.equal(attempts,1);assert.equal(result.sources,1);db.close();
}

// Aborting at the boundary between 25-source slices must not commit the cursor past the unvisited slice.
{
 const db=new Database(':memory:'),store=new EmbeddingIndexStore(db,fixture.contract),controller=new AbortController();let checked=0;
 const many=Array.from({length:30},(_,i)=>({sourceId:`s${i}`,title:`s${i}`,objectIds:[`o${i}`],revision:'r1'}));
 const cancelPort={...port,changedSources:()=>({sourceIds:many.map(row=>row.sourceId),next,more:false}),eligibleSourcesByIds:(ids:string[])=>many.filter(row=>ids.includes(row.sourceId)),sourceVersions:(ids:string[])=>{if(++checked===25)controller.abort();return new Map(ids.map(id=>[id,'r1']));}};
 const indexer=new EmbeddingIndexer(store,fixture,cancelPort);indexer.setEnabled(true);indexer.markChangesFrom(old.sources);
 const result=await indexer.runChanged(100,controller.signal);assert.equal(result.stoppedEarly,true);assert.deepEqual(JSON.parse(store.setting('changeCursor:'+store.spaceId)!),old);db.close();
}

// A caller that is already cancelled cannot advance even an empty change cursor.
{
 const db=new Database(':memory:'),store=new EmbeddingIndexStore(db,fixture.contract),controller=new AbortController();
 const emptyPort={...port,changedSources:()=>({sourceIds:[],next,more:false})};
 const indexer=new EmbeddingIndexer(store,fixture,emptyPort);indexer.setEnabled(true);indexer.markChangesFrom(old.sources);controller.abort();
 const result=await indexer.runChanged(25,controller.signal);assert.equal(result.stoppedEarly,true);assert.deepEqual(JSON.parse(store.setting('changeCursor:'+store.spaceId)!),old);db.close();
}
{
 const db=new Database(':memory:'),store=new EmbeddingIndexStore(db,fixture.contract),controller=new AbortController(),indexer=new EmbeddingIndexer(store,fixture,port);
 indexer.setEnabled(true);controller.abort();
 assert.equal((await indexer.runChanged(25,controller.signal)).stoppedEarly,true);
 assert.equal(store.setting('changeCursor:'+store.spaceId),undefined);db.close();
}
console.log('Changed embedding sources resume, keep IDs through retryable failures, and stop on a stalled checkpoint.');
