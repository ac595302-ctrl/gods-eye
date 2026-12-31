import type {NodeSceneSpec} from '../../shared/nodeSceneSpec';
import type {MeasuredSurface} from '../../shared/measuredSurface';
import type {DecodedTexture} from './meshSurface';

type Texture=NonNullable<MeasuredSurface['texture']>;
/** Decoded measured-surface textures, by their data, so a live build's repeated rebuilds decode each one once. */
const decoded=new Map<string,Promise<DecodedTexture|undefined>>(),LIMIT=8;

/** Decodes every texture a spec's measured surfaces and projection paint carry (browser or worker: createImageBitmap and OffscreenCanvas).
 * A texture that cannot be decoded leaves its surface in its part colour rather than failing the build. */
export async function decodeSpecTextures(spec:Pick<NodeSceneSpec,'parts'|'paint'>):Promise<(texture:Texture)=>DecodedTexture|undefined>{
 const textures=[...new Set([...spec.parts.flatMap(part=>part.shape==='mesh'&&part.mesh?.texture?[part.mesh.texture]:[]),...(spec.paint?[spec.paint.texture]:[])])];
 const ready=new Map<Texture,DecodedTexture>();
 await Promise.all(textures.map(async texture=>{
  let pending=decoded.get(texture.data);
  if(!pending){
   pending=decode(texture).catch(()=>undefined);decoded.set(texture.data,pending);
   while(decoded.size>LIMIT)decoded.delete(decoded.keys().next().value!);
  }
  const value=await pending;if(value)ready.set(texture,value);
 }));
 return texture=>ready.get(texture);
}

async function decode(texture:Texture):Promise<DecodedTexture|undefined>{
 if(typeof createImageBitmap!=='function'||typeof OffscreenCanvas!=='function')return undefined;
 const binary=atob(texture.data),bytes=new Uint8Array(binary.length);for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
 const bitmap=await createImageBitmap(new Blob([bytes],{type:texture.mime}));
 try{
  const canvas=new OffscreenCanvas(bitmap.width,bitmap.height),context=canvas.getContext('2d');if(!context)return undefined;
  context.drawImage(bitmap,0,0);const image=context.getImageData(0,0,bitmap.width,bitmap.height);
  return {width:image.width,height:image.height,data:image.data};
 }finally{bitmap.close();}
}
