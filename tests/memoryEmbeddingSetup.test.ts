import assert from 'node:assert/strict';
import express from 'express';
import type {AddressInfo} from 'node:net';
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {registerMemoryEmbeddingRoutes,type EmbeddingSetupStatus} from '../src/platform/memory/server/embedding/embeddingRoutes';
import {createFixtureEmbeddingProvider} from '../src/platform/memory/server/embedding/embeddingProvider';
import {createEmbeddingModelWorker} from '../src/platform/memory/server/embedding/embeddingModelWorker';
import {ensurePinnedModelFiles,modelFilesFor} from '../src/platform/memory/server/embedding/embeddingModelFiles';
import {EMBEDDINGGEMMA_2_CONTRACT} from '../src/platform/memory/server/embedding/embeddingSpace';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-setup-test-'));
const contract=EMBEDDINGGEMMA_2_CONTRACT;
const files=modelFilesFor(true,true);
const options={cacheDir:root,contract,allowDownload:true};
const originalFetch=globalThis.fetch;
const fetched:string[]=[];
let truncate=true;
try{
 // Real file staging with synthetic bytes; failed files are removed and a retry reuses completed files.
 globalThis.fetch=async(url)=>{
  const file=String(url).split('/resolve/'+contract.revision+'/')[1];
  assert.ok(files.includes(file));fetched.push(file);
  return new Response('mock artifact',{headers:{'content-length':String(truncate&&file===files[1]?99:13)}});
 };
 await assert.rejects(ensurePinnedModelFiles(options,true,true),/Incomplete model artifact/);
 const directory=path.join(root,contract.model,contract.revision);
 await assert.rejects(stat(path.join(directory,files[1]+'.partial')));
 assert.equal(await readFile(path.join(directory,files[0]),'utf8'),'mock artifact');
 truncate=false;const completed:number[]=[];
 await ensurePinnedModelFiles(options,true,true,progress=>completed.push(progress.completedFiles));
 assert.equal(completed.at(-1),files.length);
 assert.equal(fetched.filter(file=>file===files[0]).length,1);
 assert.equal(fetched.filter(file=>file===files[1]).length,2);
 for(const file of files)assert.equal(await readFile(path.join(directory,file),'utf8'),'mock artifact');
}finally{globalThis.fetch=originalFetch;await rm(root,{recursive:true,force:true});}

// Source-mode launches the real worker, but its empty isolated cache and disabled download stop before any model import.
const empty=await mkdtemp(path.join(os.tmpdir(),'godseye-source-worker-'));
const worker=createEmbeddingModelWorker({cacheDir:empty,allowDownload:false,contract});
try{
 await assert.rejects(worker.embed([{modality:'text',role:'query',text:'offline readiness check'}],undefined,{priority:'interactive'}),/Pinned model file is not present locally/);
}finally{await worker.dispose?.();await rm(empty,{recursive:true,force:true});}

const settings=new Map<string,string>();
const store={setting:(key:string)=>settings.get(key),setSetting:(key:string,value:string)=>settings.set(key,value),status:()=>({sources:0,coverage:{}}),spaceId:'fixture'};
const indexer={enabled:false,busy:false,setEnabled(value:boolean){this.enabled=value;}};
let nudge=0,attempts=0;
let release!:(value?:unknown)=>void;
const app=express(),pass=(_req:unknown,_res:unknown,next:()=>void)=>next();
registerMemoryEmbeddingRoutes(app,pass as never,pass as never,{store:store as never,indexer:indexer as never,provider:createFixtureEmbeddingProvider(),
 autoIndex:{status:()=>({state:'waiting'}),nudge(){nudge++;}},
 prepareModel:async(update,signal)=>{
  attempts++;update({state:'downloading',progress:{completedFiles:1,totalFiles:files.length}});
  await new Promise((resolve,reject)=>{release=resolve;signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
  if(attempts===1)throw Error('fixture failed');
  update({state:'initializing'});
  await new Promise(resolve=>{release=resolve;});
 },
});
const server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/world-memory/embeddings`;
const start=(consent:boolean)=>fetch(base+'/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({consent})});
const status=async()=>await (await fetch(base+'/setup')).json() as EmbeddingSetupStatus;
const until=async(state:EmbeddingSetupStatus['state'])=>{for(let run=0;run<80;run++){const value=await status();if(value.state===state)return value;await new Promise(resolve=>setTimeout(resolve,15));}throw Error('Expected setup state '+state);};
try{
 assert.equal((await status()).state,'idle');assert.equal((await start(false)).status,400);assert.equal(attempts,0);
 assert.equal((await start(true)).status,202);assert.equal((await start(true)).status,202);assert.equal(attempts,1,'setup requests coalesce');
 assert.equal((await status()).progress?.completedFiles,1);assert.equal(indexer.enabled,false);assert.equal(nudge,0);
 release();assert.equal((await until('failed')).reason,'fixture failed');assert.equal(indexer.enabled,false);
 await start(true);release();await until('initializing');assert.equal(indexer.enabled,false,'index remains off before readiness');
 release();await until('ready');assert.equal(indexer.enabled,true);assert.equal(settings.get('allowModelDownload'),undefined);assert.equal(nudge,1,'readiness schedules indexing even with zero sources');
 const snapshot=await(await fetch(base+'/status')).json();assert.equal(snapshot.setup.state,'ready');assert.equal(snapshot.sources,0);
}finally{server.close();}
console.log('Model setup: consent, progress, coalescing, failure/retry, source worker bootstrap and empty-library indexing kickoff passed.');
