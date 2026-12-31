import {buildingLimits} from '../../../shared/buildingView';
import type {BuildingPlan} from '../../../shared/buildingFootprints';
import {serverReceiveRefusal} from '../../memory/server/adapter/memoryAdapterRoutes';
import {buildingAccess,buildingRequest} from './buildingAccess';
import { checkMapParent, readMapParent, type AuthorizeMapParent } from './originalMapParent';
import express,{type Express,type RequestHandler,type Request,type Response} from 'express';
import {originalWork} from './originalWorker';
import {once} from 'node:events';
import {getWorkspaceDb} from './workspaceStore';
import {originalDownloadCheck} from './originalDownload';
import {mediaType} from './originalStore';
import {previewOriginalBytes} from './originalPreview';
import type {ItemPreview} from '../../../shared/itemPreview';
import {LargeOriginalStore} from './largeOriginalStore';
import {getIntelRuntimeStore} from '../../memory/server/intelRuntimeStore';
let large:LargeOriginalStore|undefined;
const largeOriginals=()=>large??=new LargeOriginalStore();
import {ORIGINAL_MAX_BYTES,originalRole,type RetainedOriginal} from '../shared/originals';
export function registerOriginalRoutes(app:Express,read:RequestHandler,mutate:RequestHandler,authorizeMapParent?:AuthorizeMapParent){
 const operator:RequestHandler=(req,res,next)=>{res.setHeader('Cache-Control','no-store');if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))return void res.status(403).json({error:'Originals require the local operator session.'});next();};
 const route=(fn:(req:Request,res:Response,signal:AbortSignal)=>Promise<unknown>):RequestHandler=>(req,res)=>{const owner=new AbortController();res.once('close',()=>{if(!res.writableEnded)owner.abort(Error('Original request closed.'));});void Promise.resolve().then(()=>fn(req,res,owner.signal)).catch(e=>{if(res.destroyed)return;if(res.headersSent){if(!res.writableEnded)res.destroy();return;}res.removeHeader('Content-Disposition');res.removeHeader('Content-Length');res.removeHeader('Content-Type');res.status(Number((e as {statusCode?:number}).statusCode)||400).json({error:e instanceof Error?e.message:'Original request failed.'});});};
 // Read-only, same-origin operator action. No body or attachment enters an AI, export or map service.
 app.post('/api/workspace/originals/:id/building-view',mutate,operator,express.json({limit:'4kb'}),route(async(req,res,signal)=>{
  const refuse=()=>res.status(409).json({error:'Reopen the current file in Unified Files and check its viewing access.'});
  try {
   const parsed=buildingRequest.safeParse(req.body);
   if(!parsed.success || parsed.data.pin.originalId!==req.params.id) return refuse();
   const {pin,action}=parsed.data, store=getIntelRuntimeStore();
   const verify=()=>buildingAccess(getWorkspaceDb(),store,parsed.data);
   let validFor=verify();
   if(!validFor) return refuse();
   if(action==='check') return res.json({validFor});
   const plan=await originalWork<BuildingPlan>({operation:'building-plan',id:pin.originalId,sha256:pin.sha256,host:parsed.data.host},signal);
   signal.throwIfAborted();
   validFor=verify();
   if(!validFor)return refuse();
   res.json({validFor,plan,sha256:pin.sha256});
  } catch {
   if(!signal.aborted && !res.headersSent) return refuse();
  }
 }));
 // Bound pictures remain in their capture records. They never appear as generic files.
 app.get('/api/workspace/originals',read,operator,route(async(_req,res,signal)=>{
  res.json({originals:await originalWork({operation:'list'},signal)});
 }));
 const upload=express.raw({type:'application/octet-stream',limit:ORIGINAL_MAX_BYTES});
 const footprintUpload=express.raw({type:'application/octet-stream',limit:buildingLimits.bytes});
 app.post('/api/workspace/originals',mutate,operator,(req,res,next)=>
  (req.get('X-GodsEye-Building-View')===undefined?upload:footprintUpload)(req,res,next),route(async(req,res,signal)=>{
  if(!Buffer.isBuffer(req.body))return void res.status(400).json({error:'Send original bytes as application/octet-stream.'});
  const mapParent=readMapParent(req.get('X-GodsEye-Map-Parent'));
  if(mapParent)await checkMapParent({role:'map-picture',mapParent},authorizeMapParent,signal);
  const requestedView=req.get('X-GodsEye-Building-View');
  const buildingView=requestedView==='files'||requestedView==='world-map'?requestedView:undefined;
  if(requestedView!==undefined && !buildingView)
    return void res.status(400).json({error:'Choose where this new file may be viewed.'});
  if(buildingView&&(serverReceiveRefusal('files')||(buildingView==='world-map'&&serverReceiveRefusal('world-map'))))
    return void res.status(403).json({error:'Check viewing access in Settings › Memory before importing.'});
  const result=originalWork({operation:'retain',buildingView,mapParent,bytes:req.body,name:String(req.query.name||''),mimeType:buildingView?'application/geo+json':String(req.query.mimeType||''),role:originalRole(req.query.role)},signal);
  req.body=undefined;
  res.status(201).json(await result);
 }));
 // Large tier: the request body streams straight to compressed, encrypted chunk files (never buffered whole).
 app.post('/api/workspace/originals/large',mutate,operator,route(async(req,res,signal)=>{
  if(req.get('X-GodsEye-Building-View')!==undefined)return void res.status(413).json({error:'Use the footprint importer for a file up to 1 MiB.'});
  if(req.get('X-GodsEye-Map-Parent')!==undefined)throw Error('Choose a smaller frame for this picture.');
  const declared=Number(req.get('content-length'));
  if(!/^application\/octet-stream/i.test(req.get('content-type')||''))return void res.status(400).json({error:'Send original bytes as application/octet-stream.'});
  const result=await largeOriginals().retain(req,declared,String(req.query.name||''),String(req.query.mimeType||'application/octet-stream'),signal,originalRole(req.query.role));
  res.status(result.replayed?200:201).json(result);
 }));
 // A capture can be gigabytes. Check its immutable binding/availability without
 // reading/decrypting the body or returning storage internals.
 app.get('/api/workspace/originals/:id',read,operator,route(async(req,res,signal)=>{
  const value=await originalWork<RetainedOriginal>({operation:'get',id:String(req.params.id)},signal);
  await checkMapParent(value,authorizeMapParent,signal);
  res.json({original:{id:value.id,name:value.name,mimeType:value.mimeType,bytes:value.bytes,sha256:value.sha256,createdAt:value.createdAt,...(value.trashedAt?{trashedAt:value.trashedAt}:{})}});
 }));
 // What a file holds, for the Recycle Bin: read and bounded in the worker; a large file by its start only.
 app.get('/api/workspace/originals/:id/preview',read,operator,route(async(req,res,signal)=>{
  const meta=await originalWork<RetainedOriginal>({operation:'get',id:String(req.params.id)},signal);
  await checkMapParent(meta,authorizeMapParent,signal);
  if(meta.buildingView)throw Object.assign(Error('Open this view-only footprint file in Files.'),{statusCode:403});
  if(meta.role==='record-body')throw Object.assign(Error('Open this saved record in its app to preview it.'),{statusCode:403});
  const found=await originalWork<{preview?:ItemPreview;large?:RetainedOriginal;original?:RetainedOriginal}>({operation:'preview',id:meta.id,mapParent:meta.mapParent},signal);
  if(found.preview && found.original){
   await checkMapParent(found.original,authorizeMapParent,signal);
   return void res.json(found.preview);
  }
  const parts:Buffer[]=[];let size=0;for await(const chunk of largeOriginals().content(found.large!.id,signal)){parts.push(chunk);size+=chunk.length;if(size>=256*1024)break;}
  res.json(await previewOriginalBytes(found.large!,Buffer.concat(parts),size>=found.large!.bytes));
 }));
 app.get('/api/workspace/originals/:id/content',read,operator,route(async(req,res,signal)=>{
  const meta=await originalWork<RetainedOriginal&{storage?:{tier?:string}}>({operation:'get',id:String(req.params.id)},signal);
  await checkMapParent(meta,authorizeMapParent,signal);
  if(meta.buildingView)throw Object.assign(Error('Open this view-only footprint file in Files.'),{statusCode:403});
  // Body fetches reopen the exact checkpoint in Documents, Reports, Decks
  // and Sheets. Generic navigation is not an owner-authorized download.
  const internalBody=meta.role==='record-body';
  const navigation=req.get('Sec-Fetch-Mode')==='navigate'||['document','iframe','object','embed'].includes(req.get('Sec-Fetch-Dest')||'');
  if(internalBody&&(navigation||req.query.download!=null||(req.get('Sec-Fetch-Dest')||'empty')!=='empty'))
   throw Object.assign(Error('Open the saved document in its editor. Its stored data cannot be downloaded separately.'),{statusCode:403});
  const check=req.query.download==='1'||navigation?originalDownloadCheck(getWorkspaceDb(),meta):undefined;
  check?.();
  if(meta.storage?.tier==='large'){
   res.setHeader('Content-Type',meta.mimeType);res.setHeader('Content-Length',String(meta.bytes));res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
   if(!internalBody&&(req.query.download==='1'||!/^(image|audio|video)\//.test(meta.mimeType)))res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`);
   for await(const chunk of largeOriginals().content(meta.id,signal)){
    // An 8 MiB stream can outlive an update, expiry or withdrawal.
    check?.();
    if(!res.write(chunk))await once(res,'drain',{signal});
   }
   res.end();return;
  }const {original,bytes}=await originalWork<{original:RetainedOriginal;bytes:Uint8Array}>({operation:'content',id:meta.id,mapParent:meta.mapParent},signal);// A picture kept before its kind was known (WebP, AVIF) is served as the picture that its bytes are.
  await checkMapParent(original,authorizeMapParent,signal);
  check?.();
  const known=original.mimeType==='application/octet-stream'?mediaType(Buffer.from(bytes.buffer,bytes.byteOffset,Math.min(16,bytes.byteLength)),''):original.mimeType,type=known.startsWith('image/')?known:original.mimeType;res.setHeader('Content-Type',type);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");res.setHeader('Content-Disposition',`${!internalBody&&(req.query.download==='1'||type==='application/octet-stream')?'attachment':'inline'}; filename*=UTF-8''${encodeURIComponent(original.name)}`);res.send(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength));}));
 const originalActions=new Set<string>();
 const mutateOriginal=async<T>(id:string,work:()=>Promise<T>)=>{
  if(originalActions.has(id))throw Object.assign(Error('This original already has a change in progress. Retry after it completes.'),{statusCode:409});
  originalActions.add(id);try{return await work();}finally{originalActions.delete(id);}
 };
 // A file and the record that stands for it leave and return together (memory/server/sources/fileTrash.ts).
 app.post('/api/workspace/originals/:id/trash',mutate,operator,route(async(req,res,signal)=>{const id=String(req.params.id);res.json(await mutateOriginal(id,async()=>{const original=await originalWork<RetainedOriginal>({operation:'trash',id},signal);return {original,records:getIntelRuntimeStore().trashRecordsOfFiles([id])};}));}));
 app.post('/api/workspace/originals/:id/restore',mutate,operator,express.json({limit:'4kb'}),route(async(req,res,signal)=>{const id=String(req.params.id);res.json(await mutateOriginal(id,async()=>{const {trashedAt}=await originalWork<RetainedOriginal>({operation:'get',id},signal);if(!trashedAt||req.body?.expectedTrashAt!==undefined&&req.body.expectedTrashAt!==trashedAt)throw Object.assign(Error('This original changed. Refresh Trash and choose the current copy.'),{statusCode:409});const records=getIntelRuntimeStore().restoreRecordsOfFile(id,trashedAt),original=await originalWork<RetainedOriginal>({operation:'restore',id,expectedTrashAt:trashedAt},signal);return {original,records};}));}));
 app.delete('/api/workspace/originals/:id',mutate,operator,route(async(req,res,signal)=>{const id=String(req.params.id);res.json(await mutateOriginal(id,async()=>{const {trashedAt,sha256,role}=await originalWork<RetainedOriginal>({operation:'get',id},signal);if(role==='record-body')throw Object.assign(Error('Manage the saved document in its editor.'),{statusCode:403});if(!trashedAt||req.body?.expectedTrashAt!==undefined&&req.body.expectedTrashAt!==trashedAt||String(req.body?.sha256||'')!==sha256)throw Object.assign(Error('Confirm the exact original in Trash.'),{statusCode:409});const records=getIntelRuntimeStore().deleteRecordsOfFile(id,trashedAt),removed=await originalWork({operation:'remove',id,hash:sha256,expectedTrashAt:trashedAt},signal);return {removed,records};}));}));
}
