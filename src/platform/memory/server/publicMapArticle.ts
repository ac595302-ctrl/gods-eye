import type Database from 'better-sqlite3';
import {isDeepStrictEqual} from 'node:util';
import {resolveWorldMemoryPolicyEnvelope,worldMemoryPolicyRevision} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import type {GraphHandoffRequest} from '../../../shared/graphHandoff';
import type {WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';

const legacy={scope:'canonical-news-automatic',sensitivity:'public',retention:'1_year',
  allowedApplications:['global-feed','neural-map','intel-search'],exportPolicy:'allowed',
  modelProcessing:'allowed',piiClassification:'none'} as const;
export function priorPublicNewsPolicy(current:unknown,revision:unknown){
  const p=current as WorldMemoryPolicyEnvelope|undefined;
  if(!p||!Number.isFinite(Date.parse(p.approvedAt)))return false;
  const input={sourceApp:'global-feed',sensitivity:'public' as const,policy:{...legacy,
    allowedApplications:[...legacy.allowedApplications]},createdAt:p.approvedAt};
  return isDeepStrictEqual(resolveWorldMemoryPolicyEnvelope(input),p)&&worldMemoryPolicyRevision(input)===revision;
}
// A narrowly versioned producer registration for local World Map display of a public
// publication already allowed in Neural Map. No mutation, export, model or watch grant.
export function defaultMapArticle(db:Pick<Database.Database,'prepare'>,input:GraphHandoffRequest,sourceId:string,
  meta:Record<string,unknown>,exporting:boolean){
  if(exporting||input.origin!=='world-map'||input.destination!=='neural-map'||input.purpose!=='display'||
    input.relations.length||meta.operatorReviewed!==false||meta.approvalMode!=='automatic_policy'||
    meta.automaticPolicyId!=='canonical-news-auto-project-v1'||typeof meta.canonicalProjectionId!=='string')return false;
  const pin=input.records.find(r=>r.mapPin?.sourceId===sourceId)?.mapPin;
  if(!pin?.article||pin.generation!==0||pin.article.id!==meta.canonicalArticleId||
    pin.article.revision!==meta.canonicalRevisionId)return false;
  // Scope to one reviewed article edition and its immutable creation receipt.
  // Refuse absent audit coverage. Avoid scanning the audit log on an older store.
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_wm_mutation_audit_target'").get())return false;
  const row=db.prepare(`SELECT i.policy_revision AS prior
    FROM intel_news_memory_projections p
    CROSS JOIN intel_world_memory_staging_batches b ON b.id=p.promotion_batch_id
    CROSS JOIN intel_world_memory_ingress_receipts i ON i.id=p.ingress_receipt_id
    CROSS JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id
    CROSS JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id
    CROSS JOIN intel_world_memory_objects o ON o.id=?
    WHERE p.id=? AND p.revision_id=? AND p.world_memory_source_id=? AND p.status='projected'
      AND p.promoted_at IS NOT NULL AND p.projection_policy='candidate_only' AND coalesce(p.review_status,'')!='rejected'
      AND s.source_kind='feed_item' AND s.source_app='global-feed' AND s.sensitivity='public'
      AND s.project_id IS NULL AND s.dataset_id IS NULL AND s.created_at=s.updated_at
      AND s.deleted_at IS NULL AND s.quarantine_status='clear' AND s.origin_class='raw_observation'
      AND b.producer_id='canonical-news-auto-promote' AND b.status='completed'
      AND o.sensitivity IN ('public','internal') AND o.project_id IS NULL AND o.dataset_id IS NULL
      AND o.revision=1 AND o.created_at=o.updated_at AND o.review_status='unreviewed'
      AND o.display_label=s.title AND o.subtype='news_article' AND o.epistemic_class='evidence'
      AND json_extract(o.metadata_json,'$.reviewSource')=b.producer_id
      AND json_extract(o.metadata_json,'$.promotionBatchId')=b.id
      AND json_extract(o.metadata_json,'$.originSourceId')=s.id
      AND json_extract(o.metadata_json,'$.canonicalProjectionId')=p.id
      AND json_extract(o.metadata_json,'$.canonicalRevisionId')=p.revision_id
      AND json_extract(o.metadata_json,'$.canonicalArticleId')=?
      AND NOT EXISTS(SELECT 1 FROM intel_world_memory_annotation_resets r WHERE r.object_id=o.id)
      AND NOT EXISTS(SELECT 1 FROM intel_world_memory_entity_edits e WHERE e.object_id=o.id)
      AND l.generation=0 AND l.state='live' AND l.policy_revision=? AND l.content_revision=?
      AND i.status='completed' AND i.outcome='created' AND i.producer_id='canonical-news-automatic'
      AND i.origin_class='raw_observation' AND i.projection_policy='observations_only'
      AND i.generation=0 AND i.source_id=s.id AND i.content_revision=s.content_hash
      AND i.policy_revision=l.policy_revision AND i.updated_at=l.updated_at
      AND EXISTS(SELECT 1 FROM intel_world_memory_mutation_audit m INDEXED BY idx_wm_mutation_audit_target
        WHERE m.target_id=s.id AND m.target_type='source' AND m.action='ingest' AND m.request_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM intel_world_memory_mutation_audit m INDEXED BY idx_wm_mutation_audit_target
        WHERE m.target_id=s.id AND m.target_type='source' AND (m.action!='ingest' OR m.request_id!=i.id))
      AND i.idempotency_key='canonical-news-automatic:'||p.id||':'||i.content_revision`)
    .get(pin.objectId,meta.canonicalProjectionId,pin.article.revision,sourceId,pin.article.id,pin.policy,pin.version) as {prior:string}|undefined;
  return !!row&&row.prior===pin.policy&&priorPublicNewsPolicy(meta.policyEnvelope,row.prior);
}
