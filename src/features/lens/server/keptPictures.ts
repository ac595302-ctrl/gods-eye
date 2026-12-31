import fs from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type {LensFileUse as RetainedOriginal} from './lensMemoryOwner';
import {resolveCanonicalFeedReferences} from '../../../platform/memory/server/canonicalFeedReferences';
import {hashDistance,lensCloseness,type LensMatch,type LensUse} from '../contracts/lens';
import {ALIGN_EDGE,THUMB_EDGE,alignPictures,differenceHash,hashesAgree,raster,roughAgreement,type Raster} from './pictureLikeness';
import {smallPicture} from '../../../platform/media/server/smallPicture';
import {pictureType} from './lensPictures';
import type {VisionHelper} from './visionHelper';

/** How every picture kept in Unified Memory looks, so a new one can be compared with all of them on this computer.
 *
 * Canonical owner: the pictures themselves (saved files in the originals store, article photos in NewsPhotoStore). This is
 * a rebuildable projection of them. Identity: the hash of the picture's bytes; the same picture used by many stories is
 * measured once. Bounds: the newest MAX_PICTURES pictures, 1,390 bytes each (28 MB), in one file; out of memory after ten
 * quiet minutes. Invalidation: a removed picture is dropped when it is next listed, and a match is shown only when its
 * record can still be read. Recovery: without the file, or with a file of another version, the pictures are measured
 * again (about 5 ms each). Nothing is written to Memory and nothing leaves the computer. */
export const MAX_PICTURES=20_000;
const PRINT=768,THUMB=THUMB_EDGE*THUMB_EDGE,RECORD=32+8+4+PRINT+2+THUMB,BATCH=16,QUIET_MS=10*60_000,ROUGH_LIMIT=5_000,CHECKED=48,LISTED=36,NEAR=.9,LOOSE=10,READER_WAIT_MS=1_500;
const MAGIC='godseye-looks/1';
interface Look{hash:string;scale:number;print:Int8Array|null;thumb:Raster}
export interface KeptSource{
 db():Database.Database;
 originals(signal:AbortSignal):Promise<RetainedOriginal[]>;
 original(id:string,use?:RetainedOriginal['lensUse']):Promise<Uint8Array>;
 // Injected by the host for each real read, including warm thumbnails.
 mayRead?(file:RetainedOriginal):boolean;
 mayReadStory?(recordId:string|undefined,sourceId:string|null|undefined):boolean;
}
export interface KeptProgress{compared:number;total:number;reading:boolean}
const pause=(ms=0)=>new Promise<void>(resolve=>ms?void setTimeout(resolve,ms).unref?.():setImmediate(resolve));
const SHOWN=new Set(['image/jpeg','image/png','image/webp','image/gif','image/avif']);
const PICTURE=/^image\/(?!svg)/;
/** A picture this small is sent as it is for a card. */
const SMALL_ENOUGH=200_000;

export class KeptPictures{
 private looks=new Map<string,Look>();
 private matched=new WeakMap<LensMatch,string>();
 private loaded=false;
 private reading:Promise<void>|null=null;
 private total=0;
 /** The list of kept pictures is being made: new ones are not known yet. */
 private listing=false;
 /** The Mac reader still works on the picture that is looked up. */
 private slowReader:Promise<unknown>|null=null;
 private saved=new Map<string,RetainedOriginal[]>();
 private quiet:ReturnType<typeof setTimeout>|undefined;
 private closed=false;
 constructor(private readonly source:KeptSource,private readonly helper:VisionHelper,private readonly options:{directory:string;allowed?():boolean}){}
 private get file(){return path.join(this.options.directory,`kept-looks-${this.helper.available?'mac':'plain'}.bin`);}

 progress():KeptProgress{return {compared:this.looks.size,total:Math.max(this.total,this.looks.size),reading:Boolean(this.slowReader)||Boolean(this.reading)&&(this.listing||this.total>this.looks.size)};}
 /** Measures the pictures that are not measured yet, newest first. Called when Lens opens and at each search. */
 refresh():Promise<void>{
  clearTimeout(this.quiet);
  this.quiet=setTimeout(()=>{if(!this.reading){this.looks.clear();this.loaded=false;}},QUIET_MS);this.quiet.unref?.();
  return this.reading??=this.read().catch(()=>{}).finally(()=>{this.reading=null;this.listing=false;});
 }
 private async read(){
  this.listing=true;
  if(!this.loaded)await this.load();
  const originals=(await this.source.originals(AbortSignal.timeout(40_000)).catch(()=>[] as RetainedOriginal[])).filter(item=>this.available(item));
  this.saved.clear();
  for(const item of originals){
   const uses=this.saved.get(item.sha256);
   if(uses){if(uses.length<40)uses.push(item);}
   else if(this.saved.size<MAX_PICTURES)this.saved.set(item.sha256,[item]);
  }
  const live=new Set(this.saved.keys());
  // The links are small rows; the photos stay unread until one is measured.
  // Apply a cheap grant and current-edition filter to the bounded page,
  // before fetching blobs or invoking the image reader. Authoritative
  // checks still run at release. Ineligible rows advance the cursor.
  const page=this.photoTables()?this.source.db().prepare(this.source.mayReadStory?
   `SELECT l.rowid AS at,CASE WHEN EXISTS(
     SELECT 1 FROM intel_news_article_revisions r
     CROSS JOIN intel_news_articles a ON a.id=r.article_id AND a.current_revision_id=r.id
     CROSS JOIN intel_news_memory_projections p ON p.revision_id=r.id AND p.projection_policy='candidate_only'
     CROSS JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id
     WHERE r.id=l.revision_id AND s.deleted_at IS NULL AND s.quarantine_status='clear' AND s.sensitivity='public'
       AND EXISTS(SELECT 1 FROM json_each(s.metadata_json,'$.policyEnvelope.allowedApplications') WHERE value='lens-findings')
     ) THEN l.photo_sha256 END AS sha FROM intel_news_revision_photos l WHERE l.rowid<? ORDER BY l.rowid DESC LIMIT 500`:
   'SELECT rowid AS at,photo_sha256 AS sha FROM intel_news_revision_photos WHERE rowid<? ORDER BY rowid DESC LIMIT 500'):null;
  for(let before=Number.MAX_SAFE_INTEGER,scanned=0;page&&scanned<2*MAX_PICTURES&&live.size<MAX_PICTURES;scanned+=500){
   const rows=page.all(before) as Array<{at:number;sha:string}>;
   for(const row of rows)if(row.sha&&live.size<MAX_PICTURES)live.add(row.sha);
   if(rows.length<500)break;
   before=rows[rows.length-1].at;await pause();
  }
  let dropped=false;for(const sha of this.looks.keys())if(!live.has(sha)){this.looks.delete(sha);dropped=true;}
  this.total=live.size;
  const wanted=[...live].filter(sha=>!this.looks.has(sha));
  this.listing=false;
  if(dropped)await this.store([...this.looks],false);
  const folder=await fs.mkdtemp(path.join(this.options.directory,'reading-'));
  try{
   for(let start=0;start<wanted.length&&!this.closed;start+=BATCH){
    while(this.options.allowed&&!this.options.allowed()&&!this.closed)await pause(5_000);
    const batch:Array<{sha:string;bytes:Uint8Array}>=[];
    for(const sha of wanted.slice(start,start+BATCH)){const bytes=await this.bytes(sha).catch(()=>null);if(bytes)batch.push({sha,bytes});await pause();}
    const measured=await this.measure(batch.map(item=>item.bytes),folder);
    const added=batch.flatMap((item,index)=>measured[index]?[[item.sha,measured[index]!] as [string,Look]]:[]);
    this.total-=Math.min(BATCH,wanted.length-start)-added.length;
    for(const [sha,look] of added)this.looks.set(sha,look);
    await this.store(added,true);
    await pause(20);
   }
  }finally{await fs.rm(folder,{recursive:true,force:true});}
 }
 private available(file:RetainedOriginal){
  return !file.trashedAt&&!file.role&&!file.mapParent&&!file.buildingView&&PICTURE.test(file.mimeType)&&(!this.source.mayRead||this.source.mayRead(file));
 }
 private photoTables(){return Boolean(this.source.db().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_news_revision_photos'").get());}
 /** The picture itself, by the hash of its bytes. */
 async bytes(sha:string):Promise<Uint8Array|null>{
  const original=this.saved.get(sha)?.find(item=>this.available(item));
  if(original){
   const bytes=await this.source.original(original.id,original.lensUse);
   return this.available(original)?bytes:null;
  }
  if(!this.photoTables()||!this.uses(sha).some(use=>use.kind==='story'))return null;
  // A photo kept only as its 32 px preview (newsPhotos.ts) is too small to measure: it is measured again when a view brings a larger copy back.
  const tiers=Boolean(this.source.db().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_news_photo_tiers'").get());
  const row=this.source.db().prepare(tiers?"SELECT p.data FROM intel_news_photos p LEFT JOIN intel_news_photo_tiers t ON t.sha256=p.sha256 WHERE p.sha256=? AND COALESCE(t.tier,'full')<>'preview'":'SELECT data FROM intel_news_photos WHERE sha256=?').get(sha) as {data:Buffer}|undefined;
  return row?.data||null;
 }
 private async measure(pictures:Uint8Array[],folder:string,patience?:number):Promise<Array<Look|null>>{
  const prints:Array<{print?:string;scale?:number;hash?:string}>=[];
  if(this.helper.available&&pictures.length){
   const files=pictures.map((_,index)=>path.join(folder,`look-${index}`));
   await Promise.all(files.map((file,index)=>fs.writeFile(file,pictures[index],{mode:0o600})));
   const asked=this.helper.ask<{results:typeof prints}>('print',{paths:files}).catch(()=>({results:[] as typeof prints}));
   // The first use after an update takes 15 s: the system prepares the reader for the new app. A look-up does not wait
   // for that. It goes on without the reader, which still finds the same picture, and the view asks again.
   const answer=patience?await Promise.race([asked,pause(patience).then(()=>null)]):await asked;
   if(answer)prints.push(...answer.results);
   else{const slow:Promise<unknown>=asked.finally(()=>{if(this.slowReader===slow)this.slowReader=null;});this.slowReader=slow;}
  }
  return Promise.all(pictures.map(async(bytes,index)=>{
   const found=prints[index],thumb=await raster(bytes,THUMB_EDGE).catch(()=>null);
   if(!thumb)return null;
   const print=found?.print?Buffer.from(found.print,'base64'):null;
   return {hash:await differenceHash(bytes).catch(()=>''),scale:found?.scale||0,print:print?.length===PRINT?new Int8Array(print.buffer.slice(print.byteOffset,print.byteOffset+PRINT)):null,thumb};
  }));
 }

 private async load(){
  this.loaded=true;
  await fs.mkdir(this.options.directory,{recursive:true,mode:0o700});
  // Working folders of a run that was stopped hard.
  for(const name of await fs.readdir(this.options.directory))if(/^(reading|search)-/.test(name))await fs.rm(path.join(this.options.directory,name),{recursive:true,force:true});
  const size=await fs.stat(this.file).then(s=>s.size,()=>0);
  if(size>64+RECORD*MAX_PICTURES||size&&(size-64)%RECORD!==0){
   await fs.rm(this.file,{force:true});return;
  }
  const all=await fs.readFile(this.file).catch(()=>null);
  if(!all)return;
  if(all.toString('latin1',0,MAGIC.length)!==MAGIC)return void await fs.rm(this.file,{force:true});
  for(let at=64;at+RECORD<=all.length;at+=RECORD){
   const record=all.subarray(at,at+RECORD),width=record[44+PRINT],height=record[45+PRINT];
   if(!width||!height||width*height>THUMB)continue;
   const scale=record.readFloatLE(40);
   this.looks.set(record.toString('hex',0,32),{hash:record.toString('hex',32,40),scale,print:scale?new Int8Array(record.buffer.slice(record.byteOffset+44,record.byteOffset+44+PRINT)):null,thumb:{width,height,grey:Float32Array.from(record.subarray(46+PRINT,46+PRINT+width*height))}});
  }
 }
 private async store(entries:Array<[string,Look]>,append:boolean){
  if(append&&!entries.length)return;
  const bytes=Buffer.alloc(entries.length*RECORD);
  entries.forEach(([sha,look],index)=>{
   const record=bytes.subarray(index*RECORD,(index+1)*RECORD);
   record.write(sha,0,'hex');record.write(look.hash.padStart(16,'0'),32,'hex');record.writeFloatLE(look.print?look.scale:0,40);
   if(look.print)Buffer.from(look.print.buffer,look.print.byteOffset,PRINT).copy(record,44);
   record[44+PRINT]=look.thumb.width;record[45+PRINT]=look.thumb.height;record.set(look.thumb.grey,46+PRINT);
  });
  const head=Buffer.alloc(64);head.write(MAGIC,'latin1');
  if(append&&await fs.stat(this.file).then(()=>true,()=>false))return void await fs.appendFile(this.file,bytes);
  await fs.writeFile(this.file+'.new',Buffer.concat([head,bytes]),{mode:0o600});await fs.rename(this.file+'.new',this.file);
 }

 /** The kept pictures that are this picture, or look close to it, each with where it was used. `skip` is the picture's own
  * hash: the same file is not a match of itself, only its other uses are. */
 async compare(picture:Uint8Array,skip:string,signal:AbortSignal):Promise<LensMatch[]>{
  await fs.mkdir(this.options.directory,{recursive:true,mode:0o700});
  const folder=await fs.mkdtemp(path.join(this.options.directory,'search-'));
  const clear=()=>fs.rm(folder,{recursive:true,force:true}).catch(()=>{});
  const [mine]=await this.measure([picture],folder,READER_WAIT_MS).finally(()=>{const slow=this.slowReader;if(slow)void slow.finally(clear);else return clear();});
  if(!mine)return [];
  const far=(look:Look)=>{
   if(!mine.print||!look.print)return undefined;
   let sum=0;for(let index=0;index<PRINT;index++){const difference=mine.print[index]*mine.scale-look.print[index]*look.scale;sum+=difference*difference;}
   return Math.round(Math.sqrt(sum)*1000)/1000;
  };
  const all=[...this.looks].map(([sha,look])=>({sha,look,distance:far(look),rough:0})).sort((a,b)=>(a.distance??9)-(b.distance??9));
  for(let index=0,since=performance.now();index<Math.min(all.length,ROUGH_LIMIT);index++){
   all[index].rough=roughAgreement(mine.thumb,all[index].look.thumb);
   if(performance.now()-since>8){await pause();signal.throwIfAborted();since=performance.now();}
  }
  // The first look only orders the candidates: true cuts measured .83 to .99 in it, unrelated pictures .49 to .67 and
  // some above. The exact check after it decides.
  const near=all.filter(item=>(item.distance??9)<=NEAR).slice(0,CHECKED),likely=all.filter(item=>item.rough>=.75||hashesAgree(item.look.hash,mine.hash)).sort((a,b)=>b.rough-a.rough).slice(0,CHECKED);
  const yours=await raster(picture,ALIGN_EDGE,true),found:LensMatch[]=[];
  for(const item of new Set([...likely,...near])){
   signal.throwIfAborted();
   const bytes=await this.bytes(item.sha).catch(()=>null),kept=bytes&&await raster(bytes,ALIGN_EDGE,true).catch(()=>null);
   const alignment=yours&&kept?alignPictures(yours,kept):null;
   // Among thousands of pictures some unrelated one is always at .9 to .97, so the list ends before that.
   if(!alignment&&(item.distance===undefined||item.distance>NEAR))continue;
   const uses=this.uses(item.sha);
   if(!uses.length||item.sha===skip&&uses.every(use=>use.kind==='saved'))continue;
   const first=uses[0];
   found.push({id:'kept:'+item.sha.slice(0,24),source:'memory',title:first.title,detail:first.kind==='story'?['Article',first.by].filter(Boolean).join(' · '):'Saved picture',
    ...(first.recordId?{recordId:first.recordId}:{}),...(first.originalId?{originalId:first.originalId}:{}),...(first.url?{url:first.url}:{}),...(first.date?{date:first.date}:{}),
    ...(item.distance===undefined?{}:{distance:item.distance}),hashDistance:hashDistance(item.look.hash,mine.hash),...(alignment?{alignment}:{}),uses});
   this.matched.set(found[found.length-1],item.sha);
   await pause();
  }
  const order=(match:LensMatch)=>match.alignment?0:1;
  let loose=0;
  return found.filter(match=>lensCloseness(match)!=='unmeasured').sort((a,b)=>order(a)-order(b)||(a.distance??9)-(b.distance??9)).filter(match=>lensCloseness(match)!=='loose'||++loose<=LOOSE).slice(0,LISTED);
 }
 /** A match's picture, small for a card or as it is kept. */
 async picture(key:string,full:boolean):Promise<{bytes:Buffer;mime:string}|null>{
  if(!/^[0-9a-f]{24}$/.test(key))return null;
  const sha=await this.byKey(key);
  if(!sha)return null;
  const before=this.uses(sha);
  if(!before.length)return null;
  const bytes=await this.bytes(sha);if(!bytes)return null;
  const body=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const picture={bytes:body,mime:pictureType(body)||'application/octet-stream'};
  const result=SHOWN.has(picture.mime)&&(full||body.length<=SMALL_ENOUGH)?picture:await smallPicture(picture,full?[1400,1050]:[640,480]);
  return JSON.stringify(before)===JSON.stringify(this.uses(sha))?result:null;
 }
 private async byKey(key:string):Promise<string|null>{
  for(const sha of this.looks.keys())if(sha.startsWith(key))return sha;
  for(const sha of this.saved.keys())if(sha.startsWith(key))return sha;
  if(this.photoTables()){
   const row=this.source.db().prepare('SELECT sha256 FROM intel_news_photos WHERE sha256>=? AND sha256<? LIMIT 1').get(key,key+'g') as {sha256:string}|undefined;
   if(row)return row.sha256;
  }
  const original=(await this.source.originals(AbortSignal.timeout(10_000)).catch(()=>[] as RetainedOriginal[])).find(item=>item.sha256.startsWith(key)&&this.available(item));
  if(!original)return null;
  this.saved.set(original.sha256,[original]);
  return original.sha256;
 }
 /** A delayed index comparison cannot re-publish a row that lost a use. */
 current(match:LensMatch){
  const sha=this.matched.get(match);
  return !!sha&&this.looks.has(sha)&&JSON.stringify(this.uses(sha))===JSON.stringify(match.uses);
 }
 /** Every readable use of one kept picture, earliest first. A story that was withdrawn or may not be read is left out. */
 uses(sha:string):LensUse[]{
  const db=this.source.db(),uses:LensUse[]=[];
  if(this.photoTables()){
   const rows=db.prepare(`SELECT DISTINCT r.article_id AS id FROM (SELECT revision_id FROM intel_news_revision_photos WHERE photo_sha256=? LIMIT 200) l JOIN intel_news_article_revisions r ON r.id=l.revision_id LIMIT 40`).all(sha) as Array<{id:string}>;
   for(const story of rows.length?resolveCanonicalFeedReferences(db,rows.map(row=>({id:row.id,url:'',includeMemorySource:true}))):[])if(story.status==='available'&&
      db.prepare('SELECT 1 FROM intel_news_revision_photos WHERE revision_id=? AND photo_sha256=? LIMIT 1').get(story.revisionId,sha)&&
      (!this.source.mayReadStory||this.source.mayReadStory(story.objectId,story.worldMemorySourceId)))uses.push({kind:'story',title:story.title,by:story.publisher,...(story.date?{date:story.date}:{}),...(/^https?:/.test(story.url)?{url:story.url}:{}),...(story.objectId?{recordId:story.objectId}:{})});
  }
  for(const item of this.saved.get(sha)||[]){if(!this.available(item))continue;const recordId=item.lensUse?.recordId??this.recordOf(item.id);uses.push({kind:'saved',title:item.name,date:item.createdAt,originalId:item.id,...(recordId?{recordId}:{})});}
  return uses.sort((a,b)=>Number(a.kind==='saved')-Number(b.kind==='saved')||(Date.parse(a.date||'')||Infinity)-(Date.parse(b.date||'')||Infinity));
 }
 private recordOf(originalId:string){
  const row=this.source.db().prepare(`SELECT o.id FROM intel_world_memory_object_sources b CROSS JOIN intel_world_memory_objects o ON o.id=b.object_id
   WHERE b.source_id=? AND +o.deleted_at IS NULL AND o.review_status<>'rejected' AND COALESCE(o.quarantine_status,'clear')='clear' LIMIT 1`).get('wm_original:'+originalId) as {id:string}|undefined;
  return row?.id;
 }
 close(){this.closed=true;clearTimeout(this.quiet);}
}
