import {originalContentUrl} from '../../../platform/workspace/client/originalClient';
import type {SampledSplats} from './sampleCapture';
import type {SplatCapture} from './splatCapture';

/** Samples a retained capture in a worker. One worker per call; it ends when the sample arrives or the signal aborts. */
export function sampleCaptureInBackground(capture:Pick<SplatCapture,'originalId'|'format'|'bytes'|'orient'>,signal:AbortSignal,onProgress?:(share:number)=>void,limit?:number):Promise<SampledSplats>{
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(signal.reason??Error('Stopped.'));return;}
  let worker:Worker;
  try{worker=new Worker(new URL('./sampleCapture.worker.ts',import.meta.url),{type:'module'});}catch{reject(Error('The capture reader is unavailable. Reload the app.'));return;}
  const end=()=>{signal.removeEventListener('abort',stop);worker.terminate();};
  const stop=()=>{worker.postMessage({type:'stop'});end();reject(signal.reason??Error('Stopped.'));};
  signal.addEventListener('abort',stop,{once:true});
  worker.onmessage=(event:MessageEvent<{type:'progress';share:number}|{type:'done';sample:SampledSplats}|{type:'failed';message:string}>)=>{
   const data=event.data;
   if(data.type==='progress'){onProgress?.(data.share);return;}
   end();if(data.type==='done')resolve(data.sample);else reject(Error(data.message));
  };
  worker.onerror=()=>{end();reject(Error('The capture reader stopped unexpectedly.'));};
  worker.postMessage({type:'start',job:{url:originalContentUrl(capture.originalId),format:capture.format,bytes:capture.bytes,orient:capture.orient,limit}});
 });
}
