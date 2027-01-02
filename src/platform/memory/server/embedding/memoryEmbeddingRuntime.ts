import type {Express,RequestHandler} from 'express';
import {godsEyeDataPath} from '../../../../server/dataDirectory';
import {getWorkspaceDb} from '../../../workspace/server/workspaceStore';
import {OriginalStore} from '../../../workspace/server/originalStore';
import {getIntelRuntimeStore} from '../intelRuntimeStore';
import {sharedMemoryReads} from '../sharedMemoryReads';
import {resolveReadWorldMemoryObjectIdentity} from '../identity/readObjects';
import {createCanonicalMemoryPort} from './canonicalMemoryPort';
import {EmbeddingIndexStore} from './embeddingIndexStore';
import {EmbeddingIndexer} from './embeddingIndexer';
import {createEmbeddingGemma2Provider,type EmbeddingProvider} from './embeddingProvider';
import {registerMemoryEmbeddingRoutes} from './embeddingRoutes';
import {ensurePinnedModelFiles} from './embeddingModelFiles';
import {EMBEDDINGGEMMA_2_CONTRACT} from './embeddingSpace';
import {createEmbeddingAutoIndexer} from './embeddingAutoIndexer';
import {createCrossEncoderReranker} from '../search/crossEncoderReranker';
import {MemoryGraphTiles} from '../graph/memoryGraphTiles';
import {memoryRecordType} from '../../../../shared/memoryRecordPresentation';
import {registerMemoryGraphTileRoutes} from '../graph/graphTileRoutes';
import {backgroundEnergy,backgroundEnergyStatus,windowVisible} from '../../../../server/power/backgroundEnergy';

/** Mounts the Unified Memory embedding space. Only tables are created at startup;
 * the model runtime loads on the first search or index run after the operator enables it. */
export function mountMemoryEmbeddingSpace(app:Express,read:RequestHandler,mutate:RequestHandler){
 const db=getWorkspaceDb();
 const store=new EmbeddingIndexStore(db,EMBEDDINGGEMMA_2_CONTRACT);
 const originals=new OriginalStore();
 const memory=createCanonicalMemoryPort({
  db,
  readPayload:(sourceId,namespace)=>getIntelRuntimeStore().readLargeMemoryPayload(sourceId,namespace),
  readRecord:query=>getIntelRuntimeStore().readMemoryRecord(query) as any,
  readOriginal:id=>originals.content(id) as any,
 });
 const foreground=()=>backgroundEnergyStatus().battery!==null&&windowVisible();
 // A manual run owns the same worker but does not inherit automatic pacing.
 const paceAutomatic=():boolean=>foreground()&&autoIndex.running();
 let provider:EmbeddingProvider=createEmbeddingGemma2Provider({foreground:paceAutomatic,cacheDir:godsEyeDataPath('models'),allowDownload:store.setting('allowModelDownload')==='true'});
 let settingsChange:Promise<void>=Promise.resolve(),preparing=false;
 const setupUnavailable={available:false,reason:'Local model setup is in progress.',downloadRequired:true,setupRequired:true};
 const lazyProvider:EmbeddingProvider={contract:provider.contract,availability:async()=>{await settingsChange;return preparing?setupUnavailable:provider.availability();},embed:async(inputs,signal,options)=>{await settingsChange;signal?.throwIfAborted();if(preparing)throw Object.assign(Error(setupUnavailable.reason),{statusCode:503});return provider.embed(inputs,signal,options);},dispose:()=>provider.dispose?.()||Promise.resolve()};
 const indexer=new EmbeddingIndexer(store,lazyProvider,memory,(vector,options,signal)=>sharedMemoryReads().nearestVectors({contract:EMBEDDINGGEMMA_2_CONTRACT,vector,options},signal));
 // Keep the index current while it is on, unless the operator turned automatic indexing off.
 const indexedListeners=new Set<()=>void>();
 const autoIndex=createEmbeddingAutoIndexer({indexer,provider:lazyProvider,onIndexed:()=>{for(const listener of indexedListeners)listener();},allowed:()=>store.setting('autoIndex')!=='false',changeMarker:()=>memory.changeMarker?.()??'',
  // Every ten minutes, not two: each run loads the model (about 1 GB), so new records are gathered first. Searches by
  // text find them at once. On battery or when hot it waits.
  energy:backgroundEnergy,foreground,idleDelayMs:600_000,
  idleState:{load:()=>{try{return JSON.parse(store.setting('autoIndexIdle/record-leads-v2')||'null')??undefined;}catch{return undefined;}},save:value=>store.setSetting('autoIndexIdle/record-leads-v2',JSON.stringify(value))}});
 autoIndex.start();
 registerMemoryEmbeddingRoutes(app,read,mutate,{store,indexer,provider:lazyProvider,autoIndex,prepareModel:async(update,signal)=>{
  preparing=true;
  try{
   await settingsChange;
   const availability=await provider.availability();
   if(!availability.available&&!availability.downloadRequired)throw Error(availability.reason||'The local model runtime is unavailable.');
   indexer.cancel();await provider.dispose?.();
   await ensurePinnedModelFiles({cacheDir:godsEyeDataPath('models'),contract:provider.contract,allowDownload:true},true,true,progress=>update({state:'downloading',progress}),signal);
   update({state:'initializing'});
   // The fixed probe contains no research content and runs even in an empty library.
   await provider.embed([{modality:'text',role:'query',text:'model readiness check'}],signal,{priority:'interactive'});
  }finally{preparing=false;}
 },readStatus:signal=>sharedMemoryReads().embeddingStatus(EMBEDDINGGEMMA_2_CONTRACT,signal),settingsChanged:()=>{
  const change=settingsChange.then(async()=>{
   await provider.dispose?.();
   provider=createEmbeddingGemma2Provider({foreground:paceAutomatic,cacheDir:godsEyeDataPath('models'),allowDownload:store.setting('allowModelDownload')==='true'});
  });
  settingsChange=change.catch(()=>{});void change.then(()=>autoIndex.nudge(),()=>{});return change;
 }});
 /** Index-time object IDs -> current surviving IDs, read-only through identity redirects. */
 const resolveRedirects=(ids:string[])=>{
  const survivors=new Map<string,string>();
  for(const id of ids.slice(0,400)){
   try{const resolved=resolveReadWorldMemoryObjectIdentity({db},{objectId:id});if(resolved)survivors.set(id,resolved.objectId);}
   catch{/* Conflicting redirects stay unresolved rather than guessed. */}
  }
  return survivors;
 };
 // Whole-Memory graph streaming: positions from stored meaning vectors, served as cells or records by viewport.
 // What the layout depends on, read cheaply: the graph revision (object and relationship revisions, so withdrawals,
 // new records and new links), the newest record row and the newest meaning-vector row. Not updated_at: background work
 // touches it every few seconds, which kept the layout permanently stale; and counting large tables on every status
 // poll blocked the server (about 0.3 s each, measured on a clone of the operator store, 22 Nov).
 const layoutMarker=()=>{try{const value=(sql:string)=>String((db.prepare(sql).get() as {n?:number|null}|undefined)?.n??'');
  return [value('SELECT value n FROM intel_world_memory_graph_revision_cache WHERE id=1'),value('SELECT MAX(rowid) n FROM intel_world_memory_objects'),value('SELECT MAX(rowid) n FROM memory_embedding_items')].join('|');}
  catch{return memory.changeMarker?.()??'';}};
 const graphTiles=new MemoryGraphTiles({db,vectors:ids=>store.recordVectors(ids),marker:layoutMarker,
  // The layout's kind is the shared presentation type (person, topic, source...), so the view matches the map legend.
  // NOT INDEXED keeps each batch a rowid range read that stops at LIMIT: SQLite chose the deleted_at index, read every
  // live record and sorted them for each batch (6.5 s for the first batch on a cold copy of the operator store, 23 Nov).
  records:(after,limit)=>(db.prepare("SELECT rowid,id,kind,subtype,display_label label FROM intel_world_memory_objects NOT INDEXED WHERE rowid>? AND deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear' AND review_status!='rejected' ORDER BY rowid LIMIT ?").all(after,limit) as Array<{rowid:number;id:string;kind:string;subtype:string;label:string}>)
   .map(row=>({rowid:row.rowid,id:row.id,label:row.label,kind:memoryRecordType({kind:row.kind,subtype:row.subtype})}))});
 registerMemoryGraphTileRoutes(app,read,graphTiles);
 // Optional English reranker (Search settings); downloads once only when model downloads are allowed.
 const reranker=createCrossEncoderReranker({cacheDir:godsEyeDataPath('models'),enabled:()=>indexer.enabled&&store.setting('rerank')==='true',allowDownload:()=>store.setting('allowModelDownload')==='true'});
 return {store,indexer,resolveRedirects,onIndexed:(listener:()=>void)=>{indexedListeners.add(listener);return()=>{indexedListeners.delete(listener);};},rerank:(query:string,docs:Array<{id:string;text:string;dense?:number}>)=>reranker.rerank(query,docs)};
}
