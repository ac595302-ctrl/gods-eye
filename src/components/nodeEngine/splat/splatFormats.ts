/** Gaussian-splat capture files, read for validation before upload and for placement (plan A1). Only the header and a
 * bounded sample are read here: the format, the number of splats, the stored properties and the bounds of the sampled
 * positions. Rendering reads the full file elsewhere. Pure functions over bytes, so the browser and the server agree.
 *
 * Formats: binary little-endian 3D Gaussian `.ply` (about 248 bytes per splat with spherical harmonics), the 32-byte
 * `.splat` layout (position, scale, RGBA, rotation), and Niantic `.spz` (gzip; the caller passes the decompressed
 * prefix). Positions are as stored: a capture has no real units, and its axes depend on the tool (`orient`). */
export type SplatFormat='ply'|'splat'|'spz';
export type SplatHeader={format:SplatFormat;count:number;bytesPerSplat?:number;properties?:string[];shDegree?:number;
 /** Bounds of the sampled positions (up to `sampled` splats, evenly spread through the file). */
 bounds?:{min:[number,number,number];max:[number,number,number]};sampled:number};
export const SPLAT_SAMPLE=20000;
const fail=(message:string)=>Object.assign(Error(message),{statusCode:415});

export function splatFormatOf(name:string):SplatFormat|null{
 const lower=name.toLowerCase();return lower.endsWith('.ply')?'ply':lower.endsWith('.splat')?'splat':lower.endsWith('.spz')?'spz':null;
}

/** Evenly spread sample indices over `count` splats (at most SPLAT_SAMPLE). */
function sampleIndices(count:number,limit:number){const step=Math.max(1,Math.ceil(count/limit)),out:number[]=[];for(let i=0;i<count&&out.length<limit;i+=step)out.push(i);return out;}
function boundsOf(points:Array<[number,number,number]>){
 if(!points.length)return undefined;const min:[number,number,number]=[Infinity,Infinity,Infinity],max:[number,number,number]=[-Infinity,-Infinity,-Infinity];
 for(const p of points)for(let axis=0;axis<3;axis++){if(!Number.isFinite(p[axis]))continue;min[axis]=Math.min(min[axis],p[axis]);max[axis]=Math.max(max[axis],p[axis]);}
 return min.every(Number.isFinite)?{min,max}:undefined;
}

const PLY_SIZES:Record<string,number>={char:1,uchar:1,int8:1,uint8:1,short:2,ushort:2,int16:2,uint16:2,int:4,uint:4,int32:4,uint32:4,float:4,float32:4,double:8,float64:8};
/** `bytes` is the start of the file (it must contain the whole header; positions are sampled only where present). */
export function readPlyHeader(bytes:Uint8Array,totalBytes=bytes.length):SplatHeader{
 const text=new TextDecoder('latin1').decode(bytes.subarray(0,Math.min(bytes.length,64*1024)));
 if(!text.startsWith('ply\n')&&!text.startsWith('ply\r\n'))throw fail('This .ply file does not start with a PLY header.');
 const end=text.indexOf('end_header');if(end<0)throw fail('The PLY header is incomplete or longer than 64 KB.');
 const headerBytes=text.indexOf('\n',end)+1,lines=text.slice(0,end).split(/\r?\n/);
 if(!lines.some(line=>/^format binary_little_endian 1\.0/.test(line)))throw fail('Only binary little-endian PLY splat files are supported.');
 let count=-1,inVertex=false;const properties:Array<{name:string;type:string}>=[];
 for(const line of lines){const parts=line.trim().split(/\s+/);
  if(parts[0]==='element'){inVertex=parts[1]==='vertex';if(inVertex)count=Number(parts[2]);continue;}
  if(parts[0]==='property'&&inVertex){if(parts[1]==='list')throw fail('PLY list properties are not splat data.');if(!(parts[1] in PLY_SIZES))throw fail(`Unknown PLY property type ${parts[1]}.`);properties.push({type:parts[1],name:parts[2]});}}
 if(!Number.isSafeInteger(count)||count<=0)throw fail('The PLY file declares no vertices.');
 const names=properties.map(p=>p.name);for(const required of ['x','y','z'])if(!names.includes(required))throw fail(`The PLY vertices have no ${required} position.`);
 const stride=properties.reduce((sum,p)=>sum+PLY_SIZES[p.type],0);
 if(headerBytes+stride*count>totalBytes)throw fail(`The PLY file is shorter than its ${count.toLocaleString()} declared splats.`);
 const offset=(name:string)=>{let at=0;for(const p of properties){if(p.name===name)return {at,type:p.type};at+=PLY_SIZES[p.type];}return {at:-1,type:''};};
 const ox=offset('x'),oy=offset('y'),oz=offset('z');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),read=(at:number,type:string)=>type==='double'||type==='float64'?view.getFloat64(at,true):view.getFloat32(at,true);
 const points:Array<[number,number,number]>=[];
 for(const i of sampleIndices(count,SPLAT_SAMPLE)){const base=headerBytes+i*stride;if(base+stride>bytes.length)break;points.push([read(base+ox.at,ox.type),read(base+oy.at,oy.type),read(base+oz.at,oz.type)]);}
 const shRest=names.filter(name=>name.startsWith('f_rest_')).length,shDegree=shRest>=45?3:shRest>=24?2:shRest>=9?1:0;
 return {format:'ply',count,bytesPerSplat:stride,properties:names,shDegree,bounds:boundsOf(points),sampled:points.length};
}

/** The 32-byte `.splat` layout: float32 x,y,z; float32 scale x,y,z; uint8 r,g,b,a; uint8 rotation x4. */
export function readSplatHeader(bytes:Uint8Array,totalBytes=bytes.length):SplatHeader{
 if(totalBytes%32)throw fail('A .splat file is a whole number of 32-byte splats; this one is not.');
 const count=totalBytes/32;if(!count)throw fail('The .splat file is empty.');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),points:Array<[number,number,number]>=[];
 for(const i of sampleIndices(count,SPLAT_SAMPLE)){const base=i*32;if(base+12>bytes.length)break;points.push([view.getFloat32(base,true),view.getFloat32(base+4,true),view.getFloat32(base+8,true)]);}
 return {format:'splat',count,bytesPerSplat:32,bounds:boundsOf(points),sampled:points.length};
}

/** Niantic `.spz` after gzip decompression: 16-byte header (magic NGSP, version, count, SH degree, fractional bits,
 * flags, reserved), then 24-bit fixed-point positions (3 bytes per axis) for every splat. */
export function readSpzHeader(decompressed:Uint8Array):SplatHeader{
 if(decompressed.length<16)throw fail('The .spz header is incomplete.');
 const view=new DataView(decompressed.buffer,decompressed.byteOffset,decompressed.byteLength);
 if(view.getUint32(0,true)!==0x5053474e)throw fail('This .spz file does not have the NGSP header.');
 const version=view.getUint32(4,true),count=view.getUint32(8,true),shDegree=decompressed[12],fractionalBits=decompressed[13];
 if(version<2||version>3)throw fail(`Unsupported .spz version ${version}.`);if(!count)throw fail('The .spz file declares no splats.');
 const scale=1/(1<<fractionalBits),points:Array<[number,number,number]>=[];
 for(const i of sampleIndices(count,SPLAT_SAMPLE)){const base=16+i*9;if(base+9>decompressed.length)break;
  const axis=(at:number)=>{let v=decompressed[at]|(decompressed[at+1]<<8)|(decompressed[at+2]<<16);if(v&0x800000)v|=~0xffffff;return v*scale;};
  points.push([axis(base),axis(base+3),axis(base+6)]);}
 return {format:'spz',count,shDegree,bounds:boundsOf(points),sampled:points.length};
}
