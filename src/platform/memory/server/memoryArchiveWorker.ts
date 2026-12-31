import {startDatabaseWorker,stopDatabaseWorker} from '../../process/server/databaseWorker';
import path from 'node:path';
import {holdBackgroundDuring} from '../../../server/foregroundPriority';

export type ArchiveOperation='export'|'restore'|'drive-upload'|'drive-snapshot'|'drive-snapshot-check'|'checkpoint';
/** Run one Memory archive operation in its own worker. Progress messages are forwarded; the first
 * result or error settles it. Cancellation and the time limit terminate the worker.
 * While a checkpoint runs, the server's background slices wait (foregroundPriority.ts): it writes into the database
 * file, and the app thread's reads of that file wait for it. */
export function runArchiveWorker(operation:ArchiveOperation,input:unknown,signal:AbortSignal,options:{timeoutMs?:number;onProgress?:(progress:unknown)=>void}={}):Promise<any>{
 const run=runInWorker(operation,input,signal,options);
 return operation==='checkpoint'?holdBackgroundDuring(run):run;
}
function runInWorker(operation:ArchiveOperation,input:unknown,signal:AbortSignal,options:{timeoutMs?:number;onProgress?:(progress:unknown)=>void}):Promise<any>{
 const compiled=/\.cjs$/.test(process.argv[1]||'');
 const entry=compiled?path.join(path.dirname(process.argv[1]),'memoryArchive.worker.cjs'):new URL('./memoryArchive.worker.ts',import.meta.url);
 const execArgv=compiled?(process.env.GODS_EYE_NODE_MODULES_DIR?['--require',path.join(path.dirname(process.argv[1]),'workerBoot.cjs')]:[]):['--import','tsx'];
 return new Promise((resolve,reject)=>{
  const worker=startDatabaseWorker(entry,{workerData:{operation,input},execArgv});let settled=false;
  const finish=(error?:Error,result?:unknown)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);void stopDatabaseWorker(worker).then(()=>error?reject(error):resolve(result));};
  const abort=()=>finish(Error(operation==='drive-upload'?'Backup cancelled.':'Memory recovery cancelled.'));
  const timer=setTimeout(()=>finish(Error(operation==='drive-upload'?'Backup timed out.':'Memory recovery timed out.')),options.timeoutMs??300000);timer.unref();
  worker.on('message',value=>{if(value&&'progress' in value){options.onProgress?.(value.progress);return;}finish(value.error?Error(value.error):undefined,value.result);});worker.on('error',finish);worker.on('exit',code=>{if(!settled)finish(Error('Memory archive worker exited '+code));});
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
 });
}
