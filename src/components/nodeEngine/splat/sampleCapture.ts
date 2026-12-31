import {fitFrame,type NodeScene} from '../nodeScene';
import {orientPosition,type SplatCapture,type SplatOrient} from './splatCapture';
import {captureSplatLimit,covariance,GaussianPacker,SH_REST,type CaptureGaussians} from './gaussianData';

/** Draws a retained Gaussian-splat capture beside built constructs (node roadmap §4, 22 Nov 2026). The original file
 * streams through once and an evenly spread sample of its splats is kept (every k-th), so a 2 GiB capture costs one
 * bounded pass and a fixed amount of memory. Each kept splat keeps its full 3D covariance, opacity, base colour and
 * view-dependent colour (spherical harmonics up to degree 3), packed for the GPU (gaussianData.ts); how many are kept
 * follows a memory budget (captureSplatLimit), not a fixed count. `.ply`, `.splat` and `.spz` are read. The capture's
 * bytes never leave this device and are never model input. */
/** The most a single capture may keep, whatever the budget allows. */
export const CAPTURE_DRAW_LIMIT=2_000_000;
export interface SampledSplats{format:'ply'|'splat'|'spz';total:number;drawn:number;step:number;
 /** Full Gaussians for the GPU renderer (absent only when a caller asked for the fallback arrays alone). */
 gaussians?:CaptureGaussians;
 positions:Float32Array;normals:Float32Array;
 /** Linear RGB, from the capture's sRGB base colour. */
 tints:Float32Array;alpha:Float32Array;
 /** Radius covering three standard deviations of the two widest axes, and thickness relative to it. */
 radius:Float32Array;aspect:Float32Array}

const PLY_SIZES:Record<string,number>={char:1,uchar:1,int8:1,uint8:1,short:2,ushort:2,int16:2,uint16:2,int:4,uint:4,int32:4,uint32:4,float:4,float32:4,double:8,float64:8};
const SH_C0=0.28209479177387814;
const toLinear=(c:number)=>c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4);
const clamp01=(v:number)=>v<0?0:v>1?1:v;
const fail=(message:string)=>Object.assign(Error(message),{statusCode:415});

/** Column `axis` of the rotation for quaternion (w,x,y,z), already normalised. */
function axisOf(w:number,x:number,y:number,z:number,axis:number):[number,number,number]{
 if(axis===0)return [1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y)];
 if(axis===1)return [2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x)];
 return [2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)];
}

type Layout={headerBytes:number;stride:number;count:number;shDegree:0|1|2|3;read(view:DataView,at:number):[number,number,number,number,number,number,number,number,number,number,number,number,number,number]|null;
 /** Rest SH coefficients as [coefficient][channel], written into `out`. */
 rest?(view:DataView,at:number,out:Float32Array):void;
 /** Base colour before clamping (0.5 + C0·DC), for the renderer. */
 base?(view:DataView,at:number):[number,number,number]};

function plyLayout(head:Uint8Array):Layout|null{
 const text=new TextDecoder('latin1').decode(head.subarray(0,Math.min(head.length,64*1024)));
 const end=text.indexOf('end_header');if(end<0){if(head.length>=64*1024)throw fail('The PLY header is incomplete or longer than 64 KB.');return null;}
 const newline=text.indexOf('\n',end);if(newline<0)return null;
 if(!text.startsWith('ply'))throw fail('This .ply file does not start with a PLY header.');
 if(!/\nformat binary_little_endian 1\.0/.test(text.slice(0,end)))throw fail('Only binary little-endian PLY splat files are drawn.');
 let count=-1,inVertex=false,at=0;const offsets=new Map<string,{at:number;type:string}>();
 for(const line of text.slice(0,end).split(/\r?\n/)){const parts=line.trim().split(/\s+/);
  if(parts[0]==='element'){inVertex=parts[1]==='vertex';if(inVertex)count=Number(parts[2]);continue;}
  if(parts[0]==='property'&&inVertex){if(!(parts[1] in PLY_SIZES))throw fail(`Unknown PLY property type ${parts[1]}.`);offsets.set(parts[2],{at,type:parts[1]});at+=PLY_SIZES[parts[1]];}}
 const need=['x','y','z','f_dc_0','f_dc_1','f_dc_2','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'];
 if(!Number.isSafeInteger(count)||count<=0)throw fail('The PLY file declares no splats.');
 if(need.some(name=>!offsets.has(name)))throw fail('This PLY is not a Gaussian capture.');
 const fields=need.map(name=>offsets.get(name)!);
 const get=(view:DataView,base:number,field:{at:number;type:string})=>field.type==='double'||field.type==='float64'?view.getFloat64(base+field.at,true):view.getFloat32(base+field.at,true);
 // Spherical harmonics: f_rest_* are stored channel by channel (all red coefficients, then green, then blue).
 const restCount=[...offsets.keys()].filter(name=>name.startsWith('f_rest_')).length,shDegree=(restCount>=45?3:restCount>=24?2:restCount>=9?1:0) as 0|1|2|3,perChannel=SH_REST[shDegree];
 const restFields=Array.from({length:perChannel*3},(_,i)=>{const coefficient=Math.floor(i/3),channel=i%3;return offsets.get('f_rest_'+(channel*perChannel+coefficient));});
 if(restFields.some(field=>!field))throw fail('This PLY names spherical harmonics it does not store.');
 return {headerBytes:newline+1,stride:at,count,shDegree,
  rest:(view,base,out)=>{for(let i=0;i<restFields.length;i++)out[i]=get(view,base,restFields[i]!);},
  base:(view,base)=>[0.5+SH_C0*get(view,base,fields[3]),0.5+SH_C0*get(view,base,fields[4]),0.5+SH_C0*get(view,base,fields[5])],
  read:(view,base)=>{
  const v=fields.map(field=>get(view,base,field));
  // Stored in the log/logit domain by 3D Gaussian splatting tools.
  return [v[0],v[1],v[2],clamp01(0.5+SH_C0*v[3]),clamp01(0.5+SH_C0*v[4]),clamp01(0.5+SH_C0*v[5]),1/(1+Math.exp(-v[6])),Math.exp(v[7]),Math.exp(v[8]),Math.exp(v[9]),v[10],v[11],v[12],v[13]];
 }};
}
const splatLayout=(totalBytes:number):Layout=>{
 if(totalBytes%32)throw fail('A .splat file is a whole number of 32-byte splats; this one is not.');
 return {headerBytes:0,stride:32,count:totalBytes/32,shDegree:0,read:(view,base)=>{
  const u=(k:number)=>view.getUint8(base+24+k),q=(k:number)=>(view.getUint8(base+28+k)-128)/128;
  return [view.getFloat32(base,true),view.getFloat32(base+4,true),view.getFloat32(base+8,true),u(0)/255,u(1)/255,u(2)/255,u(3)/255,
   view.getFloat32(base+12,true),view.getFloat32(base+16,true),view.getFloat32(base+20,true),q(0),q(1),q(2),q(3)];
 }};
};

/** What a sampler keeps: the GPU Gaussians (default), the older per-splat arrays the shared pass reads (`fallback`),
 * or both. A budget-sized default limit follows the capture's SH degree and this device's memory. */
export type SamplerOptions={limit?:number;gaussians?:boolean;fallback?:boolean;deviceMemoryGb?:number};

/** One kept splat in either form. Shared by the .ply/.splat and .spz samplers. */
function createKeeper(format:'ply'|'splat'|'spz',orient:SplatOrient,options:SamplerOptions){
 const wantGaussians=options.gaussians!==false,wantFallback=options.fallback!==false;
 let out:SampledSplats|null=null,packer:GaussianPacker|null=null,kept=0,step=1;
 return {
  get step(){return step;},
  allocate(count:number,shDegree:0|1|2|3){
   const limit=Math.min(CAPTURE_DRAW_LIMIT,options.limit??captureSplatLimit(shDegree,options.deviceMemoryGb));
   step=Math.max(1,Math.ceil(count/limit));const n=Math.ceil(count/step),f=wantFallback?n:0;
   out={format,total:count,drawn:0,step,positions:new Float32Array(n*3),normals:new Float32Array(f*3),tints:new Float32Array(f*3),alpha:new Float32Array(f),radius:new Float32Array(f),aspect:new Float32Array(f)};
   if(wantGaussians)packer=new GaussianPacker(n,shDegree);
  },
  /** Linear scales, quaternion (w,x,y,z), base colour as 0.5 + C0·DC (unclamped), opacity 0–1. */
  take(x:number,y:number,z:number,scale:[number,number,number],qw:number,qx:number,qy:number,qz:number,base:[number,number,number],opacity:number,rest?:ArrayLike<number>){
   if(![x,y,z,...scale].every(Number.isFinite)||!(opacity>=1/255))return;
   const length=Math.hypot(qw,qx,qy,qz)||1,w=qw/length,a=qx/length,b=qy/length,c=qz/length;
   const scales=[Math.abs(scale[0]),Math.abs(scale[1]),Math.abs(scale[2])] as [number,number,number],thin=scales.indexOf(Math.min(...scales));
   const wide=scales.filter((_,k)=>k!==thin),spread=Math.sqrt(wide[0]*wide[1]);if(!(spread>0))return;
   const o=out!,k=kept;o.positions.set(orientPosition([x,y,z],orient),k*3);
   if(wantFallback){o.normals.set(orientPosition(axisOf(w,a,b,c,thin),orient),k*3);o.tints.set([toLinear(clamp01(base[0])),toLinear(clamp01(base[1])),toLinear(clamp01(base[2]))],k*3);
    o.alpha[k]=opacity;o.radius[k]=3*spread;o.aspect[k]=Math.max(.02,Math.min(1,scales[thin]/spread));}
   packer?.add(x,y,z,opacity,covariance(scales,w,a,b,c),base,rest);
   kept++;
  },
  finish():SampledSplats{
   if(!out)throw fail('The capture ended before its header.');
   const o=out,n=kept,f=wantFallback?n:0;
   return {...o,drawn:n,positions:o.positions.slice(0,n*3),normals:o.normals.slice(0,f*3),tints:o.tints.slice(0,f*3),alpha:o.alpha.slice(0,f),radius:o.radius.slice(0,f),aspect:o.aspect.slice(0,f),
    ...(packer?{gaussians:packer.finish()}:{})};
  },
 };
}

/** A streaming sampler: push the file's bytes in order, then finish. Records may span chunks. `.spz` is gzip; push its
 * decompressed bytes (the worker decompresses with DecompressionStream). */
export function createSplatSampler(format:'ply'|'splat'|'spz',totalBytes:number,orient:SplatOrient,limitOrOptions?:number|SamplerOptions){
 const options:SamplerOptions=typeof limitOrOptions==='number'?{limit:limitOrOptions}:limitOrOptions||{};
 if(format==='spz')return createSpzSampler(orient,options);
 let layout:Layout|null=format==='splat'?splatLayout(totalBytes):null;
 let pending=new Uint8Array(0),index=0;
 const keeper=createKeeper(format,orient,options);let rest:Float32Array|undefined;
 const allocate=(l:Layout)=>{keeper.allocate(l.count,l.shDegree);rest=l.shDegree?new Float32Array(SH_REST[l.shDegree]*3):undefined;};
 if(layout)allocate(layout);
 const take=(view:DataView,base:number)=>{
  const r=layout!.read(view,base);if(!r)return;
  const [x,y,z,cr,cg,cb,opacity,s0,s1,s2,qw,qx,qy,qz]=r;
  if(rest&&layout!.rest)layout!.rest(view,base,rest);
  keeper.take(x,y,z,[s0,s1,s2],qw,qx,qy,qz,layout!.base?layout!.base(view,base):[cr,cg,cb],opacity,rest);
 };
 const step=()=>keeper.step;
 return {
  push(chunk:Uint8Array){
   const joined=pending.length?(()=>{const j=new Uint8Array(pending.length+chunk.length);j.set(pending);j.set(chunk,pending.length);return j;})():chunk;
   let offset=0;
   if(!layout){layout=plyLayout(joined);if(!layout){pending=joined.slice();return;}allocate(layout);offset=layout.headerBytes;}
   const view=new DataView(joined.buffer,joined.byteOffset,joined.byteLength),stride=layout.stride;
   const every=step();while(offset+stride<=joined.length&&index<layout.count){if(index%every===0)take(view,offset);index++;offset+=stride;}
   pending=joined.slice(offset);
  },
  /** Progress as a share of the declared splats read so far. */
  progress:()=>layout?index/layout.count:0,
  finish():SampledSplats{
   if(!layout)throw fail('The capture ended before its header.');
   if(index<layout.count)throw fail(`The capture ended after ${index.toLocaleString()} of ${layout.count.toLocaleString()} declared splats.`);
   return keeper.finish();
  },
 };
}

/** Niantic `.spz` (after gzip): a 16-byte header, then one section per attribute for every splat in turn (positions,
 * opacities, colours, scales, rotations, SH). Each section streams through; only every k-th splat's bytes are kept,
 * as raw bytes, and decoded once at the end. Decoding follows Niantic's published reader: 24-bit fixed-point
 * positions, opacity byte/255, colour (byte/255 − 0.5)/0.15 as the DC coefficient, scale e^(byte/16 − 10), rotation
 * as three bytes (v2) or "smallest three" in 32 bits (v3), SH (byte − 128)/128 as [coefficient][channel]. */
export function createSpzSampler(orient:SplatOrient,options:SamplerOptions={}){
 let header:{count:number;version:number;shDegree:0|1|2|3;fractional:number;rotationBytes:number}|null=null;
 let pending=new Uint8Array(0),section=0,index=0;
 const keeper=createKeeper('spz',orient,options);
 let store:Uint8Array[]=[],sizes:number[]=[],keptCount=0,every=1;
 const begin=(bytes:Uint8Array)=>{
  const view=new DataView(bytes.buffer,bytes.byteOffset,16);
  if(view.getUint32(0,true)!==0x5053474e)throw fail('This .spz file does not have the NGSP header.');
  const version=view.getUint32(4,true),count=view.getUint32(8,true),degree=bytes[12];
  if(version<2||version>3)throw fail(`Unsupported .spz version ${version}.`);if(!count)throw fail('The .spz file declares no splats.');
  if(degree>3)throw fail(`Unsupported .spz SH degree ${degree}.`);
  header={count,version,shDegree:degree as 0|1|2|3,fractional:bytes[13],rotationBytes:version>=3?4:3};
  keeper.allocate(count,header.shDegree);every=keeper.step;keptCount=Math.ceil(count/every);
  sizes=[9,1,3,3,header.rotationBytes,SH_REST[header.shDegree]*3];
  store=sizes.map(size=>new Uint8Array(keptCount*size));
 };
 return {
  push(chunk:Uint8Array){
   let joined=pending.length?(()=>{const j=new Uint8Array(pending.length+chunk.length);j.set(pending);j.set(chunk,pending.length);return j;})():chunk,offset=0;
   if(!header){if(joined.length<16){pending=joined.slice();return;}begin(joined);offset=16;}
   const h=header!;
   while(section<sizes.length){
    const size=sizes[section];if(!size){section++;index=0;continue;}
    // Whole elements of this section in the chunk: keep every k-th.
    const available=Math.min(h.count-index,Math.floor((joined.length-offset)/size));
    for(let n=0;n<available;n++){if((index+n)%every===0)store[section].set(joined.subarray(offset+n*size,offset+(n+1)*size),((index+n)/every)*size);}
    index+=available;offset+=available*size;
    if(index<h.count)break;
    section++;index=0;
   }
   pending=joined.slice(offset);joined=new Uint8Array(0);
  },
  progress:()=>header?(section+index/header.count)/sizes.length:0,
  finish():SampledSplats{
   if(!header)throw fail('The capture ended before its header.');
   if(section<sizes.length)throw fail(`The .spz capture ended inside its data (section ${section+1} of ${sizes.length}).`);
   const h=header,scale=1/(1<<h.fractional),rest=h.shDegree?new Float32Array(SH_REST[h.shDegree]*3):undefined;
   const [pos,alpha,color,scales,rotations,sh]=store;
   for(let k=0;k<keptCount;k++){
    const axis=(at:number)=>{let v=pos[at]|(pos[at+1]<<8)|(pos[at+2]<<16);if(v&0x800000)v|=~0xffffff;return v*scale;};
    const p=k*9,[x,y,z]=[axis(p),axis(p+3),axis(p+6)];
    const dc=(byte:number)=>(byte/255-0.5)/0.15,base:[number,number,number]=[0.5+SH_C0*dc(color[k*3]),0.5+SH_C0*dc(color[k*3+1]),0.5+SH_C0*dc(color[k*3+2])];
    const s:[number,number,number]=[Math.exp(scales[k*3]/16-10),Math.exp(scales[k*3+1]/16-10),Math.exp(scales[k*3+2]/16-10)];
    let qx:number,qy:number,qz:number,qw:number;
    if(h.rotationBytes===3){qx=rotations[k*3]/127.5-1;qy=rotations[k*3+1]/127.5-1;qz=rotations[k*3+2]/127.5-1;qw=Math.sqrt(Math.max(0,1-qx*qx-qy*qy-qz*qz));}
    else{let packed=(rotations[k*4]|(rotations[k*4+1]<<8)|(rotations[k*4+2]<<16)|(rotations[k*4+3]<<24))>>>0;const largest=packed>>>30,q=[0,0,0,0];let sum=0;
     for(let j=3;j>=0;j--){if(j===largest)continue;const magnitude=packed&511,negative=(packed>>>9)&1;packed>>>=10;q[j]=Math.SQRT1_2*magnitude/511*(negative?-1:1);sum+=q[j]*q[j];}
     q[largest]=Math.sqrt(Math.max(0,1-sum));[qx,qy,qz,qw]=q;}
    if(rest)for(let i=0;i<rest.length;i++)rest[i]=(sh[k*rest.length+i]-128)/128;
    keeper.take(x,y,z,s,qw,qx,qy,qz,base,alpha[k]/255,rest);
   }
   return keeper.finish();
  },
 };
}

/** Capture frame → scene units, column-major: p ↦ factor·(O·p − centre) + offset, O the orientation rotation. */
export function placementMatrix(orient:SplatOrient,centre:ArrayLike<number>,factor:number,offset:ArrayLike<number>){
 const columns=[orientPosition([1,0,0],orient),orientPosition([0,1,0],orient),orientPosition([0,0,1],orient)];
 return [...columns[0].map(v=>v*factor),0,...columns[1].map(v=>v*factor),0,...columns[2].map(v=>v*factor),0,
  offset[0]-factor*centre[0],offset[1]-factor*centre[1],offset[2]-factor*centre[2],1];
}
/** The capture's subject, not its background: real captures keep a sparse shell of distant splats (sky, far walls),
 * so their full bounds are many times the subject (a public 1M-splat scene: 150 units in all, 7 units for the central
 * 80%). The frame fits the 10th to 90th percentile box on each axis; the outer splats remain drawn beyond it.
 * Fewer than 64 splats, or a box with no extent, fall back to the full bounds. */
export function subjectFrame(positions:ArrayLike<number>,reach=2.4):{scale:number;centre:[number,number,number]}{
 const n=Math.floor(positions.length/3);
 const full=fitFrame(positions,reach);
 if(n<64)return {scale:full.scale,centre:[full.centre[0],full.centre[1],full.centre[2]]};
 const step=Math.max(1,Math.floor(n/100_000)),take=Math.ceil(n/step),axes=[new Float32Array(take),new Float32Array(take),new Float32Array(take)];
 for(let k=0,j=0;k<n&&j<take;k+=step,j++)for(let a=0;a<3;a++)axes[a][j]=positions[k*3+a];
 const low:number[]=[],high:number[]=[];
 for(const values of axes){values.sort();low.push(values[Math.floor(take*.05)]);high.push(values[Math.min(take-1,Math.floor(take*.95))]);}
 const span=Math.max(high[0]-low[0],high[1]-low[1],high[2]-low[2]);
 if(!(span>1e-9))return {scale:full.scale,centre:[full.centre[0],full.centre[1],full.centre[2]]};
 return {scale:reach/span,centre:[(low[0]+high[0])/2,(low[1]+high[1])/2,(low[2]+high[2])/2]};
}

/** A scene for one placed capture, fitted to the room like a built construct and then placed by its construct's
 * offset and scale. Its nodes are observations of the capture, not records or evidence about the world. */
export function captureNodeScene(capture:Pick<SplatCapture,'originalId'|'name'|'format'|'splatCount'>&{orient?:SplatOrient},sample:SampledSplats,place:{offset:[number,number,number];scale:number;label:string}):NodeScene{
 const frame=subjectFrame(sample.positions),n=sample.drawn;
 // Splats all at one point have no extent to fit: size the view by the splats themselves instead.
 const widest=sample.radius.reduce((max,value)=>Math.max(max,value),0),span=2.4/frame.scale;
 const factor=(span>1e-6?frame.scale:2.4/Math.max(1e-6,2*widest))*place.scale;
 const positions=new Float32Array(n*3);
 for(let k=0;k<n;k++)for(let axis=0;axis<3;axis++)positions[k*3+axis]=(sample.positions[k*3+axis]-frame.centre[axis])*factor+place.offset[axis];
 const radius=sample.radius.map(value=>value*factor);
 return {version:1,title:place.label,space:'object',nodes:[],legend:`${n.toLocaleString()} of ${sample.total.toLocaleString()} splats`,
  source:`Retained capture ${capture.name}`,
  groups:[{id:'capture',label:'Captured splats',color:'#ffffff',material:'capture'}],
  cloud:{parts:[{id:'capture',label:capture.name,tone:0,group:'capture',ref:{kind:'observation',id:capture.originalId},details:[['Capture',`${capture.format.toUpperCase()} · ${sample.total.toLocaleString()} splats`],['Drawn',sample.step>1?`Every ${sample.step.toLocaleString()}th splat (${n.toLocaleString()})`:`All ${n.toLocaleString()}`],['Colour',sample.gaussians?(sample.gaussians.shDegree?`View-dependent (spherical harmonics, degree ${sample.gaussians.shDegree})`:'Base colour (the capture stores no view-dependent colour)'):'Base colour only; view-dependent shading is not drawn.'],['Shape',sample.gaussians?'Full 3D Gaussians, each with its own covariance':'Round splats with a thickness']]}],
   part:new Uint32Array(n),splat:{tints:sample.tints,alpha:sample.alpha,radius,aspect:sample.aspect,...(sample.gaussians?{gaussians:sample.gaussians,transform:placementMatrix(capture.orient??'y-up',frame.centre,factor,place.offset)}:{})}},
  formations:[{id:'capture',label:'Capture',description:'The retained capture as recorded, placed beside the built constructs.',positions,axes:[{label:'Captured space, no real units'}],normals:sample.normals}],
  basis:{kind:'source',note:`${n.toLocaleString()} of ${sample.total.toLocaleString()} captured splats, evenly sampled from the retained original. Positions and sizes are the capture's own; it has no real units here.`}};
}
