import type {FitCompute,ReferenceAnalysis} from './fitToReference';
import type {ReferenceAnalysisReply} from './referenceAnalysis.worker';

/** Analyses a Build reference picture for the fit (referenceAnalysis.worker.ts). The worker loads the depth model on
 * first use and is released after a minute idle; the same picture is analysed once (its result is reused by later
 * passes and refinements). */
let worker:Worker|null=null,idle:ReturnType<typeof setTimeout>|undefined,nextId=1;
const waiting=new Map<number,(reply:ReferenceAnalysisReply)=>void>(),recent=new Map<string,Promise<ReferenceAnalysis>>();
const IDLE_MS=60_000,TIMEOUT_MS=90_000;

function start(){
 if(worker)return worker;
 worker=new Worker(new URL('./referenceAnalysis.worker.ts',import.meta.url),{type:'module'});
 worker.onmessage=(event:MessageEvent<ReferenceAnalysisReply>)=>{const done=waiting.get(event.data.id);waiting.delete(event.data.id);done?.(event.data);release();};
 worker.onerror=()=>{const pending=[...waiting.values()];waiting.clear();stop();for(const done of pending)done({id:0,error:'The reference analyser stopped.'});};
 return worker;
}
function stop(){worker?.terminate();worker=null;if(idle)clearTimeout(idle);idle=undefined;}
function release(){if(idle)clearTimeout(idle);if(!waiting.size)idle=setTimeout(stop,IDLE_MS);}

export function analyseReference(image:{mime:string;data:string;label:string},signal?:AbortSignal):Promise<ReferenceAnalysis>{
 const key=`${image.mime}:${image.data.length}:${image.data.slice(0,64)}:${image.data.slice(-64)}`,cached=recent.get(key);
 if(cached)return cached;
 const running=new Promise<ReferenceAnalysis>((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return;}
  const id=nextId++,timer=setTimeout(()=>finish({id,error:'Analysing the reference picture took too long.'}),TIMEOUT_MS);
  const abort=()=>{if(waiting.delete(id)){clearTimeout(timer);reject(signal?.reason||new DOMException('Stopped','AbortError'));release();}};
  const finish=(reply:ReferenceAnalysisReply)=>{clearTimeout(timer);waiting.delete(id);signal?.removeEventListener('abort',abort);if(reply.error||!reply.analysis)reject(new Error(reply.error||'The reference picture could not be analysed.'));else resolve(reply.analysis);};
  waiting.set(id,finish);signal?.addEventListener('abort',abort,{once:true});
  if(idle)clearTimeout(idle);
  try{start().postMessage({id,kind:'analyse',mime:image.mime,data:image.data,label:image.label});}catch(error){finish({id,error:error instanceof Error?error.message:'The reference analyser is unavailable.'});}
 });
 recent.set(key,running);while(recent.size>2)recent.delete(recent.keys().next().value!);
 running.catch(()=>recent.delete(key));
 return running;
}

/** One fit step in the worker (see FitCompute). Bounded by the same timeout; abort rejects it. */
function step<T>(message:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
 return new Promise<T>((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return;}
  const id=nextId++,timer=setTimeout(()=>finish({id,error:'A fit step took too long.'}),TIMEOUT_MS);
  const abort=()=>{if(waiting.delete(id)){clearTimeout(timer);reject(signal?.reason||new DOMException('Stopped','AbortError'));release();}};
  const finish=(reply:ReferenceAnalysisReply)=>{clearTimeout(timer);waiting.delete(id);signal?.removeEventListener('abort',abort);if(reply.error)reject(new Error(reply.error));else resolve(reply.result as T);};
  waiting.set(id,finish);signal?.addEventListener('abort',abort,{once:true});
  if(idle)clearTimeout(idle);
  try{start().postMessage({id,...message});}catch(error){finish({id,error:error instanceof Error?error.message:'The fit worker is unavailable.'});}
 });
}
/** The fit's camera search, pass planning and measuring, off the page's main thread. */
export function workerFitCompute(signal?:AbortSignal):FitCompute{
 const plain=(reference:{width:number;height:number;mask:Uint8Array;depth?:Float32Array|null})=>({width:reference.width,height:reference.height,mask:reference.mask,depth:reference.depth??null});
 return {
  camera:(arrays,reference)=>step({kind:'camera',arrays,reference:plain(reference)},signal),
  plan:(arrays,reference,camera)=>step({kind:'plan',arrays,reference:plain(reference),camera},signal),
  measure:(arrays,reference,camera)=>step({kind:'measure',arrays,reference:plain(reference),camera},signal),
 };
}
