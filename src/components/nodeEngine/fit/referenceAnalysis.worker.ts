import {MEASURED_TEXTURE_BASE64_MAX,toBase64} from '../../../shared/measuredSurface';
import {photoDepth} from '../measure/photoDepth';
import {segmentReference} from './segmentReference';
import {localFitCompute,type ReferenceAnalysis,type SceneArrays} from './fitToReference';
import type {FitCamera} from './fitCamera';
import type {ReferenceMask} from './fitPasses';

/** Analyses a Build reference picture for the fit, off the main thread and entirely on this computer: the picture at
 * the fit's size (long side 512), its relative depth (Depth Anything V2 Small, shipped with the app; skipped when it
 * cannot run here), the subject separated from its background, and a JPEG of the picture for projection paint. */
export const REFERENCE_FIT_SIDE=512;
/** The fit's heavy steps run here too (camera search, pass planning, measuring), so the page never blocks on them. */
export type ReferenceAnalysisRequest={id:number;kind:'analyse';mime:string;data:string;label:string}
 |{id:number;kind:'camera';arrays:SceneArrays;reference:ReferenceMask}
 |{id:number;kind:'plan'|'measure';arrays:SceneArrays;reference:ReferenceMask;camera:FitCamera};
export type ReferenceAnalysisReply={id:number;analysis?:ReferenceAnalysis;result?:unknown;error?:string};

self.onmessage=async(event:MessageEvent<ReferenceAnalysisRequest>)=>{
 const request=event.data;
 if(request.kind!=='analyse'){
  try{const result=request.kind==='camera'?await localFitCompute.camera(request.arrays,request.reference):request.kind==='plan'?await localFitCompute.plan(request.arrays,request.reference,request.camera):await localFitCompute.measure(request.arrays,request.reference,request.camera);
   (self as unknown as Worker).postMessage({id:request.id,result} satisfies ReferenceAnalysisReply);}
  catch(error){(self as unknown as Worker).postMessage({id:request.id,error:error instanceof Error?error.message:'The fit step failed.'} satisfies ReferenceAnalysisReply);}
  return;
 }
 const {id,mime,data,label}=request;
 try{
  const binary=atob(data),bytes=new Uint8Array(binary.length);for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
  const image=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
  const bitmap=await createImageBitmap(new Blob([bytes],{type:mime}));
  try{
   const scale=Math.min(1,REFERENCE_FIT_SIDE/Math.max(bitmap.width,bitmap.height)),width=Math.max(1,Math.round(bitmap.width*scale)),height=Math.max(1,Math.round(bitmap.height*scale));
   const canvas=new OffscreenCanvas(width,height),context=canvas.getContext('2d',{willReadFrequently:true})!;
   context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(bitmap,0,0,width,height);
   const rgba=context.getImageData(0,0,width,height).data;
   // Depth at the picture's size (nearest sample of the model's own grid); null when the model is unavailable.
   const map=await photoDepth(bitmap).catch(()=>null);
   let depth:Float32Array|null=null;
   if(map){depth=new Float32Array(width*height);for(let y=0;y<height;y++)for(let x=0;x<width;x++)depth[y*width+x]=map.data[Math.min(map.height-1,Math.floor((y+.5)/height*map.height))*map.width+Math.min(map.width-1,Math.floor((x+.5)/width*map.width))];}
   const segmented=segmentReference(rgba,width,height,depth);
   if(segmented.ok===false){(self as unknown as Worker).postMessage({id,error:segmented.reason} satisfies ReferenceAnalysisReply);return;}
   let texture='';
   for(const quality of [.88,.8,.7,.6,.5,.4]){texture=toBase64(new Uint8Array(await (await canvas.convertToBlob({type:'image/jpeg',quality})).arrayBuffer()));if(texture.length<=MEASURED_TEXTURE_BASE64_MAX)break;}
   const analysis:ReferenceAnalysis={width,height,mask:segmented.mask,depth,method:segmented.method,colourSeparation:segmented.colourSeparation,depthSeparation:segmented.depthSeparation,
    texture:{mime:'image/jpeg',width,height,data:texture},source:label.slice(0,200),image};
   (self as unknown as Worker).postMessage({id,analysis} satisfies ReferenceAnalysisReply,[segmented.mask.buffer as ArrayBuffer,...(depth?[depth.buffer as ArrayBuffer]:[])]);
  }finally{bitmap.close();}
 }catch(error){(self as unknown as Worker).postMessage({id,error:error instanceof Error?error.message:'The reference picture could not be analysed.'} satisfies ReferenceAnalysisReply);}
};
