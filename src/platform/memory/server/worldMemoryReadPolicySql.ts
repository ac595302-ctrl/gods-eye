import type { ResolvedWorldMemoryReadPolicy } from '../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import {objectSourceIdsSql} from './memoryProvenanceSql';
import { linkedSituationAlertCurrentSql } from './linkedSituationAlertPolicy';

export type WorldMemoryModelUse = 'cloud' | 'local';

// Receivers come from the server entry point. Neither a search body nor a
// document-display permit can choose the audience of a model read.
const modelApps=['global-feed','stock-desk','neural-map','intel-search','world-map','report-studio','external-apps'] as const;
export type MemoryModelAudience=typeof modelApps[number];
export function strictDeskSourceSql(alias=''){
  const p=alias?alias+'.':'';
  return `CASE
    WHEN (${p}scope_key='sports-desk' AND ${p}source_app='global-feed')
      OR (${p}scope_key='stock-desk' AND ${p}source_app='stock-desk' AND ${p}source_kind='market_context')
    THEN 1
    WHEN json_extract(${p}metadata_json,'$.worldMemoryDelivery.producerId') IN ('sports-desk-intake','stock-workspace-intake','stock-filings-intake') THEN 1
    ELSE 0 END`;
}
// Apply only on the current canonical catalog projection. The vector index
// remains a candidate source, with its existing migration 63 covering index.
function audienceDeniedSql(alias:string,audience?:MemoryModelAudience){
  if(!audience||!modelApps.includes(audience))return '1';
  const data=alias+'.metadata_json', path="'$.policyEnvelope.allowedApplications'";
  return `(json_type(${data},${path}) IS NOT 'array'
    OR NOT EXISTS (SELECT 1 FROM json_each(${data},${path}) app WHERE app.type='text' AND app.value='${audience}')
    OR EXISTS (SELECT 1 FROM json_each(${data},${path}) app WHERE app.type<>'text'))`;
}

function directlyUnavailableSql(alias:string,use:WorldMemoryModelUse,audience?:MemoryModelAudience){
  return `(${alias}.id IS NULL OR ${alias}.deleted_at IS NOT NULL OR ${alias}.quarantine_status IS NOT 'clear'
    OR ${worldMemorySourceBlocksModelUseSql(alias,use)}
    OR CASE WHEN ${strictDeskSourceSql(alias)} THEN ${audienceDeniedSql(alias,audience)} ELSE 0 END)`;
}

// Check one specific receipt, without materialising a potentially large
// set of unrelated memberships for each ancestor.
function inputAttachedSql(){
  return `EXISTS(SELECT 1 FROM (${objectSourceIdsSql('original.id',true)}) support WHERE support.source_id=origin.id)`;
}

function inputEditionsSql(seed:string,audience?:MemoryModelAudience) {
  const parent = `(CASE WHEN member.type='object' THEN member.value ELSE '{}' END)`;
  const pin = `(CASE WHEN receipt.type='object' THEN receipt.value ELSE '{}' END)`;
  // Compute the app grant once per source (grant_check), before expanding its receipts.
  // Both callers verify parentRecords is an array on the joined source.
  const narrowed = `(json_type(via.metadata_json,'$.policyEnvelope.allowedApplications') IS NOT NULL
                    AND ${audienceDeniedSql('via',audience)})`;
  // Depth first prevents a broad frontier from accumulating before LIMIT
  // takes effect. Refuse a cyclic or excessively deep chain as soon as its
  // next nonempty parent list would be expanded.
  const tooDeep = `(path.depth >= 24 AND json_array_length(via.metadata_json,'$.parentRecords')>0)`;
  return `WITH RECURSIVE ancestry(object_id, revision, source_id, version, narrowed, invalid,depth) AS (
        ${seed}
        UNION ALL
        SELECT json_extract(${parent},'$.objectId'),json_extract(${parent},'$.revision'),
               json_extract(${pin},'$.sourceId'),json_extract(${pin},'$.version'),
               path.narrowed OR grant_check.value,
               json_type(${parent},'$.sources') IS NOT 'array'
                 OR (receipt.type IS NOT NULL AND json_type(${pin},'$.sourceId') IS NOT 'text'), path.depth+1
        FROM ancestry path
        CROSS JOIN intel_world_memory_sources via ON via.id=path.source_id
        CROSS JOIN json_each(json_array(${narrowed})) grant_check
        CROSS JOIN json_each(CASE WHEN ${tooDeep} THEN '{"parentRecords":[null]}'
          ELSE via.metadata_json END, '$.parentRecords') member
        LEFT JOIN json_each(${parent},'$.sources') receipt ON 1
        ORDER BY 7 DESC LIMIT 2002
      )`;
}

/** Predictions does not own a registered Desk model audience. A private
 * document permit or the Settings cloud toggle cannot stand in for one.
 * Screen the selected sources and their pinned inputs, not their labels.
 * This is also used for operator previews, without the model-only floor. */
export function predictionAudienceSql(){
  const seed = 'SELECT NULL,NULL,requested.value,NULL,0,0,0 FROM json_each(?) requested';
  return `${inputEditionsSql(seed)}
    SELECT COUNT(*) AS n, MAX(CASE WHEN
      a.invalid OR (a.object_id IS NULL AND a.source_id IS NULL)
      OR (a.object_id IS NOT NULL AND (o.id IS NULL OR o.deleted_at IS NOT NULL
        OR o.review_status='rejected' OR o.quarantine_status IS NOT 'clear'))
      OR (a.object_id IS NOT NULL AND a.source_id IS NULL AND EXISTS (
        SELECT 1 FROM (${objectSourceIdsSql('o.id',true)}) support
        CROSS JOIN intel_world_memory_sources held ON held.id=support.source_id
        WHERE ${strictDeskSourceSql('held')} LIMIT 1))
      OR (a.source_id IS NOT NULL AND (
        s.id IS NULL OR s.deleted_at IS NOT NULL OR s.quarantine_status IS NOT 'clear'
        OR ${strictDeskSourceSql('s')}
        OR COALESCE(json_type(s.metadata_json,'$.parentRecords'),'array') <> 'array'
        OR (? <> 'display' AND (${worldMemorySourceBlocksModelUseSql('s','local')}
          OR (? = 'cloud' AND ${worldMemorySourceBlocksModelUseSql('s','cloud')})))
      )) THEN 1 ELSE 0 END) AS blocked
    FROM ancestry a
    LEFT JOIN intel_world_memory_sources s ON s.id=a.source_id
    LEFT JOIN intel_world_memory_objects o ON o.id=a.object_id`;
}

/** For a citation, stamp the same source tree as the one checked in the
 * catalog. Only a digest leaves the owner. Never expand article bodies. */
export function researchInputsSql(){
  const seed = "SELECT NULL,NULL,root.id,root.content_hash,0,0,0 FROM json_each(?) roots CROSS JOIN intel_world_memory_sources root ON root.id=roots.value";
  return `${inputEditionsSql(seed)}
    SELECT ancestry.object_id,original.revision AS record_version,original.review_status,original.quarantine_status AS held,
      original.sensitivity AS classification,original.deleted_at AS withdrawn,
      ancestry.invalid OR COALESCE(json_type(origin.metadata_json,'$.parentRecords'),'array') <> 'array' AS invalid,
      CASE WHEN ancestry.object_id IS NOT NULL AND ancestry.source_id IS NOT NULL
        THEN ${inputAttachedSql()} ELSE 1 END AS attached,
      origin.id,origin.content_hash,origin.deleted_at,origin.quarantine_status,origin.sensitivity,
      json_extract(origin.metadata_json,'$.policyEnvelope') AS policy,
      json_extract(origin.metadata_json,'$.worldMemoryDelivery.policyRevision') AS revision,
      json_extract(origin.metadata_json,'$.worldMemoryDelivery.generation') AS generation,
      ${strictDeskSourceSql('origin')} AS desk
    FROM ancestry LEFT JOIN intel_world_memory_sources origin ON origin.id=ancestry.source_id
    LEFT JOIN intel_world_memory_objects original ON original.id=ancestry.object_id
    ORDER BY origin.id, ancestry.object_id`;
}

/** A saved analysis can cite an earlier analysis that itself used a Desk.
 * Walk the pinned input editions under the current grants. Nothing is
 * expanded on ordinary sources. Keep the work bounded even on cyclic or
 * malformed receipts. A parent without sources may be an object-only pin. */
export function unavailableModelSource(alias:string,use:WorldMemoryModelUse,audience?:MemoryModelAudience){
  return `(${directlyUnavailableSql(alias,use,audience)} OR CASE
    WHEN json_type(${alias}.metadata_json,'$.parentRecords') IS NULL THEN 0
    WHEN json_type(${alias}.metadata_json,'$.parentRecords') <> 'array' THEN 1
    WHEN json_array_length(${alias}.metadata_json,'$.parentRecords')=0 THEN 0
    ELSE EXISTS (
      ${inputEditionsSql(`SELECT NULL,NULL,${alias}.id,${alias}.content_hash,0,0,0`,audience)}
      SELECT 1 FROM ancestry ancestor
        LEFT JOIN intel_world_memory_sources origin ON origin.id=ancestor.source_id
        LEFT JOIN intel_world_memory_objects original ON original.id=ancestor.object_id
      WHERE (SELECT count(*) FROM ancestry)>2001 OR ancestor.invalid
        OR (ancestor.object_id IS NULL AND ancestor.source_id IS NULL)
        OR (ancestor.object_id IS NOT NULL AND (original.id IS NULL OR original.revision IS NOT ancestor.revision
          OR original.deleted_at IS NOT NULL OR original.review_status='rejected' OR original.quarantine_status IS NOT 'clear'
          OR original.sensitivity='restricted' OR original.canonical_key GLOB 'operator-entity:*'))
        OR (ancestor.source_id IS NOT NULL AND ancestor.object_id IS NOT NULL
          AND NOT ${inputAttachedSql()})
        OR (ancestor.source_id IS NOT NULL AND (origin.content_hash IS NOT ancestor.version
          OR ${directlyUnavailableSql('origin',use,audience)}
          OR (ancestor.narrowed AND ${strictDeskSourceSql('origin')})
          OR COALESCE(json_type(origin.metadata_json,'$.parentRecords'),'array') <> 'array'))
    ) END)`;
}

/** Use the same source rule for model context and for its semantic candidates.
 *
 * Owner, 3 December 2026: "local models only" must not stop the app's workflows. The app's own saved data is marked
 * local_only by the shared adapter's default, which kept notes, files, predictions and other feature records out of
 * every cloud research run. A cloud model now reads a local_only source unless the source is private (sensitive);
 * restricted sources, sources marked 'prohibited' (no model at all) and expired grants stay out of every model. */
export function worldMemorySourceBlocksModelUseSql(alias: string, use: WorldMemoryModelUse) {
  const processing = `COALESCE(json_extract(${alias}.metadata_json,'$.policyEnvelope.modelProcessing'),'allowed')`;
  return `(${alias}.sensitivity = 'restricted'
    OR ${processing} = 'prohibited'${use === 'cloud' ? `
    OR (${processing} = 'local_only' AND ${alias}.sensitivity = 'sensitive')` : ''}
    OR COALESCE(julianday(json_extract(${alias}.metadata_json,'$.policyEnvelope.expiresAt')) <= julianday('now'),0))`;
}

/** The same rule for a policy already in hand (see worldMemorySourceBlocksModelUseSql). */
export function cloudModelMayRead(policy: { modelProcessing?: string; sensitivity?: string }) {
  if (policy.sensitivity === 'restricted' || policy.modelProcessing === 'prohibited') return false;
  return !(policy.modelProcessing === 'local_only' && policy.sensitivity === 'sensitive');
}

function appendAllowedValues(
  clauses: string[],
  params: unknown[],
  expression: string,
  values: readonly string[],
) {
  if (values.includes('*')) return;
  if (!values.length) {
    clauses.push('1 = 0');
    return;
  }
  clauses.push(`${expression} IN (${values.map(() => '?').join(',')})`);
  params.push(...values);
}

export function worldMemoryObjectSourceLivenessSql(alias: string) {
  return `(
    NOT EXISTS (SELECT 1 FROM intel_world_memory_object_sources any_os WHERE any_os.object_id = ${alias}.id)
    OR EXISTS (
      SELECT 1 FROM intel_world_memory_object_sources live_os
      JOIN intel_world_memory_sources live_source INDEXED BY idx_world_memory_sources_live_id ON live_source.id = live_os.source_id
      WHERE live_os.object_id = ${alias}.id AND live_source.deleted_at IS NULL
    )
  )`;
}

export function appendWorldMemoryObjectReadPolicy(
  clauses: string[],
  params: unknown[],
  alias: string,
  policy: ResolvedWorldMemoryReadPolicy,
) {
  clauses.push(linkedSituationAlertCurrentSql(alias, 'object'));
  appendAllowedValues(clauses, params, `${alias}.review_status`, policy.objectReviewStatuses);
  appendAllowedValues(
    clauses,
    params,
    `COALESCE(${alias}.epistemic_class, 'legacy_candidate')`,
    policy.objectEpistemicClasses,
  );
  if (!policy.includeRejected) clauses.push(`${alias}.review_status <> 'rejected'`);
  if (!policy.includeQuarantined) clauses.push(`COALESCE(${alias}.quarantine_status, 'clear') = 'clear'`);
}

export function appendWorldMemoryRelationReadPolicy(
  clauses: string[],
  params: unknown[],
  alias: string,
  policy: ResolvedWorldMemoryReadPolicy,
) {
  appendAllowedValues(clauses, params, `${alias}.status`, policy.relationStatuses);
  appendAllowedValues(
    clauses,
    params,
    `COALESCE(${alias}.epistemic_status, 'provisional')`,
    policy.relationEpistemicStatuses,
  );
  if (!policy.includeRejected) clauses.push(`${alias}.status <> 'rejected'`);
  if (!policy.includeQuarantined) clauses.push(`COALESCE(${alias}.quarantine_status, 'clear') = 'clear'`);
}

export function appendWorldMemorySourceReadPolicy(
  clauses: string[],
  params: unknown[],
  alias: string,
  policy: ResolvedWorldMemoryReadPolicy,
) {
  clauses.push(linkedSituationAlertCurrentSql(alias, 'source'));
  if (!policy.includeQuarantined) clauses.push(`COALESCE(${alias}.quarantine_status, 'clear') = 'clear'`);

  if (policy.profile === 'factual-default' || policy.profile === 'scenario') {
    const objectAlias = policy.profile === 'scenario' ? 'scenario_object' : 'policy_object';
    const linkAlias = policy.profile === 'scenario' ? 'scenario_link' : 'policy_link';
    const objectClauses = [`${objectAlias}.deleted_at IS NULL`];
    const objectParams: unknown[] = [];
    appendWorldMemoryObjectReadPolicy(objectClauses, objectParams, objectAlias, policy);
    clauses.push(`EXISTS (
      SELECT 1
      FROM intel_world_memory_object_sources ${linkAlias}
      JOIN intel_world_memory_objects ${objectAlias} ON ${objectAlias}.id = ${linkAlias}.object_id
      WHERE ${linkAlias}.source_id = ${alias}.id AND ${objectClauses.join(' AND ')}
    )`);
    params.push(...objectParams);
  }
}
