import {worldMemoryChunkTextSql} from './worldMemoryChunkText';
import {normalizeCanonicalNewsPublisher} from '../../../features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
import {
  normalizeMemoryProvenance,
  type MemoryProvenanceFilter,
} from "../../../shared/memoryProvenance";
/** Every criterion must match the same live source. Literal user text is escaped. */
export function memoryProvenanceSql(
  value: MemoryProvenanceFilter | undefined,
  alias: string,
  params: unknown[],
) {
  const filter = normalizeMemoryProvenance(value);
  if (!filter) return "1";
  if (filter.apps && !filter.apps.length) return "0";
  const clauses: string[] = [];
  if (filter.app) {
    clauses.push(`${alias}.source_app = ?`);
    params.push(filter.app);
  }
  if (filter.apps?.length) {
    clauses.push(`${alias}.source_app IN (${filter.apps.map(() => '?').join(',')})`);
    params.push(...filter.apps);
  }
  if (filter.connector) {
    clauses.push(
      `${alias}.source_app = 'connector-evidence' AND json_extract(${alias}.metadata_json,'$.connectorEvidence.connectorId') = ?`,
    );
    params.push(filter.connector);
  }
  if (filter.kind) {
    clauses.push(`${alias}.source_kind = ?`);
    params.push(filter.kind);
  }
  if (filter.sourceId) {
    clauses.push(`${alias}.id = ?`);
    params.push(filter.sourceId);
  }
  if (filter.query) {
    clauses.push(
      `(${alias}.title LIKE ? ESCAPE '\\' OR ${alias}.tags_json LIKE ? ESCAPE '\\')`,
    );
    const text = "%" + filter.query.replace(/[\\%_]/g, "\\$&") + "%";
    params.push(text, text);
  }
  if (filter.topic) {
    clauses.push(
      `(EXISTS(SELECT 1 FROM json_each(${alias}.tags_json) topic_tag WHERE lower(CAST(topic_tag.value AS TEXT))=lower(?)) OR lower(json_extract(${alias}.metadata_json,'$.category'))=lower(?))`,
    );
    params.push(filter.topic, filter.topic);
  }
  // Full-source predicates use retained text, never arbitrary object metadata.
  // Canonical news reads the exact revision identified by its source receipt.
  const revision = `${alias}_filter_revision`;
  const revisionId = `json_extract(${alias}.metadata_json,'$.canonicalRevisionId')`;
  const literal = (text: string) => '%' + text.replace(/[\\%_]/g, '\\$&') + '%';
  const textMatch = (term: string) => {
    params.push(literal(term), literal(term), literal(term), literal(term));
    return `(${alias}.title LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM intel_news_article_revisions ${revision} WHERE ${revision}.id=${revisionId} AND (${revision}.summary LIKE ? ESCAPE '\\' OR ${revision}.content LIKE ? ESCAPE '\\')) OR (${revisionId} IS NULL AND EXISTS(SELECT 1 FROM intel_world_memory_chunks filter_chunk WHERE filter_chunk.source_id=${alias}.id AND ${worldMemoryChunkTextSql('filter_chunk')} LIKE ? ESCAPE '\\'))) `;
  };
  for (const term of filter.containsAll || []) clauses.push(textMatch(term));
  for (const term of filter.excludes || []) clauses.push(`NOT ${textMatch(term)}`);
  if (filter.publishers?.length) {
    clauses.push(`lower(trim(coalesce(json_extract(${alias}.metadata_json,'$.publisher'),''))) IN (${filter.publishers.flatMap(() => ['lower(?)','lower(?)']).join(',')})`);
    params.push(...filter.publishers.flatMap(publisher=>[publisher,normalizeCanonicalNewsPublisher(publisher)]));
  }
  if (filter.topics?.length) {
    clauses.push('(' + filter.topics.map(topic => {
      params.push(topic, topic);
      return `(EXISTS(SELECT 1 FROM json_each(${alias}.tags_json) filter_tag WHERE lower(CAST(filter_tag.value AS TEXT))=lower(?)) OR lower(json_extract(${alias}.metadata_json,'$.category'))=lower(?))`;
    }).join(' OR ') + ')');
  }
  for (const [key, operator] of [['publishedFrom', '>='], ['publishedTo', '<=']] as const) {
    if (!filter[key]) continue;
    clauses.push(`date(json_extract(${alias}.metadata_json,'$.publishedAt')) ${operator} date(?)`);
    params.push(filter[key]);
  }
  return clauses.join(" AND ") || "1";
}
export function objectProvenanceSql(
  filter: MemoryProvenanceFilter,
  alias: string,
  params: unknown[],
) {
  const source = alias + "_provenance";
  return `EXISTS(SELECT 1 FROM intel_world_memory_sources ${source} INDEXED BY sqlite_autoindex_intel_world_memory_sources_1 WHERE ${source}.deleted_at IS NULL AND ${objectSourceMembershipSql(alias, source)} AND ${memoryProvenanceSql(filter, source, params)})`;
}
/** Reviewed news projections intentionally keep objects independently retained.
 * Their promotion decisions are source provenance without changing revocation
 * ownership or fabricating a new object-source contribution. */
export function objectSourceIdsSql(idExpression:string, keepDuplicates=false) {
  // Resolve direct contributions and reviewed news projections by the
  // target's indexes, not by testing every live source against that target.
  return `SELECT membership.source_id FROM intel_world_memory_object_sources membership WHERE membership.object_id=${idExpression}
    UNION ${keepDuplicates?'ALL ':''}SELECT source_projection.world_memory_source_id FROM intel_world_memory_promotion_decisions source_decision INDEXED BY idx_memory_promotion_target
      CROSS JOIN intel_news_memory_projections source_projection INDEXED BY idx_news_projection_promotion_batch ON source_projection.promotion_batch_id=source_decision.batch_id
      WHERE source_decision.candidate_type='object' AND source_decision.canonical_target_id=${idExpression}
        AND source_projection.status='projected' AND source_projection.promoted_at IS NOT NULL`;
}
export function objectSourceMembershipSql(object: string, source: string) {
  return `${source}.id IN (${objectSourceIdsSql(object+'.id')})`;
}
export function liveObjectSourceCountSql(object: string) {
  return `(SELECT COUNT(*) FROM (${objectSourceIdsSql(object+'.id')}) memberships
  JOIN intel_world_memory_sources counted_source INDEXED BY idx_world_memory_sources_live_id ON counted_source.id=memberships.source_id
  WHERE counted_source.deleted_at IS NULL)`;
}
export function relationSourceIdsSql(alias: string) {
  return `SELECT ${alias}.origin_source_id AS source_id UNION SELECT json_extract(${alias}.metadata_json,'$.originSourceId') UNION SELECT relation_receipt.source_id FROM intel_world_memory_relation_sources relation_receipt WHERE relation_receipt.relation_id=${alias}.id UNION SELECT relation_projection.world_memory_source_id FROM intel_world_memory_promotion_decisions relation_decision INDEXED BY idx_memory_promotion_target CROSS JOIN intel_news_memory_projections relation_projection INDEXED BY idx_news_projection_promotion_batch ON relation_projection.promotion_batch_id=relation_decision.batch_id WHERE relation_decision.candidate_type='relation' AND relation_decision.canonical_target_id=${alias}.id AND relation_projection.status='projected' AND relation_projection.promoted_at IS NOT NULL`;
}

/** Endpoint membership alone cannot attribute an unrelated relationship to this
 * source scope. Require a retained relation receipt or its actual origin. F-009:
 * News relations keep their origin in metadata by design (a receipt would withdraw
 * them with the article), so the metadata origin is part of the union. */
export function relationProvenanceSql(
  filter: MemoryProvenanceFilter,
  alias: string,
  params: unknown[],
  sourceIds?: string[],
) {
  const source = alias + "_relation_provenance";
  let predicate = memoryProvenanceSql(filter, source, params);
  if (sourceIds) {
    predicate += sourceIds.length
      ? ` AND ${source}.id IN (${sourceIds.map(() => "?").join(",")})`
      : " AND 0";
    params.push(...sourceIds);
  }
  return `EXISTS(SELECT 1 FROM intel_world_memory_sources ${source} INDEXED BY sqlite_autoindex_intel_world_memory_sources_1 WHERE ${source}.deleted_at IS NULL AND ${source}.id IN (${relationSourceIdsSql(alias)}) AND ${predicate})`;
}

/** Uncorrelated scope: resolve eligible receipt membership once per statement,
 * rather than rebuilding a target's receipts for each candidate live source. */
/** The matched sources drive the news-promotion join through the by-source index (25 Nov 2026: the status index walked
 * all 80k projected projections for a scope of one source, 3.1 s on the operator's store). The index covers the join, so no
 * projection payload is read. */
export function objectIdsInSourceScopeSql(filter: MemoryProvenanceFilter | undefined, sourceIds: string[] | undefined, params: unknown[], probeLimit?: number) {
  // Keep explicit empty scopes fail-closed without asking SQLite to prove a
  // partial-index predicate after it folds an always-false WHERE clause.
  if((sourceIds && !sourceIds.length)||(filter?.apps && !filter.apps.length))return 'SELECT NULL WHERE 0';
  const clauses=['s.deleted_at IS NULL',memoryProvenanceSql(filter,'s',params)];
  if(sourceIds){const ids=[...new Set(sourceIds)];clauses.push(`s.id IN (${ids.map(()=>'?').join(',')})`);params.push(...ids);}
  const scope = normalizeMemoryProvenance(filter);
  // A single named app is already indexed by source_app. ANALYZE can choose a
  // table scan on an uneven catalog, even when this app has very few records.
  // Let exact source-ID scopes continue to choose their own lookup index.
  const appBound = !sourceIds && !scope?.sourceId && Boolean(scope?.app || scope?.apps?.length === 1);
  const sourceIndex = appBound ? ' INDEXED BY idx_intel_world_memory_sources_lookup'
    : !scope ? ' INDEXED BY idx_world_memory_sources_live_id' : '';
  const sources = `SELECT s.id FROM intel_world_memory_sources s${sourceIndex} WHERE ${clauses.join(' AND ')}`;
  const direct = (distinct = '') => `SELECT ${distinct}membership.object_id FROM matching_sources matched
      CROSS JOIN intel_world_memory_object_sources membership INDEXED BY idx_world_memory_object_sources_source ON membership.source_id=matched.id`;
  const projected = (distinct = '') => `SELECT ${distinct}decision.canonical_target_id AS object_id FROM matching_sources matched
      CROSS JOIN intel_news_memory_projections projection INDEXED BY idx_news_projections_source_promotion ON projection.world_memory_source_id=matched.id AND projection.status='projected' AND projection.promoted_at IS NOT NULL
      CROSS JOIN intel_world_memory_promotion_decisions decision INDEXED BY idx_memory_promotion_batch_target ON decision.batch_id=projection.promotion_batch_id AND decision.candidate_type='object'`;
  if(probeLimit!==undefined){
    if(!Number.isSafeInteger(probeLimit)||probeLimit<1)throw Error('Invalid source scope probe limit.');
    // A cardinality probe is capped after distinct membership. If either
    // branch reaches the threshold the union is at least that large.
    // Otherwise both branches are complete and their union is exact.
    // The normal, unrestricted membership query still uses one materialized scope.
    return `WITH matching_sources AS NOT MATERIALIZED (${sources}),
      direct_objects AS (${direct('DISTINCT ')} LIMIT ${probeLimit}),
      projected_objects AS (${projected('DISTINCT ')} LIMIT ${probeLimit})
      SELECT object_id FROM direct_objects UNION SELECT object_id FROM projected_objects LIMIT ${probeLimit}`;
  }
  return `WITH matching_sources AS MATERIALIZED (${sources}), matching_objects AS MATERIALIZED (
    ${direct()} UNION ${projected()}
  ) SELECT object_id FROM matching_objects`;
}
