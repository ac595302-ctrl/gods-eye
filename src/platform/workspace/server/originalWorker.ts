import path from 'node:path';
import type {Worker} from 'node:worker_threads';
import {startDatabaseWorker,stopDatabaseWorker} from '../../process/server/databaseWorker';
import {ORIGINAL_MAX_BYTES,type OriginalRole,type RetainedOriginal} from '../shared/originals';
export type OriginalJobInput={operation:'list'}|{operation:'retain';bytes:Uint8Array;name:string;mimeType:string;role?:OriginalRole;buildingView?:RetainedOriginal['buildingView'];mapParent?:RetainedOriginal['mapParent']}|{operation:'building-plan';id:string;sha256:string;host:'files'|'world-map'}|{operation:'content'|'preview';id:string;mapParent?:RetainedOriginal['mapParent']}|{operation:'get'|'trash'|'restore';id:string;expectedTrashAt?:string}|{operation:'remove';id:string;hash:string;expectedTrashAt?:string};
type Job={input:OriginalJobInput|null;bytes:number;signal:AbortSignal;resolve(value:any):void;reject(error:unknown):void;abort():void};
const queue:Job[]=[];let active:Job|null=null,worker:Worker|null=null,heldBytes=0,retiring=false,timer:ReturnType<typeof setTimeout>|undefined;
/** One short-lived worker owns SQLite, crypto and encoding. No idle worker;
 * at most 64 MiB of admitted input/output reservations, four waiting jobs. */
export function originalWork<T=unknown>(input:OriginalJobInput,signal:AbortSignal):Promise<T>{
 signal.throwIfAborted();const bytes=input.operation==='retain'?input.bytes.byteLength:(input.operation==='content'||input.operation==='building-plan')?ORIGINAL_MAX_BYTES:0;
 if(queue.length>=4||heldBytes+bytes>2*ORIGINAL_MAX_BYTES)throw Object.assign(Error('Original storage is busy. Retry after the current recording finishes.'),{statusCode:503});
 return new Promise((resolve,reject)=>{const job:Job={input,bytes,signal,resolve,reject,abort:()=>{const index=queue.indexOf(job);if(index>=0){queue.splice(index,1);heldBytes-=job.bytes;job.input=null;signal.removeEventListener('abort',job.abort);reject(signal.reason);}else if(active===job)finish(undefined,signal.reason||Error('Original request cancelled.'));}};signal.addEventListener('abort',job.abort,{once:true});queue.push(job);heldBytes+=bytes;pump();});
}
function pump(){if(active||retiring)return;const job=queue.shift();if(!job)return;active=job;
 try{job.signal.throwIfAborted();const compiled=/\.cjs$/.test(process.argv[1]||''),directory=path.dirname(process.argv[1]||'');worker=startDatabaseWorker(compiled?path.join(directory,'originalStore.worker.cjs'):new URL('./originalStore.worker.ts',import.meta.url),{...(compiled?(process.env.GODS_EYE_NODE_MODULES_DIR?{execArgv:['--require',path.join(directory,'workerBoot.cjs')]}:{}):{execArgv:['--import','tsx']}),resourceLimits:{maxOldGenerationSizeMb:256,stackSizeMb:4}});const owned=worker;
  timer=setTimeout(()=>finish(undefined,Object.assign(Error('Original storage exceeded its 45-second budget. Check Originals before retrying an upload; identical bytes reuse the same original.'),{statusCode:503})),45000);
  worker.once('message',message=>{if(worker===owned)finish(message.result,message.error?Object.assign(Error(message.error),{statusCode:message.statusCode||400}):undefined);});worker.once('error',error=>{if(worker===owned)finish(undefined,error);});worker.once('exit',code=>{if(worker===owned)finish(undefined,Error(`Original storage stopped (${code}).`));});
  if(job.input?.operation==='retain'){const bytes=Uint8Array.from(job.input.bytes);worker.postMessage({...job.input,bytes},[bytes.buffer]);}else worker.postMessage(job.input);job.input=null;
 }catch(error){finish(undefined,error);}
}
function finish(value?:unknown,error?:unknown){const job=active;if(!job)return;active=null;clearTimeout(timer);timer=undefined;job.input=null;job.signal.removeEventListener('abort',job.abort);const owned=worker;worker=null;retiring=true;void stopDatabaseWorker(owned).finally(()=>{heldBytes-=job.bytes;retiring=false;if(error)job.reject(error);else job.resolve(value);pump();});}
export function originalWorkerStats(){return{queued:queue.length,heldBytes,active:Boolean(active),worker:Boolean(worker),retiring};}
