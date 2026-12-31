import {isDeepStrictEqual} from 'node:util';
import {fileEvidence} from '../contracts/findingRecord';
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import express,{type Express,type Request,type RequestHandler,type Response} from 'express';
import {z} from 'zod';
import type {ResearchEngine} from '../../../shared/externalResearch';
import type {RetainedOriginal} from '../../../platform/workspace/shared/originals';
import {originalWork} from '../../../platform/workspace/server/originalWorker';
import {serverUnifiedMemorySearch,type UnifiedMemorySearchHit} from '../../../platform/memory/server/search/unifiedMemorySearch';
import {memoryRecordLabel} from '../../../shared/memoryRecordLabel';
import {distanceMetres,isWhole,lensBoxSchema,lensCloseness,sortMatches,WHOLE_PICTURE,type LensBox,type LensMatch} from '../contracts/lens';
import {LENS_LIMITS,LensPictures} from './lensPictures';
import {commonsNear,referenceMatches,webDetection} from './references';
import {VisionHelper} from './visionHelper';
import {lookUp} from './lookUp';
import {serverReceiveRefusal,serverContributionRefusal,researchModelsMayReadOnServer} from '../../../platform/memory/server/adapter/memoryAdapterRoutes';
import type {LensMemory,LensStage,LensFileUse} from './lensMemoryOwner';
import {saveSchema} from '../../tactical-tools/server/investigateRoutes';
import type {ToolResult} from '../../tactical-tools/contracts/investigate';
import type {LensPicture} from '../contracts/lens';
import {KeptPictures} from './keptPictures';
import {getWorkspaceDb} from '../../../platform/workspace/server/workspaceStore';
import {godsEyeDataPath} from '../../../server/dataDirectory';
import {backgroundEnergy} from '../../../server/power/backgroundEnergy';

/** The search sees a record's picture address under these names. */
const recordPicture=(metadata:Record<string,any>)=>[metadata.imageUrl,metadata.image,metadata.article?.imageUrl].find((value):value is string=>typeof value==='string'&&/^https?:/.test(value));
/** A hit as a Lens result. The kind is the same readable one the Library shows, never a storage name. */
function memoryMatch(hit:UnifiedMemorySearchHit):LensMatch{
 const metadata=(hit.object.metadata||{}) as Record<string,any>,original=hit.matches?.map(match=>match.locator as Record<string,any>).find(locator=>locator?.originalId)?.originalId,remote=recordPicture(metadata);
 const publisher=String(metadata.publisher||'').trim().slice(0,80),kind=memoryRecordLabel(hit.object);
 return {id:`memory:${hit.object.id}`,source:'memory',title:String(hit.object.displayLabel||'Saved record').slice(0,240),detail:publisher&&kind==='Article'?`${kind} · ${publisher}`:kind,recordId:hit.object.id,
  ...(typeof original==='string'?{originalId:original}:{}),...(remote?{imageUrl:remote}:{}),...(typeof metadata.publishedAt==='string'?{date:metadata.publishedAt}:{})};
}
/** What in Memory looks like the region, by meaning. Only for a computer without a picture reader of its own (KeptPictures
 * then finds the same picture, not a similar one). On a Mac every kept picture is compared directly, so this neither loads
 * the 1 GB meaning model nor searches the vectors for each picture opened (21 Dec 2026: 31 to 63 s a look-up). Only
 * records with a picture can look like one, so text passages are not asked. */
export async function memoryLikeness(search:typeof serverUnifiedMemorySearch,measure:(matches:LensMatch[])=>Promise<LensMatch[]>,media:{image:Uint8Array;mimeType:string},signal:AbortSignal):Promise<{matches:LensMatch[];state:string}>{
 const pictured=await search({media:{modality:'image',...media},mode:'meaning',modalities:['image','video'],limit:24,policyProfile:'operator-catalog'},signal),state=pictured?.lanes.meaning||'off';
 if(!pictured||state!=='used')return {matches:[],state};
 return {matches:sortMatches(await measure(pictured.hits.map(memoryMatch).filter(match=>match.originalId||match.imageUrl))),state};
}

/** Lens routes, local operator only. Opening a picture reads it on this Mac: no network and no model call. Each search
 * states what it sends: a phrase to public reference sources, the picture to Google only with the operator's own key,
 * and the picture to the chosen Codex model only when the operator starts a look-up. */
const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
const boxFrom=(value:unknown):LensBox=>value===undefined||value===''||value===null?WHOLE_PICTURE:lensBoxSchema.parse(typeof value==='string'?value.split(',').map(Number):value);
const imageId=(req:Request)=>String(req.params.id);
const lookUpSchema=z.object({box:lensBoxSchema.optional(),model:z.string().trim().min(1).max(200),effort:z.string().trim().max(40).optional(),web:z.boolean().default(true),note:z.string().trim().max(1200).default('')}).strict();
const LIVING=/\b(animal|bird|dog|cat|mammal|fish|insect|reptile|amphibian|plant|flower|tree|fungus|mushroom|wildlife|canine|feline|butterfly|spider|shell|leaf|foliage)\b/i;

export function registerLensRoutes(app:Express,deps:{memory():LensMemory;saveLookup?(result:ToolResult):{recordId:string};read:RequestHandler;mutate:RequestHandler;getEnv(...names:string[]):string;engine():ResearchEngine;braveReserve?():void;pictures?:LensPictures;kept?:KeptPictures;memorySearch?:typeof serverUnifiedMemorySearch}){
 const pictures=deps.pictures||new LensPictures(new VisionHelper());
 const stages=new WeakMap<LensPicture,LensStage>();
 const release=(picture:LensPicture,entry:LensStage)=>{
  if(pictures.get(picture.imageId).picture!==picture)throw fail('Reopen this picture.',409);
  // The exact URL already contributed to the server's acquisition key.
  // Do not forward a signed query into another service or a saved brief.
  if(picture.sourceUrl&&/[?#]/.test(picture.sourceUrl))delete picture.sourceUrl;
  stages.set(picture,entry);
  return picture;
 };
 const access=(req:Request,outbound=false)=>{
  const {picture}=pictures.get(imageId(req)),entry=stages.get(picture);
  if(!entry)throw fail('Reopen this picture from its source.',409);
  const refusal=serverReceiveRefusal('lens');if(refusal)throw fail(refusal,403);
  deps.memory().assertOpen(entry);
  if(outbound&&(picture.localOnly||entry.restricted))throw fail('This source is for local viewing in Lens only.',403);
  return entry;
 };
 const local:RequestHandler=(req,res,next)=>{res.setHeader('Cache-Control','no-store');if(/^Bearer\s+gek_v1\./i.test(req.get('authorization')||''))return void res.status(403).json({error:'Lens requires the local operator.'});next();};
 const route=(work:(req:Request,res:Response,signal:AbortSignal)=>Promise<unknown>):RequestHandler=>(req,res)=>{
  const owner=new AbortController();
  res.once('close',()=>{if(!res.writableEnded)owner.abort(Error('Request closed.'));});
  void Promise.resolve().then(()=>{
   if(req.path!=='/api/lens/status'&&req.method!=='DELETE'){
    const refused=serverReceiveRefusal('lens')||(req.method==='POST'&&req.path.endsWith('/finding')?serverContributionRefusal('lens-findings'):null);
    if(refused)throw fail(refused,403);
   }
   return work(req,res,owner.signal);
  }).catch(error=>{
   if(owner.signal.aborted||res.headersSent)return void res.end();
   const invalid=error instanceof z.ZodError;
   res.status(invalid?400:Number(error?.statusCode)||500).json({error:invalid?'Choose a valid region and settings.':error instanceof Error?error.message:'Lens could not finish this.'});
  });
 };
 const send=async(res:Response,file:string,type:string,temporary:boolean)=>{
  res.setHeader('Content-Type',type);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
  await new Promise<void>((resolve,reject)=>{const stream=createReadStream(file);stream.once('error',reject);res.once('close',resolve);stream.pipe(res);}).finally(()=>{if(temporary)void fs.rm(file,{force:true});});
 };
 const webKey=()=>deps.getEnv('GOOGLE_VISION_API_KEY').trim();
 const braveKey=()=>deps.getEnv('BRAVE_SEARCH_API_KEY').trim();

 // The store of saved files takes a few reads at a time and refuses the rest, so a page of small pictures reads in turn.
 let lastRead:Promise<unknown>=Promise.resolve();
 const readOriginal=async(id:string,use?:LensFileUse['lensUse'])=>{
  const opening=deps.memory().opening({originalId:id,...use});
  const {bytes}=await originalWork<{bytes:Uint8Array}>({operation:'content',id},AbortSignal.timeout(40_000));
  opening.ready();
  return new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 };
 const sequential=<T,>(work:()=>Promise<T>)=>{
  const read=lastRead.then(work);
  lastRead=read.then(()=>undefined,()=>undefined);
  return read;
 };
 const originalContent=(id:string,use?:LensFileUse['lensUse'])=>sequential(()=>readOriginal(id,use));
 const kept=deps.kept||new KeptPictures({db:getWorkspaceDb,originals:async signal=>deps.memory().comparisonFiles(await originalWork<RetainedOriginal[]>({operation:'list'},signal)),original:originalContent,mayRead:file=>deps.memory().canUseFile(file),mayReadStory:(id,sid)=>deps.memory().canUse(id,sid)},pictures.helper,{directory:godsEyeDataPath('lens-looks'),allowed:()=>backgroundEnergy()==='normal'||Date.now()-asked<60_000});
 let asked=0;
 // Status reads do not start the helper or scan Memory. Opening a picture owns that work.
 app.get('/api/lens/status',deps.read,local,route(async(_req,res)=>{res.json({reader:pictures.helper.available,webDetection:Boolean(webKey()),brave:Boolean(braveKey())});}));
 // While the visible picture is waiting, let its existing foreground allowance continue; no reader or scan is started.
 app.get('/api/lens/memory/progress',deps.read,local,route(async(_req,res)=>{asked=Date.now();res.json(kept.progress());}));
 app.post('/api/lens/pictures',deps.mutate,local,express.raw({type:'application/octet-stream',limit:LENS_LIMITS.bytes}),route(async(req,res)=>{
  if(!Buffer.isBuffer(req.body))throw fail('Send the picture as a file.');
  const picture=await pictures.add(req.body,decodeURIComponent(String(req.query.name||'Picture')));
  res.status(201).json(release(picture,deps.memory().uploaded(picture)));
 }));
 app.post('/api/lens/pictures/open',deps.mutate,local,express.json({limit:'16kb'}),route(async(req,res,signal)=>{
  const input=z.object({expected:z.string().regex(/^[a-f0-9]{64}$/).optional(),url:z.string().trim().max(4000).optional(),originalId:z.string().trim().max(200).optional(),title:z.string().trim().max(300).optional(),recordId:z.string().trim().max(200).optional()}).strict().parse(req.body);
  const opening=deps.memory().opening(input);
  let picture:LensPicture;
  if(input.originalId){
   const {original,bytes}=await originalWork<{original:RetainedOriginal;bytes:Uint8Array}>({operation:'content',id:input.originalId},signal);
   signal.throwIfAborted();opening.ready();
   picture=await pictures.add(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength),opening.title||'Picture',{originalId:original.id,recordId:input.recordId});
  }else picture=await pictures.addFromUrl(input.url!,signal,input.title);
  try{
   signal.throwIfAborted();
   res.status(201).json(release(picture,opening.attach(picture,pictures.finalAddress(picture))));
  }catch(error){pictures.release(picture.imageId);throw error;}
 }));
 app.post('/api/lens/findings/trash',deps.mutate,local,express.json({limit:'2kb'}),route(async(req,res)=>{
  res.json(deps.memory().trash(req.body));
 }));
 app.get('/api/lens/recent',deps.read,local,route(async(_req,res)=>{res.json({items:deps.memory().recent()});}));
 app.get('/api/lens/findings',deps.read,local,route(async(_req,res)=>{res.json({items:deps.memory().cards()});}));
 app.get('/api/lens/pictures/:id/finding',deps.read,local,route(async(req,res)=>{
  const result=deps.memory().open(access(req));
  if(result.status==='found')pictures.get(imageId(req)).picture.localOnly=true;
  if(result.status==='found')result.allowModel&&=researchModelsMayReadOnServer('lens');
  res.json(result);
 }));
 app.post('/api/lens/pictures/:id/lookup-result',deps.mutate,local,express.json({limit:'4mb'}),route(async(req,res,signal)=>{
  signal.throwIfAborted();
  const stage=access(req,true),owner=deps.memory();
  const denied=serverContributionRefusal('lens-findings')||serverContributionRefusal('tools')||serverReceiveRefusal('tactical-tools');
  if(denied||!deps.saveLookup)throw fail(denied||'Lookup saving is unavailable.',403);
  const body=saveSchema.parse(req.body) as ToolResult;
  if(['mail','username'].includes(body.tool))throw fail('Personal records stay in Tactical Tools.',403);
  const {recordId}=deps.saveLookup(body);
  if(!owner.remember(stage,recordId))throw fail('The lookup was saved separately. Check its access in Tactical Tools.',409);
  res.json({recordId});
 }));
 // Keep at most one in-flight full-size staged file in this host. The
 // shared Originals worker independently bounds its queue and verifies bytes.
 let retaining=false;
 app.post('/api/lens/pictures/:id/cutout',deps.mutate,local,express.json({limit:'2kb'}),route(async(req,res,signal)=>{
  const {box,name}=z.object({box:lensBoxSchema,name:z.string().trim().min(1).max(240)}).strict().parse(req.body);
  const entry=access(req,true);
  const verify=()=>{
   signal.throwIfAborted();
   const denied=serverContributionRefusal('lens-findings')||serverContributionRefusal('files');
   if(denied)throw fail(denied,403);
   if(access(req,true)!==entry)throw fail('Reopen this picture before saving.',409);
  };
  verify();
  if(retaining)throw fail('Lens is saving another original. Retry in a moment.',429);
  retaining=true;
  try{
   const region=await pictures.region(imageId(req),box,{cutout:true,edge:2048});
   try{
    const bytes=await fs.readFile(region.file,{signal});
    verify();
    const {original}=await originalWork<{original:RetainedOriginal}>({operation:'retain',bytes,name,mimeType:region.type},signal);
    verify();
    const cutout={box,originalId:original.id,sha256:original.sha256,bytes:original.bytes,name,at:new Date().toISOString()};
    deps.memory().rememberCutout(entry,cutout);
    res.json(cutout);
   }finally{if(region.temporary)await fs.rm(region.file,{force:true});}
  }finally{retaining=false;}
 }));

 app.post('/api/lens/pictures/:id/finding',deps.mutate,local,express.json({limit:'1mb'}),route(async(req,res,signal)=>{
  signal.throwIfAborted();
  const owner=deps.memory(),stage=access(req);
  const [picture,words]=await Promise.all([pictures.look(imageId(req)),pictures.text(imageId(req))]);
  signal.throwIfAborted();
  const evidence=JSON.parse(JSON.stringify(fileEvidence(picture,words)));
  for(const field of ['pictureName','imageSha256','width','height','hash','metadata','codes','file','text']){
   if(!isDeepStrictEqual(req.body?.finding?.[field],evidence[field]))
    throw fail('The file details changed. Finish reading the picture and retry.',409);
  }
  let originalId=owner.prepare(stage,req.body);
  const verify=()=>{
   signal.throwIfAborted();
   const denied=serverContributionRefusal('lens-findings');
   if(denied)throw fail(denied,403);
   if(access(req)!==stage)throw fail('Reopen the original before saving.',409);
  };
  if(!originalId){
   if(retaining)throw fail('Lens is saving another original. Retry in a moment.',429);
   retaining=true;
   try{
    const {file,picture}=pictures.get(imageId(req));
    const bytes=await fs.readFile(file,{signal});
    verify();owner.prepare(stage,req.body);
    const {original}=await originalWork<{original:RetainedOriginal}>({operation:'retain',bytes,name:picture.name.slice(0,240),mimeType:picture.mimeType},signal);
    if(original.sha256!==picture.sha256||original.bytes!==picture.bytes)throw fail('The original does not match the picture.',409);
    originalId=original.id;
   }finally{retaining=false;}
  }
  verify();
  const result=owner.save(stage,{...req.body,originalId},researchModelsMayReadOnServer('lens'));
  if(result.localOnly)pictures.get(imageId(req)).picture.localOnly=true;
  result.allowModel&&=researchModelsMayReadOnServer('lens');
  res.json(result);
 }));
 app.get('/api/lens/pictures/:id/reference',deps.read,local,route(async(req,res)=>{
  res.json(deps.memory().reference(access(req)));
 }));
 app.get('/api/lens/pictures/:id/current',deps.read,local,route(async(req,res)=>{
  const entry=access(req);
  deps.memory().assertVisible(entry);
  res.json({pin:entry.pin??null,allowModel:Boolean(entry.allowModel&&researchModelsMayReadOnServer('lens'))});
 }));
 app.get('/api/lens/pictures/:id/look',deps.read,local,route(async(req,res)=>{access(req);const info=await pictures.look(imageId(req));access(req);res.json(info);}));
 app.delete('/api/lens/pictures/:id',deps.mutate,local,route(async(req,res)=>{pictures.release(imageId(req));res.json({released:true});}));
 app.get('/api/lens/pictures/:id/preview',deps.read,local,route(async(req,res)=>{access(req);const bytes=await pictures.preview(imageId(req));access(req);res.setHeader('Cache-Control','no-store');res.type('image/jpeg').send(bytes);}));
 app.get('/api/lens/pictures/:id/content',deps.read,local,route(async(req,res)=>{
  access(req,req.query.cutout==='1');
  const box=boxFrom(req.query.box),edge=Number(req.query.edge)||0;
  const region=await pictures.region(imageId(req),box,{cutout:req.query.cutout==='1',...(edge?{edge:Math.max(64,Math.min(4096,edge))}:{}),...(req.query.pad!==undefined?{pad:Math.max(0,Math.min(.3,Number(req.query.pad)||0))}:{})});
  try{access(req,req.query.cutout==='1');}
  catch(error){if(region.temporary)await fs.rm(region.file,{force:true});throw error;}
  await send(res,region.file,region.type,region.temporary);
 }));
 app.get('/api/lens/thumbs/:key',deps.read,local,route(async(req,res)=>{const key=String(req.params.key);if(pictures.originalOf(key))throw fail('Use the original preview.',403);const thumb=await pictures.thumbByKey(key);res.setHeader('Cache-Control','no-store');await send(res,thumb.file,thumb.type,false);}));
 app.get('/api/lens/originals/:id/thumb',deps.read,local,route(async(req,res)=>{
  const id=String(req.params.id);
  // One shared read per picture, so a closed request never cancels it for another viewer.
  const recordId=typeof req.query.record==='string'?req.query.record:undefined;
  const opening=deps.memory().opening({originalId:id,recordId,expected:typeof req.query.pin==='string'?req.query.pin:undefined});
  const thumb=await pictures.originalThumb(id,()=>sequential(async()=>{
   opening.ready();
   const {bytes}=await originalWork<{bytes:Uint8Array}>({operation:'content',id},AbortSignal.timeout(40_000));
   opening.ready();return bytes;
  }));
  opening.ready();
  res.setHeader('Cache-Control','no-store');await send(res,thumb.file,thumb.type,false);
 }));
 app.get('/api/lens/pictures/:id/text',deps.read,local,route(async(req,res)=>{access(req);const text=await pictures.text(imageId(req));access(req);res.json({text});}));

 // Every picture kept in Unified Memory (saved files and the photos of stories), compared with the region on this
 // computer. Without a picture reader here, the meaning index (when it is on) adds what looks alike.
 let refreshed=false;
 app.post('/api/lens/pictures/:id/memory',deps.mutate,local,express.json({limit:'4kb'}),route(async(req,res,signal)=>{
  access(req);asked=Date.now();
  const id=imageId(req),box=boxFrom(req.body?.box),{picture}=pictures.get(id);
  // What is ready is compared almost at once: the list of kept pictures gets half a second to show new ones, and their
  // reading goes on (the view asks again while it does). Only the first look after a start waits longer, for the
  // measured pictures to load.
  if(req.body?.refresh!==false||!refreshed){
   refreshed=true;
   const refreshing=kept.refresh();
   await Promise.race([refreshing,new Promise(resolve=>setTimeout(resolve,kept.progress().compared?500:4_000).unref?.())]);
  }
  signal.throwIfAborted();
  const region=await pictures.region(id,box,{edge:896,pad:isWhole(box)?0:.02});
  let image:Uint8Array;
  try{image=new Uint8Array(await fs.readFile(region.file));}finally{if(region.temporary)await fs.rm(region.file,{force:true});}
  const found=await kept.compare(image,picture.sha256,signal),known=new Set(found.flatMap(match=>(match.uses||[]).flatMap(use=>[use.recordId,use.originalId])));
  const entry=access(req),owner=deps.memory();
  const more=pictures.helper.available||picture.localOnly?{matches:[] as LensMatch[],state:'local'}:await memoryLikeness(deps.memorySearch??serverUnifiedMemorySearch,matches=>pictures.measure(id,box,matches.filter(match=>!known.has(match.recordId)&&!known.has(match.originalId)&&match.recordId&&owner.remember(entry,match.recordId)&&!!match.originalId),signal,originalContent),{image,mimeType:region.type},signal).catch(error=>{if(signal.aborted)throw error;return {matches:[] as LensMatch[],state:'off'};});
  const saved=kept.uses(picture.sha256).find(use=>use.kind==='saved'&&use.originalId);
  access(req);
  const visible=found.filter(match=>kept.current(match));
  for(const match of visible)for(const use of match.uses||[])if(use.recordId)owner.remember(entry,use.recordId);
  res.json({matches:[...visible,...more.matches.filter(match=>match.recordId&&owner.remember(entry,match.recordId))],state:more.state,same:saved?{originalId:saved.originalId,name:saved.title,...(saved.date?{date:saved.date}:{}),...(saved.recordId?{recordId:saved.recordId}:{})}:null,compared:kept.progress()});
 }));
 // A kept picture, by the part of its hash that a match carries.
 app.get('/api/lens/kept/:key/content',deps.read,local,route(async(req,res)=>{
  const picture=await kept.picture(String(req.params.key),req.query.size==='full');
  if(!picture)throw fail('This picture is no longer kept.',404);
  res.setHeader('Content-Type',picture.mime);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");res.setHeader('Cache-Control','no-store');
  res.send(picture.bytes);
 }));
 // Pictures for a phrase: public reference sources, and news already in Memory.
 app.post('/api/lens/pictures/:id/references',deps.mutate,local,express.json({limit:'8kb'}),route(async(req,res,signal)=>{
  const id=imageId(req),input=z.object({query:z.string().trim().min(1).max(200),box:lensBoxSchema.optional(),living:z.boolean().optional()}).strict().parse(req.body),box=input.box||WHOLE_PICTURE;
  const entry=access(req,true),owner=deps.memory();
  const {picture}=pictures.get(id),key=braveKey();
  const named=serverUnifiedMemorySearch({query:input.query,mode:'keyword',limit:30,policyProfile:'operator-catalog'},signal).catch(()=>null);
  const news=named.then(answer=>(answer?.hits||[]).flatMap(hit=>{
   const metadata=hit.object.metadata as Record<string,any>,image=recordPicture(metadata);
   return image?[{id:`news:${hit.object.id}`,source:'news' as const,title:String(hit.object.displayLabel||'').slice(0,240),detail:String(metadata.publisher||metadata.source||'').slice(0,80)||undefined,url:typeof metadata.url==='string'?metadata.url:undefined,imageUrl:image as string,recordId:hit.object.id,date:typeof metadata.publishedAt==='string'?metadata.publishedAt:undefined,label:input.query} satisfies LensMatch]:[];
  }).slice(0,12));
  // The records about that name: people, organizations, places, events and topics, for the Memory list beside the pictures.
  const records=named.then(answer=>(answer?.hits||[]).filter(hit=>['entity','event','location'].includes(hit.object.kind)).slice(0,6).map(hit=>({recordId:hit.object.id,title:String(hit.object.displayLabel||'').slice(0,240),kind:memoryRecordLabel(hit.object)})).filter(record=>record.title));
  const [found,saved,about]=await Promise.all([referenceMatches(input.query,{living:input.living??(LIVING.test(input.query)||picture.labels.some(item=>LIVING.test(item.label))),...(key&&deps.braveReserve?{brave:{key,reserve:deps.braveReserve}}:{})},signal),news,records]);
  // Listed at once; the likeness follows from /measure when the previews have arrived.
  access(req,true);
  // Memory thumbnails remain with the checked owner. Never send retained
  // image addresses to the public thumbnail fetcher.
  const allowed=saved.filter(match=>owner.remember(entry,match.recordId)).map(({imageUrl:_,...match})=>match);
  res.json({matches:[...pictures.prepare(found.matches),...allowed],failed:found.failed,records:about.filter(item=>owner.remember(entry,item.recordId))});
 }));
 app.post('/api/lens/pictures/:id/measure',deps.mutate,local,express.json({limit:'16kb'}),route(async(req,res,signal)=>{
  const input=z.object({box:lensBoxSchema.optional(),thumbs:z.array(z.string().regex(/^[0-9a-f]{40}$/)).max(LENS_LIMITS.compared)}).strict().parse(req.body);
  access(req);
  const checks=input.thumbs.flatMap(key=>{const id=pictures.originalOf(key);return id?[deps.memory().opening({originalId:id})]:[];});
  const distances=await pictures.distances(imageId(req),input.box||WHOLE_PICTURE,input.thumbs,signal);
  access(req);for(const item of checks)item.ready();res.json({distances});
 }));
 app.post('/api/lens/pictures/:id/web-detection',deps.mutate,local,express.json({limit:'4kb'}),route(async(req,res,signal)=>{
  access(req,true);const key=webKey();
  if(!key)throw fail('Add a Google Vision key in Settings to search the web with this picture.',409);
  const id=imageId(req),box=boxFrom(req.body?.box),region=await pictures.region(id,box,{edge:1600,pad:.04});
  try{
   const bytes=await fs.readFile(region.file);signal.throwIfAborted();access(req,true);
   const found=await webDetection(bytes,key,signal);access(req,true);
   const matches=sortMatches(await pictures.measure(id,box,found.matches,signal));
   access(req,true);res.json({...found,matches});
  }finally{if(region.temporary)await fs.rm(region.file,{force:true});}
 }));
 // Photographs taken around a candidate place, nearest looking first.
 app.post('/api/lens/pictures/:id/near',deps.mutate,local,express.json({limit:'4kb'}),route(async(req,res,signal)=>{
  const input=z.object({lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180),radiusMetres:z.number().min(50).max(10_000).default(2_000),box:lensBoxSchema.optional()}).strict().parse(req.body),point={lat:input.lat,lng:input.lng};
  access(req,true);const found=(await commonsNear(point,input.radiusMetres,signal)).map(match=>match.lat===undefined||match.lng===undefined?match:{...match,metres:distanceMetres(point,{lat:match.lat,lng:match.lng})});
  const matches=sortMatches(await pictures.measure(imageId(req),input.box||WHOLE_PICTURE,found,signal));access(req,true);res.json({matches});
 }));
 app.post('/api/lens/pictures/:id/look-up',deps.mutate,local,express.json({limit:'16kb'}),route(async(req,res,signal)=>{
  const input=lookUpSchema.parse(req.body);
  const authorize=()=>{
   const entry=access(req);
   if((entry.restricted||pictures.get(imageId(req)).picture.localOnly)&&
     (input.note||input.web||!entry.allowModel||!researchModelsMayReadOnServer('lens')))
    throw fail('This finding does not allow that model request. Review Lens permissions in Memory.',403);
  };
  authorize();
  const write=(event:unknown)=>{if(signal.aborted||res.destroyed)return;authorize();if(!res.headersSent)res.setHeader('Content-Type','application/x-ndjson; charset=utf-8');res.write(JSON.stringify(event)+'\n');};
  try{await lookUp({imageId:imageId(req),box:input.box||WHOLE_PICTURE,model:input.model,effort:input.effort,web:input.web,note:input.note},{pictures,engine:deps.engine(),emit:write,signal,authorize:()=>{authorize();}});write({type:'done'});}
  catch(error){if(!res.headersSent)throw error;write({type:'error',message:error instanceof Error?error.message:'The look-up stopped.'});}
  res.end();
 }));
 return {pictures,kept,close:()=>{kept.close();return pictures.close();}};
}
