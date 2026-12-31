import {memoryProvenanceSql} from '../../../platform/memory/server/memoryProvenanceSql';
import type { Database } from 'better-sqlite3';
import { normalizedViewTopics } from '../../../shared/worldView';
import { sourceMetadataAnchor } from '../../../shared/worldMetadataAnchor';
export { sourceMetadataAnchor, type SourceAnchor } from '../../../shared/worldMetadataAnchor';
import { createHash } from 'node:crypto';
import { appendWorldMemoryObjectReadPolicy, appendWorldMemoryRelationReadPolicy } from '../../../platform/memory/server/worldMemoryReadPolicySql';
import { resolveWorldMemoryReadPolicy } from '../../unified-memory/runtime/worldMemoryReadPolicy';
import { articleTopicKnowledgeSlugs } from '../../global-feed/runtime/canonical-news/canonicalArticleTopics';

const json = (raw: unknown, fallback: any) => { try { return typeof raw==='string' ? JSON.parse(raw) : fallback; } catch { return fallback; } };
const topicKeys=(metadata:any,tags:unknown)=>normalizedViewTopics([...(Array.isArray(tags)?tags:[]),...articleTopicKnowledgeSlugs(metadata?.articleTopics)]);
/** Local operator read model. Restricted/authenticated connector content uses its own explicit grant API. */
const eligible = (alias='s') => `${alias}.deleted_at IS NULL AND COALESCE(${alias}.quarantine_status,'clear')='clear'
  AND ${alias}.sensitivity IN ('public','internal') AND ${alias}.source_app<>'connector-evidence'
  AND CASE WHEN json_valid(${alias}.metadata_json) THEN
    json_type(${alias}.metadata_json)='object'
    AND (json_type(${alias}.metadata_json,'$.policyEnvelope') IS NULL OR json_type(${alias}.metadata_json,'$.policyEnvelope')='object')
    AND (json_type(${alias}.metadata_json,'$.policyEnvelope.exportPolicy') IS NULL OR json_extract(${alias}.metadata_json,'$.policyEnvelope.exportPolicy') IN ('allowed','restricted'))
    AND CASE COALESCE(json_extract(${alias}.metadata_json,'$.policyEnvelope.retention'),'legacy')
      WHEN '30_days' THEN julianday(${alias}.created_at)>=julianday('now','-30 days')
      WHEN '1_year' THEN julianday(${alias}.created_at)>=julianday('now','-365 days')
      WHEN 'indefinite' THEN 1 WHEN 'legacy' THEN json_type(${alias}.metadata_json,'$.policyEnvelope.retention') IS NULL ELSE 0 END
    ELSE 0 END`;
export type WorldViewSourceQuery={provenance?:import("../../../shared/memoryProvenance").MemoryProvenanceFilter;q?:string;after?:string;limit?:number;sourceId?:string};
/** Records newest first. The list used to sort and read all 101,496 sources for one page (44-59 s on a copy of the
 * operator store, 29 Nov 2026): the planner took the deleted-state index for the filter and sorted by ID afterwards. The
 * same index gives the newest first, so a page now reads about a hundred rows (33 ms). `after` is the last record of the
 * page before. */
const COLUMNS='s.id,s.title,s.source_app,s.source_kind,s.content_hash,s.updated_at,s.tags_json,s.metadata_json';
const SEARCH_OBJECTS=400,SEARCH_SOURCES=4000,SEARCH_NEWEST=1500;
const searchTerms=(q:string)=>(q.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).slice(0,8);

export function queryWorldViewSources(db:Database,input:WorldViewSourceQuery={}) {
  const clauses=[eligible()],params:unknown[]=[];
  if(input.provenance)clauses.push(memoryProvenanceSql(input.provenance,'s',params));
  const q=(input.q||'').trim().slice(0,200),limit=Math.max(1,Math.min(Number(input.limit)||100,200));
  let rows:any[],more=false;
  if(input.sourceId){
    rows=db.prepare(`SELECT ${COLUMNS} FROM intel_world_memory_sources s WHERE s.id=? AND ${clauses.join(' AND ')}`).all(input.sourceId,...params) as any[];
  }else if(q){
    const ids=searchSourceIds(db,q),from=input.after?ids.indexOf(input.after)+1:0;
    const read=db.prepare(`SELECT ${COLUMNS} FROM intel_world_memory_sources s WHERE s.id=? AND ${clauses.join(' AND ')}`);
    rows=[];
    for(let index=from;index<ids.length&&rows.length<=limit;index++){const row=read.get(ids[index],...params);if(row)rows.push(row);}
    more=rows.length>limit;
  }else{
    const cursor=input.after?db.prepare('SELECT updated_at,rowid FROM intel_world_memory_sources WHERE id=?').get(input.after) as {updated_at:string;rowid:number}|undefined:undefined;
    const place=cursor?'AND s.updated_at<=? AND (s.updated_at<? OR s.rowid>?)':'';
    rows=db.prepare(`SELECT ${COLUMNS} FROM intel_world_memory_sources s INDEXED BY idx_intel_world_memory_sources_deleted WHERE s.deleted_at IS NULL ${place} AND ${clauses.join(' AND ')} ORDER BY s.updated_at DESC,s.rowid LIMIT ?`)
      .all(...(cursor?[cursor.updated_at,cursor.updated_at,cursor.rowid]:[]),...params,limit+1) as any[];
    more=rows.length>limit;
  }
  return {schemaVersion:1, lens:'operator-evidence', next:more?rows[limit-1].id:null,
    records:rows.slice(0,limit).map(row=>{
      const metadata=json(row.metadata_json,{}),anchor=sourceMetadataAnchor(metadata);
      const date=typeof metadata.publishedAt==='string'&&Number.isFinite(Date.parse(metadata.publishedAt))?metadata.publishedAt:null;
      return {sourceId:row.id,revision:row.content_hash,label:row.title,sourceApp:row.source_app,sourceKind:row.source_kind,updatedAt:row.updated_at,
        topics:topicKeys(metadata,json(row.tags_json,[])),publisher:typeof metadata.publisher==='string'?metadata.publisher:undefined,anchor,
        time:date,timeBasis:date?'publication':'unknown',canonicalArticleId:typeof metadata.canonicalArticleId==='string'?metadata.canonicalArticleId:null,
        canonicalRevisionId:typeof metadata.canonicalRevisionId==='string'?metadata.canonicalRevisionId:null};
    })};
}
/** Sources a search finds, newest first: those whose records (articles, people, topics) match in the record index, and the
 * newest sources whose own title or tags hold the words (a source may have no record). Reading every source's text took
 * 42 s. Order is by creation, which the index holds; the sources' own rows are read only for the page. */
function searchSourceIds(db:Database,q:string):string[] {
  const terms=searchTerms(q);if(!terms.length)return [];
  const found=new Map<string,string>();
  try{
    const objects=db.prepare('SELECT o.id FROM (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ? ORDER BY rank LIMIT ?) hit CROSS JOIN intel_world_memory_objects o ON o.rowid=hit.rowid WHERE o.deleted_at IS NULL').all(terms.map(term=>`"${term}"*`).join(' '),SEARCH_OBJECTS) as {id:string}[];
    const wanted=JSON.stringify(objects.map(row=>row.id));
    for(const row of db.prepare(`SELECT s.id,s.created_at FROM (SELECT os.source_id AS id FROM json_each(?) wanted CROSS JOIN intel_world_memory_object_sources os ON os.object_id=wanted.value
        UNION SELECT p.world_memory_source_id FROM json_each(?) wanted CROSS JOIN intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_target ON d.canonical_target_id=wanted.value AND d.candidate_type='object'
          CROSS JOIN intel_news_memory_projections p INDEXED BY idx_news_projection_promotion_batch ON p.promotion_batch_id=d.batch_id AND p.status='projected' AND p.promoted_at IS NOT NULL LIMIT ?) hit
      CROSS JOIN intel_world_memory_sources s INDEXED BY idx_memory_source_record_binding ON s.id=hit.id WHERE s.deleted_at IS NULL`).all(wanted,wanted,SEARCH_SOURCES) as {id:string;created_at:string}[])found.set(row.id,row.created_at);
  }catch{/* a store without the record index: the sources' own text below */}
  const like=terms.map(()=>"(title LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\')").join(' AND '),values=terms.flatMap(term=>[`%${term}%`,`%${term}%`]);
  for(const row of db.prepare(`SELECT id,created_at FROM (SELECT id,title,tags_json,created_at FROM intel_world_memory_sources INDEXED BY idx_intel_world_memory_sources_deleted WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?) WHERE ${like}`).all(SEARCH_NEWEST,...values) as {id:string;created_at:string}[])found.set(row.id,row.created_at);
  return [...found].sort((a,b)=>a[1]<b[1]?1:a[1]>b[1]?-1:a[0]<b[0]?-1:1).map(([id])=>id);
}
export function worldViewSourceConnections(db:Database,sourceId:string) {
  if(!queryWorldViewSources(db,{sourceId,limit:1}).records.length)return {objects:[],relations:[]};
  const policy=resolveWorldMemoryReadPolicy('investigative');
  const objectsClauses=['o.deleted_at IS NULL',"o.sensitivity IN ('public','internal')"],objectsParams:unknown[]=[];
  appendWorldMemoryObjectReadPolicy(objectsClauses,objectsParams,'o',policy);
  // The records this source supports: its own membership rows and, for news, the records its projection was promoted to
  // (both by index). Testing every record for the source took 31 s for the records and 95 s with their relations, and gave
  // the same ones.
  const supported=(db.prepare(`SELECT object_id AS id FROM intel_world_memory_object_sources WHERE source_id=?
    UNION SELECT d.canonical_target_id FROM intel_news_memory_projections p INDEXED BY idx_news_projections_source_promotion CROSS JOIN intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_batch_target ON d.batch_id=p.promotion_batch_id AND d.candidate_type='object'
      WHERE p.world_memory_source_id=? AND p.status='projected' AND p.promoted_at IS NOT NULL LIMIT 2000`).all(sourceId,sourceId) as {id:string|null}[]).flatMap(row=>row.id?[row.id]:[]),held=JSON.stringify(supported);
  const objects=db.prepare(`SELECT o.id,o.kind,o.display_label,o.review_status,o.revision FROM json_each(?) wanted CROSS JOIN intel_world_memory_objects o ON o.id=wanted.value WHERE ${objectsClauses.join(' AND ')} ORDER BY o.id LIMIT 201`).all(held,...objectsParams) as any[];
  const relationClauses=['r.deleted_at IS NULL','a.deleted_at IS NULL','b.deleted_at IS NULL',"a.sensitivity IN ('public','internal')","b.sensitivity IN ('public','internal')",`(r.origin_source_id IS NULL OR EXISTS (SELECT 1 FROM intel_world_memory_sources origin WHERE origin.id=r.origin_source_id AND ${eligible('origin')}))`,
    `NOT EXISTS (SELECT 1 FROM intel_world_memory_relation_sources rs LEFT JOIN intel_world_memory_sources provenance ON provenance.id=rs.source_id WHERE rs.relation_id=r.id AND (provenance.id IS NULL OR COALESCE((${eligible('provenance')}),0)=0))`],relationParams:unknown[]=[];
  appendWorldMemoryRelationReadPolicy(relationClauses,relationParams,'r',policy);
  appendWorldMemoryObjectReadPolicy(relationClauses,relationParams,'a',policy);appendWorldMemoryObjectReadPolicy(relationClauses,relationParams,'b',policy);
  // Both endpoints need this same authorized source. A private neighbor cannot leak via an ID or count.
  const relations=db.prepare(`SELECT DISTINCT r.id,r.source_object_id,r.target_object_id,r.relation_type,r.status,r.revision
    FROM json_each(?) wanted CROSS JOIN intel_world_memory_relations r INDEXED BY idx_world_memory_relations_source ON r.source_object_id=wanted.value
    CROSS JOIN intel_world_memory_objects a ON a.id=r.source_object_id CROSS JOIN intel_world_memory_objects b ON b.id=r.target_object_id
    WHERE r.target_object_id IN (SELECT value FROM json_each(?)) AND ${relationClauses.join(' AND ')} ORDER BY r.id LIMIT 201`).all(held,held,...relationParams) as any[];
  return {objects:objects.slice(0,200),relations:relations.slice(0,200),hasMoreObjects:objects.length>200,hasMoreRelations:relations.length>200,lens:'investigative · recorded, not automatically verified'};
}
export function auditWorldViewMemory(db:Database) {
  const groups=new Map<string,{sourceApp:string;sourceKind:string;records:number;located:number;unlocated:number;ambiguous:number;invalid:number;withTopics:number;normalizedTopicRepairs:number;withCanonicalNews:number}>();
  const digest=createHash('sha256');
  // Streaming iteration in the read worker: no full-corpus browser hydration or content decryption.
  for(const row of db.prepare(`SELECT s.id,s.source_app,s.source_kind,s.content_hash,s.tags_json,s.metadata_json FROM intel_world_memory_sources s WHERE ${eligible()} ORDER BY s.id`).iterate() as Iterable<any>) {
    const key=`${row.source_app}:${row.source_kind}`,group=groups.get(key)||{sourceApp:row.source_app,sourceKind:row.source_kind,records:0,located:0,unlocated:0,ambiguous:0,invalid:0,withTopics:0,normalizedTopicRepairs:0,withCanonicalNews:0};
    const metadata=json(row.metadata_json,{}),tags=json(row.tags_json,[]),topics=topicKeys(metadata,tags),anchor=sourceMetadataAnchor(metadata);
    group.records++;group[anchor.state]++;if(topics.length)group.withTopics++;if(JSON.stringify(tags)!==JSON.stringify(topics))group.normalizedTopicRepairs++;if(metadata.canonicalArticleId)group.withCanonicalNews++;
    groups.set(key,group);digest.update(JSON.stringify([row.id,row.content_hash,row.tags_json,row.metadata_json]));
  }
  const count=(sql:string)=>Number((db.prepare(sql).get() as any)?.n||0);
  const news={articles:count('SELECT COUNT(*) n FROM intel_news_articles'),observations:count('SELECT COUNT(*) n FROM intel_news_observations'),revisions:count('SELECT COUNT(*) n FROM intel_news_article_revisions'),
    projected:count("SELECT COUNT(*) n FROM intel_news_memory_projections WHERE status='projected'"),pending:count("SELECT COUNT(*) n FROM intel_news_memory_projections WHERE status='pending'"),failed:count("SELECT COUNT(*) n FROM intel_news_memory_projections WHERE status='failed'"),
    orphanCurrentRevisions:count('SELECT COUNT(*) n FROM intel_news_articles a LEFT JOIN intel_news_article_revisions r ON r.id=a.current_revision_id AND r.article_id=a.id WHERE r.id IS NULL'),
    orphanProjectionSources:count("SELECT COUNT(*) n FROM intel_news_memory_projections p LEFT JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id WHERE p.status='projected' AND (s.id IS NULL OR s.deleted_at IS NOT NULL)")};
  const orphanObjectSources=count('SELECT COUNT(*) n FROM intel_world_memory_object_sources os LEFT JOIN intel_world_memory_objects o ON o.id=os.object_id LEFT JOIN intel_world_memory_sources s ON s.id=os.source_id WHERE o.id IS NULL OR s.id IS NULL');
  return {schemaVersion:1,generatedAt:new Date().toISOString(),snapshot:digest.digest('hex'),groups:[...groups.values()],news,orphanObjectSources,
    notes:['Local authorized evidence metadata only. Restricted/connector records are excluded and separately granted.', 'Located means one agreeing explicit metadata coordinate, not all valid graph-based locations. Unlocated is not a failure.', 'Fetched transient feed counts are not durable observation counts. Original bodies, tags, locations and graph authority are unchanged.', 'Read-time topic normalization and invalid/ambiguous pin suppression repair the derived view for older records, without overwriting canonical evidence.']};
}
