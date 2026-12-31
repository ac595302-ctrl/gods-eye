import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {EmbeddingIndexStore} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {EmbeddingIndexer} from '../src/platform/memory/server/embedding/embeddingIndexer';
import {createFixtureEmbeddingProvider,type EmbeddingProvider} from '../src/platform/memory/server/embedding/embeddingProvider';
import type {CanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';

const deferred=<T>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return {promise,resolve};};
const fixture=createFixtureEmbeddingProvider(256);
const source={sourceId:'source',title:'Harbor observation',objectIds:['object'],revision:'revision-1'};
const memory:CanonicalMemoryPort={
  eligibleSources:(_limit,after='')=>after?[]:[source],
  sourceText:()=>({chunks:[{chunkId:'chunk',chunkIndex:0,text:'Harbor tug arrival.'}],next:1,hasMore:false}),
  original:()=>null,
  activeSourceIds:ids=>new Set(ids),sourceVersions:ids=>new Map(ids.map(id=>[id,source.revision])),
};

for(const action of ['off','cancel','parent-abort'] as const){
  const db=new Database(':memory:');
  try {
    const ready=deferred<{available:boolean}>();let calls=0;
    const provider:EmbeddingProvider={contract:fixture.contract,availability:()=>ready.promise,embed:async inputs=>{calls++;return fixture.embed(inputs);}};
    const store=new EmbeddingIndexStore(db,provider.contract);const indexer=new EmbeddingIndexer(store,provider,memory);
    indexer.setEnabled(true);const parent=new AbortController();
    const run=indexer.run(1,parent.signal);const rejected=assert.rejects(run,/stopped|cancelled by parent/);
    assert.equal(indexer.busy,true,'readiness belongs to the active run');
    await assert.rejects(indexer.run(1),/already in progress/,'no second readiness job');
    if(action==='off'){indexer.setEnabled(false);indexer.setEnabled(true);}
    else if(action==='cancel')indexer.cancel();
    else parent.abort(Error('cancelled by parent'));
    ready.resolve({available:true});await rejected;
    assert.equal(calls,0,action+' before readiness must not start model work');
    assert.equal(indexer.busy,false);
    assert.equal((await indexer.run(1)).indexed,1,'a deliberate later run is usable');
  } finally {db.close();}
}

{
  const db=new Database(':memory:');
  try {
    const entered=deferred<void>();const result=deferred<Float32Array[]>();
    // Deliberately ignores AbortSignal to represent a late native completion.
    const provider:EmbeddingProvider={contract:fixture.contract,availability:async()=>({available:true}),embed:async()=>{entered.resolve();return result.promise;}};
    const store=new EmbeddingIndexStore(db,provider.contract);const indexer=new EmbeddingIndexer(store,provider,memory);
    indexer.setEnabled(true);const run=indexer.run(1);await entered.promise;
    indexer.setEnabled(false);result.resolve([new Float32Array(256).fill(1)]);
    const report=await run;
    assert.equal(report.stoppedEarly,true);assert.equal(report.indexed,0);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM memory_embedding_items').get() as {n:number}).n,0,'late inference does not write after Off');
    assert.equal(indexer.busy,false);
  } finally {db.close();}
}
console.log('Embedding cancellation: owned readiness, exclusive run, Off/Cancel/parent abort, restart and late native completion passed.');
