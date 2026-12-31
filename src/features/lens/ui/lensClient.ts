import {noJson} from '../../../shared/noJson';
import type {LensBox,LensMatch,LensPicture,LensTextLine} from '../contracts/lens';
import type {LensLookUpEvent} from '../server/lookUp';
import {isWhole} from '../contracts/lens';

/** Browser calls to the Lens routes. Errors carry the server's own sentence. */
async function answer<T>(response:Response):Promise<T>{
 const body=await response.json().catch(noJson);
 if(!response.ok)throw Error(body.error||`Lens could not finish this (${response.status}).`);
 return body as T;
}
const json=(body:unknown,signal?:AbortSignal):RequestInit=>({method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
const path=(id:string,tail:string)=>`/api/lens/pictures/${encodeURIComponent(id)}/${tail}`;

export interface LensStatus{reader:boolean;webDetection:boolean;brave:boolean}
export const lensStatus=(signal?:AbortSignal)=>fetch('/api/lens/status',{credentials:'same-origin',signal}).then(answer<LensStatus>);
export const addPicture=(file:File,signal?:AbortSignal)=>fetch(`/api/lens/pictures?${new URLSearchParams({name:encodeURIComponent(file.name||'Picture')})}`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/octet-stream'},body:file,signal}).then(answer<LensPicture>);
export const openPicture=(input:{url?:string;originalId?:string;title?:string;recordId?:string;expected?:string},signal?:AbortSignal)=>fetch('/api/lens/pictures/open',json(input,signal)).then(answer<LensPicture>);
export const lookAt=(id:string,signal?:AbortSignal)=>fetch(path(id,'look'),{credentials:'same-origin',signal}).then(answer<LensPicture>);
export const readText=(id:string,signal?:AbortSignal)=>fetch(path(id,'text'),{credentials:'same-origin',signal}).then(answer<{text:LensTextLine[]}>);
/** The very file that is open, when it is saved. */
export interface LensSameFile{originalId:string;name:string;date?:string;recordId?:string}
/** How many kept pictures were compared, and whether more are still being read. */
export interface LensCompared{compared:number;total:number;reading:boolean}
// A prior desktop backend has no progress route; its existing comparison route remains the fallback.
export const memoryProgress=(signal?:AbortSignal)=>fetch('/api/lens/memory/progress',{credentials:'same-origin',signal}).then(response=>response.status===404?null:answer<LensCompared>(response));
export const memoryMatches=(id:string,box:LensBox,signal?:AbortSignal,refresh=true)=>fetch(path(id,'memory'),json({box,...(!refresh?{refresh:false}:{})},signal)).then(answer<{matches:LensMatch[];state:string;same:LensSameFile|null;compared?:LensCompared}>);
/** A Memory record about the name the operator gave. */
export interface LensRecord{recordId:string;title:string;kind:string}
export const referenceMatches=(id:string,query:string,box:LensBox,signal?:AbortSignal)=>fetch(path(id,'references'),json({query,box},signal)).then(answer<{matches:LensMatch[];failed:Array<{source:string;reason:string}>;records?:LensRecord[]}>);
export const measure=(id:string,thumbs:string[],box:LensBox,signal?:AbortSignal)=>fetch(path(id,'measure'),json({box,thumbs},signal)).then(answer<{distances:Record<string,Pick<LensMatch,'distance'|'hashDistance'|'alignment'>>}>);
export const webDetection=(id:string,box:LensBox,signal?:AbortSignal)=>fetch(path(id,'web-detection'),json({box},signal)).then(answer<{matches:LensMatch[];guesses:string[];entities:Array<{label:string;score:number}>}>);
export const photosNear=(id:string,point:{lat:number;lng:number;radiusMetres:number},box:LensBox,signal?:AbortSignal)=>fetch(path(id,'near'),json({...point,box},signal)).then(answer<{matches:LensMatch[]}>);
export const previewUrl=(id:string)=>path(id,'preview');
export const pictureUrl=(id:string,box?:LensBox,options:{edge?:number;cutout?:boolean;pad?:number}={})=>{
 const query=new URLSearchParams();
 if(box&&!isWhole(box))query.set('box',box.join(','));
 if(options.edge)query.set('edge',String(options.edge));
 if(options.cutout)query.set('cutout','1');
 if(options.pad!==undefined)query.set('pad',String(options.pad));
 const tail=query.toString();
 return path(id,'content')+(tail?`?${tail}`:'');
};
const keptKey=(match:LensMatch)=>match.id.startsWith('kept:')?match.id.slice(5):'';
/** A kept picture as it is kept, to look at closely. */
export const keptUrl=(match:LensMatch)=>keptKey(match)?`/api/lens/kept/${keptKey(match)}/content?size=full`:thumbUrl(match);
export const thumbUrl=(match:LensMatch):string|null=>keptKey(match)?`/api/lens/kept/${keptKey(match)}/content`:match.originalId?`/api/lens/originals/${encodeURIComponent(match.originalId)}/thumb`:match.thumb?`/api/lens/thumbs/${match.thumb}`:match.imageUrl?`/api/connectors/research/image?${new URLSearchParams({url:match.imageUrl})}`:null;
export async function pictureFile(id:string,box:LensBox,name:string,options:{edge?:number;cutout?:boolean}={}){
 const response=await fetch(pictureUrl(id,box,{edge:options.edge||1600,...options}),{credentials:'same-origin'});
 if(!response.ok)throw Error((await response.json().catch(noJson)).error||'The picture is no longer open. Add it again.');
 const blob=await response.blob();
 return new File([blob],name,{type:blob.type});
}
export async function originalBytes(id:string,name:string,type:string){
 const response=await fetch(path(id,'content'),{credentials:'same-origin'});
 if(!response.ok)throw Error('The picture is no longer open. Add it again.');
 const blob=await response.blob();
 return new File([blob],name,{type:blob.type||type});
}

export type LensStreamEvent=LensLookUpEvent|{type:'done'}|{type:'error';message:string};
export async function streamLookUp(id:string,input:{box:LensBox;model:string;effort?:string;web:boolean;note:string},onEvent:(event:LensStreamEvent)=>void,signal:AbortSignal){
 const response=await fetch(path(id,'look-up'),json(input,signal));
 if(!response.ok)return void await answer(response);
 if(!response.body)throw Error('Lens did not receive a reading.');
 const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
 let buffer='',terminal=false;
 for(;;){
  const {value,done}=await reader.read();
  buffer+=value||'';
  let end:number;
  while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end).trim();buffer=buffer.slice(end+1);if(line){if(terminal)throw Error('Lens received an invalid reading.');const event=JSON.parse(line);terminal=event.type==='done'||event.type==='error';onEvent(event);}}
  if(done){if(!terminal||buffer.trim())throw Error('Lens lost access or the reading ended early. Reopen the picture before retrying.');return;}
 }
}

export const findingAt=(imageId:string,signal:AbortSignal)=>fetch(path(imageId,'finding'),{credentials:'same-origin',signal,cache:'no-store'}).then(answer<unknown>);
export const retainCutout=(imageId:string,box:LensBox,name:string,signal:AbortSignal)=>fetch(path(imageId,'cutout'),json({box,name},signal)).then(answer<import('../contracts/lens').LensCutout>);
export const retainFinding=(imageId:string,payload:unknown,signal:AbortSignal)=>fetch(path(imageId,'finding'),json(payload,signal)).then(answer<unknown>);
export const currentFinding=(imageId:string,signal:AbortSignal)=>fetch(path(imageId,'current'),{credentials:'same-origin',signal,cache:'no-store'}).then(answer<{pin:string|null;allowModel:boolean}>);
