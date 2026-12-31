import * as ort from 'onnxruntime-web';
import jsepWasm from 'onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm?url';
import type {DepthMap} from './faceSurface';

/** Relative depth of every pixel of a Build reference photo, on this computer: Depth Anything V2 Small (Apache-2.0,
 * fp16 ONNX shipped with the app at a pinned revision, nothing downloaded at run time), on WebGPU when the device
 * has it, otherwise on WebAssembly at a smaller size. Larger values are nearer the camera. The map has no units and
 * no fixed offset: the bust calibrates it against the measured face before any of it becomes geometry.
 *
 * Owner, 26 Nov 2026: "Have the node engine understand depth as well." The face landmarker measures only the face;
 * this gives the neck, collar and clothing their photographed relief instead of a smooth made-up shell. */
const MODEL_URL='/models/depth-anything-v2-small/model_fp16.onnx',MEAN=[.485,.456,.406],STD=[.229,.224,.225];
let session:Promise<{run:ort.InferenceSession;gpu:boolean}|null>|null=null;

const hasGpu=async()=>{try{const gpu=(navigator as Navigator&{gpu?:{requestAdapter():Promise<unknown>}}).gpu;return !!(gpu&&await gpu.requestAdapter());}catch{return false;}};
const open=()=>session||=(async()=>{
 ort.env.wasm.wasmPaths={wasm:jsepWasm};
 ort.env.wasm.numThreads=(self as unknown as {crossOriginIsolated?:boolean}).crossOriginIsolated?Math.min(4,navigator.hardwareConcurrency||1):1;
 const gpu=await hasGpu();
 for(const providers of gpu?[['webgpu'],['wasm']]:[['wasm']]){
  try{return {run:await ort.InferenceSession.create(MODEL_URL,{executionProviders:providers,graphOptimizationLevel:'all'}),gpu:providers[0]==='webgpu'};}
  catch(error){console.warn(`depth: ${providers[0]} unavailable`,error);}
 }
 return null;
})().catch(error=>{console.warn('depth: model unavailable',error);return null;});

/** The photo's depth map, or null when the model cannot run here (the bust then keeps its estimated shape). The
 * short side is 518 pixels on WebGPU (the model's own size) and 364 on WebAssembly, rounded to its 14-pixel patches. */
export async function photoDepth(bitmap:ImageBitmap):Promise<DepthMap|null>{
 const model=await open();if(!model)return null;
 const short=model.gpu?518:364,scale=short/Math.min(bitmap.width,bitmap.height);
 const width=Math.max(14,Math.round(bitmap.width*scale/14)*14),height=Math.max(14,Math.round(bitmap.height*scale/14)*14);
 const canvas=new OffscreenCanvas(width,height),context=canvas.getContext('2d',{willReadFrequently:true})!;
 context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(bitmap,0,0,width,height);
 const pixels=context.getImageData(0,0,width,height).data,plane=width*height,input=new Float32Array(3*plane);
 for(let index=0;index<plane;index++)for(let channel=0;channel<3;channel++)input[channel*plane+index]=(pixels[index*4+channel]/255-MEAN[channel])/STD[channel];
 const tensor=new ort.Tensor('float32',input,[1,3,height,width]);
 try{
  const output=(await model.run.run({pixel_values:tensor})).predicted_depth;
  const [,rows,columns]=output.dims as number[];
  const data=Float32Array.from(output.data as Float32Array);output.dispose?.();
  return {width:columns,height:rows,data};
 }catch(error){console.warn('depth: inference failed',error);return null;}
 finally{tensor.dispose?.();}
}
