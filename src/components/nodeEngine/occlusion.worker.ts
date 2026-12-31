import {occlusionJob} from './surfaceOcclusion';

/** Runs the crease-shading bake off the main thread (see occlusionSampling.ts). */
type Request={id:number;positions:Float32Array;normals:Float32Array;parts:Uint32Array;surfaces?:Uint32Array;spacing:number;surface:boolean};
self.onmessage=(event:MessageEvent<Request>)=>{
 const {id,positions,normals,parts,surfaces,spacing,surface}=event.data;
 try{
  const job=occlusionJob(positions,normals,0,positions.length/3,spacing,.55,parts,surfaces);job.step(Number.POSITIVE_INFINITY);
  // Smoothed normals and estimated curvature are only wanted when the builder could not supply exact ones.
  const out=surface?{id,result:job.result,normals:job.normals,shape:job.shape}:{id,result:job.result};
  (self as unknown as Worker).postMessage(out,[job.result.buffer as ArrayBuffer,...(surface?[job.normals.buffer as ArrayBuffer,job.shape.buffer as ArrayBuffer]:[])]);
 }catch(reason){(self as unknown as Worker).postMessage({id,error:reason instanceof Error?reason.message:'Occlusion failed.'});}
};
