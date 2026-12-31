import {z} from 'zod';
import {MEASURED_TEXTURE_BASE64_MAX} from './measuredSurface';

/** Projection paint (backlog Part K.2): the reference picture's colours projected onto a construct's surface nodes
 * from the camera the fit estimated. The host writes it after fitting (the model never writes it, and the model's copy
 * of a scene leaves it out); the scene builder colours each node the camera actually sees there, inside the picture's
 * subject, and nothing else: hidden surfaces keep their group colour, so no texture is invented.
 *
 * It generalises the measured-face texture (measuredSurface.ts) from face landmarks to any construct: the same
 * bounded texture, decoded by the same host path, sampled by the same bilinear lookup. */

const base64=(max:number)=>z.string().max(max).regex(/^[A-Za-z0-9+/]*={0,2}$/,'Expected base64 data.');
const finite=z.number().finite().min(-1e6).max(1e6);
/** An orthographic camera in texture pixels (fit/fitCamera.ts). */
export const paintCameraSchema=z.object({yaw:finite,pitch:finite,roll:finite,scale:z.number().positive().max(1e7),u0:finite,v0:finite}).strict();
export const MAX_PAINT_MASK_BASE64=200_000;
export const referencePaintSchema=z.object({
 /** What was projected: the reference's label and, when known, the SHA-256 of the picture's bytes. */
 source:z.string().trim().min(1).max(200),image:z.string().regex(/^[0-9a-f]{64}$/).optional(),
 texture:z.object({mime:z.enum(['image/jpeg','image/png','image/webp']),width:z.number().int().min(1).max(2048),height:z.number().int().min(1).max(2048),data:base64(MEASURED_TEXTURE_BASE64_MAX)}).strict(),
 /** The picture's subject at the texture's size: run lengths (little-endian Uint16, base64), alternating background
  * and subject, starting with background, row by row. Only subject pixels are ever painted. */
 mask:base64(MAX_PAINT_MASK_BASE64),
 camera:paintCameraSchema,
}).strict();
export type ReferencePaint=z.infer<typeof referencePaintSchema>;

const toBase64=(bytes:Uint8Array)=>{let text='';for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(text);};
const fromBase64=(text:string)=>{const binary=atob(text),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes;};
/** A mask as run lengths (a run longer than 65535 is split by an empty run of the other kind). */
export function encodePaintMask(mask:ArrayLike<number>):string{
 const runs:number[]=[];let current=0,length=0;
 const push=(value:number)=>{while(value>65535){runs.push(65535,0);value-=65535;}runs.push(value);};
 for(let i=0;i<mask.length;i++){const value=mask[i]?1:0;if(value===current)length++;else{push(length);current=value;length=1;}}
 push(length);
 const bytes=new Uint8Array(runs.length*2);runs.forEach((run,i)=>{bytes[i*2]=run&255;bytes[i*2+1]=run>>8;});
 return toBase64(bytes);
}
/** The mask back, or null when its runs do not add up to the texture's pixel count. */
export function decodePaintMask(text:string,pixels:number):Uint8Array|null{
 const bytes=fromBase64(text);if(bytes.length%2)return null;
 const mask=new Uint8Array(pixels);let at=0,value=0;
 for(let i=0;i<bytes.length;i+=2){const run=bytes[i]|bytes[i+1]<<8;if(at+run>pixels)return null;if(value)mask.fill(1,at,at+run);at+=run;value^=1;}
 return at===pixels?mask:null;
}

/** Parts the host adds when it fits a construct to its reference (fit/fitToReference.ts). */
export const FIT_PART_PREFIX='app-fit-';
/** A scene without what the host derived from a reference (fit parts and paint): the model's own scene. The model is
 * given this, and the host fits again after each model pass. */
export function withoutFit<T extends {parts:ReadonlyArray<{id:string}>;paint?:unknown}>(spec:T):T{
 if(spec.paint===undefined&&!spec.parts.some(part=>part.id.startsWith(FIT_PART_PREFIX)))return spec;
 const {paint:_paint,...rest}=spec as T&{paint?:unknown};
 return {...rest,parts:spec.parts.filter(part=>!part.id.startsWith(FIT_PART_PREFIX))} as unknown as T;
}
/** What the model is told about a fit it does not see. */
export function fitBrief(spec:{parts:ReadonlyArray<{id:string}>;paint?:unknown}){
 const parts=spec.parts.filter(part=>part.id.startsWith(FIT_PART_PREFIX)).length;
 if(!parts&&spec.paint===undefined)return undefined;
 return `The host fitted this scene to the reference picture (${parts} clay or carving part${parts===1?'':'s'}${spec.paint!==undefined?', and the picture projected onto the surfaces it shows':''}). They are not shown in previousScene and are redone by the host after your reply: do not recreate them; improve your own parts.`;
}
