import express,{type Express,type Request,type RequestHandler,type Response} from 'express';
import {EMBEDDING_LIMITS,embeddingPipelineFor,type EmbeddingModality} from './embeddingSpace';
import {decodeAudioWindows,decodeVideoWindows,normalizeImage} from './mediaDecode';
import type {EmbeddingIndexer} from './embeddingIndexer';
import {serverUnifiedMemorySearch} from '../search/unifiedMemorySearch';
import type {EmbeddingIndexStore} from './embeddingIndexStore';
import type {EmbeddingInput,EmbeddingProvider} from './embeddingProvider';
import type {AutoIndexStatus} from './embeddingAutoIndexer';
import {modelFilesFor,type ModelDownloadProgress} from './embeddingModelFiles';

const MODALITIES=new Set<EmbeddingModality>(['text','image','audio','video']);
const modalitiesFrom=(value:unknown)=>String(value||'').split(',').map(item=>item.trim()).filter((item):item is EmbeddingModality=>MODALITIES.has(item as EmbeddingModality));
const limitFrom=(value:unknown)=>Math.max(1,Math.min(50,Number(value)||20));

export type EmbeddingSetupStatus={state:'idle'|'downloading'|'initializing'|'ready'|'failed';progress?:ModelDownloadProgress;reason?:string};
export interface MemoryEmbeddingRouteDeps{prepareModel?:(update:(status:EmbeddingSetupStatus)=>void,signal:AbortSignal)=>Promise<void>;readStatus?:(signal:AbortSignal)=>Promise<ReturnType<EmbeddingIndexStore['status']>|null>;store:EmbeddingIndexStore;indexer:EmbeddingIndexer;provider:EmbeddingProvider;autoIndex?:{status():AutoIndexStatus;nudge():void};settingsChanged?:(settings:{enabled:boolean;allowModelDownload:boolean})=>void|Promise<void>}

/** Semantic search over the derived Unified Memory embedding space. Opening a view
 * never indexes: indexing is an explicit operator action while the index is enabled. */
export function registerMemoryEmbeddingRoutes(app:Express,read:RequestHandler,mutate:RequestHandler,deps:MemoryEmbeddingRouteDeps){
 const route=(fn:(req:Request,res:Response,signal:AbortSignal)=>Promise<unknown>):RequestHandler=>(req,res)=>{
  const owner=new AbortController();
  res.once('close',()=>{if(!res.writableEnded)owner.abort(Error('Request closed.'));});
  res.setHeader('Cache-Control','no-store');
  void fn(req,res,owner.signal).catch(error=>{if(!res.headersSent)res.status(Number(error?.statusCode)||500).json({error:error instanceof Error?error.message:'Semantic index request failed.'});});
 };
 let setup:EmbeddingSetupStatus={state:'idle'};
 let setupOwner:AbortController|undefined;
 const settings=()=>({enabled:deps.indexer.enabled,allowModelDownload:deps.store.setting('allowModelDownload')==='true',autoIndex:deps.store.setting('autoIndex')!=='false',rerank:deps.store.setting('rerank')==='true'});

 app.get('/api/world-memory/embeddings/status',read,route(async(req,res,signal)=>{
  // Inspect cached files for the consent prompt without enabling the search lane.
  const availability=await deps.provider.availability();
  const runtime=settings().enabled?availability:{...availability,available:false};
  // Opening Meaning reads only the controls. Full coverage groups every vector,
  // so Files asks for it when the operator opens Search settings.
  if(signal.aborted)return;
  if(req.query.controls==='1')return void res.json({spaceId:deps.store.spaceId,settings:settings(),runtime,setup,indexing:deps.indexer.busy,controlsOnly:true});
  const snapshot=(await deps.readStatus?.(signal))??deps.store.status(),auto=deps.autoIndex?.status()||null,failed=snapshot.coverage?.failed||0;
  // The scheduler can finish its change queue while a source remains failed. Use the coverage already read for this
  // response so neither API nor UI claims complete indexing, without adding a foreground query.
  const autoIndex=auto?.state==='up-to-date'&&failed?{...auto,state:'failed' as const,reason:`${failed} ${failed===1?'source could':'sources could'} not be indexed.`}:auto;
  if(signal.aborted)return;
  res.json({...snapshot,settings:settings(),runtime,setup,indexing:deps.indexer.busy,autoIndex,limits:{maxMediaBytes:EMBEDDING_LIMITS.maxMediaBytes}});
 }));

 app.post('/api/world-memory/embeddings/settings',mutate,express.json({limit:'4kb'}),route(async(req,res)=>{
  if(setupOwner)return void res.status(409).json({error:'Model setup is in progress.'});
  if(typeof req.body?.enabled==='boolean')deps.indexer.setEnabled(req.body.enabled);
  if(typeof req.body?.allowModelDownload==='boolean')deps.store.setSetting('allowModelDownload',String(req.body.allowModelDownload));
  if(typeof req.body?.autoIndex==='boolean')deps.store.setSetting('autoIndex',String(req.body.autoIndex));
  if(typeof req.body?.rerank==='boolean')deps.store.setSetting('rerank',String(req.body.rerank));
  await deps.settingsChanged?.(settings());
  res.json({settings:settings()});
 }));

 // One explicit, authenticated action starts a server-owned installation. Its status survives closing the view.
 app.get('/api/world-memory/embeddings/setup',read,route(async(_req,res)=>{res.json(setup);}));
 app.post('/api/world-memory/embeddings/setup',mutate,express.json({limit:'4kb'}),route(async(req,res)=>{
  if(req.body?.consent!==true)return void res.status(400).json({error:'Confirm the one-time local model download first.'});
  if(!deps.prepareModel)return void res.status(503).json({error:'Model setup is unavailable in this runtime.'});
  if(setupOwner)return void res.status(202).json(setup);
  const owner=new AbortController();setupOwner=owner;
  setup={state:'downloading',progress:{completedFiles:0,totalFiles:modelFilesFor(true,true).length}};
  const signal=AbortSignal.any([owner.signal,AbortSignal.timeout(20*60_000)]);
  const prepare=deps.prepareModel;
  void (async()=>{
   try{
    await prepare(update=>{if(setupOwner===owner)setup=update;},signal);
    signal.throwIfAborted();
    // This consent covers only the files staged above. Preserve the separate download preference.
    deps.indexer.setEnabled(true);
    setup={state:'ready'};
    deps.autoIndex?.nudge();
   }catch(error){setup={state:'failed',reason:signal.aborted?'Model setup stopped or timed out. Retry to reuse cached files.':error instanceof Error?error.message:'The local model could not be prepared.'};}
   finally{if(setupOwner===owner)setupOwner=undefined;}
  })();
  res.status(202).json(setup);
 }));
 app.post('/api/world-memory/embeddings/setup/cancel',mutate,route(async(_req,res)=>{
  setupOwner?.abort();res.json({cancelled:Boolean(setupOwner)});
 }));

 app.post('/api/world-memory/embeddings/index',mutate,express.json({limit:'4kb'}),route(async(req,res,signal)=>{
  const scope=req.body?.scope??'all';
  if(scope!=='all'&&scope!=='news')return void res.status(400).json({error:'Choose all sources or current News.'});
  const limit=Number(req.body?.limit)||25;
  // The explicit all-sources button also advances the independent record lead pass. This
  // gives manual-index users access to titles and summaries beyond the source body binding cap.
  const leads=scope==='all'?await deps.indexer.runLeads(Math.min(120,Math.max(1,limit)),signal):undefined;
  signal.throwIfAborted();
  res.json({report:await deps.indexer.run(limit,signal,scope),...(leads?{leads}:{})});
 }));

 // Warm the local model when the operator starts a search, so the first meaning result does not wait for
 // the model to load (measured 21 Nov: 4.7 s cold). Local CPU only; nothing loads while the index is off.
 app.post('/api/world-memory/embeddings/warm',read,route(async(_req,res,signal)=>{
  if(!deps.indexer.enabled)return void res.json({warmed:false,reason:'The semantic index is off.'});
  const runtime=await deps.provider.availability();
  if(!runtime.available||runtime.downloadRequired)return void res.json({warmed:false,reason:runtime.reason||'The local model is not ready.'});
  // Already loaded (for example while indexing): queuing a warm-up would only delay the operator's search.
  if(runtime.processActive)return void res.json({warmed:true,ms:0,alreadyLoaded:true});
  const started=performance.now();
  await deps.provider.embed([{modality:'text',role:'query',text:'warm'}],signal,{priority:'interactive'});
  res.json({warmed:true,ms:Math.round(performance.now()-started)});
 }));

 app.post('/api/world-memory/embeddings/cancel',mutate,route(async(_req,res)=>{deps.indexer.cancel();res.json({cancelled:true});}));

 app.post('/api/world-memory/embeddings/search',read,express.json({limit:'64kb'}),express.raw({type:req=>!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json'),limit:EMBEDDING_LIMITS.maxMediaBytes}),route(async(req,res,signal)=>{
  if(!deps.indexer.enabled&&(Buffer.isBuffer(req.body)))return void res.status(409).json({error:'The semantic index is off.'});
  const limit=limitFrom(req.query.limit??req.body?.limit),modalities=modalitiesFrom(req.query.modalities??req.body?.modalities);
  let input:EmbeddingInput;
  if(Buffer.isBuffer(req.body)){
   const mimeType=String(req.get('content-type')||'application/octet-stream'),pipeline=embeddingPipelineFor(mimeType,String(req.query.name||''));
   if(pipeline==='image'){const image=await normalizeImage(req.body,mimeType,signal);input={modality:'image',image:image.bytes,mimeType:image.mimeType};}
   else if(pipeline==='audio'){const [first]=await decodeAudioWindows(req.body,signal);if(!first)return void res.status(400).json({error:'No audio could be decoded.'});input={modality:'audio',samples:first.samples};}
   else if(pipeline==='video'){const [first]=await decodeVideoWindows(req.body,signal);if(!first)return void res.status(400).json({error:'No video frames could be decoded.'});input={modality:'video',frames:first.frames,durationSeconds:first.endSeconds-first.startSeconds};}
   else return void res.status(415).json({error:'Search with an image, audio or video file, or send text.'});
  }else{
   const text=String(req.body?.text||'').trim();
   if(!text||text.length>4_000)return void res.status(400).json({error:'Enter a search of 1 to 4,000 characters.'});
   input={modality:'text',role:'query',text};
  }
  // F-054: Unified Files meaning search goes through the shared canonical search, so
  // read policy, identity redirects, withdrawal and current revisions apply exactly
  // as for every other consumer. Result shape is unchanged for the panel.
  const origin=String(req.query.origin??req.body?.origin??'').trim().slice(0,100);
  const canonical=await serverUnifiedMemorySearch({...(input.modality==='text'?{query:input.text}:{media:input}),mode:'meaning',limit,...(modalities.length?{modalities}:{}),...(origin?{provenance:{app:origin}}:{}),policyProfile:'operator-catalog'},signal);
  if(canonical){
   if(input.modality!=='text'&&canonical.lanes.meaning==='failed')return void res.status(503).json({error:canonical.lanes.meaningError||'Meaning search is unavailable.'});
   // The panel labels this 'Similarity': report the best passage cosine score,
   // not the rank-fusion score used only for ordering.
   return void res.json({spaceId:deps.store.spaceId,lanes:canonical.lanes,results:canonical.hits.map(hit=>({objectId:hit.object.id,label:hit.object.displayLabel,sourceId:'',lanes:hit.lanes,score:hit.matches?.length?Math.max(...hit.matches.map(match=>match.score)):null,matches:hit.matches||[]})),...(canonical.senses?{senses:canonical.senses}:{}),...(canonical.spellings?{spellings:canonical.spellings}:{})});
  }
  // The direct index cannot filter by origin, and an ignored filter would mislabel its results.
  if(origin)return void res.status(503).json({error:'Meaning search cannot filter by app right now.'});
  const results=await deps.indexer.search(input,{limit,modalities},signal);
  res.json({spaceId:deps.store.spaceId,lanes:{keyword:'skipped',meaning:results.length?'used':'empty'},results:results.map(result=>({...result,lanes:['meaning']}))});
 }));
}
