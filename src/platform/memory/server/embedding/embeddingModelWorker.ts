import {encodeEmbeddingInput} from './embeddingWorkerWire';
import {execFile,fork,type ChildProcess} from 'node:child_process';
import os from 'node:os';
import {ownChild} from '../../../process/server/ownedProcesses';
import {readFileSync,statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {modelFilesFor} from './embeddingModelFiles';
import {embeddingRuntimeModulePath} from './embeddingModelRuntime';
import type {EmbeddingInput,EmbeddingProvider} from './embeddingProvider';
import type {EmbeddingSpaceContract} from './embeddingSpace';

const MAX_JOBS=4,MAX_BYTES=96*1024*1024,MAX_JOB_BYTES=64*1024*1024;
// The model takes 0.8-1 GB while loaded and about a second to load, so it stays for a minute after a search (the next
// search is warm) but only seconds after indexing alone. Until 29 Nov 2026 it stayed two minutes after either, and the
// indexer's two-minute rhythm kept it loaded for good. Keep the worker across adjacent batches, including the six-second foreground pause.
// Indexing runs on the efficiency cores at about a sixth of the speed and a quarter of the energy (measured 30 Nov 2026:
// 2.4 J instead of 9.3 J for twelve passages, same vectors), so its deadline is longer.
const DEADLINE_MS=120_000,BACKGROUND_DEADLINE_MS=600_000,TEXT_IDLE_MS=60_000,INDEXING_IDLE_MS=14_000,MEDIA_IDLE_MS=8_000;
// Background indexing runs in small chunks so a search that arrives mid-job waits for one chunk, not the
// whole job (measured 21 Nov 2026: a search behind a 48-document job waited 3.45 s).
const BACKGROUND_CHUNK=6,BACKGROUND_CHUNK_CHARS=3_000;
/** The text model needs 0.5 to 0.9 GB. A process that holds more after indexing ends, and the next passage starts a new one. */
const INDEXING_ROOM=1_200*1024*1024;
const inputChars=(input:EmbeddingInput|undefined)=>input?.modality==='text'?input.text.length+(input.title?.length||0):BACKGROUND_CHUNK_CHARS;
type Job={id:number;inputs:EmbeddingInput[];bytes:number;interactive:boolean;done:Float32Array[];resolve:(vectors:Float32Array[])=>void;reject:(error:Error)=>void;cleanup:()=>void};
export interface ModelWorkerOptions {
  cacheDir:string;allowDownload:boolean;contract:EmbeddingSpaceContract;
  /** Qualification can supply a local fixture worker; production uses the pinned entry. */
  workerFactory?:(data:unknown)=>ChildProcess;
  idleMs?:number;
  indexingIdleMs?:number;
  /** True while a desktop window is visible. Interactive searches always bypass pacing. */
  foreground?:()=>boolean;
  mediaIdleMs?:number;
}

/** Background indexing runs on the efficiency cores (macOS background policy) or at low priority, and a search takes the
 * worker back to normal. Best effort: a refusal only means ordinary scheduling. */
export function setWorkerBackground(pid:number|undefined,background:boolean,platform=process.platform,run:(file:string,args:string[])=>void=(file,args)=>{execFile(file,args,{timeout:5_000},()=>{});}){
  if(!pid)return;
  if(platform==='darwin'){run('/usr/sbin/taskpolicy',[background?'-b':'-B','-p',String(pid)]);return;}
  try{os.setPriority(pid,background?os.constants.priority.PRIORITY_BELOW_NORMAL:os.constants.priority.PRIORITY_NORMAL);}catch{/* not allowed to raise it again: it stays low */}
}

/** One CPU model subprocess owner, with bounded input queue and no per-source tombstones.
 * Active cancellation/off kills the subprocess, reclaiming native ONNX allocations as well as JS state. */
export function createEmbeddingModelWorker(options:ModelWorkerOptions):EmbeddingProvider {
  let worker:ChildProcess|undefined,active:Job|undefined,idle:ReturnType<typeof setTimeout>|undefined;
  let retiring:Promise<void>|undefined;
  let sequence=0;
  let startedAt=0,resumeAt=0;
  let wake:ReturnType<typeof setTimeout>|undefined;
  let media:'text'|'vision'|'audio'|'mixed'='text',tuning:'search'|'indexing'='search',searchedAt=-Infinity,background=false;
  const place=(next:boolean)=>{if(options.workerFactory||background===next)return;background=next;setWorkerBackground(worker?.pid,next);};
  const queue:Job[]=[];
  const bytes=(inputs:EmbeddingInput[])=>inputs.reduce((sum,input)=>sum+(input.modality==='text'?Buffer.byteLength(input.text)+Buffer.byteLength(input.title||''):input.modality==='audio'?input.samples.byteLength:input.modality==='image'?input.image.byteLength:input.frames.reduce((n,frame)=>n+frame.byteLength,0)),0);
  const error=(message:string,statusCode=503)=>Object.assign(new Error(message),{statusCode});

  function retire() {
    if(wake)clearTimeout(wake);wake=undefined;
    if(idle)clearTimeout(idle);idle=undefined;
    const previous=worker;worker=undefined;
    if(previous){
      retiring=new Promise<void>(resolve=>{if(!previous.pid||previous.exitCode!==null||previous.signalCode!==null)return resolve();previous.once('exit',()=>resolve());previous.kill('SIGKILL');}).finally(()=>{retiring=undefined;dispatch();});
    }
    return retiring||Promise.resolve();
  }
  function failed(instance:ChildProcess,reason:Error) {
    if(worker!==instance)return;
    if(active){const job=active;active=undefined;job.cleanup();job.reject(reason);}
    void retire();
  }
  function dispatch() {
    if(active||retiring)return;
    if(wake)clearTimeout(wake);wake=undefined;
    if(idle)clearTimeout(idle);idle=undefined;
    if(!queue.length){
      if(worker){
        // Keep text queries warm. The media sessions hold much more native
        // memory, so give them a shorter window for consecutive requests.
        const searched=performance.now()-searchedAt,warm=options.idleMs??TEXT_IDLE_MS;
        const delay=media==='text'?(searched<warm?Math.max(warm-searched,options.indexingIdleMs??INDEXING_IDLE_MS):options.indexingIdleMs??INDEXING_IDLE_MS):(options.mediaIdleMs??options.idleMs??MEDIA_IDLE_MS);
        idle=setTimeout(()=>void retire(),delay);
        idle.unref();
      }
      return;
    }
    const next=queue[0];
    // One changed record may fan out into many passages. Limit sustained work
    // between model calls even inside a single job, without dropping a cursor.
    const wait=resumeAt-performance.now();
    if(!next.interactive&&wait>0&&options.foreground?.()){
      wake=setTimeout(dispatch,Math.ceil(wait));
      return;
    }
    const vision=next.inputs.some(input=>input.modality==='image'||input.modality==='video');
    const audio=next.inputs.some(input=>input.modality==='audio');
    const needed=vision?(audio?'mixed':'vision'):audio?'audio':'text';
    if(worker&&needed!=='text'&&media!==needed){void retire();return;}
    if(!worker){
      media=needed;tuning=next.interactive?'search':'indexing';
      try{
        const data={cacheDir:options.cacheDir,allowDownload:options.allowDownload,contract:options.contract};
        const compiled=/\.cjs$/.test(process.argv[1]||'');
        const entry=compiled?path.join(path.dirname(process.argv[1]),'embeddingModel.worker.cjs'):new URL('./embeddingModel.worker.ts',import.meta.url);
        const execArgv=compiled?(process.env.GODS_EYE_NODE_MODULES_DIR?['--require',path.join(path.dirname(process.argv[1]),'workerBoot.cjs')]:[]):['--import','tsx'];
        const childEnv=Object.fromEntries(['PATH','HOME','USERPROFILE','LANG','TMPDIR','TEMP','TMP','SystemRoot','GODS_EYE_NODE_MODULES_DIR'].filter(key=>process.env[key]).map(key=>[key,process.env[key]!]));
        const instance=options.workerFactory?options.workerFactory(data):fork(compiled?entry as string:fileURLToPath(entry as URL),[],{execPath:process.env.GODS_EYE_EMBEDDING_NODE||process.execPath,execArgv:compiled?execArgv:['--import','tsx'],env:{...childEnv,ELECTRON_RUN_AS_NODE:'1'},serialization:'json',stdio:['ignore','ignore','ignore','ipc']});
        worker=instance;background=false;
        ownChild(instance);
        instance.on('message',(message:any)=>{
          if(worker!==instance||active?.id!==message.id)return;
          const job=active;active=undefined;
          const now=performance.now();
          if(job.interactive)searchedAt=now;
          else if(options.foreground?.()){
            // A still-warm search process uses two inference threads. Give it
            // extra quiet time instead of loading a second copy of the model.
            const pause=(now-startedAt)*(tuning==='search'?4:2);
            resumeAt=now+Math.min(5000,Math.max(250,pause));
          }else resumeAt=0;
          if(message.error){job.cleanup();job.reject(error(message.error));dispatch();return;}
          job.done.push(...message.vectors.map((vector:number[])=>Float32Array.from(vector)));
          if(job.done.length<job.inputs.length){
            // Continue this job after any search that arrived meanwhile, ahead of later background jobs.
            const firstBackground=queue.findIndex(item=>!item.interactive);
            queue.splice(firstBackground<0?queue.length:firstBackground,0,job);
          } else {job.cleanup();job.resolve(job.done);}
          if(!job.interactive&&media==='text'&&Number(message.rss)>INDEXING_ROOM&&!queue.some(item=>item.interactive)){void retire();return;}
          dispatch();
        });
        instance.on('error',reason=>failed(instance,reason));
        instance.on('exit',(code,signal)=>failed(instance,error('Embedding worker exited ('+(signal||code)+'). Retry the request.')));
      }catch(reason){
        queue.splice(0).forEach(job=>{job.cleanup();job.reject(reason instanceof Error?reason:error(String(reason)));});
        return;
      }
    }
    active=queue.shift()!;
    const instance=worker;
    place(!active.interactive);
    startedAt=performance.now();
    // Background chunks are bounded by count and by text length: a long passage takes seconds on CPU, and a
    // search waits for the chunk in progress (measured 21 Nov: ~0.7 ms per character on two threads).
    const from=active.done.length;
    let end=from+1,chars=inputChars(active.inputs[from]);
    if(!active.interactive)while(end<active.inputs.length&&end-from<BACKGROUND_CHUNK&&chars+inputChars(active.inputs[end])<=BACKGROUND_CHUNK_CHARS){chars+=inputChars(active.inputs[end]);end++;}
    const part=active.interactive?active.inputs.slice(from):active.inputs.slice(from,end);
    try{instance.send({id:active.id,inputs:part.map(encodeEmbeddingInput),options:{cacheDir:options.cacheDir,allowDownload:options.allowDownload,contract:options.contract,tuning}},sendError=>{if(sendError)failed(instance,sendError);});}
    catch(reason){failed(instance,reason instanceof Error?reason:error(String(reason)));}
  }
  return {
    contract:options.contract,
    async availability(){
      // Status is metadata-only: no model imports, downloads or inference.
      try {
        if(process.versions.electron&&!process.env.GODS_EYE_EMBEDDING_NODE)return {available:false,reason:'This desktop build is missing its isolated embedding Node runtime. Update the app before indexing.'};
        const modulePath=embeddingRuntimeModulePath();
        const version=JSON.parse(readFileSync(path.join(path.dirname(modulePath),'..','package.json'),'utf8')).version;
        if(options.contract.runtime!=='@huggingface/transformers@'+version)return {available:false,reason:'Installed embedding runtime differs from this versioned space.'};
        const root=path.join(options.cacheDir,options.contract.model,options.contract.revision);
        const cached=(file:string)=>{try{return statSync(path.join(root,file)).size>0;}catch{return false;}};
        const ready=modelFilesFor().every(cached),setupRequired=!modelFilesFor(true,true).every(cached);
        return {available:ready||options.allowDownload,processActive:Boolean(worker),downloadRequired:!ready,setupRequired,...(!ready&&!options.allowDownload?{reason:'Model files are not cached. Allow the one-time download to use meaning search.'}:{})};
      }catch{return {available:false,reason:'The local embedding runtime is not installed.'};}
    },
    embed(inputs,signal,options){
      if(signal?.aborted)return Promise.reject(signal.reason||new DOMException('Cancelled.','AbortError'));
      const vision=inputs.some(input=>input.modality==='image'||input.modality==='video'),audio=inputs.some(input=>input.modality==='audio');
      if(vision&&audio)return Promise.reject(error('Index audio and visual inputs in separate bounded requests.',413));
      const size=bytes(inputs);
      const jobs=[...(active?[active]:[]),...queue];
      if(!inputs.length||inputs.length>48||size>MAX_JOB_BYTES)return Promise.reject(error('Embedding input exceeds the per-request budget.',413));
      // Searches (interactive) keep one reserved slot and run ahead of indexing, so a
      // full background queue can delay but never refuse a foreground search.
      const interactive=options?.priority==='interactive';
      const interactiveQueued=queue.filter(job=>job.interactive).length;
      const slots=interactive?MAX_JOBS+2:MAX_JOBS;
      // Two queued searches at most (a warm-up and a search, or two quick searches); never unbounded.
      if((interactive&&interactiveQueued>=2)||jobs.length>=slots||jobs.reduce((sum,job)=>sum+job.bytes,0)+size>MAX_BYTES)return Promise.reject(error('Embedding queue is full. Retry when current work finishes.',429));
      return new Promise((resolve,reject)=>{
        let job:Job;
        const cancel=(reason:Error)=>{
          const at=queue.indexOf(job);if(at>=0)queue.splice(at,1);
          if(active===job){active=undefined;void retire();}
          job.cleanup();reject(reason);dispatch();
        };
        const abort=()=>cancel(signal?.reason||new DOMException('Cancelled.','AbortError'));
        const timer=setTimeout(()=>cancel(error('Embedding request timed out.',504)),interactive?DEADLINE_MS:BACKGROUND_DEADLINE_MS);timer.unref();
        // A search behind an indexing chunk takes the worker back to full speed for the rest of that chunk.
        if(interactive&&active&&!active.interactive)place(false);
        job={id:++sequence,inputs,bytes:size,interactive,done:[],resolve,reject,cleanup:()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);}};
        signal?.addEventListener('abort',abort,{once:true});
        if(interactive){const firstBackground=queue.findIndex(item=>!item.interactive);queue.splice(firstBackground<0?queue.length:firstBackground,0,job);}else queue.push(job);
        dispatch();
      });
    },
    async dispose(){
      resumeAt=0;
      const pending=[...(active?[active]:[]),...queue.splice(0)];active=undefined;
      pending.forEach(job=>{job.cleanup();job.reject(new DOMException('Embedding work stopped.','AbortError'));});
      await retire();
    },
  };
}
