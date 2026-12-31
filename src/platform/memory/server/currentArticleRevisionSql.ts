import type {ResolvedWorldMemoryReadPolicy} from '../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import type {MemoryProvenanceFilter} from '../../../shared/memoryProvenance';
import {appendWorldMemoryObjectReadPolicy} from './worldMemoryReadPolicySql';
import {memoryProvenanceSql} from './memoryProvenanceSql';
/** Supersession uses an eligible publication, never merely a newer receipt.
 * Older revisions stay addressable by exact ID and retained originals. Since
 * F-095 new revisions promote into the article's one record; this hides only
 * legacy per-revision records that a later revision has superseded. */
export function currentArticleRevisionSql(alias: string,options?:{policy:ResolvedWorldMemoryReadPolicy;params:unknown[];provenance?:MemoryProvenanceFilter;sourceIds?:string[]}) {
  const eligible=["newer_object.deleted_at IS NULL","newer_object.kind='evidence'","json_extract(newer_object.metadata_json,'$.upstreamId') IN ('canonical-news-revision:'||newer_revision.id,'canonical-news-article:'||newer_revision.article_id)"];
  if(options){
    appendWorldMemoryObjectReadPolicy(eligible,options.params,'newer_object',options.policy);
    if(options.provenance)eligible.push(memoryProvenanceSql(options.provenance,'newer_source',options.params));
    if(options.sourceIds){eligible.push(options.sourceIds.length?`newer_source.id IN (${options.sourceIds.map(()=>'?').join(',')})`:'0');options.params.push(...options.sourceIds);}
  }else eligible.push("newer_object.review_status!='rejected'","COALESCE(newer_object.quarantine_status,'clear')='clear'");
  // Keep the correlated lookup rooted in this article. SQLite can otherwise
  // put the broad projection-status index before the revision range, scanning
  // every admitted publication for each seed and relationship endpoint. The
  // unique (revision_id, projection_policy) index is present since schema 33.
  return `NOT (
      ${alias}.kind='evidence' AND json_extract(${alias}.metadata_json,'$.upstreamId') LIKE 'canonical-news-revision:%'
      AND EXISTS (SELECT 1 FROM intel_news_article_revisions current_revision INDEXED BY idx_news_revision_display
        CROSS JOIN intel_news_article_revisions newer_revision INDEXED BY idx_news_revisions_article ON newer_revision.article_id=current_revision.article_id AND newer_revision.revision_number>current_revision.revision_number
        CROSS JOIN intel_news_memory_projections newer_projection INDEXED BY sqlite_autoindex_intel_news_memory_projections_2 ON newer_projection.revision_id=newer_revision.id AND newer_projection.status='projected' AND newer_projection.promoted_at IS NOT NULL
        CROSS JOIN intel_world_memory_sources newer_source INDEXED BY idx_world_memory_sources_live_id ON newer_source.id=newer_projection.world_memory_source_id AND newer_source.deleted_at IS NULL
        CROSS JOIN intel_world_memory_promotion_decisions newer_decision INDEXED BY idx_memory_promotion_batch_target ON newer_decision.batch_id=newer_projection.promotion_batch_id AND newer_decision.candidate_type='object'
        CROSS JOIN intel_world_memory_objects newer_object ON newer_object.id=newer_decision.canonical_target_id
        WHERE current_revision.id=json_extract(${alias}.metadata_json,'$.canonicalRevisionId') AND ${eligible.join(' AND ')})
    )`;
}
