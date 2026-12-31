import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ownFolder} from '../../../platform/process/server/ownedProcesses';
import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {hashDistance,isWhole,type LensBox,type LensMatch,type LensPicture,type LensTextLine} from '../contracts/lens';
import type {VisionHelper} from './visionHelper';
import {pictureCodec} from '../../../platform/media/server/smallPicture';
import {pictureType} from '../../../platform/workspace/shared/pictureType';
export {pictureType};
import {readPictureFile} from './pictureFileFacts';
import {ALIGN_EDGE,alignPictures,differenceHash,raster} from './pictureLikeness';

/** Pictures being looked at in this visit, and the small comparison pictures fetched for them. Working files only, in
 * one private temporary folder that goes with the server; a picture is kept for good only when the operator saves it
 * to Unified Memory, through the ordinary originals owner. */
export const LENS_LIMITS={bytes:32*1024*1024,pictures:16,ttlMs:2*60*60_000,thumbBytes:4*1024*1024,thumbs:400,thumbTimeoutMs:8_000,compared:72} as const;
const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
export const LENS_USER_AGENT='GodsEyeDesktop/1.0 (local research application)';

const SHOWN_DIRECTLY=new Set(['image/jpeg','image/png','image/webp','image/gif']);
const extension=(type:string)=>type.split('/')[1].replace('jpeg','jpg');
interface Staged{picture:LensPicture;file:string;shown:string;shownType:string;at:number;text?:Promise<LensTextLine[]>;look?:Promise<LensPicture>;/** The small preview that the file itself carries. */preview?:Buffer}
interface Look{metadata:LensPicture['metadata'];width:number;height:number;hash:string;labels:LensPicture['labels'];subjects:LensPicture['subjects'];codes:LensPicture['codes'];people:number}

type Measured=Pick<LensMatch,'distance'|'hashDistance'|'alignment'>;
export class LensPictures{
 private folder:Promise<string>|undefined;
 private staged=new Map<string,Staged>();
 private finalAddresses=new WeakMap<LensPicture,string>();
 finalAddress(picture:LensPicture){return this.finalAddresses.get(picture);}
 // A thumbnail key is a cache locator, not an alternative original route.
 private originals=new Map<string,string>();
 originalOf(key:string){return this.originals.get(key);}
 private staging=0;
 private thumbs=new Map<string,Promise<{file:string;type:string}>>();
 private fetching=0;
 private queue:Array<()=>void>=[];
 constructor(readonly helper:VisionHelper,private readonly fetchUrl:typeof safeExternalFetch=safeExternalFetch){}

 private directory(){return this.folder??=fs.mkdtemp(path.join(os.tmpdir(),'godseye-lens-')).then(folder=>{ownFolder(folder);return folder;});}
 private async prune(){
  const now=Date.now(),old=[...this.staged].sort((a,b)=>a[1].at-b[1].at);
  const files=new Set<string>();
  for(const [id,item] of old){
   if(this.staged.size+this.staging<=LENS_LIMITS.pictures&&now-item.at<LENS_LIMITS.ttlMs)break;
   this.staged.delete(id);
   files.add(item.file);files.add(item.shown);
  }
  // Reserve all concurrent slots synchronously, before yielding on file I/O.
  await Promise.all([...files].map(file=>fs.rm(file,{force:true})));
 }
 get(id:string){const item=this.staged.get(id);if(item&&Date.now()-item.at>=LENS_LIMITS.ttlMs)this.release(id);if(!item||!this.staged.has(id))throw fail('This picture is no longer open in Lens. Add it again.',404);item.at=Date.now();return item;}
 release(id:string){const item=this.staged.get(id);if(!item)return;this.staged.delete(id);void Promise.allSettled([...new Set([item.file,item.shown])].map(file=>fs.rm(file,{force:true})));}

 async add(bytes:Buffer,name:string,extra:Pick<LensPicture,'originalId'|'sourceUrl'|'sourceTitle'|'recordId'>={}):Promise<LensPicture>{
  if(!bytes.length||bytes.length>LENS_LIMITS.bytes)throw fail('Choose a picture of at most 32 MB.',413);
  const type=pictureType(bytes);
  if(!type)throw fail('Lens reads JPEG, PNG, WebP, GIF, HEIC, AVIF, TIFF and BMP pictures.',415);
  const sha256=crypto.createHash('sha256').update(bytes).digest('hex');
  // The hash identifies content. Every opening owns its own staging handle,
  // origin and lifetime, even when two tabs opened the same original.
  if(this.staging>=LENS_LIMITS.pictures)throw fail('Too many pictures are opening. Try again in a moment.',429);
  this.staging++;
  try{
  await this.prune();
  const folder=await this.directory(),imageId=crypto.randomUUID(),file=path.join(folder,`${imageId}.${extension(type)}`);
  await fs.writeFile(file,bytes,{mode:0o600,flag:'wx'});
  let shown=file,shownType=type;
  try{
   if(this.helper.available){
    if(!SHOWN_DIRECTLY.has(type)||bytes.length>12*1024*1024){
     shown=path.join(folder,`${imageId}.view.jpg`);shownType='image/jpeg';
     await this.helper.ask('crop',{path:file,out:shown,edge:2560,sourceEdge:2560});
    }
   }else if(!SHOWN_DIRECTLY.has(type)){
    const sharp=pictureCodec();
    if(!sharp||!/avif|tiff/.test(type))throw fail('This computer can open JPEG, PNG, WebP, GIF, AVIF and TIFF pictures in Lens.',415);
    shown=path.join(folder,`${imageId}.view.jpg`);shownType='image/jpeg';
    await sharp(file).rotate().resize(2560,2560,{fit:'inside',withoutEnlargement:true}).jpeg({quality:88}).toFile(shown);
   }
  }catch(error){await Promise.all([file,shown].map(item=>fs.rm(item,{force:true})));throw error;}
  const picture:LensPicture={imageId,name:name.replace(/[\u0000-\u001f\u007f/\\]/g,'_').slice(0,180)||'Picture',mimeType:type,bytes:bytes.length,sha256,
   width:0,height:0,hash:'',metadata:{},labels:[],subjects:[],codes:[],people:0,reader:this.helper.available,
   ...Object.fromEntries(Object.entries(extra).filter(([,value])=>value))};
  this.staged.set(imageId,{picture,file,shown,shownType,at:Date.now()});
  return picture;
  }finally{this.staging--;}
 }

 /** Subjects, labels, file details and the likeness hash, read on this Mac once per picture. */
 look(id:string):Promise<LensPicture>{
  const item=this.get(id);
  // Without the system's reader: the size, the likeness hash and what the file says about itself.
  if(!this.helper.available)return item.look??=(async()=>{
   const size=await pictureCodec()?.(item.file).metadata().catch(()=>null),turned=(size?.orientation||1)>4;
   return Object.assign(item.picture,size?.width&&size.height?{width:turned?size.height:size.width,height:turned?size.width:size.height,hash:await differenceHash(item.file).catch(()=>'')}:{},await this.facts(item,{}));
  })();
  return item.look??=this.helper.ask<Look>('look',{path:item.file}).then(async({width,height,hash,metadata,labels,subjects,codes,people})=>Object.assign(item.picture,{width,height,hash,labels,subjects,codes,people},await this.facts(item,metadata)),error=>{item.look=undefined;throw error;});
 }
 /** What the file says about itself, read from its bytes. The system's own reading of a detail comes first. */
 private async facts(item:Staged,known:LensPicture['metadata']):Promise<Pick<LensPicture,'metadata'|'file'>>{
  try{
   const {width,height}=item.picture,{metadata,previewBytes,...file}=readPictureFile(await fs.readFile(item.file),{width,height});
   item.preview=previewBytes&&Buffer.from(previewBytes);
   return {metadata:{...metadata,...known},file};
  }catch{return {metadata:known};}
 }
 async preview(id:string){const item=this.get(id);await this.look(id);if(!item.preview)throw fail('This file has no small preview.',404);return item.preview;}

 async addFromUrl(raw:string,signal:AbortSignal,title?:string){
  let url:URL;
  try{url=new URL(raw);}catch{throw fail('Enter a complete web address, starting with https://.');}
  if(!/^https?:$/.test(url.protocol))throw fail('Enter a web address that starts with https://.');
  // The fetcher's own messages are internal text, so they are put into plain words here.
  const {response,finalUrl}=await this.fetchUrl(url.toString(),{headers:{Accept:'image/*,*/*;q=0.5','User-Agent':LENS_USER_AGENT}},{timeoutMs:15_000,maxRedirects:4,signal}).catch((error:unknown)=>{
   if(signal.aborted)throw error;
   if(error instanceof Error&&/^Refusing.*private/.test(error.message))throw fail('Lens opens pictures only from public web addresses.');
   throw fail('That address could not be reached. Check it and try again.',422);
  });
  if(!response.ok){await response.body?.cancel();throw fail(response.status===404||response.status===410?"There is no picture at that address.":`That website did not give the picture (it answered ${response.status}). Try the address of another copy, or save the picture and choose the file.`,422);}
  if(/html/i.test(response.headers.get('content-type')||'')){await response.body?.cancel();throw fail('That address is a page, not a picture. Open the picture itself and copy its address.',415);}
  const bytes=await bounded(response,LENS_LIMITS.bytes);
  const name=decodeURIComponent(new URL(finalUrl).pathname.split('/').pop()||'')||'Picture from the web';
  const picture=await this.add(bytes,name,{sourceUrl:raw,sourceTitle:title});
  this.finalAddresses.set(picture,finalUrl);
  return picture;
 }

 text(id:string){
  const item=this.get(id);
  if(!this.helper.available)return Promise.resolve([] as LensTextLine[]);
  return item.text??=this.helper.ask<{text:LensTextLine[]}>('text',{path:item.file}).then(answer=>answer.text,error=>{item.text=undefined;throw error;});
 }
 /** A region as its own picture: for showing, copying, comparing elsewhere, or the model. */
 async region(id:string,box:LensBox,options:{edge?:number;cutout?:boolean;pad?:number;pixelsOnly?:boolean}={}):Promise<{file:string;type:string;temporary:boolean}>{
  const item=this.get(id);
  if(!this.helper.available){
   if(isWhole(box)&&!options.cutout&&!options.pixelsOnly)return {file:item.shown,type:item.shownType,temporary:false};
   const sharp=pictureCodec();
   if(!sharp||options.cutout)throw fail(options.cutout?'Cutting out a subject is not available on this computer.':'This computer cannot crop pictures in Lens.',501);
   const {data,info}=await sharp(item.file).rotate().toBuffer({resolveWithObject:true}),pad=options.pad??.05,[x,y,w,h]=isWhole(box)?[0,0,1,1]:box;
   const left=Math.max(0,x-w*pad),top=Math.max(0,y-h*pad),right=Math.min(1,x+w+w*pad),bottom=Math.min(1,y+h+h*pad),at={left:Math.floor(left*info.width),top:Math.floor(top*info.height)};
   const file=path.join(await this.directory(),`region-${crypto.randomUUID()}.jpg`),edge=options.edge||1280;
   await sharp(data).extract({...at,width:Math.max(1,Math.min(info.width-at.left,Math.round((right-left)*info.width))),height:Math.max(1,Math.min(info.height-at.top,Math.round((bottom-top)*info.height)))})
    .resize(edge,edge,{fit:'inside',withoutEnlargement:true}).flatten({background:'#ffffff'}).jpeg({quality:88}).toFile(file);
   return {file,type:'image/jpeg',temporary:true};
  }
  if(isWhole(box)&&!options.cutout&&!options.edge)return {file:item.shown,type:item.shownType,temporary:false};
  const out=path.join(await this.directory(),`region-${crypto.randomUUID()}.${options.cutout?'png':'jpg'}`);
  await this.helper.ask(options.cutout?'cutout':'crop',{path:item.file,out,box:isWhole(box)?undefined:box,edge:options.edge||1280,pad:options.pad??(options.cutout?0:0.05)});
  return {file:out,type:options.cutout?'image/png':'image/jpeg',temporary:true};
 }

 /** One fetched comparison picture, kept for this visit so a result is downloaded once. */
 thumb(url:string){
  const key=crypto.createHash('sha1').update(url).digest('hex');
  let known=this.thumbs.get(key);
  if(known){this.thumbs.delete(key);this.thumbs.set(key,known);}
  else{
   known=this.slot(()=>this.fetchThumb(url,key));
   this.thumbs.set(key,known);
   known.catch(()=>{if(this.thumbs.get(key)===known){this.thumbs.delete(key);this.originals.delete(key);}});
   if(this.thumbs.size>LENS_LIMITS.thumbs){const [oldest,value]=this.thumbs.entries().next().value!;this.thumbs.delete(oldest);this.originals.delete(oldest);void value.then(item=>fs.rm(item.file,{force:true}),()=>{});}
  }
  return {key,ready:known};
 }
 /** A small view of a saved original, made once per visit; the list of saved pictures never loads full files. */
 private originalKey(originalId:string){return crypto.createHash('sha1').update('original:'+originalId).digest('hex');}
 originalThumb(originalId:string,load:()=>Promise<Uint8Array>){
  const key=this.originalKey(originalId);
  if(!this.thumbs.has(key)&&this.thumbs.size>=LENS_LIMITS.thumbs){
   const [oldest,value]=this.thumbs.entries().next().value!;
   this.thumbs.delete(oldest);this.originals.delete(oldest);
   void value.then(item=>fs.rm(item.file,{force:true}),()=>{});
  }
  this.originals.set(key,originalId);
  let known=this.thumbs.get(key);
  if(!known){
   known=this.slot(async()=>{
    const bytes=Buffer.from(await load()),type=pictureType(bytes);
    if(!type)throw fail('This file is not a picture.',415);
    const folder=await this.directory(),file=path.join(folder,`original-${key}.${extension(type)}`),small=path.join(folder,`thumb-${key}.jpg`);
    await fs.writeFile(file,bytes,{mode:0o600});
    // The app's own codec first: the Mac reader can be busy with the pictures kept in Memory, and a small picture must
    // not wait for it. The reader opens what the codec cannot (HEIC).
    const sharp=pictureCodec();
    if(sharp)try{await sharp(file).rotate().resize(420,420,{fit:'inside',withoutEnlargement:true}).jpeg({quality:84}).toFile(small);await fs.rm(file,{force:true});return {file:small,type:'image/jpeg'};}catch(error){if(!this.helper.available){await fs.rm(file,{force:true});throw error;}}
    if(!this.helper.available)return {file,type};
    try{await this.helper.ask('crop',{path:file,out:small,edge:420,sourceEdge:420});return {file:small,type:'image/jpeg'};}
    finally{await fs.rm(file,{force:true});}
   });
   this.thumbs.set(key,known);
   known.catch(()=>{if(this.thumbs.get(key)===known){this.thumbs.delete(key);this.originals.delete(key);}});
  }
  return known;
 }
 thumbByKey(key:string){const found=this.thumbs.get(key);if(!found)throw fail('This preview is no longer available.',404);return found;}
 private async slot<T>(work:()=>Promise<T>):Promise<T>{
  if(this.fetching>=8)await new Promise<void>(resolve=>this.queue.push(resolve));
  this.fetching++;
  try{return await work();}finally{this.fetching--;this.queue.shift()?.();}
 }
 private async fetchThumb(url:string,key:string){
  const {response}=await this.fetchUrl(url,{headers:{Accept:'*/*','User-Agent':LENS_USER_AGENT}},{timeoutMs:LENS_LIMITS.thumbTimeoutMs,maxRedirects:3});
  if(!response.ok){await response.body?.cancel();throw fail('Picture unavailable.',422);}
  const bytes=await bounded(response,LENS_LIMITS.thumbBytes),type=pictureType(bytes);
  if(!type||!SHOWN_DIRECTLY.has(type))throw fail('Picture format not supported.',415);
  const file=path.join(await this.directory(),`thumb-${key}.${extension(type)}`);
  await fs.writeFile(file,bytes,{mode:0o600});
  return {file,type};
 }

 /** Starts fetching the candidates' pictures and gives each its preview key, so a list can be shown at once. */
 prepare(matches:LensMatch[],original?:(id:string)=>Promise<Uint8Array>):LensMatch[]{
  return matches.map((match,index)=>{
   if(index>=LENS_LIMITS.compared)return match;
   // A picture saved in Memory is compared from its own file, as a fetched one is.
   if(match.originalId&&original){void this.originalThumb(match.originalId,()=>original(match.originalId!)).catch(()=>{});return {...match,thumb:this.originalKey(match.originalId)};}
   if(!match.imageUrl)return match;
   const {key,ready}=this.thumb(match.imageUrl);
   ready.catch(()=>{});
   return {...match,thumb:key};
  });
 }
 /** How far each prepared picture is from the chosen region, measured on this Mac. One that could not be fetched has no
  * measurement; nothing is dropped. */
 async distances(id:string,box:LensBox,keys:string[],signal:AbortSignal):Promise<Record<string,Measured>>{
  const item=this.get(id);
  const loaded=await Promise.all([...new Set(keys)].slice(0,LENS_LIMITS.compared).map(async key=>{
   const file=await this.thumbs.get(key)?.catch(()=>null);
   return file?{key,file:file.file}:null;
  }));
  signal.throwIfAborted();
  const usable=loaded.filter((value):value is NonNullable<typeof value>=>Boolean(value)),out:Record<string,Measured>={};
  if(!usable.length)return out;
  // The same picture, also as a smaller cut or with other colors: what the system's own reader can miss.
  const region=await this.region(id,box,{edge:ALIGN_EDGE*4,pad:0}).catch(()=>null);
  if(region)try{
   const yours=await raster(region.file,ALIGN_EDGE,true);
   for(const {key,file} of usable){signal.throwIfAborted();const kept=yours&&await raster(file,ALIGN_EDGE,true).catch(()=>null),alignment=yours&&kept?alignPictures(yours,kept):null;if(alignment)out[key]={alignment};}
  }finally{if(region.temporary)await fs.rm(region.file,{force:true});}
  if(!this.helper.available)return out;
  const {results}=await this.helper.ask<{results:Array<{distance?:number;hash?:string}>}>('rank',{path:item.file,...(isWhole(box)?{}:{box}),candidates:usable.map(value=>value.file)});
  usable.forEach(({key},index)=>{
   const result=results[index]||{},bits=isWhole(box)?hashDistance(item.picture.hash,result.hash):undefined;
   out[key]={...out[key],...(result.distance===undefined?{}:{distance:result.distance}),...(bits===undefined?{}:{hashDistance:bits})};
  });
  return out;
 }
 async measure(id:string,box:LensBox,matches:LensMatch[],signal:AbortSignal,original?:(id:string)=>Promise<Uint8Array>):Promise<LensMatch[]>{
  const prepared=this.prepare(matches,original),found=await this.distances(id,box,prepared.flatMap(match=>match.thumb||[]),signal);
  return prepared.map(match=>match.thumb&&found[match.thumb]?{...match,...found[match.thumb]}:match);
 }
 async close(){this.helper.stop();const folder=await this.folder?.catch(()=>null);if(folder)await fs.rm(folder,{recursive:true,force:true});}
}

export async function bounded(response:Response,limit:number):Promise<Buffer>{
 const reader=response.body?.getReader();
 if(!reader)throw fail('The picture had no content.',422);
 const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>limit)throw fail('That picture is too large.',413);chunks.push(part.value);}}
 catch(error){await reader.cancel().catch(()=>{});throw error;}
 return Buffer.concat(chunks);
}
