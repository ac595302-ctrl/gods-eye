import {nodeConstructSearchText} from '../../../../shared/nodeConstruct';
import type Database from 'better-sqlite3';
import {chunkText,sha256,leadText,leadContentHash} from './embeddingSpace';
import type {MemoryRecord} from '../recordDetail';
import {objectSourceIdsSql} from '../memoryProvenanceSql';
import {unavailableModelSource} from '../worldMemoryReadPolicySql';

export interface RecordLead{id:string;label:string;description:string}
export interface EligibleRecordLead extends RecordLead{sourceId:string;contentSha256:string}
export interface ChangeCursor{sources:string;objects:string;sourceRow?:number;objectLabel?:string;objectId?:string}
export interface SourceTextPage{chunks:Array<{chunkId:string;chunkIndex:number;text:string;title?:string;locator?:Record<string,unknown>}>;next:number;hasMore:boolean}
type CanonicalTextRecord={chunks:Array<{id:string;chunkIndex:number;text?:string;title?:string|null}>;chunkHasMore:boolean}&Partial<Pick<MemoryRecord,'analysis'|'readerBody'|'readerSource'|'selectedSource'|'selectedSourceRecord'>>;

function readerTextSpans(page:CanonicalTextRecord|null,sourceId:string,objectId:string){
 const snapshot=page?.readerSource,key=page?.selectedSourceRecord?.metadata.readerSourceNamespace;
 const sourceSpans=page?.selectedSource===sourceId&&snapshot&&snapshot.revisionId===page.selectedSourceRecord?.metadata.canonicalRevisionId&&typeof key==='string'?chunkText(snapshot.text).map(span=>({chunkId:sourceId+':'+key+':'+span.index,title:'Retained publisher source',text:span.text,locator:{section:'reader-source',namespace:key,revisionId:snapshot.revisionId,start:span.start,end:span.end,format:'text/plain'}})):[];
 const analysis=page?.analysis,versionId=analysis?.memoryRetention?.analysisVersionId;
 if(page?.selectedSource!==sourceId||analysis?.memoryRetention?.objectId!==objectId||!versionId||!page.readerBody?.revisionId||page.readerBody.revisionId!==page.selectedSourceRecord?.metadata.canonicalRevisionId)return sourceSpans;
 return [...sourceSpans,...[
  {section:'reader-input',title:'Publisher text used by Reader',text:page.readerBody.text,format:'text/plain'},
  {section:'reader-analysis',title:'Retained Reader analysis',text:JSON.stringify(analysis,null,2),format:'application/json'},
 ].flatMap(({section,title,text,format})=>chunkText(text).map(span=>({
  chunkId:sourceId+':'+section+':'+versionId+':'+span.index,title,text:span.text,
  locator:{section,analysisVersionId:versionId,revisionId:page.readerBody!.revisionId,start:span.start,end:span.end,format},
 })))];
}

/** What the indexer may read from canonical Memory. Production binds this to the
 * workspace database, IntelRuntimeStore.readMemoryRecord and OriginalStore; tests bind fakes. */
export interface CanonicalMemoryPort{
 /** Bounded, stable-ID pages of current source heads, never another source store. */
 eligibleSources(limit:number,after?:string,scope?:'all'|'news'):Array<{sourceId:string;title:string;objectIds:string[];originalId?:string;originalIds?:string[];revision:string}>;
 /** Decrypted chunk text for one source, read through its canonical record, from
  * passage `from` for at most `max` passages. `next` resumes a later bounded run. */
 sourceText(sourceId:string,objectId:string,range?:{from:number;max:number}):SourceTextPage;
 original(originalId:string):{name:string;mimeType:string;bytes:Uint8Array}|null;
 /** Current eligibility, re-checked at query time so withdrawal wins immediately. */
 /** Plaintext title and summary of canonical records, for lead vectors (no decryption). */
 recordLeads?(objectIds:string[]):RecordLead[];
 /** All canonical records, including datasets whose body binding list is intentionally bounded. */
 leadPage?(after:string,limit:number):{records:EligibleRecordLead[];cursor:string;checked:number;end:boolean};
 /** An exact lead read and its current permitted source; used for edits, search and similar records. */
 eligibleRecordLead?(objectId:string,sourceId?:string):EligibleRecordLead|null;
 /** Sources changed since the saved points (their own row, or a record bound to them), oldest change first, and where
  * the next read continues. Lets a pass read only what changed instead of rechecking every source. */
 changedSources?(since:ChangeCursor,limit:number):{sourceIds:string[];objectIds?:string[];next:ChangeCursor;more:boolean};
 /** The eligible sources among these IDs, in the shape eligibleSources returns. */
 eligibleSourcesByIds?(sourceIds:string[]):ReturnType<CanonicalMemoryPort['eligibleSources']>;
 /** Live sources in the order of their IDs, with their last change: one row each, none of their records. */
 sourcesAfter?(after:string,limit:number):Array<{id:string;updatedAt:string}>;
 /** Counts and latest update times of sources and records (covering indexes, about 30 ms). */
 changeMarker?():string;
 /** Records whose title, summary or aliases contain this exact phrase (FTS5; 0 when the index is absent). */
 phraseRecordCount?(phrase:string):number;
 activeSourceIds(sourceIds:string[]):Set<string>;
 sourceVersions(sourceIds:string[]):Map<string,string>;
}

// Initial local-operator lane. Sensitive/restricted connector material requires
// its explicit feature grants; it is not admitted through a generic text index.
// `+s.deleted_at` (unary plus) keeps every source query on the primary key. Without it SQLite read all live
// sources (114 MB of policy metadata on the operator store) through the deleted_at index for each batch of 100;
// a full scan took 22 s with a 9.5 s worst batch and blocked the backend (nov21s). Now 0.36 s, same output.
const ELIGIBLE=`+s.deleted_at IS NULL AND COALESCE(s.quarantine_status,'clear')='clear' AND s.sensitivity IN ('public','internal')
 AND (json_extract(s.metadata_json,'$.policyEnvelope.expiresAt') IS NULL OR julianday(json_extract(s.metadata_json,'$.policyEnvelope.expiresAt'))>julianday('now'))
 AND COALESCE(json_extract(s.metadata_json,'$.policyEnvelope.modelProcessing'),'allowed')<>'prohibited'
 AND (COALESCE(json_extract(s.metadata_json,'$.policyEnvelope.retention'),'indefinite') NOT IN ('session','30_days','1_year')
 OR (json_extract(s.metadata_json,'$.policyEnvelope.retention')='30_days' AND julianday(s.created_at)>julianday('now','-30 days'))
 OR (json_extract(s.metadata_json,'$.policyEnvelope.retention')='1_year' AND julianday(s.created_at)>julianday('now','-1 year')))`;
const REVISION="s.content_hash || ':' || s.updated_at || CASE WHEN json_extract(s.metadata_json,'$.readerSourceNamespace') IS NOT NULL THEN ':'||json_extract(s.metadata_json,'$.readerSourceNamespace') ELSE '' END";

export function createCanonicalMemoryPort(deps:{
 db:Database.Database;
 readPayload?:(sourceId:string,namespace:string)=>unknown;
 readRecord:(query:{id:string;sourceId:string;chunkOffset:number})=>CanonicalTextRecord|null;
 readOriginal:(id:string)=>{original:{name:string;mimeType:string;trashedAt?:string};bytes:Uint8Array};
}):CanonicalMemoryPort{
 const {db}=deps;
 const originalKey="COALESCE(json_extract(s.metadata_json,'$.originalId'),CASE WHEN s.id LIKE 'wm_original:%' THEN substr(s.id,13) END)";
 const originalsExist=Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_originals'").get());
 const originalEligibility=originalsExist?` AND (${originalKey} IS NULL OR EXISTS(SELECT 1 FROM workspace_originals original WHERE original.id=${originalKey} AND json_extract(original.metadata,'$.trashedAt') IS NULL AND json_extract(original.metadata,'$.mapParent') IS NULL AND COALESCE(json_extract(original.metadata,'$.role'),'') <> 'map-picture'))`:` AND ${originalKey} IS NULL`;
 const eligible=ELIGIBLE+originalEligibility;
 // Lead text belongs to the record, independently of the bounded source-passage recipe. Its source must
 // still be attached and eligible, and a record combining private or blocked sources must stay out of inference.
 // Membership is bounded before checking the source policy (high-fanout records fail closed).
 const leadRecord=db.prepare("SELECT id,display_label label,description FROM intel_world_memory_objects WHERE id=? AND +deleted_at IS NULL AND review_status<>'rejected' AND COALESCE(quarantine_status,'clear')='clear' AND sensitivity IN ('public','internal') AND canonical_key NOT GLOB 'operator-entity:*'");
 const leadMemberships=db.prepare(`SELECT source_id FROM (${objectSourceIdsSql('?',true)}) WHERE source_id IS NOT NULL LIMIT 401`);
 const leadSource=db.prepare(`SELECT s.id FROM intel_world_memory_sources s WHERE s.id IN (SELECT value FROM json_each(?))
  AND ${eligible} AND NOT ${unavailableModelSource('s','local')}`);
 const eligibleRecordLead=(objectId:string,sourceId?:string):EligibleRecordLead|null=>{
  const record=leadRecord.get(objectId) as RecordLead|undefined;
  if(!record||!(record.label||leadText(record.description)))return null;
  const membership=leadMemberships.all(objectId,objectId) as {source_id:string}[];
  if(!membership.length||membership.length>400)return null;
  const ids=[...new Set(membership.map(row=>row.source_id))].sort();
  const allowed=new Set((leadSource.all(JSON.stringify(ids)) as {id:string}[]).map(row=>row.id));
  if(allowed.size!==ids.length)return null;
  const owner=sourceId??ids[0];
  if(!allowed.has(owner))return null;
  return {...record,sourceId:owner,contentSha256:leadContentHash(record.label,record.description)};
 };
 const leadPageRows=db.prepare("SELECT id FROM intel_world_memory_objects INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 WHERE id>? ORDER BY id LIMIT ?");

 // `+deleted_at` (unary plus) keeps SQLite on the primary-key lookup. Without it the planner walked every live
 // record through the deleted_at index for each source (about 0.9 s per 100 sources on the operator store), and
 // the background lead scan of 2,000 sources held the backend for 11-17 s at a time (seen 21 Nov on nov21p).
 const bindings=db.prepare(`WITH ids AS (
  SELECT object_id id FROM intel_world_memory_object_sources WHERE source_id=@sourceId
  UNION SELECT d.canonical_target_id FROM intel_world_memory_promotion_decisions d
    JOIN intel_news_memory_projections p ON p.promotion_batch_id=d.batch_id
    WHERE d.candidate_type='object' AND p.world_memory_source_id=@sourceId AND p.status='projected' AND p.review_status='approved'
 ) SELECT o.id,json_extract(o.metadata_json,'$.readerEnrichment') enrichment FROM ids JOIN intel_world_memory_objects o ON o.id=ids.id WHERE +o.deleted_at IS NULL
  AND o.review_status<>'rejected' AND COALESCE(o.quarantine_status,'clear')='clear'
  ORDER BY CASE o.kind WHEN 'evidence' THEN 0 WHEN 'source' THEN 1 ELSE 2 END,o.id LIMIT 100`);
 // A dataset revision is one source bound to every record it describes (GeoNames: 87,234 places). Sorting all of them
 // to keep 100 read each record row from disk: one scan slice holding the dataset sources took 13.6 s on a copy of the
 // operator store, and the backend showed 7 s loop stalls every few minutes (nov27k, 28 Nov 2026). Such a source is
 // read through the bindings index: its first 400 bindings in stored order, joined, 100 kept. News and saved-work
 // sources (a handful of records each) keep the evidence-first order.
 const LARGE_SOURCE=2000;
 const bindingCount=db.prepare(`SELECT count(*) n FROM (SELECT 1 FROM intel_world_memory_object_sources WHERE source_id=? LIMIT ${LARGE_SOURCE+1})`);
 const largeBindings=db.prepare(`SELECT o.id,json_extract(o.metadata_json,'$.readerEnrichment') enrichment
  FROM (SELECT object_id FROM intel_world_memory_object_sources WHERE source_id=? LIMIT 400) b JOIN intel_world_memory_objects o ON o.id=b.object_id
  WHERE +o.deleted_at IS NULL AND o.review_status<>'rejected' AND COALESCE(o.quarantine_status,'clear')='clear' ORDER BY o.id LIMIT 100`);
 const boundObjects=(sourceId:string)=>((bindingCount.get(sourceId) as {n:number}).n>LARGE_SOURCE?largeBindings.all(sourceId):bindings.all({sourceId}))as Array<{id:string;enrichment:string|null}>;
 const chunkCount=db.prepare('SELECT count(*) n FROM intel_world_memory_chunks WHERE source_id=?');
 const version=(revision:string,objects:ReturnType<typeof boundObjects>,canonicalRevisionId?:string|null)=>{
  const enrichments=objects.filter(row=>row.enrichment).map(row=>[row.id,row.enrichment]);
  const base=revision+'|'+JSON.stringify(objects.map(row=>row.id));
  // Canonical News gains a new text recipe once, including older Reader output.
  // Other sources keep their existing revision unless they gain an enrichment.
  return sha256(base+(canonicalRevisionId||enrichments.length?'|reader-enrichment/v1|'+JSON.stringify(enrichments):''));
 };
 return {
  eligibleSources(limit,after='',scope='all'){
   // A targeted rebuild must not queue unrelated large originals before News.
   // Keep history in Memory; only current publication heads enter this run.
   const news=scope==='news'?` AND EXISTS(SELECT 1 FROM intel_news_articles a
    WHERE a.id=json_extract(s.metadata_json,'$.canonicalArticleId')
     AND a.current_revision_id=json_extract(s.metadata_json,'$.canonicalRevisionId'))`:'';
   const rows=db.prepare(`SELECT s.id,s.title,${REVISION} revision,json_extract(s.metadata_json,'$.originalId') originalId,json_extract(s.metadata_json,'$.originalIds') originalIds,json_extract(s.metadata_json,'$.canonicalRevisionId') canonicalRevisionId
    FROM intel_world_memory_sources s WHERE s.id>? AND ${eligible}${news} ORDER BY s.id LIMIT ?`).all(after,Math.max(1,Math.min(200,limit))) as {id:string;title:string;revision:string;originalId:string|null;originalIds:string|null;canonicalRevisionId:string|null}[];
   return rows.map(row=>{
    const objects=boundObjects(row.id),ids=objects.map(row=>row.id);
    return {
    sourceId:row.id,title:row.title,revision:version(row.revision,objects,row.canonicalRevisionId),objectIds:ids,
    ...(row.originalId?{originalId:row.originalId}:row.id.startsWith('wm_original:')?{originalId:row.id.slice('wm_original:'.length)}:{}),
    ...(()=>{try{const ids=JSON.parse(row.originalIds||'null');return Array.isArray(ids)&&ids.length>1&&ids.every(id=>typeof id==='string')?{originalIds:ids as string[]}:{};}catch{return {};}})(),
   };});
  },
  sourceText(sourceId,objectId,range={from:0,max:64}){
   if(sourceId.startsWith('wm_app_data_node-scenes_')&&deps.readPayload&&deps.readRecord({id:objectId,sourceId,chunkOffset:0})?.selectedSource===sourceId){
    const row=db.prepare('SELECT content_hash hash FROM intel_world_memory_sources WHERE id=?').get(sourceId)as{hash:string}|undefined;
    if(row){
     let payload=deps.readPayload(sourceId,'saved-file-'+row.hash)as any;
     const large=payload?.content?.data?.largePayload;
     if(large&&/^large-[a-f0-9]{32}$/.test(large.namespace))payload=deps.readPayload(sourceId,large.namespace);
     const text=nodeConstructSearchText(payload);
     if(text!==null){const spans=chunkText(text),from=Math.max(0,range.from),end=from+range.max;return {chunks:spans.slice(from,end).map(span=>({chunkId:sourceId+':construct-text-v1:'+span.index,chunkIndex:span.index,title:'Saved construct',text:span.text,locator:{section:'construct-description',projection:'node-construct-search/v1'}})),next:Math.min(end,spans.length),hasMore:end<spans.length};}
    }
   }
   const chunks:SourceTextPage['chunks']=[];
   const rawCount=Number((chunkCount.get(sourceId)as{n:number}).n);
   let offset=Math.max(0,range.from),hasMore=false;
   let page:ReturnType<typeof deps.readRecord>=null;
   while(chunks.length<range.max&&offset<rawCount){
    page=deps.readRecord({id:objectId,sourceId,chunkOffset:offset});
    if(!page||!page.chunks.length){hasMore=false;break;}
    let taken=0;
    for(const chunk of page.chunks){
     if(chunks.length>=range.max)break;
     taken++;
     if(chunk.text)chunks.push({chunkId:chunk.id,chunkIndex:chunk.chunkIndex,text:chunk.text,title:chunk.title||undefined});
    }
    offset+=taken;
    hasMore=taken<page.chunks.length||page.chunkHasMore;
    if(!hasMore)break;
   }
   if(offset>=rawCount){
    page??=deps.readRecord({id:objectId,sourceId,chunkOffset:rawCount});
    const spans=readerTextSpans(page,sourceId,objectId),from=Math.max(0,offset-rawCount),selected=spans.slice(from,from+range.max-chunks.length);
    for(const [index,span]of selected.entries())chunks.push({...span,chunkIndex:rawCount+from+index});
    offset=rawCount+from+selected.length;hasMore=from+selected.length<spans.length;
   }
   return {chunks,next:offset,hasMore};
  },
  original(originalId){
   try{const {original,bytes}=deps.readOriginal(originalId);return original.trashedAt?null:{name:original.name,mimeType:original.mimeType,bytes};}
   catch{return null;}
  },
  phraseRecordCount(phrase){
   try{return Number((db.prepare('SELECT count(*) n FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ?').get('"'+String(phrase).replace(/"/g,'').slice(0,120)+'"') as {n:number}).n)||0;}catch{return 0;}
  },
  // What changed, read from indexes (24 Nov 2026): the newest row, the newest live update and the newest withdrawal of
  // sources and records. Counting both tables and taking an unindexed max held the server about 1.1 s per tick on a
  // cold copy of the operator store.
  changeMarker(){
   const value=(sql:string)=>String((db.prepare(sql).get() as {v?:string|number|null}|undefined)?.v??'');
   return [
    value('SELECT MAX(rowid) v FROM intel_world_memory_sources'),
    value('SELECT updated_at v FROM intel_world_memory_sources WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1'),
    value('SELECT MAX(deleted_at) v FROM intel_world_memory_sources'),
    value('SELECT MAX(rowid) v FROM intel_world_memory_objects'),
    value('SELECT updated_at v FROM intel_world_memory_objects WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1'),
    value('SELECT MAX(deleted_at) v FROM intel_world_memory_objects'),
   ].join('|');
  },
  changedSources(since,limit){
   const cap=Math.max(1,Math.min(200,limit));
   type SourceChange={id:string;updated_at:string;rowid:number};
   type ObjectChange={id:string;updated_at:string;label:string};
   // Keysets follow the existing covering index orders. Within a timestamp, resume by rowid (sources)
   // or label and ID (records), so a bulk import with a single timestamp cannot lose later rows.
   const sourceBase='SELECT id,updated_at,rowid FROM intel_world_memory_sources INDEXED BY idx_intel_world_memory_sources_deleted WHERE deleted_at IS NULL AND ';
   const sourceOrder=' ORDER BY updated_at ASC,rowid DESC LIMIT ?';
   const sources:SourceChange[]=since.sourceRow===undefined?[]:db.prepare(sourceBase+'updated_at=? AND rowid<?'+sourceOrder).all(since.sources,since.sourceRow,cap) as SourceChange[];
   if(sources.length<cap)sources.push(...db.prepare(sourceBase+'updated_at'+(since.sourceRow===undefined?'>=':'>')+'?'+sourceOrder).all(since.sources,cap-sources.length) as SourceChange[]);
   const objectBase='SELECT id,updated_at,display_label label FROM intel_world_memory_objects INDEXED BY idx_world_memory_objects_live_updated WHERE deleted_at IS NULL AND ';
   const objectOrder=' ORDER BY updated_at ASC,display_label COLLATE NOCASE DESC,id ASC LIMIT ?';
   const objects:ObjectChange[]=[];
   if(since.objectLabel!==undefined&&since.objectId!==undefined){
    objects.push(...db.prepare(objectBase+'updated_at=? AND display_label COLLATE NOCASE=? AND id>?'+objectOrder).all(since.objects,since.objectLabel,since.objectId,cap) as ObjectChange[]);
    if(objects.length<cap)objects.push(...db.prepare(objectBase+'updated_at=? AND display_label COLLATE NOCASE<?'+objectOrder).all(since.objects,since.objectLabel,cap-objects.length) as ObjectChange[]);
   }
   if(objects.length<cap)objects.push(...db.prepare(objectBase+'updated_at'+(since.objectId===undefined?'>=':'>')+'?'+objectOrder).all(since.objects,cap-objects.length) as ObjectChange[]);
   const ids=new Set(sources.map(row=>row.id)),bound=db.prepare('SELECT source_id FROM intel_world_memory_object_sources WHERE object_id=? LIMIT 4');
   for(const object of objects)for(const row of bound.all(object.id) as Array<{source_id:string}>)ids.add(row.source_id);
   const lastSource=sources.at(-1),lastObject=objects.at(-1);
   // Return every discovered ID. The indexer owns bounded 25-source slices and only advances this cursor
   // when the page has completed; there is no truncation after consuming the page.
   const next:ChangeCursor={...since,...(lastSource?{sources:lastSource.updated_at,sourceRow:lastSource.rowid}:{}),...(lastObject?{objects:lastObject.updated_at,objectLabel:lastObject.label,objectId:lastObject.id}:{})};
   return {sourceIds:[...ids],objectIds:objects.map(row=>row.id),next,more:sources.length===cap||objects.length===cap};
  },
  sourcesAfter(after,limit){
   return db.prepare('SELECT id,updated_at updatedAt FROM intel_world_memory_sources WHERE id>? AND +deleted_at IS NULL ORDER BY id LIMIT ?').all(after,Math.max(1,Math.min(500,limit))) as Array<{id:string;updatedAt:string}>;
  },
  eligibleSourcesByIds(sourceIds){
   if(!sourceIds.length)return [];
   const ids=sourceIds.slice(0,500);
   const rows=db.prepare(`SELECT s.id,s.title,${REVISION} revision,json_extract(s.metadata_json,'$.originalId') originalId,json_extract(s.metadata_json,'$.originalIds') originalIds,json_extract(s.metadata_json,'$.canonicalRevisionId') canonicalRevisionId
    FROM intel_world_memory_sources s WHERE s.id IN (${ids.map(()=>'?').join(',')}) AND ${eligible} ORDER BY s.id`).all(...ids) as Array<{id:string;title:string;revision:string;originalId:string|null;originalIds:string|null;canonicalRevisionId:string|null}>;
   return rows.map(row=>{const objects=boundObjects(row.id);return {sourceId:row.id,title:row.title,revision:version(row.revision,objects,row.canonicalRevisionId),objectIds:objects.map(object=>object.id),
    ...(row.originalId?{originalId:row.originalId}:row.id.startsWith('wm_original:')?{originalId:row.id.slice('wm_original:'.length)}:{}),
    ...(()=>{try{const list=JSON.parse(row.originalIds||'null');return Array.isArray(list)&&list.length>1&&list.every(id=>typeof id==='string')?{originalIds:list as string[]}:{};}catch{return {};}})()};});
  },
  recordLeads(objectIds){
   const ids=[...new Set(objectIds)],rows:RecordLead[]=[];
   for(let start=0;start<ids.length;start+=400){
    const batch=ids.slice(start,start+400);
    rows.push(...db.prepare(`SELECT id,display_label label,description FROM intel_world_memory_objects WHERE +deleted_at IS NULL AND id IN (${batch.map(()=>'?').join(',')})`).all(...batch) as RecordLead[]);
   }
   return rows;
  },
  leadPage(after,limit){
   const cap=Math.max(1,Math.min(100,limit));
   const ids=leadPageRows.all(after,cap) as {id:string}[];
   return {records:ids.flatMap(({id})=>{const lead=eligibleRecordLead(id);return lead?[lead]:[];}),cursor:ids.at(-1)?.id??after,checked:ids.length,end:ids.length<cap};
  },
  eligibleRecordLead,
  activeSourceIds(sourceIds){
   if(!sourceIds.length)return new Set();
   const rows=db.prepare(`SELECT s.id FROM intel_world_memory_sources s WHERE s.id IN (${sourceIds.map(()=>'?').join(',')}) AND ${eligible}`).all(...sourceIds) as {id:string}[];
   return new Set(rows.map(row=>row.id));
  },
  sourceVersions(sourceIds){
   if(!sourceIds.length)return new Map();
   const rows=db.prepare(`SELECT s.id,${REVISION} revision,json_extract(s.metadata_json,'$.canonicalRevisionId') canonicalRevisionId FROM intel_world_memory_sources s WHERE s.id IN (${sourceIds.map(()=>'?').join(',')}) AND ${eligible}`).all(...sourceIds)as{id:string;revision:string;canonicalRevisionId:string|null}[];
   return new Map(rows.map(row=>[row.id,version(row.revision,boundObjects(row.id),row.canonicalRevisionId)]));
  },
 };
}
