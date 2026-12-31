import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

/** A search by meaning reads the whole vector table (15 to 18 s from a cold disk on the operator's store, 21 Dec 2026).
 * It runs on a background reader and gives the same answer as on the server's own connection. */
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nearest-vectors-')),file=path.join(folder,'memory.sqlite');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');
const {EmbeddingIndexStore}=await import('../src/platform/memory/server/embedding/embeddingIndexStore');
const {EmbeddingIndexer}=await import('../src/platform/memory/server/embedding/embeddingIndexer');
const {EMBEDDINGGEMMA_2_CONTRACT}=await import('../src/platform/memory/server/embedding/embeddingSpace');
const memory=new IntelRuntimeStore(file),db=new Database(file);
const contract={...EMBEDDINGGEMMA_2_CONTRACT,dimensions:128},index=new EmbeddingIndexStore(db,contract as never);
const vector=(seed:number)=>{let value=seed*48271+11;const out=Float32Array.from({length:128},()=>{value=(value*16807)%2147483647;return value/2147483647-.5;}),length=Math.hypot(...out);return out.map(item=>item/length);};
for(let item=0;item<300;item++)index.upsert({sourceId:'s'+item%40,sourceRevision:'r',objectIds:['o'+item%40],targetKind:'chunk',targetId:'t'+item,modality:item%10?'text':'image',locator:{},contentSha256:'h'+item} as never,vector(item));
const reads=new WorldMemoryReadService(memory);
try{
 for(const options of [{limit:12},{limit:6,modalities:['image']},{limit:9,sourceIds:['s3','s4']}]as Array<Record<string,unknown>>){
  const here=index.search(vector(33),options as never),there=await reads.nearestVectors({contract:contract as never,vector:vector(33),options:options as never});
  assert.ok(here.length>0);assert.deepEqual(there,here,JSON.stringify(options));
 }
 // The indexer asks the reader, and searches here only when there is none.
 index.setSetting('enabled','true');
 let asked=0;const port={activeSourceIds:(ids:string[])=>new Set(ids),sourceVersions:(ids:string[])=>new Map(ids.map(id=>[id,'r']))},provider={embed:async()=>[vector(33)]};
 for(let source=0;source<40;source++)index.finishSource('s'+source,'r','partial');
 const input={modality:'text',role:'query',text:'x'} as never;
 const near=new EmbeddingIndexer(index,provider as never,port as never,async(query,options)=>{asked++;return reads.nearestVectors({contract:contract as never,vector:query,options});});
 const plain=new EmbeddingIndexer(index,provider as never,port as never);
 assert.deepEqual(await near.search(input,{limit:5}),await plain.search(input,{limit:5}));
 assert.deepEqual(await near.similarRecords('o7',{limit:5}),plain.similar('o7',{limit:5}));
 assert.equal(asked,2);
 const stopped=new AbortController();stopped.abort(Error('left the page'));
 await assert.rejects(near.search(input,{limit:5},stopped.signal));
}finally{reads.close();db.close();memory.close?.();fs.rmSync(folder,{recursive:true,force:true});}
console.log('nearestVectorsReader ok');
process.exit(0);
