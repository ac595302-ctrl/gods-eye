import type {PlacedConstruct} from './exportConstruct';

export type PrintExportInput={kind:'stl'|'3mf';constructs:readonly PlacedConstruct[];title:string};
export type PrintExportResult={bytes:ArrayBuffer;watertight:boolean;volume?:number;skipped:string[];warning?:string};
type Reply={progress?:string;result?:PrintExportResult;error?:string};
type Progress={signal?:AbortSignal;onProgress?(message:string):void};
const EXPORT_TIMEOUT_MS=120000;

/** One local worker per requested export, no main-thread fallback. Its buffers, kernel and handlers retire on every
 * success, error, Stop or timeout; no stale response can start a download after the operator leaves the scene. */
export function printExportJob(input:PrintExportInput,{signal,onProgress}:Progress={}):Promise<PrintExportResult>{
 signal?.throwIfAborted();
 return new Promise((resolve,reject)=>{
  let worker:Worker;
  try{worker=new Worker(new URL('./printExport.worker.ts',import.meta.url),{type:'module'});}catch{reject(Error('The print worker is unavailable. Reload the app before exporting.'));return;}
  let settled=false;
  const finish=(error?:unknown,result?:PrintExportResult)=>{
   if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
   worker.onmessage=null;worker.onerror=null;worker.onmessageerror=null;worker.terminate();
   if(error)reject(error);else resolve(result!);
  };
  const abort=()=>finish(signal?.reason||new DOMException('Print export stopped.','AbortError'));
  const timer=setTimeout(()=>finish(Error('Print export exceeded two minutes. Export fewer constructs or use OpenSCAD.')),EXPORT_TIMEOUT_MS);
  worker.onmessage=(event:MessageEvent<Reply>)=>{
   if(signal?.aborted){abort();return;}
   const reply=event.data;
   if(reply.error){finish(Error(reply.error));return;}
   if(reply.result){
    if(!(reply.result.bytes instanceof ArrayBuffer)||typeof reply.result.watertight!=='boolean'||!Array.isArray(reply.result.skipped)){finish(Error('The print worker returned an invalid file.'));return;}
    finish(undefined,reply.result);return;
   }
   if(typeof reply.progress==='string')try{onProgress?.(reply.progress);}catch(error){finish(error);}
  };
  worker.onerror=()=>finish(Error('The print worker stopped. No file was downloaded.'));
  worker.onmessageerror=()=>finish(Error('The print worker could not return its file.'));
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted){abort();return;}
  try{worker.postMessage(input);}catch(error){finish(error);}
 });
}
