import type {BuildMeasurement} from '../../../shared/measuredSurface';
import type {FaceMeasureReply} from './faceMeasure.worker';

/** Measures the faces in a Build reference photo (see faceMeasure.worker.ts). The worker loads its model on first
 * use and is released after a minute idle, so the 15 MB WebAssembly heap is not kept for the whole session. */
let worker:Worker|null=null,idle:ReturnType<typeof setTimeout>|undefined,nextId=1;
const waiting=new Map<number,(reply:FaceMeasureReply)=>void>();
const IDLE_MS=60_000,TIMEOUT_MS=45_000;
const recent=new Map<string,Promise<BuildMeasurement[]>>();

function start(){
 if(worker)return worker;
 worker=new Worker(new URL('./faceMeasure.worker.ts',import.meta.url),{type:'module'});
 worker.onmessage=(event:MessageEvent<FaceMeasureReply>)=>{const done=waiting.get(event.data.id);waiting.delete(event.data.id);done?.(event.data);release();};
 worker.onerror=()=>{const pending=[...waiting.values()];waiting.clear();stop();for(const done of pending)done({id:0,error:'The face measurer stopped.'});};
 return worker;
}
function stop(){worker?.terminate();worker=null;if(idle)clearTimeout(idle);idle=undefined;}
function release(){if(idle)clearTimeout(idle);if(!waiting.size)idle=setTimeout(stop,IDLE_MS);}

/** Faces in the photo, largest first, as measurements for one Build request. No face is an empty list, not an error. */
export function measureFaces(image:{mime:string;data:string},signal?:AbortSignal):Promise<BuildMeasurement[]>{
 const key=`${image.mime}:${image.data.length}:${image.data.slice(0,64)}:${image.data.slice(-64)}`,cached=recent.get(key);
 if(cached)return cached;
 const running=new Promise<BuildMeasurement[]>((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return;}
  const id=nextId++,timer=setTimeout(()=>finish({id,error:'Measuring the face took too long.'}),TIMEOUT_MS);
  const abort=()=>{if(waiting.delete(id)){clearTimeout(timer);reject(signal?.reason||new DOMException('Stopped','AbortError'));release();}};
  const finish=(reply:FaceMeasureReply)=>{clearTimeout(timer);waiting.delete(id);signal?.removeEventListener('abort',abort);if(reply.error)reject(new Error(reply.error));else resolve(reply.measurements||[]);};
  waiting.set(id,finish);signal?.addEventListener('abort',abort,{once:true});
  if(idle)clearTimeout(idle);
  try{start().postMessage({id,mime:image.mime,data:image.data});}catch(error){finish({id,error:error instanceof Error?error.message:'The face measurer is unavailable.'});}
 });
 recent.set(key,running);while(recent.size>2)recent.delete(recent.keys().next().value!);
 running.catch(()=>recent.delete(key));
 return running;
}
