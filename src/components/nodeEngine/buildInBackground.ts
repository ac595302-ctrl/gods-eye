import type {NodeSceneSpec} from '../../shared/nodeSceneSpec';
import type {NodeScene} from './nodeScene';
import type {Mesh} from './translators/objectScene';
import type {NodeSceneSnapshot,LocalSceneRecipe} from '../../shared/nodeSceneSnapshot';

export type BackgroundJob={kind:'spec';spec:NodeSceneSpec;evidenceIds?:string[];model?:string;sourceCoordinates?:boolean;cacheSamples?:boolean;checkContact?:boolean}|{kind:'snapshot';snapshot:NodeSceneSnapshot}|{kind:'cloth'}|{kind:'rna';recipe:Extract<LocalSceneRecipe,{translator:'rna'}>}|{kind:'mesh';mesh:Mesh;name:string};
type PackJob={kind:'pack';scene:NodeScene;recipe:LocalSceneRecipe};
let worker:Worker|null=null,nextId=1;
const waiting=new Map<number,{resolve(value:any):void;reject(error:Error):void;cleanup():void}>();
function startWorker(){
 if(worker)return worker;
 worker=new Worker(new URL('./sceneWorker.ts',import.meta.url),{type:'module'});
 worker.onmessage=(event:MessageEvent<{id:number;scene?:NodeScene|null;snapshot?:NodeSceneSnapshot;error?:string}>)=>{
  const entry=waiting.get(event.data.id);if(!entry)return;waiting.delete(event.data.id);entry.cleanup();
  if(event.data.error)entry.reject(new Error(event.data.error));
  else if(event.data.snapshot)entry.resolve(event.data.snapshot);
  else if(!event.data.scene)entry.reject(new Error('That file has no surface to draw.'));
  else entry.resolve(event.data.scene);
 };
 worker.onerror=()=>{const failed=[...waiting.values()];waiting.clear();worker?.terminate();worker=null;for(const entry of failed){entry.cleanup();entry.reject(new Error('The scene builder stopped. Try again.'));}};
 return worker;
}
/** Bounded off-thread geometry. A missing worker is an explicit failure, never a silent UI-thread build. */
export function buildInBackground(job:BackgroundJob,signal?:AbortSignal):Promise<NodeScene>{
 return runBackground(job,signal);
}
export function packSceneInBackground(scene:NodeScene,recipe:LocalSceneRecipe,signal?:AbortSignal):Promise<NodeSceneSnapshot>{
 return runBackground({kind:'pack',scene,recipe},signal);
}
function runBackground<T>(job:BackgroundJob|PackJob,signal?:AbortSignal):Promise<T>{
 if(signal?.aborted)return Promise.reject(signal.reason);
 if(waiting.size>=2)return Promise.reject(new Error('Two scene builds are already running. Stop one before starting another.'));
 let running:Worker;
 try{running=startWorker();}catch{return Promise.reject(new Error('The background scene worker is unavailable. Reload the app before building.'));}
 return new Promise((resolve,reject)=>{const id=nextId++;
 const abort=()=>{if(!waiting.delete(id))return;cleanup();reject(signal?.reason||new DOMException('Stopped','AbortError'));if(!waiting.size){worker?.terminate();worker=null;}};
 const cleanup=()=>signal?.removeEventListener('abort',abort);
 waiting.set(id,{resolve,reject,cleanup});signal?.addEventListener('abort',abort,{once:true});
 if(signal?.aborted){abort();return;}try{running.postMessage({id,job});}catch(error){waiting.delete(id);cleanup();reject(error instanceof Error?error:new Error('The scene could not be sent to its worker.'));if(!waiting.size){worker?.terminate();worker=null;}}});
}
