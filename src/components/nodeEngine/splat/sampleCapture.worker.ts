import {createSplatSampler} from './sampleCapture';

/** Streams one retained capture from this app's original store and keeps an even sample, off the main thread.
 * `.spz` is gzip and is decompressed here as it streams. Same-origin only; the bytes are read once and never sent
 * anywhere else. The packed Gaussians move to the page without copying. */
type Job={url:string;format:'ply'|'splat'|'spz';bytes:number;orient:'y-up'|'z-up'|'y-down';limit?:number};
let controller:AbortController|null=null;
const post=(message:unknown,transfer:ArrayBuffer[]=[])=>(self as unknown as Worker).postMessage(message,transfer);
self.onmessage=async(event:MessageEvent<{type:'start';job:Job}|{type:'stop'}>)=>{
 if(event.data.type==='stop'){controller?.abort();return;}
 const {job}=event.data;controller=new AbortController();
 try{
  const deviceMemoryGb=(self.navigator as unknown as {deviceMemory?:number}).deviceMemory;
  const sampler=createSplatSampler(job.format,job.bytes,job.orient,{limit:job.limit,deviceMemoryGb,fallback:false});
  const response=await fetch(job.url,{credentials:'same-origin',signal:controller.signal});
  if(!response.ok||!response.body)throw Error(`The retained capture could not be read (${response.status}).`);
  const body=job.format==='spz'?response.body.pipeThrough(new DecompressionStream('gzip')):response.body;
  const reader=body.getReader();let reported=0;
  for(;;){const {done,value}=await reader.read();if(done)break;sampler.push(value);
   const share=sampler.progress();if(share-reported>=.02){reported=share;post({type:'progress',share});}}
  const sample=sampler.finish(),g=sample.gaussians;
  const buffers=[sample.positions,sample.normals,sample.tints,sample.alpha,sample.radius,sample.aspect,...(g?[g.centers,g.main,g.sh]:[])].map(array=>array.buffer as ArrayBuffer);
  post({type:'done',sample},[...new Set(buffers)]);
 }catch(error){post({type:'failed',message:controller.signal.aborted?'Stopped.':error instanceof Error?error.message:'The capture could not be drawn.'});}
};
