import type {InvestigationEntityEvidence,ResolvedInvestigationEntity} from '../../../../shared/investigationLens';
import {investigationUrlKey} from '../../../../shared/investigationLensMatch';
import {resolveReadWorldMemoryObjectIdentity,type WorldMemoryIdentityReader} from './readObjects';
import {linkedSituationAlertCurrentSql} from '../linkedSituationAlertPolicy';

export const ENTITY_EVIDENCE_ID_LIMIT=8;
export const ENTITY_EVIDENCE_URL_LIMIT=2000;
const SYMBOL=/^[A-Z0-9.\-^=]{1,24}$/;
const parse=(value:unknown,fallback:any)=>{try{return JSON.parse(String(value??''));}catch{return fallback;}};

/** Identity-based investigation scope: the live sources Unified Memory links to
 * each selected record, after merges. Read-only and bounded per record. */
export function readEntityEvidence(reader:WorldMemoryIdentityReader&{getGraphRevision():number},objectIds:readonly string[]):InvestigationEntityEvidence{
 const requested=[...new Set(objectIds.map(id=>String(id||'').trim()).filter(id=>id&&id.length<=180))].slice(0,ENTITY_EVIDENCE_ID_LIMIT);
 // One explicit hop through a recorded relation can attach provenance even
 // when an older projection omitted the object_sources membership. Never walk
 // topic-to-topic neighborhoods or infer corroboration from these links.
 // F-009: News records carry no source membership by design; their articles are
 // attributed through the News promotion receipt (objects) and the relation's metadata
 // origin (topic/publisher links). Both are read here, as in relation provenance.
 const membership=`SELECT source_id FROM intel_world_memory_object_sources WHERE object_id=@id
  UNION SELECT projection.world_memory_source_id FROM intel_world_memory_promotion_decisions decision INDEXED BY idx_memory_promotion_target
   CROSS JOIN intel_news_memory_projections projection INDEXED BY idx_news_projection_promotion_batch ON projection.promotion_batch_id=decision.batch_id
   WHERE decision.candidate_type='object' AND decision.canonical_target_id=@id AND projection.status='projected' AND projection.promoted_at IS NOT NULL
  UNION SELECT origin_source_id FROM intel_world_memory_relations WHERE (source_object_id=@id OR target_object_id=@id) AND +deleted_at IS NULL AND status!='rejected' AND origin_source_id IS NOT NULL
  UNION SELECT json_extract(metadata_json,'$.originSourceId') FROM intel_world_memory_relations WHERE (source_object_id=@id OR target_object_id=@id) AND +deleted_at IS NULL AND status!='rejected' AND json_type(metadata_json,'$.originSourceId')='text'
  UNION SELECT os.source_id FROM intel_world_memory_relations r JOIN intel_world_memory_objects o ON o.id=CASE WHEN r.source_object_id=@id THEN r.target_object_id ELSE r.source_object_id END JOIN intel_world_memory_object_sources os ON os.object_id=o.id
   WHERE (r.source_object_id=@id OR r.target_object_id=@id) AND +r.deleted_at IS NULL AND r.status!='rejected' AND o.deleted_at IS NULL AND o.kind IN ('evidence','document')`;
 // F-027: only sources another surface may reuse scope an investigation: live, clear of
 // quarantine, not restricted, and within their retention (relative window or absolute expiry).
 const reusable=`s.deleted_at IS NULL AND COALESCE(s.quarantine_status,'clear')='clear' AND s.sensitivity<>'restricted'
  AND (NOT json_valid(s.metadata_json) OR (
   (json_extract(s.metadata_json,'$.policyEnvelope.expiresAt') IS NULL OR julianday(json_extract(s.metadata_json,'$.policyEnvelope.expiresAt'))>julianday('now'))
   AND CASE json_extract(s.metadata_json,'$.policyEnvelope.retention') WHEN '30_days' THEN julianday(s.created_at)>=julianday('now','-30 days')
    WHEN '1_year' THEN julianday(s.created_at)>=julianday('now','-365 days') ELSE 1 END))`;
 const sources=reader.db.prepare(`SELECT s.metadata_json FROM intel_world_memory_sources s WHERE s.id IN (${membership}) AND ${reusable} ORDER BY s.updated_at DESC,s.id LIMIT @limit`);
 const count=reader.db.prepare(`SELECT COUNT(*) AS total FROM intel_world_memory_sources s WHERE s.id IN (${membership}) AND ${reusable}`);
 const entities=requested.map((requestedId):ResolvedInvestigationEntity=>{
  let resolved;try{resolved=resolveReadWorldMemoryObjectIdentity(reader,{objectId:requestedId});}catch{resolved=null;}
  const row=resolved?.row;
  if(!row)return {requestedId,objectId:requestedId,state:'missing',label:'',kind:'',aliases:[],urls:[],sourceCount:0,truncated:false};
  if(!reader.db.prepare(`SELECT 1 FROM intel_world_memory_objects o WHERE o.id=? AND ${linkedSituationAlertCurrentSql('o','object')}`).get(row.id))
   return {requestedId,objectId:String(row.id),state:'withheld',label:'',kind:'',aliases:[],urls:[],sourceCount:0,truncated:false};
  const objectId=String(row.id),deleted=Boolean(row.deleted_at);
  const withheld=!deleted&&(row.review_status==='rejected'||String(row.quarantine_status||'clear')!=='clear');
  const identifiers=parse(row.identifiers_json,{}),aliases=parse(row.aliases_json,[]);
  const ticker=[identifiers?.ticker,identifiers?.symbol].map(v=>String(v||'').trim().toUpperCase()).find(v=>SYMBOL.test(v));
  const base={requestedId,objectId,state:deleted?'deleted' as const:withheld?'withheld' as const:resolved!.redirected?'merged' as const:'active' as const,label:String(row.display_label||'').slice(0,500),kind:String(row.kind||'').slice(0,40),
   aliases:(Array.isArray(aliases)?aliases:[]).map(v=>String(v||'').trim().slice(0,200)).filter(Boolean).slice(0,16),...(ticker?{symbol:ticker}:{})};
  if(deleted||withheld)return {...base,urls:[],sourceCount:0,truncated:false};
  const urls=new Set<string>();let truncated=false;
  for(const item of sources.all({id:objectId,limit:ENTITY_EVIDENCE_URL_LIMIT*2}) as {metadata_json:string}[]){
   const metadata=parse(item.metadata_json,{});
   for(const raw of [metadata.normalizedUrl,metadata.url,metadata.sourceUrl,metadata.link,metadata.article?.link,metadata.article?.url]){
    const key=investigationUrlKey(raw);if(!key||!/^https?:/.test(key))continue;
    if(urls.size>=ENTITY_EVIDENCE_URL_LIMIT){truncated=true;break;}urls.add(key);
   }
  }
  const sourceCount=Number((count.get({id:objectId}) as {total?:number}|undefined)?.total||0);
  return {...base,urls:[...urls],sourceCount,truncated:truncated||sourceCount>ENTITY_EVIDENCE_URL_LIMIT*2};
 });
 return {graphRevision:reader.getGraphRevision(),entities};
}
