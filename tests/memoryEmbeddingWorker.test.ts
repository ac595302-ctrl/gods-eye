import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createEmbeddingModelWorker} from '../src/platform/memory/server/embedding/embeddingModelWorker';
import {createEmbeddingModelRuntime} from '../src/platform/memory/server/embedding/embeddingModelRuntime';
import {EMBEDDINGGEMMA_2_CONTRACT} from '../src/platform/memory/server/embedding/embeddingSpace';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-model-worker-test-'));
await writeFile(path.join(root,'fixture.cjs'),`process.on('message',job=>setTimeout(()=>process.send({id:job.id,vectors:[new Float32Array([1,0])]}),job.inputs[0].text==='hold'?1000:5));`);
let started=0,terminated=0;
const provider=createEmbeddingModelWorker({cacheDir:root,allowDownload:false,contract:EMBEDDINGGEMMA_2_CONTRACT,idleMs:60_000,mediaIdleMs:20,
 workerFactory:()=>{
  started++;
  const worker=fork(path.join(root,'fixture.cjs'),[],{execArgv:[],serialization:'advanced',stdio:['ignore','ignore','ignore','ipc']});
  worker.once('exit',()=>terminated++);return worker;
 },
});
const text=(value:string)=>[{modality:'text' as const,role:'query' as const,text:value}];
try {
 const status=await provider.availability();
 assert.equal(status.available,false);assert.equal(started,0,'status must never start inference');
 const controller=new AbortController();
 const active=provider.embed(text('hold'),controller.signal);
 const activeRejected=assert.rejects(active,/cancel fixture/);
 const queued=[provider.embed(text('next')),provider.embed(text('next')),provider.embed(text('next'))];
 await assert.rejects(provider.embed(text('overflow')),/queue is full/);
 // F-054: a foreground search is never refused by full background work and runs first.
 const order:string[]=[];
 queued.forEach((job,index)=>void job.then(()=>order.push('background-'+index)));
 const search=provider.embed(text('search'),undefined,{priority:'interactive'}).then(vectors=>{order.push('search');return vectors;});
 const searchAgain=provider.embed(text('search again'),undefined,{priority:'interactive'});
 await assert.rejects(provider.embed(text('third search'),undefined,{priority:'interactive'}),/queue is full/,'two reserved interactive slots (a warm-up and a search), still bounded');
 controller.abort(Error('cancel fixture'));
 await activeRejected;
 assert.equal((await Promise.all(queued)).length,3,'queued work restarts after active cancellation');
 await search;await searchAgain;
 assert.equal(order[0],'search','interactive search runs ahead of queued indexing');
 assert.ok(started>=2);assert.ok(terminated>=1);
 assert.equal(started-terminated,1,'the text worker stays warm');
 await provider.embed([{modality:'image',image:Uint8Array.from([1]),mimeType:'image/png'}]);
 const releasedBy=Date.now()+2000;
 while(terminated!==started&&Date.now()<releasedBy)await new Promise(resolve=>setTimeout(resolve,15));
 assert.equal(terminated,started,'the media worker releases native sessions using its shorter idle window');
 const pending=provider.embed(text('hold'));
 const stopped=assert.rejects(pending,/stopped/);
 await provider.dispose?.();await stopped;
 assert.equal(terminated,started,'off/dispose waits for worker exit');

 // The model takes about 1 GB while loaded (29 Nov 2026): after indexing alone it is released in seconds and loads tuned
 // for passages; after a search it stays for the next one, and indexing joins that worker.
 {
  await writeFile(path.join(root,'tuned.cjs'),`process.on('message',job=>process.send({id:job.id,vectors:job.inputs.map(()=>[job.options.tuning==='indexing'?1:2,0])}));`);
  let live=0,starts=0;
  const tuned=createEmbeddingModelWorker({cacheDir:root,allowDownload:false,contract:EMBEDDINGGEMMA_2_CONTRACT,idleMs:400,indexingIdleMs:30,
   workerFactory:()=>{starts++;live++;const worker=fork(path.join(root,'tuned.cjs'),[],{execArgv:[],serialization:'json',stdio:['ignore','ignore','ignore','ipc']});worker.once('exit',()=>live--);return worker;}});
  const until=async(done:()=>boolean,ms:number)=>{const end=Date.now()+ms;while(!done()&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,10));return done();};
  try{
   assert.equal((await tuned.embed(text('passage')))[0][0],1,'indexing loads the model tuned for passages');
   assert.equal(await until(()=>live===0,1500),true,'released soon after indexing alone');
   assert.equal((await tuned.embed(text('query'),undefined,{priority:'interactive'}))[0][0],2,'a search loads it tuned for queries');
   assert.equal((await tuned.embed(text('passage')))[0][0],2,'indexing joins the loaded worker');assert.equal(starts,2);
   await new Promise(resolve=>setTimeout(resolve,120));assert.equal(live,1,'it stays for the next search, past the indexing window');
   assert.equal(await until(()=>live===0,2000),true,'and is released after the search window');
  }finally{await tuned.dispose?.();}
 }

 // Check actual IPC ordering, including bursts within a single background job.
 {
  const calls:{at:number;text:string}[]=[];
  let visible=true;
  await writeFile(path.join(root,'paced.cjs'),`process.on('message',job=>process.send({id:job.id,vectors:job.inputs.map(()=>[1,0])}));`);
  const paced=createEmbeddingModelWorker({cacheDir:root,allowDownload:false,contract:EMBEDDINGGEMMA_2_CONTRACT,foreground:()=>visible,
   workerFactory:()=>{
    const child=fork(path.join(root,'paced.cjs'),[],{execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
    const send=child.send.bind(child);
    child.send=((message:any,callback:any)=>{
     calls.push({at:performance.now(),text:message.inputs[0].text});
     return send(message,callback);
    }) as typeof child.send;
    return child;
   }});
  try{
   await paced.embed(text('first'));
   const pending=paced.embed([...text('long'.repeat(800)),...text('last')]);
   assert.equal(calls.length,1,'background waits');
   await paced.embed(text('search'),undefined,{priority:'interactive'});
   assert.equal(calls[1].text,'search','priority query skips the pause');
   assert.equal((await pending).length,2);
   assert.ok(calls[3].at-calls[2].at>=249,'a single large job also yields');
   const abort=new AbortController();
   const cancelled=paced.embed(text('aborted'),abort.signal);
   abort.abort();await assert.rejects(cancelled,/abort/i);
   visible=false;const hidden=paced.embed(text('hidden'));
   assert.equal(calls.at(-1)?.text,'hidden','hidden work can start immediately');
   await hidden;assert.equal(calls.length,5);
  }finally{await paced.dispose?.();}
 }

 // A process that holds too much memory after indexing ends; the next passage gets a new one (20 Dec 2026).
 {
  await writeFile(path.join(root,'grown.cjs'),`process.on('message',job=>process.send({id:job.id,vectors:job.inputs.map(()=>[1,0]),rss:job.inputs[0].text==='large'?3e9:6e8}));`);
  let starts=0;
  const grown=createEmbeddingModelWorker({cacheDir:root,allowDownload:false,contract:EMBEDDINGGEMMA_2_CONTRACT,
   workerFactory:()=>{starts++;return fork(path.join(root,'grown.cjs'),[],{execArgv:[],serialization:'json',stdio:['ignore','ignore','ignore','ipc']});}});
  try{
   await grown.embed(text('small'));await grown.embed(text('small'));assert.equal(starts,1);
   await grown.embed(text('large'));await grown.embed(text('small'));assert.equal(starts,2,'indexing continues in a new process');
   await grown.embed(text('large'),undefined,{priority:'interactive'});await grown.embed(text('small'));assert.equal(starts,2,'a search keeps its loaded model');
  }finally{await grown.dispose?.();}
 }

 // Real installed Transformers runtime, empty cache, networking intercepted.
 // No model weights or credentials: local-only must fail before any fetch.
 const originalFetch=globalThis.fetch;let networkCalls=0;
 globalThis.fetch=async()=>{networkCalls++;throw Error('unexpected network');};
 try {
  const local=createEmbeddingModelRuntime({cacheDir:root,allowDownload:false,contract:EMBEDDINGGEMMA_2_CONTRACT});
  await assert.rejects(local.embed(text('offline check')),/local|remote|not found|not present/i);
  assert.equal(networkCalls,0,'download permission is enforced by the actual runtime');
 } finally {globalThis.fetch=originalFetch;}
 console.log('Embedding worker: metadata-only status, bounded queue, active cancellation, restart, idle/off release and real offline guard passed.');
} finally {await provider.dispose?.();await rm(root,{recursive:true,force:true});}
