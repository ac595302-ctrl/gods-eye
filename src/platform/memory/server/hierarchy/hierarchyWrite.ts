import type Database from 'better-sqlite3';
import type { WorldMemoryRelation } from '../../../../types/worldMemory';
import {
  HIERARCHY_MAX_DEPTH, MEMORY_HIERARCHY_CONTRACT_VERSION, hierarchyError, hierarchySchemeSpec, hierarchyWindowsOverlap,
  normalizeHierarchyBoundary, type HierarchySchemeSpec,
} from '../../../../shared/memoryHierarchy';
import { ACCEPTED_EDGE_SQL, readParentEdges, refreshHierarchyClosure, type HierarchyClosureRefresh } from './hierarchyClosure';

/** The one writer of hierarchy edges (contract section 3). Edges are rows of the existing relations owner, written
 * through its upsert so sources, evidence, confidence and revisions follow the usual rules; this module adds the
 * scheme, the validity window and the hierarchy rules, then refreshes the derived closure in the same transaction. */

type Db = Pick<Database.Database, 'prepare' | 'transaction'>;
type RelationUpsert = Partial<WorldMemoryRelation> & Pick<WorldMemoryRelation, 'sourceObjectId' | 'targetObjectId' | 'relationType'>;

export interface HierarchyWriteOwner {
  db: Db;
  /** Follows durable merge redirects to the live record ID, or returns null. */
  resolveObjectId(objectId: string): string | null;
  upsertRelation(input: RelationUpsert): WorldMemoryRelation;
}

export type HierarchyBasis = 'registry' | 'source_assertion' | 'provider' | 'node_engine' | 'operator';

export interface HierarchyLinkInput {
  childId: string;
  parentId: string;
  scheme: string;
  relationType?: string;
  validFrom?: string | null;
  validTo?: string | null;
  level?: string | null;
  /** Required unless basis is 'operator'. Withdrawing it removes the edge through the relation-evidence path. */
  originSourceId?: string | null;
  evidence?: Array<Record<string, unknown>>;
  basis: HierarchyBasis;
  status?: 'draft' | 'verified';
  epistemicStatus?: 'observed' | 'asserted' | 'disputed';
  /** 'refuse' (default) answers 409 when a single-parent scheme already has an accepted parent for an overlapping
   * window; 'dispute' keeps the new claim as a disputed edge that names the competing relation. */
  onConflict?: 'refuse' | 'dispute';
  ownershipShare?: number | null;
  weight?: number | null;
  confidence?: number;
  description?: string;
  /** Registry identifiers that support the link, e.g. {namespace: 'geonames', child: '4736286', parent: '6252001'}. */
  registryRecord?: Record<string, unknown>;
}

const PLACE_SUBTYPES = new Set(['', 'place', 'country', 'region', 'state', 'province', 'county', 'district', 'city', 'town', 'village', 'locality',
  'sublocality', 'neighbourhood', 'neighborhood', 'continent', 'territory', 'municipality', 'administrative_area', 'metro_area', 'economic_zone']);

interface EndpointRow { id: string; kind: string; subtype: string; label: string; deleted: boolean; quarantined: boolean }

function readEndpoint(db: Db, id: string): EndpointRow | null {
  const row = db.prepare('SELECT id, kind, subtype, display_label, deleted_at, quarantine_status FROM intel_world_memory_objects WHERE id = ?').get(id) as any;
  if (!row) return null;
  return { id: String(row.id), kind: String(row.kind), subtype: String(row.subtype || '').toLowerCase(), label: String(row.display_label || ''),
    deleted: Boolean(row.deleted_at), quarantined: String(row.quarantine_status || 'clear') !== 'clear' };
}

function checkEndpointKinds(spec: HierarchySchemeSpec, child: EndpointRow, parent: EndpointRow) {
  const refuse = (side: 'child' | 'parent', row: EndpointRow, why: string) =>
    hierarchyError(400, 'hierarchy_invalid_endpoint', `A ${spec.scheme} ${side} cannot be ${row.kind}${row.subtype ? '/' + row.subtype : ''} (${row.label}): ${why}`);
  if (!spec.childKinds.includes(child.kind as any)) throw refuse('child', child, 'kind not allowed for this scheme');
  if (!spec.parentKinds.includes(parent.kind as any)) throw refuse('parent', parent, 'kind not allowed for this scheme');
  const placeLike = (row: EndpointRow) => row.kind === 'location' || PLACE_SUBTYPES.has(row.subtype);
  if (spec.family === 'place') {
    if (!placeLike(parent)) throw refuse('parent', parent, 'a place parent must be a place record');
    if (spec.scheme === 'admin' && !placeLike(child)) throw refuse('child', child, 'an administrative division must be a place record');
    if (child.subtype === 'person') throw refuse('child', child, 'where a person lives or works is an assertion about them, not a sub-entity');
  }
  if (spec.family === 'organization' || spec.family === 'military_operational') {
    if (child.subtype === 'person') throw refuse('child', child, 'a person is affiliated with an organisation, not a part of it');
    if (parent.subtype === 'person') throw refuse('parent', parent, 'a person is not an organisation');
  }
  if (spec.scheme === 'instrument_issuer') {
    if (child.subtype !== 'market_instrument') throw refuse('child', child, 'only a market instrument is issued');
    if (parent.subtype === 'market_instrument') throw refuse('parent', parent, 'an instrument and its issuer keep distinct records');
  }
  if (spec.scheme.split(':')[0] === 'topic_taxonomy' && (!['topic', 'hashtag'].includes(child.subtype) || !['topic', 'hashtag'].includes(parent.subtype))) {
    throw refuse(['topic', 'hashtag'].includes(child.subtype) ? 'parent' : 'child', ['topic', 'hashtag'].includes(child.subtype) ? parent : child, 'a taxonomy links topics');
  }
  if (spec.scheme.split(':')[0] === 'index_membership' && parent.subtype === 'person') throw refuse('parent', parent, 'an index is not a person');
  if (spec.family === 'affiliation') {
    if (child.subtype !== 'person') throw refuse('child', child, 'only a person is affiliated or holds an office');
    if (parent.subtype === 'person') throw refuse('parent', parent, 'a person is not an organisation');
    // An entity without a subtype may be an organisation; only a place record or a place subtype is refused.
    if (parent.kind === 'location' || (parent.subtype && PLACE_SUBTYPES.has(parent.subtype))) throw refuse('parent', parent, 'a country or place is not its government: link the government body');
    if (['market_instrument', 'topic', 'hashtag'].includes(parent.subtype)) throw refuse('parent', parent, 'a person is affiliated with an organisation');
  }
}

/** Path from `parentId` up to `childId` over reviewable edges of the family (ignoring time), or null. */
function findCyclePath(db: Db, family: string, childId: string, parentId: string): string[] | null {
  const previous = new Map<string, string>([[parentId, '']]);
  let frontier = [parentId];
  for (let depth = 0; depth <= HIERARCHY_MAX_DEPTH && frontier.length; depth++) {
    if (previous.has(childId)) break;
    const next: string[] = [];
    for (const [from, edges] of readParentEdges(db, frontier, { includeDisputed: true })) {
      for (const edge of edges) {
        if (edge.family !== family || previous.has(edge.parentId)) continue;
        previous.set(edge.parentId, from);
        next.push(edge.parentId);
      }
    }
    frontier = next;
  }
  if (!previous.has(childId)) return null;
  const path: string[] = [];
  for (let at: string | undefined = childId; at; at = previous.get(at) || undefined) path.push(at);
  return path.reverse();
}

interface WindowText { from: string; to: string }

function conflictingParents(db: Db, input: { childId: string; parentId: string; scheme: string; window: WindowText; excludeRelationId?: string }) {
  const rows = db.prepare(`SELECT r.id, r.target_object_id parent, COALESCE(r.valid_from,'') vf, COALESCE(r.valid_to,'') vt
    FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_hierarchy_child
    JOIN intel_world_memory_objects p ON p.id = r.target_object_id AND p.deleted_at IS NULL
    WHERE r.source_object_id = ? AND r.hierarchy_scheme = ? AND r.target_object_id <> ? AND ${ACCEPTED_EDGE_SQL}`)
    .all(input.childId, input.scheme, input.parentId) as any[];
  return rows.filter(row => row.id !== input.excludeRelationId && hierarchyWindowsOverlap({ from: row.vf, to: row.vt }, input.window))
    .map(row => ({ relationId: String(row.id), parentId: String(row.parent), validFrom: row.vf || null, validTo: row.vt || null }));
}

function sourceIsLive(db: Db, sourceId: string | null | undefined) {
  return Boolean(sourceId && db.prepare('SELECT 1 FROM intel_world_memory_sources WHERE id = ? AND deleted_at IS NULL').get(sourceId));
}

export function hierarchyRelationKey(scheme: string, childId: string, parentId: string, validFrom: string | null) {
  return `hierarchy:${scheme}:${childId}:${parentId}:${validFrom || ''}`;
}

export interface HierarchyLinkResult { relation: WorldMemoryRelation; disputed: boolean; competingParents: Array<{ relationId: string; parentId: string }>; closure: HierarchyClosureRefresh }

function withoutEmpty(value: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== null && entry !== undefined));
}

export function linkHierarchy(owner: HierarchyWriteOwner, input: HierarchyLinkInput): HierarchyLinkResult {
  const { db } = owner;
  const spec = hierarchySchemeSpec(input.scheme);
  if (!spec) throw hierarchyError(400, 'hierarchy_unknown_scheme', `Unknown hierarchy scheme: ${String(input.scheme).slice(0, 80)}`);
  if (input.relationType && input.relationType !== spec.relationType) {
    throw hierarchyError(400, 'hierarchy_relation_type_mismatch', `The ${spec.scheme} scheme uses ${spec.relationType}, not ${input.relationType}.`);
  }
  const childId = owner.resolveObjectId(String(input.childId || ''));
  const parentId = owner.resolveObjectId(String(input.parentId || ''));
  if (!childId || !parentId) throw hierarchyError(409, 'hierarchy_missing_endpoint', 'Both records must exist in Unified Memory.');
  if (childId === parentId) throw hierarchyError(400, 'hierarchy_self_link', 'A record cannot be its own parent.');
  const child = readEndpoint(db, childId), parent = readEndpoint(db, parentId);
  if (!child || !parent || child.deleted || parent.deleted) throw hierarchyError(409, 'hierarchy_missing_endpoint', 'Both records must be live.');
  if (child.quarantined || parent.quarantined) throw hierarchyError(409, 'hierarchy_quarantined_endpoint', 'A quarantined record cannot be linked.');
  checkEndpointKinds(spec, child, parent);

  if (input.basis !== 'operator' && !sourceIsLive(db, input.originSourceId)) {
    throw hierarchyError(400, 'hierarchy_source_required', 'A hierarchy link needs a live source (registry record, cited article or provider payload) or an operator decision.');
  }
  const from = normalizeHierarchyBoundary(input.validFrom), to = normalizeHierarchyBoundary(input.validTo);
  if (from && to && from.value >= to.value) throw hierarchyError(400, 'hierarchy_invalid_window', 'validFrom must be before validTo.');
  const window = { from: from?.value || '', to: to?.value || '' };
  if (input.ownershipShare !== undefined && input.ownershipShare !== null && !(input.ownershipShare > 0 && input.ownershipShare <= 1)) {
    throw hierarchyError(400, 'hierarchy_invalid_share', 'ownershipShare is a fraction in (0, 1].');
  }

  const cycle = findCyclePath(db, spec.family, childId, parentId);
  if (cycle) throw hierarchyError(409, 'hierarchy_cycle', `Linking ${child.label} under ${parent.label} would make it its own ancestor in ${spec.family}.`, { path: [childId, ...cycle] });

  let epistemicStatus: string = input.epistemicStatus || (input.basis === 'registry' ? 'observed' : 'asserted');
  let competing: Array<{ relationId: string; parentId: string }> = [];
  if (spec.parents === 'one' && epistemicStatus !== 'disputed') {
    const relationKey = hierarchyRelationKey(spec.scheme, childId, parentId, from?.value || null);
    const existing = db.prepare('SELECT id FROM intel_world_memory_relations WHERE relation_key = ?').get(relationKey) as any;
    competing = conflictingParents(db, { childId, parentId, scheme: spec.scheme, window, excludeRelationId: existing?.id });
    if (competing.length) {
      if (input.onConflict !== 'dispute') {
        throw hierarchyError(409, 'hierarchy_parent_conflict', `${child.label} already has an accepted ${spec.scheme} parent for this period.`, { competingParents: competing });
      }
      epistemicStatus = 'disputed';
    }
  } else if (epistemicStatus === 'disputed' && spec.parents === 'one') {
    competing = conflictingParents(db, { childId, parentId, scheme: spec.scheme, window });
  }

  return db.transaction(() => {
    const relation = owner.upsertRelation({
      relationKey: hierarchyRelationKey(spec.scheme, childId, parentId, from?.value || null),
      sourceObjectId: childId,
      targetObjectId: parentId,
      relationType: spec.relationType,
      direction: 'directed',
      label: spec.label.toLowerCase(),
      description: input.description || `${child.label} — ${spec.label.toLowerCase()} — ${parent.label}`,
      confidence: input.confidence,
      status: input.basis === 'operator' ? 'verified' : (input.status || 'draft'),
      originSourceId: input.originSourceId || null,
      evidence: input.evidence || [],
      epistemicStatus,
      validationStatus: 'hierarchy_contract_validated',
      // Empty fields are left out (readers treat a missing field as null). This block is copied to the link's source
      // row and its confidence row, so a registry import of tens of thousands of links stays about 10% smaller.
      metadata: {
        hierarchy: withoutEmpty({
          contractVersion: MEMORY_HIERARCHY_CONTRACT_VERSION, scheme: spec.scheme, family: spec.family, level: input.level || null, basis: input.basis,
          validityPrecision: from?.precision || to?.precision ? { from: from?.precision || null, to: to?.precision || null } : null,
          ownershipShare: input.ownershipShare ?? null, weight: input.weight ?? null,
          competingParentRelationId: epistemicStatus === 'disputed' ? competing[0]?.relationId || null : null,
          registryRecord: input.registryRecord || null,
        }),
      },
    });
    db.prepare('UPDATE intel_world_memory_relations SET hierarchy_scheme = ?, valid_from = ?, valid_to = ? WHERE id = ?')
      .run(spec.scheme, from?.value || null, to?.value || null, relation.id);
    const closure = refreshHierarchyClosure(db);
    return { relation, disputed: epistemicStatus === 'disputed', competingParents: competing, closure };
  })();
}

/** Classify a source-owned news role in place. The batch owns the edge, its
 * exact spans and retraction. A second relation would outlive a corrected mention.
 * Run inside the projection transaction, never on arbitrary client input. */
export function classifyReportedAffiliations(db: Db, sourceId: string, relationIds: string[]) {
  if (!relationIds.length || !sourceIsLive(db, sourceId)) return;
  const spec = hierarchySchemeSpec('affiliation')!;
  const pending = db.prepare(`SELECT r.source_object_id child, r.target_object_id parent
    FROM intel_world_memory_relations r
    JOIN intel_world_memory_relation_sources s ON s.relation_id=r.id AND s.source_id=?
    WHERE r.id=? AND r.hierarchy_scheme IS NULL AND r.relation_type='member_of'
      AND r.relation_key LIKE 'news-actor-role:%' AND r.direction='directed'
      AND r.status='draft' AND r.epistemic_status='provisional'
      AND r.deleted_at IS NULL AND r.quarantine_status='clear'
      AND json_extract(s.provenance_json,'$.relationContext')='actor_role'`);
  let changed = false;
  for (const id of new Set(relationIds)) {
    const pair = pending.get(sourceId, id) as {child: string; parent: string} | undefined;
    if (!pair || pair.child === pair.parent) continue;
    const child = readEndpoint(db, pair.child), parent = readEndpoint(db, pair.parent);
    if (!child || !parent || child.deleted || parent.deleted || child.quarantined || parent.quarantined) continue;
    if (child.subtype !== 'person' || !['organization', 'company'].includes(parent.subtype)) continue;
    checkEndpointKinds(spec, child, parent);
    if (findCyclePath(db, spec.family, child.id, parent.id)) continue;
    db.prepare(`UPDATE intel_world_memory_relations SET hierarchy_scheme='affiliation',
      metadata_json=json_set(metadata_json,'$.hierarchy',json(?)) WHERE id=?`).run(
      JSON.stringify({contractVersion: MEMORY_HIERARCHY_CONTRACT_VERSION, scheme: spec.scheme,
        family: spec.family, basis: 'source_assertion'}), id);
    changed = true;
  }
  if (changed) refreshHierarchyClosure(db);
}

function readHierarchyRow(db: Db, relationId: string) {
  const row = db.prepare('SELECT * FROM intel_world_memory_relations WHERE id = ? AND hierarchy_scheme IS NOT NULL AND deleted_at IS NULL').get(relationId) as any;
  if (!row) throw hierarchyError(404, 'hierarchy_link_not_found', 'No hierarchy link has that ID.');
  return row;
}

/** Close a link at `validTo` (a border change, a sale, a transfer). The successor is a new link; the old one keeps
 * its parent and history. */
export function closeHierarchyLink(owner: HierarchyWriteOwner, input: { relationId: string; validTo: string; reason: string }) {
  const { db } = owner;
  const row = readHierarchyRow(db, input.relationId);
  const to = normalizeHierarchyBoundary(input.validTo);
  if (!to) throw hierarchyError(400, 'hierarchy_invalid_window', 'validTo is required to close a link.');
  if (row.valid_from && row.valid_from >= to.value) throw hierarchyError(400, 'hierarchy_invalid_window', 'validTo must be after the link’s validFrom.');
  return db.transaction(() => {
    const metadata = JSON.parse(row.metadata_json || '{}');
    metadata.hierarchy = { ...(metadata.hierarchy || {}), validityPrecision: { ...(metadata.hierarchy?.validityPrecision || {}), to: to.precision }, closedReason: String(input.reason || '').slice(0, 240) };
    const at = new Date().toISOString();
    db.prepare('UPDATE intel_world_memory_relations SET valid_to = ?, metadata_json = ?, updated_at = ?, revision = revision + 1 WHERE id = ?')
      .run(to.value, JSON.stringify(metadata), at, input.relationId);
    return { relationId: input.relationId, validTo: to.value, closure: refreshHierarchyClosure(db) };
  })();
}

/** Review decisions. Accepting re-checks the single-parent rule and cycles; nothing is accepted silently. */
export function reviewHierarchyLink(owner: HierarchyWriteOwner, input: { relationId: string; decision: 'accept' | 'reject' | 'supersede' | 'dispute'; reason?: string }) {
  const { db } = owner;
  const row = readHierarchyRow(db, input.relationId);
  const spec = hierarchySchemeSpec(row.hierarchy_scheme);
  if (!spec) throw hierarchyError(409, 'hierarchy_unknown_scheme', 'The link’s scheme is not registered.');
  if (input.decision === 'accept') {
    const window = { from: String(row.valid_from || ''), to: String(row.valid_to || '') };
    if (spec.parents === 'one') {
      const competing = conflictingParents(db, { childId: row.source_object_id, parentId: row.target_object_id, scheme: spec.scheme, window, excludeRelationId: row.id });
      if (competing.length) throw hierarchyError(409, 'hierarchy_parent_conflict', 'Another accepted parent covers this period. Reject or supersede it first.', { competingParents: competing });
    }
    const cycle = findCyclePath(db, spec.family, row.source_object_id, row.target_object_id);
    if (cycle) throw hierarchyError(409, 'hierarchy_cycle', 'Accepting this link would create a cycle.', { path: [row.source_object_id, ...cycle] });
  }
  const next = { accept: { status: 'verified', epistemic: 'asserted' }, reject: { status: 'rejected', epistemic: 'rejected' },
    supersede: { status: String(row.status), epistemic: 'superseded' }, dispute: { status: String(row.status), epistemic: 'disputed' } }[input.decision];
  if (!next) throw hierarchyError(400, 'hierarchy_invalid_decision', 'Decision must be accept, reject, supersede or dispute.');
  return db.transaction(() => {
    const metadata = JSON.parse(row.metadata_json || '{}');
    metadata.hierarchy = { ...(metadata.hierarchy || {}), lastReview: { decision: input.decision, reason: String(input.reason || '').slice(0, 240), at: new Date().toISOString() } };
    db.prepare('UPDATE intel_world_memory_relations SET status = ?, epistemic_status = ?, metadata_json = ?, updated_at = ?, revision = revision + 1 WHERE id = ?')
      .run(next.status, next.epistemic, JSON.stringify(metadata), new Date().toISOString(), row.id);
    return { relationId: String(row.id), decision: input.decision, closure: refreshHierarchyClosure(db) };
  })();
}

/** A cited statement that a parent's children in `scheme` are complete (required before any roll-up). Kept on the
 * parent record's metadata with its source; a newer statement replaces the older one. */
export function declareHierarchyCoverage(owner: HierarchyWriteOwner, input: { parentId: string; scheme: string; childLevel?: string | null; expectedCount: number; sourceId: string; asOf?: string | null }) {
  const { db } = owner;
  const spec = hierarchySchemeSpec(input.scheme);
  if (!spec) throw hierarchyError(400, 'hierarchy_unknown_scheme', 'Unknown hierarchy scheme.');
  if (!spec.partition) throw hierarchyError(400, 'hierarchy_not_partition', `The ${spec.scheme} scheme never rolls up, so it takes no coverage statement.`);
  const parentId = owner.resolveObjectId(input.parentId);
  if (!parentId) throw hierarchyError(409, 'hierarchy_missing_endpoint', 'The parent must exist.');
  if (!sourceIsLive(db, input.sourceId)) throw hierarchyError(400, 'hierarchy_source_required', 'A coverage statement needs a live source.');
  if (!Number.isInteger(input.expectedCount) || input.expectedCount < 1) throw hierarchyError(400, 'hierarchy_invalid_coverage', 'expectedCount is a positive whole number.');
  const asOf = normalizeHierarchyBoundary(input.asOf)?.value || null;
  const coverage = { childLevel: input.childLevel || null, complete: true, expectedCount: input.expectedCount, asOf, sourceId: input.sourceId, declaredAt: new Date().toISOString() };
  db.prepare(`UPDATE intel_world_memory_objects SET metadata_json = json_set(COALESCE(metadata_json,'{}'), '$.hierarchyCoverage."' || ? || '"', json(?)),
    updated_at = ?, revision = revision + 1 WHERE id = ?`).run(spec.scheme, JSON.stringify(coverage), new Date().toISOString(), parentId);
  return { parentId, scheme: spec.scheme, coverage };
}

/** A merge rewires every touching relation through the generic upsert, which knows nothing of hierarchy columns.
 * For a hierarchy row: keep the hierarchy key (so a later link of the same claim updates this edge), the scheme, the
 * window and the review state. A single-parent child that now has two accepted parents for one period keeps the
 * rewired edge as disputed, naming its competitor, instead of silently accepting both. */
export function hierarchyKeyAfterRewire(row: { relation_key?:string; hierarchy_scheme?: string | null; valid_from?: string | null }, childId: string, parentId: string) {
  if(row.relation_key?.startsWith('operator-link:'))return row.relation_key;
  return row.hierarchy_scheme ? hierarchyRelationKey(String(row.hierarchy_scheme), childId, parentId, row.valid_from || null) : undefined;
}

export function carryHierarchyAfterRewire(db: Db, row: any, relationId: string, childId: string, parentId: string) {
  if (!row?.hierarchy_scheme) return;
  let epistemic = String(row.epistemic_status || 'provisional');
  const spec = hierarchySchemeSpec(row.hierarchy_scheme);
  const metadata = JSON.parse((db.prepare('SELECT metadata_json FROM intel_world_memory_relations WHERE id = ?').get(relationId) as any)?.metadata_json || '{}');
  if (spec?.parents === 'one' && !['disputed', 'rejected', 'superseded'].includes(epistemic) && row.status !== 'rejected') {
    const competing = conflictingParents(db, { childId, parentId, scheme: spec.scheme, window: { from: String(row.valid_from || ''), to: String(row.valid_to || '') }, excludeRelationId: relationId });
    if (competing.length) {
      epistemic = 'disputed';
      metadata.hierarchy = { ...(metadata.hierarchy || {}), competingParentRelationId: competing[0].relationId, disputedBy: 'merge' };
    }
  }
  db.prepare(`UPDATE intel_world_memory_relations SET hierarchy_scheme = ?, valid_from = ?, valid_to = ?, epistemic_status = ?, validation_status = ?, metadata_json = ? WHERE id = ?`)
    .run(row.hierarchy_scheme, row.valid_from || null, row.valid_to || null, epistemic, row.validation_status || 'hierarchy_contract_validated', JSON.stringify(metadata), relationId);
}
