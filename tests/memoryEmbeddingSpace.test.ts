import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import Database from 'better-sqlite3';
import {EMBEDDINGGEMMA_2_CONTRACT,chunkText,embeddingPipelineFor,embeddingSpaceId,formatTextInput,validateEmbedding,sha256} from '../src/platform/memory/server/embedding/embeddingSpace';
import {EmbeddingIndexStore} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {EmbeddingIndexer} from '../src/platform/memory/server/embedding/embeddingIndexer';
import {createFixtureEmbeddingProvider,type EmbeddingProvider} from '../src/platform/memory/server/embedding/embeddingProvider';
import {decodeAudioWindows} from '../src/platform/memory/server/embedding/mediaDecode';
import type {CanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';

// Contract: a changed model, dtype or dimension is a different space.
assert.equal(embeddingSpaceId(EMBEDDINGGEMMA_2_CONTRACT),embeddingSpaceId({...EMBEDDINGGEMMA_2_CONTRACT,modalities:[...EMBEDDINGGEMMA_2_CONTRACT.modalities].reverse()}));
assert.notEqual(embeddingSpaceId(EMBEDDINGGEMMA_2_CONTRACT),embeddingSpaceId({...EMBEDDINGGEMMA_2_CONTRACT,dimensions:256}));
assert.notEqual(embeddingSpaceId(EMBEDDINGGEMMA_2_CONTRACT),embeddingSpaceId({...EMBEDDINGGEMMA_2_CONTRACT,dtype:'q8'}));

// Strict vectors: no padding, truncation, NaN or zero vectors; output is unit length.
assert.throws(()=>validateEmbedding(new Float32Array(384),768),/384 dimensions/);
assert.throws(()=>validateEmbedding(Float32Array.from({length:4},(_,i)=>i===1?Number.NaN:1),4),/non-finite/);
assert.throws(()=>validateEmbedding(new Float32Array(4),4),/zero vector/);
const unit=validateEmbedding([3,4,0,0],4);assert.ok(Math.abs(Math.hypot(...unit)-1)<1e-6);

// Model-card prompts: text gets task prefixes, documents get titles.
assert.equal(formatTextInput('query','  red   planet '),'task: search result | query: red planet');
assert.equal(formatTextInput('document','Mars is red.'),'title: none | text: Mars is red.');
assert.equal(formatTextInput('document','Mars is red.','Planets'),'title: Planets | text: Mars is red.');

// Every supported file family routes to its pipeline; unknown binaries are explicit.
for(const [mime,name,pipeline] of [
 ['image/jpeg','a.jpg','image'],['image/heic','a.heic','image'],['application/octet-stream','scan.tiff','image'],
 ['audio/mpeg','memo.mp3','audio'],['audio/wav','a.wav','audio'],['application/octet-stream','a.flac','audio'],
 ['video/mp4','clip.mp4','video'],['video/quicktime','clip.mov','video'],
 ['application/pdf','report.pdf','pdf'],['text/markdown','notes.md','text'],['application/json','data.json','text'],
 ['application/octet-stream','main.ts','text'],['text/csv','rows.csv','text'],['image/svg+xml','logo.svg','text'],
 ['application/zip','bundle.zip','unsupported'],
] as const)assert.equal(embeddingPipelineFor(mime,name),pipeline,name);

// Chunking stays bounded and overlaps.
const long=('Paragraph about sanctions and shipping. ').repeat(600);
const chunks=chunkText(long);
assert.ok(chunks.length>1&&chunks.every(chunk=>chunk.text.length<=6_000));
assert.ok(chunks[1].start<chunks[0].end,'adjacent chunks overlap');
assert.deepEqual(chunkText('   '),[]);

// Store and indexer over an isolated database with a deterministic fixture provider.
const fixture=createFixtureEmbeddingProvider(256);
let embedCalls=0;
const counted:EmbeddingProvider={contract:fixture.contract,availability:()=>fixture.availability(),embed:async(inputs,signal)=>{embedCalls+=inputs.length;return fixture.embed(inputs,signal);}};
const db=new Database(':memory:');
const store=new EmbeddingIndexStore(db,counted.contract);
const pngBytes=new Uint8Array(Buffer.from('89504e470d0a1a0a'+'00'.repeat(64)+'a1b2c3d4'.repeat(40),'hex'));
const sources=new Map([
 ['src-tanker',{title:'Tanker seized in the Strait of Hormuz',objectIds:['obj-tanker'],text:'Iranian forces seized an oil tanker in the Strait of Hormuz on Tuesday, shipping insurers said.'}],
 ['src-chip',{title:'Chip export rules tighten',objectIds:['obj-chip'],text:'New semiconductor export controls restrict advanced lithography equipment shipments.'}],
 ['wm_original:img-1',{title:'harbor.png',objectIds:['obj-photo'],text:''}],
 ['wm_original:zip-1',{title:'bundle.zip',objectIds:['obj-zip'],text:''}],
]);
const withdrawn=new Set<string>();
const port:CanonicalMemoryPort={
 eligibleSources:(limit,after='')=>[...sources].sort(([a],[b])=>a.localeCompare(b)).filter(([id])=>id>after&&!withdrawn.has(id)).slice(0,limit).map(([sourceId,row])=>({sourceId,title:row.title,objectIds:row.objectIds,revision:sha256(JSON.stringify(row)),...(sourceId.startsWith('wm_original:')?{originalId:sourceId.slice(12)}:{})})),
 sourceText:(sourceId)=>{const row=sources.get(sourceId)!;return {chunks:row.text?[{chunkId:sourceId+':c0',chunkIndex:0,text:row.text,title:row.title}]:[],next:1,hasMore:false};},
 original:(id)=>id==='img-1'?{name:'harbor.png',mimeType:'image/png',bytes:pngBytes}:id==='zip-1'?{name:'bundle.zip',mimeType:'application/zip',bytes:new Uint8Array([1,2,3])}:null,
 activeSourceIds:(ids)=>new Set(ids.filter(id=>sources.has(id)&&!withdrawn.has(id))),
 sourceVersions:(ids)=>new Map(ids.filter(id=>sources.has(id)&&!withdrawn.has(id)).map(id=>[id,sha256(JSON.stringify(sources.get(id)))])),
};
const indexer=new EmbeddingIndexer(store,counted,port);

await assert.rejects(indexer.run(10),/semantic index is off/,'indexing never starts while the index is off');
indexer.setEnabled(true);
const first=await indexer.run(10);
assert.deepEqual({sources:first.sources,indexed:first.indexed,skipped:first.skipped,failed:first.failed},{sources:4,indexed:3,skipped:1,failed:0});
const callsAfterFirst=embedCalls;
const second=await indexer.run(10);
assert.equal(second.sources,0,'already-indexed sources are not re-read');
assert.equal(embedCalls,callsAfterFirst,'no repeated model work');

const textHits=await indexer.search({modality:'text',role:'query',text:'oil tanker seized Hormuz shipping'},{limit:5});
assert.equal(textHits[0]?.objectId,'obj-tanker','text query finds the canonical record');
assert.equal(textHits[0].matches[0].modality,'text');
const imageHits=await indexer.search({modality:'image',image:pngBytes,mimeType:'image/png'},{limit:5,modalities:['image']});
assert.deepEqual(imageHits.map(hit=>hit.objectId),['obj-photo'],'image query with modality filter');
const status=store.status();
assert.equal(status.sources,4);
assert.ok(status.counts.some(row=>row.status==='skipped'&&row.modality==='text'),'unsupported format recorded as skipped, not dropped');

// Withdrawal wins immediately at query time, then the sweep removes vectors.
withdrawn.add('src-tanker');
assert.ok(!(await indexer.search({modality:'text',role:'query',text:'oil tanker seized Hormuz'},{limit:5})).some(hit=>hit.objectId==='obj-tanker'));
assert.equal(store.removeSource('src-tanker'),1);

// A source edit hides old results immediately, is re-indexed, and survives a
// fresh indexer over the same database without redundant inference.
sources.get('src-chip')!.text='Revised chip export controls and semiconductor rules.';
assert.ok(!(await indexer.search({modality:'text',role:'query',text:'semiconductor'},{limit:5})).some(hit=>hit.objectId==='obj-chip'));
assert.equal((await indexer.run(10)).sources,1);
assert.equal((db.prepare("SELECT COUNT(*) n FROM memory_embedding_items WHERE target_id='src-chip:c0'").get() as {n:number}).n,1);
const restarted=new EmbeddingIndexer(new EmbeddingIndexStore(db,counted.contract),counted,port);
assert.equal((await restarted.run(10)).sources,0);
assert.ok((await restarted.search({modality:'text',role:'query',text:'semiconductor'},{limit:5})).some(hit=>hit.objectId==='obj-chip'));

// An inference failure does not create a permanent 'indexed' tombstone. Retry
// can finish the current revision; an off switch blocks programmatic reads too.
sources.get('src-chip')!.text+=' Updated after failure.';
const broken=new EmbeddingIndexer(store,{...counted,embed:async()=>{throw Error('fixture model unavailable');}},port);
assert.equal((await broken.run(10)).failed,1);
assert.equal((await indexer.run(10)).failed,0);
indexer.setEnabled(false);
await assert.rejects(indexer.search({modality:'text',role:'query',text:'semiconductor'},{limit:5}),/index is off/);
indexer.setEnabled(true);
assert.throws(()=>store.upsert({sourceId:'x',objectIds:[],targetKind:'chunk',targetId:'x',modality:'text',locator:{},contentSha256:'x'},new Float32Array(768)),/requires 256/,'wrong-dimension vectors are rejected');

// Real ffmpeg audio decoding when available: mono 16 kHz float32 windows.
if(spawnSync('ffmpeg',['-version']).status===0){
 const wav=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=2','-ac','2','-ar','44100','-f','wav','pipe:1'],{maxBuffer:16*1024*1024}).stdout;
 const windows=await decodeAudioWindows(new Uint8Array(wav));
 assert.equal(windows.length,1);
 assert.ok(Math.abs(windows[0].samples.length-32_000)<=400,'2 s at 16 kHz mono');
 assert.ok(windows[0].endSeconds>1.9&&windows[0].endSeconds<2.1);
}

// HTTP boundary: off by default, explicit enable, explicit index run, text and image search.
{
 const express=(await import('express')).default;
 const {registerMemoryEmbeddingRoutes}=await import('../src/platform/memory/server/embedding/embeddingRoutes');
 const httpDb=new Database(':memory:'),httpStore=new EmbeddingIndexStore(httpDb,counted.contract),httpIndexer=new EmbeddingIndexer(httpStore,counted,port);
 const app=express(),pass=(_req:unknown,_res:unknown,next:()=>void)=>next();
 registerMemoryEmbeddingRoutes(app,pass as any,pass as any,{store:httpStore,indexer:httpIndexer,provider:counted});
 const server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));
 const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/world-memory/embeddings';
 try{
  const off=await (await fetch(base+'/status')).json();
  assert.equal(off.settings.enabled,false);assert.equal(off.runtime.available,false,'model is not loaded while off');
  assert.equal((await fetch(base+'/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'tanker'})})).status,409);
  await fetch(base+'/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:true})});
  assert.equal((await fetch(base+'/index',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scope:'private'})})).status,400,'unknown scope is rejected before model work');
  const run=await (await fetch(base+'/index',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({limit:10})})).json();
  assert.ok(run.report.indexed>=2);
  const text=await (await fetch(base+'/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'semiconductor export controls lithography'})})).json();
  assert.equal(text.results[0].objectId,'obj-chip');
  const image=await (await fetch(base+'/search?modalities=image',{method:'POST',headers:{'Content-Type':'image/png'},body:pngBytes})).json();
  assert.equal(image.results[0].objectId,'obj-photo');
  assert.equal((await fetch(base+'/search',{method:'POST',headers:{'Content-Type':'application/zip'},body:new Uint8Array([1])})).status,415);
  // Through the shared canonical search the panel's 'Similarity' stays the best
  // passage cosine score, not the rank-fusion ordering score.
  const {registerUnifiedMemorySearchRoute}=await import('../src/platform/memory/server/search/unifiedMemorySearch');
  registerUnifiedMemorySearchRoute(express(),pass as any,{
   catalog:async(query:any)=>({objects:(query.objectIds||[]).map((id:string)=>({id,kind:'evidence',displayLabel:id})),graphRevision:1} as any),
   resolveRedirects:ids=>new Map(ids.map(id=>[id,id])),
   semantic:{enabled:true,search:(input,options,signal)=>httpIndexer.search(input,options,signal),similar:(id,options)=>httpIndexer.similar(id,options)},
  });
  const canonical=await (await fetch(base+'/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'semiconductor export controls lithography'})})).json();
  assert.equal(canonical.results[0].objectId,'obj-chip');
  assert.equal(canonical.results[0].score,Math.max(...canonical.results[0].matches.map((match:{score:number})=>match.score)));
  assert.equal(canonical.results[0].score,text.results[0].score,'same similarity as the direct index search');
  const keyword={id:'keyword-only',kind:'evidence',subtype:'article',displayLabel:'Cycling safety',description:'Protected lanes'};
  registerUnifiedMemorySearchRoute(express(),pass as any,{
   catalog:async(query:any)=>({objects:query.objectIds?.includes(keyword.id)?[keyword]:[],exactMatches:[],graphRevision:1} as any),
   resolveRedirects:ids=>new Map(ids.map(id=>[id,id])),
   lexical:()=>[{id:keyword.id,score:8,coverage:1}],
   semantic:{enabled:true,search:async()=>[],similar:()=>[]},
  });
  const fallback=await (await fetch(base+'/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'Cycling safety'})})).json();
  assert.equal(fallback.lanes.meaning,'empty');
  assert.deepEqual(fallback.results.map((row:any)=>[row.objectId,row.lanes,row.score]),[[keyword.id,['keyword'],null]],'keyword fallback carries no invented cosine score');

 }finally{server.close();}
}

console.log('Unified Memory embedding space: strict contract, all-format routing, idempotent store, explicit indexing, cross-modal search, withdrawal and audio decoding passed with '+store.vectorBackend+'.');
