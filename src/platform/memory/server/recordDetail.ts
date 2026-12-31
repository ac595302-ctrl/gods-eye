import { checkMarketSource } from './sources/marketSnapshotHeads';
import { isCurrentArticlePlace } from '../../../features/world-map/runtime/geographic-data/articlePlace';
import type Database from 'better-sqlite3';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import type {WorldMemoryObject,WorldMemorySource,WorldMemoryChunk,WorldMemoryRelation} from '../../../types/worldMemory';
import type {RetainedReaderSource} from '../../../shared/readerSource';
import {linkBasis} from '../../../shared/linkBasis';
import {isLegacyDossierSource,isLegacyDossierNamespace} from '../../../shared/legacyDossierArchive';
import {readLegacyReaderAnalysis} from '../../../features/article-reader/server/legacyRetainedAnalysis';
import {liveLayerView,mapLayerView,type GeoSnapshotView} from '../../../shared/geoLayerSnapshotView';
import {joinWorldMemoryChunks,worldMemoryChunkText} from '../../../features/unified-memory/runtime/worldMemoryEngine';
export interface MemoryRecordQuery {id:string;sourceOffset?:number;relationOffset?:number;sourceId?:string;chunkOffset?:number;payloadOffset?:number;payloadNamespace?:string}
/** Exact-ID, paged inspection over canonical owners. Never a second graph pool. */
export function readMemoryRecord(db:Database.Database,store:IntelRuntimeStore,query:MemoryRecordQuery,mapSource:(row:any)=>WorldMemorySource,mapChunk:(row:any)=>WorldMemoryChunk){
 return store.withWorldMemoryReadSnapshot(()=>{
  let object=store.listWorldMemoryObjects({objectIds:[query.id],limit:1,includeRelations:false,includeTotal:false,policyProfile:'operator-catalog'}).objects[0];
  if(!object)return null;
  if(object.subtype==='research_analysis'&&object.metadata.policy==='canonical-reader-analysis/v1'&&typeof object.metadata.canonicalArticleObjectId==='string'){
    object=store.listWorldMemoryObjects({objectIds:[object.metadata.canonicalArticleObjectId],limit:1,includeRelations:false,includeTotal:false,policyProfile:'operator-catalog'}).objects[0];
    if(!object)return null;
  }
  // News promotion deliberately preserves operator-owned objects independently
  // of source lifetime. Its exact revision/source binding is metadata rather
  // than object_sources. Resolve that existing ownership receipt on reads;
  // never invent a second source or fall back by article title/URL.
  // Read the receipt payload only for the chosen source page. An object with
  // thousands of sources can sort the covering membership index by date first.
  const bindings=`SELECT source_id,role,rowid AS receipt FROM intel_world_memory_object_sources WHERE object_id=@objectId
    UNION ALL SELECT s.id,'promoted_from',NULL
    FROM intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_target
    CROSS JOIN intel_news_memory_projections p INDEXED BY idx_news_projection_promotion_batch ON p.promotion_batch_id=d.batch_id
    CROSS JOIN intel_world_memory_sources s INDEXED BY idx_memory_source_record_binding ON s.id=p.world_memory_source_id AND s.deleted_at IS NULL
    WHERE d.canonical_target_id IN (SELECT value FROM json_each(@members)) AND d.candidate_type='object'
      AND p.status='projected' AND p.review_status='approved'
      AND (@revisionId='' OR p.revision_id=@revisionId)
      AND json_extract(s.metadata_json,'$.canonicalRevisionId')=p.revision_id
      AND NOT EXISTS(SELECT 1 FROM intel_world_memory_object_sources os WHERE os.object_id=@objectId AND os.source_id=s.id)`;
  // The one article record (F-095) lists every revision's receipt as its history;
  // a legacy per-revision record stays bound to its own revision.
  const articleRecord=String(object.metadata.upstreamId||'').startsWith('canonical-news-article:');
  const headRevision=typeof object.metadata.canonicalRevisionId==='string'?object.metadata.canonicalRevisionId:'';
  // Versions merged into this record keep their promotion receipts under their old IDs.
  const members=articleRecord?(db.prepare(`WITH RECURSIVE m(id) AS (SELECT ? UNION SELECT r.source_object_id FROM intel_world_memory_object_redirects r JOIN m ON r.target_object_id=m.id) SELECT id FROM m LIMIT 256`).all(object.id)as{id:string}[]).map(row=>row.id):[object.id];
  const parameters={objectId:object.id,revisionId:articleRecord?'':headRevision,members:JSON.stringify(members)};
  // Root the join in this record's receipts. With stale planner statistics a
  // normal JOIN starts with every live source and rebuilds the receipt union,
  // reading unrelated large metadata bodies before returning ten sources.
  const rows=db.prepare(`WITH page AS MATERIALIZED (
    SELECT s.id,s.created_at,b.role,b.receipt FROM (${bindings}) b
    CROSS JOIN intel_world_memory_sources s INDEXED BY idx_memory_source_record_binding ON s.id=b.source_id
    WHERE s.deleted_at IS NULL AND s.quarantine_status='clear'
    ORDER BY s.created_at DESC,s.id LIMIT 11 OFFSET @offset
  ) SELECT s.*,page.role,CASE WHEN page.receipt IS NULL THEN '{"binding":"canonical-news-promotion"}'
      ELSE (SELECT provenance_json FROM intel_world_memory_object_sources WHERE rowid=page.receipt) END AS provenance_json FROM page
    CROSS JOIN intel_world_memory_sources s INDEXED BY sqlite_autoindex_intel_world_memory_sources_1 ON s.id=page.id
    ORDER BY page.created_at DESC,page.id`).all({...parameters,offset:query.sourceOffset||0})as any[];
  const mayShow=(row:any)=>{
    if(row.source_app!=='stock-desk'||row.source_kind!=='market_context')return true;
    try{return !!checkMarketSource(db,row.id,mapSource(row));}
    catch(error){if((error as {statusCode?:number}).statusCode!==410)throw error;return false;}
  };
  const sources=rows.slice(0,10).filter(mayShow).map(row=>({source:mapSource(row),role:String(row.role),provenance:JSON.parse(row.provenance_json||'{}')}));
  const marketSource=object.subtype==='market_workspace_snapshot'&&typeof object.metadata.marketHeadSourceId==='string'
    ? object.metadata.marketHeadSourceId : undefined;
  const selectedSource=query.sourceId||marketSource||(articleRecord&&sources.find(row=>row.source.metadata.canonicalRevisionId===headRevision)?.source.id)||sources[0]?.source.id;
  const selectedRow=rows.find(row=>row.id===selectedSource)||(selectedSource&&db.prepare(`SELECT s.* FROM (${bindings}) b CROSS JOIN intel_world_memory_sources s INDEXED BY sqlite_autoindex_intel_world_memory_sources_1 ON s.id=b.source_id WHERE s.id=@selectedSource AND s.deleted_at IS NULL AND s.quarantine_status='clear' LIMIT 1`).get({...parameters,selectedSource})as any);
  if(selectedRow&&!mayShow(selectedRow))return null;
  if (object.subtype==='market_workspace_snapshot' && !selectedRow) return null;
  const admitted=Boolean(selectedRow);
  const selectedSourceRecord=selectedRow?mapSource(selectedRow):null;
  const sourceRevision=selectedSourceRecord?.metadata.canonicalRevisionId;
  const publicationId=typeof sourceRevision==='string'?db.prepare(`SELECT o.id FROM intel_news_memory_projections p INDEXED BY sqlite_autoindex_intel_news_memory_projections_2
    CROSS JOIN intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_batch_target ON d.batch_id=p.promotion_batch_id AND d.candidate_type='object'
    CROSS JOIN intel_world_memory_objects o ON o.id=d.canonical_target_id
    WHERE p.revision_id=? AND p.world_memory_source_id=? AND p.status='projected' AND p.review_status='approved'
      AND o.kind='evidence' AND (json_extract(o.metadata_json,'$.canonicalRevisionId')=p.revision_id OR json_extract(o.metadata_json,'$.upstreamId')='canonical-news-article:'||(SELECT article_id FROM intel_news_article_revisions WHERE id=p.revision_id)) LIMIT 1`).get(sourceRevision,selectedSource)as{id:string}|undefined:undefined;
  const selectedPublication=publicationId?store.listWorldMemoryObjects({objectIds:[publicationId.id],limit:1,includeRelations:false,includeTotal:false,policyProfile:'operator-catalog'}).objects[0]||null:null;
  /** A registry record (a country from a published indicator table) shares its source with every row of that table; the
   * table's text is not the record's own text (F-280). Its values are its `describes` links, listed under Connections. */
  const sharedTable=Boolean(admitted&&selectedSourceRecord?.sourceKind==='dataset_import'&&object.kind!=='dataset'&&(object.epistemicClass==='registry_record'||typeof object.metadata.registry==='string'||Boolean(object.metadata.worldBank)));
  const chunks=admitted&&!sharedTable?(db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index LIMIT 11 OFFSET ?').all(selectedSource,query.chunkOffset||0)as any[]):[];
  const relations=store.listWorldMemoryRelations({objectIds:[object.id],offset:query.relationOffset||0,limit:30,includeTotal:false,policyProfile:'operator-catalog'});
  const ids=[...new Set<string>(relations.relations.flatMap((row:WorldMemoryRelation)=>[row.sourceObjectId,row.targetObjectId]))];
  const neighbours:WorldMemoryObject[]=store.listWorldMemoryObjectsByIds(ids);
  // Sub-entities: the record's current parents and first children with scheme, window, source and review state.
  // Always the current links, so the read-time `asOf` is left out: the same record reads identically in the writer and
  // the read worker (worldMemoryRecordWorker). Dated reads use the hierarchy routes, which return their asOf.
  const currentLinks=(direction:'parents'|'children')=>{const {asOf:_readTime,...links}=store.readWorldMemoryHierarchyLinks(object.id,{direction,limit:20});return links;};
  // Organisations connected through their people (pass 2): read here, labelled derived, never stored as a relation.
  const derivedConnections=object.kind==='entity'&&object.subtype!=='person'?store.readWorldMemoryDerivedConnections(object.id):null;
  const hierarchy={parents:currentLinks('parents'),children:currentLinks('children'),derivedConnections};
  let analysis=store.readReaderAnalysis({objectId:object.id});
  const revision=object.metadata.canonicalRevisionId;
  if(!analysis&&typeof revision==='string'&&store.readerAnalysisSources({revisionId:revision})[0]?.articleObjectId===object.id)analysis=store.readReaderAnalysis({revisionId:revision});
  if(selectedPublication&&typeof sourceRevision==='string'&&(analysis?.servedFor?.revisionId||analysis?.revisionId)!==sourceRevision)analysis=store.readReaderAnalysis({revisionId:sourceRevision});
  if(!analysis)analysis=readLegacyReaderAnalysis(store,object,selectedSourceRecord);
  const snapshotNamespace=selectedSourceRecord?.metadata.readerSourceNamespace;
  const snapshot=typeof snapshotNamespace==='string'&&/^large-reader-source-[a-f0-9]{48}$/.test(snapshotNamespace)?store.readLargeMemoryPayload(selectedSource!,snapshotNamespace)as RetainedReaderSource|null:null;
  const readerSource=snapshot?.schema==='gods-eye.reader-source/v1'&&snapshot.revisionId===sourceRevision?snapshot:null;
  const originalId=typeof object.metadata.originalId==='string'?object.metadata.originalId:'';
  const attachedIds=[...new Set([originalId,...(Array.isArray(object.metadata.originalIds)?object.metadata.originalIds:[])].filter((id):id is string=>typeof id==='string'&&Boolean(id)))].slice(0,32);
  const originalsTable=attachedIds.length&&db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_originals'").get();
  // Every attached original, in attachment order; sourceFile stays the first for older readers.
  const sourceFiles=originalsTable?attachedIds.flatMap(id=>{const row=db.prepare('SELECT metadata FROM workspace_originals WHERE id=?').get(id)as{metadata:string}|undefined;return row?[JSON.parse(row.metadata)as import('../../workspace/shared/originals').RetainedOriginal]:[];}):[];
  const sourceFile=sourceFiles[0]||null;
  const privateArchive=isLegacyDossierSource(selectedSourceRecord);
  const payloadRows=admitted&&!privateArchive?(db.prepare('SELECT namespace,sha256,byte_size byteSize,created_at createdAt FROM intel_world_memory_payloads WHERE source_id=? AND namespace NOT GLOB \'legacy-dossier-*\' AND NOT (namespace GLOB \'large-*-p[0-9]*\') ORDER BY created_at DESC,payload_id LIMIT 21 OFFSET ?').all(selectedSource,query.payloadOffset||0)as{namespace:string;sha256:string;byteSize:number;createdAt:string}[]):[];
  const payloads=payloadRows.slice(0,20),sourceDataAvailable=Boolean(query.payloadNamespace&&!isLegacyDossierNamespace(query.payloadNamespace)&&admitted&&!privateArchive&&db.prepare('SELECT 1 FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').get(selectedSource,query.payloadNamespace));
  const sourceData=sourceDataAvailable?store.readLargeMemoryPayload(selectedSource!,query.payloadNamespace!):null;
  // Read the selected revision, including when inspecting an older receipt.
  // A shared person's page cannot inherit a publication's location.
  const retainedPlace=admitted && selectedPublication?.id===object.id && typeof sourceRevision==='string'
    ? store.readCanonicalNewsRevisionPlace(sourceRevision) : null;
  const reportedPlace=isCurrentArticlePlace(retainedPlace)?retainedPlace:undefined;
  const geoSnapshot=admitted?geoSnapshotFor(db,store,object,selectedSourceRecord,selectedSource,mapChunk):null;
  return {reportedPlace,geoSnapshot,sourceDataAvailable,sourceData,payloads,payloadHasMore:payloadRows.length>20,sourceFile,sourceFiles,schema:'gods-eye.memory-record/v1' as const,object,sources,sourceHasMore:rows.length>10,selectedSource:admitted?selectedSource:null,selectedSourceRecord,sharedTable,selectedPublication,chunks:chunks.slice(0,10).map(mapChunk),chunkHasMore:chunks.length>10,relations:relations.relations.map((relation:WorldMemoryRelation)=>({...relation,basis:linkBasis(relation)})),relationHasMore:relations.hasMore,hierarchy,neighbours,graphRevision:relations.graphRevision,analysis:analysis?.result||null,readerSource,readerBody:analysis?{text:analysis.input.content,revisionId:analysis.revisionId,analysisId:analysis.result.memoryRetention?.objectId,depth:analysis.result.analysisDepth||'full'}:null};
 });
}
export type MemoryRecord=NonNullable<ReturnType<typeof readMemoryRecord>>;
/** A map-layer snapshot's records as readable rows (geoLayerSnapshotView). A live layer's source text is rebuilt
 * from its overlapping spans and used only when splitting it again gives back exactly the stored spans; a Neural Map
 * layer reads its saved payload. Bounded to one part (at most 80 spans); anything else shows the spans as before. */
function geoSnapshotFor(db:Database.Database,store:IntelRuntimeStore,object:WorldMemoryObject,source:WorldMemorySource|null,sourceId:string|undefined,mapChunk:(row:any)=>WorldMemoryChunk):GeoSnapshotView|null{
 if(object.subtype!=='geo_layer_snapshot'||!source||!sourceId)return null;
 try{
  if(source.sourceKind==='geo_location'){
   const rows=db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index LIMIT 81').all(sourceId)as any[];
   if(!rows.length||rows.length>80)return null;
   const spans=rows.map(row=>mapChunk(row).text||'');
   const joined=joinWorldMemoryChunks(spans);
   if(joined===null)return null;
   const again=worldMemoryChunkText(joined);
   if(again.length!==spans.length||again.some((span,index)=>span!==spans[index]))return null;
   return liveLayerView(joined,source.metadata);
  }
  const namespace=object.metadata.payloadNamespace;
  return typeof namespace==='string'?mapLayerView(store.readLargeMemoryPayload(sourceId,namespace)):null;
 }catch{return null;}
}
