import Database from 'better-sqlite3';
import {Worker,workerData,type WorkerOptions} from 'node:worker_threads';

/** Workers that open the database. A worker that is stopped in the moment it loads the database library (0.3 ms) ends the
 * whole server: the library reports an error into a thread that no longer runs, and the process aborts (crash report of
 * 21 Dec 2026; a stop aimed at that moment does it every time). It happens when a view is left just after it asked for
 * something. So the worker says when the library is loaded, and a stop waits for that. */
const KEY='databaseLoad',LONGEST_MS=5_000,flags=new WeakMap<Worker,Int32Array>();

/** Room for a worker's short-lived values. The engine's own figure is several times larger for each worker, and stays in use
 * as long as the worker lives: four readers held 40 MB less with 8 MB, for the same processor time (22 Dec 2026). */
export const WORKER_YOUNG_MB=8;

/** In the server: starts such a worker. Its entry calls `databaseLoaded()` first. */
export function startDatabaseWorker(entry:string|URL,options:WorkerOptions={}):Worker{
 const load=new SharedArrayBuffer(4),worker=new Worker(entry,{...options,resourceLimits:{maxYoungGenerationSizeMb:WORKER_YOUNG_MB,...options.resourceLimits},workerData:{...(options.workerData||{}),[KEY]:load}});
 flags.set(worker,new Int32Array(load));
 return worker;
}
/** In the server: stops it, once a stop is safe. */
export async function stopDatabaseWorker(worker:Worker|null|undefined):Promise<void>{
 if(!worker)return;
 const flag=flags.get(worker);
 if(flag&&!Atomics.load(flag,0)){
  let gone=false;const left=()=>{gone=true;};worker.once('exit',left);worker.once('error',left);
  for(const end=Date.now()+LONGEST_MS;!gone&&!Atomics.load(flag,0)&&Date.now()<end;)await new Promise(resolve=>setTimeout(resolve,5));
 }
 await worker.terminate();
}
/** In the worker: loads the database library now, and says so. */
export function databaseLoaded(){
 new Database(':memory:').close();
 const load=(workerData as Record<string,unknown>|null)?.[KEY];
 if(load instanceof SharedArrayBuffer)Atomics.store(new Int32Array(load),0,1);
}
