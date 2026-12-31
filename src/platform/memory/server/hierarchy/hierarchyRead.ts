import type Database from 'better-sqlite3';
import {
  HIERARCHY_FAMILIES, HIERARCHY_MAX_DEPTH, computeHierarchyRollup, hierarchyError, hierarchySchemeAllowed, hierarchySchemeSpec,
  hierarchyWindowCovers, normalizeHierarchyBoundary,
  type HierarchyClosureSource, type HierarchyCoverage, type HierarchyDescendantOptions, type HierarchyFamily, type HierarchyLinkView,
  type HierarchyMeasure, type HierarchyMeasureValue, type HierarchyNodeView, type HierarchyRollupResult, type HierarchyScope,
  type HierarchyScopeMatch, type ValidityPrecision,
} from '../../../../shared/memoryHierarchy';
import type { WorldMemoryReadPolicyProfile } from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import { resolveWorldMemoryReadPolicy } from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import { appendWorldMemoryObjectReadPolicy } from '../worldMemoryReadPolicySql';
import { LIVE_ENDPOINT_SQL, readChildEdges, readHierarchyClosureState, readParentEdges, refreshHierarchyClosure, walkHierarchy } from './hierarchyClosure';

/** Hierarchy reads for every consumer (contract sections 6 and 8). A writable connection refreshes a small dirty
 * queue before reading; a read-only worker never writes and answers from the labelled recursive fallback instead. */

type Db = Pick<Database.Database, 'prepare' | 'transaction'>;
export interface HierarchyReadOwner { db: Db; writable: boolean; graphRevision(): number; onStale?(): void }

const marks = (count: number) => Array.from({ length: count }, () => '?').join(',');
const nowIso = () => new Date().toISOString();

function resolveAsOf(value: unknown) {
  return normalizeHierarchyBoundary(value)?.value || nowIso();
}

function families(options: { families?: HierarchyFamily[]; schemes?: string[] }): HierarchyFamily[] {
  if (options.families?.length) {
    const invalid = options.families.filter(family => !HIERARCHY_FAMILIES.includes(family));
    if (invalid.length) throw hierarchyError(400, 'hierarchy_unknown_family', 'Unknown hierarchy family: ' + invalid.join(', '));
    return options.families;
  }
  if (options.schemes?.length) {
    const specs = options.schemes.map(scheme => hierarchySchemeSpec(scheme));
    if (specs.some(spec => !spec)) throw hierarchyError(400, 'hierarchy_unknown_scheme', 'Unknown hierarchy scheme in: ' + options.schemes.join(', '));
    return [...new Set(specs.map(spec => spec!.family))];
  }
  return HIERARCHY_FAMILIES;
}

/** Index when it is current; a writable owner first applies a pending queue. */
function closureSource(owner: HierarchyReadOwner, includeDisputed?: boolean): HierarchyClosureSource {
  if (includeDisputed) return 'recursive_fallback';
  let state = readHierarchyClosureState(owner.db);
  if (state.ready) return 'index';
  if (owner.writable && state.builtReady && state.dirty <= 2_000) {
    if (refreshHierarchyClosure(owner.db).mode === 'deferred') owner.onStale?.();
    state = readHierarchyClosureState(owner.db);
  }
  return state.ready ? 'index' : 'recursive_fallback';
}

interface Found { depth: number; schemes: string[]; disputed: boolean }

function closureWalk(owner: HierarchyReadOwner, objectId: string, direction: 'down' | 'up', options: HierarchyDescendantOptions) {
  const fams = families(options);
  const asOf = resolveAsOf(options.asOf);
  const maxDepth = Math.max(1, Math.min(options.maxDepth ?? HIERARCHY_MAX_DEPTH, HIERARCHY_MAX_DEPTH));
  const limit = Math.max(1, Math.min(options.limit ?? 5_000, 50_000));
  const source = closureSource(owner, options.includeDisputed);
  const found = new Map<string, Found>();
  let truncated = false;
  if (source === 'index') {
    const [self, other] = direction === 'down' ? ['ancestor_id', 'descendant_id'] : ['descendant_id', 'ancestor_id'];
    const rows = owner.db.prepare(`SELECT ${other} id, depth, schemes FROM intel_world_memory_hierarchy_closure
      WHERE family IN (${marks(fams.length)}) AND ${self} = ? AND depth <= ?
        AND (valid_from = '' OR valid_from <= ?) AND (valid_to = '' OR valid_to > ?)
      ORDER BY depth, ${other}`).all(...fams, objectId, maxDepth, asOf, asOf) as any[];
    for (const row of rows) {
      const schemes = String(row.schemes).split('+');
      if (options.schemes?.length && !schemes.every(scheme => hierarchySchemeAllowed(scheme, options.schemes))) continue;
      const existing = found.get(row.id);
      if (existing) { existing.schemes = [...new Set([...existing.schemes, ...schemes])].sort(); continue; }
      if (found.size >= limit) { truncated = true; break; }
      found.set(String(row.id), { depth: Number(row.depth), schemes, disputed: false });
    }
  } else {
    const walk = walkHierarchy(owner.db, { startId: objectId, direction, families: fams, schemes: options.schemes, asOf, includeDisputed: options.includeDisputed, maxDepth, limit });
    for (const [id, entry] of walk.found) found.set(id, { depth: entry.depth, schemes: [...entry.schemes].sort(), disputed: entry.disputed });
    truncated = walk.truncated;
  }
  return { found, truncated, source, asOf, families: fams };
}

function describeNodes(owner: HierarchyReadOwner, found: Map<string, Found>, policyProfile: WorldMemoryReadPolicyProfile = 'legacy-compatible') {
  const ids = [...found.keys()];
  if (!ids.length) return [];
  const policy = resolveWorldMemoryReadPolicy(policyProfile);
  const rows: any[] = [];
  const levels = new Map<string, string>();
  for (let index = 0; index < ids.length; index += 400) {
    const batch = ids.slice(index, index + 400);
    // Seek by ID. A bare `deleted_at IS NULL` lets the planner walk the live-records index over every record
    // (25 ms for 50 children on a 204k-place store); `+` keeps that term out of index selection.
    const clauses = [`o.id IN (${marks(batch.length)})`, `+o.deleted_at IS NULL`, `COALESCE(o.quarantine_status,'clear') = 'clear'`];
    const params: unknown[] = [...batch];
    appendWorldMemoryObjectReadPolicy(clauses, params, 'o', policy);
    rows.push(...owner.db.prepare(`SELECT o.id, o.display_label, o.kind, o.subtype FROM intel_world_memory_objects o WHERE ${clauses.join(' AND ')}`).all(...params) as any[]);
    for (const row of owner.db.prepare(`SELECT r.source_object_id id, json_extract(r.metadata_json, '$.hierarchy.level') level
      FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_hierarchy_child
      WHERE r.source_object_id IN (${marks(batch.length)}) AND r.hierarchy_scheme IS NOT NULL AND r.deleted_at IS NULL AND r.status <> 'rejected'`).all(...batch) as any[]) {
      if (row.level && !levels.has(row.id)) levels.set(String(row.id), String(row.level));
    }
  }
  const byId = new Map(rows.map(row => [String(row.id), row]));
  return ids.filter(id => byId.has(id)).map((id): HierarchyNodeView => {
    const row = byId.get(id), entry = found.get(id)!;
    return { objectId: id, label: String(row.display_label), kind: String(row.kind), subtype: String(row.subtype || ''), depth: entry.depth,
      schemes: entry.schemes, level: levels.get(id) || null, ...(entry.disputed ? { disputed: true } : {}) };
  });
}

export function readHierarchyAncestors(owner: HierarchyReadOwner, objectId: string, options: HierarchyDescendantOptions & { policyProfile?: WorldMemoryReadPolicyProfile } = {}) {
  const walk = closureWalk(owner, objectId, 'up', options);
  return { objectId, asOf: walk.asOf, families: walk.families, closure: walk.source, truncated: walk.truncated,
    nodes: describeNodes(owner, walk.found, options.policyProfile), hierarchyEpoch: owner.graphRevision() };
}

export function readHierarchyDescendants(owner: HierarchyReadOwner, objectId: string, options: HierarchyDescendantOptions & { level?: string; policyProfile?: WorldMemoryReadPolicyProfile } = {}) {
  const walk = closureWalk(owner, objectId, 'down', options);
  let nodes = describeNodes(owner, walk.found, options.policyProfile);
  if (options.level) nodes = nodes.filter(node => node.level === options.level);
  return { objectId, asOf: walk.asOf, families: walk.families, closure: walk.source, truncated: walk.truncated, nodes, hierarchyEpoch: owner.graphRevision() };
}

/** A scope is the record alone unless includeDescendants is given. Every member says how it is in scope. */
export function expandHierarchyScope(owner: HierarchyReadOwner, scope: HierarchyScope) {
  const objectId = String(scope.objectId || '');
  if (!objectId) throw hierarchyError(400, 'hierarchy_missing_scope', 'A scope needs an objectId.');
  const self: HierarchyScopeMatch = { objectId, via: 'self', depth: 0, ancestorId: objectId, schemes: [] };
  if (!scope.includeDescendants) return { objectIds: [objectId], matches: [self], closure: null, truncated: false, includeDescendants: false as const };
  const options = scope.includeDescendants === true ? {} : scope.includeDescendants;
  const walk = closureWalk(owner, objectId, 'down', options);
  const found = new Map(walk.found);
  let truncated = walk.truncated;
  if (options.composeFamilies && walk.families.length > 1) {
    const limit = Math.max(1, Math.min(options.limit ?? 5_000, 50_000));
    let frontier = [...found.keys()];
    for (let round = 0; round < HIERARCHY_MAX_DEPTH && frontier.length && !truncated; round++) {
      const next: string[] = [];
      for (const memberId of frontier) {
        const base = found.get(memberId)!;
        for (const family of walk.families) {
          const below = closureWalk(owner, memberId, 'down', { ...options, families: [family], schemes: options.schemes, limit });
          for (const [id, entry] of below.found) {
            if (id === objectId || found.has(id)) continue;
            if (found.size >= limit) { truncated = true; break; }
            found.set(id, { depth: base.depth + entry.depth, schemes: [...new Set([...base.schemes, ...entry.schemes])].sort(), disputed: base.disputed || entry.disputed });
            next.push(id);
          }
        }
      }
      frontier = next;
    }
  }
  const matches = [self, ...[...found].map(([id, entry]): HierarchyScopeMatch =>
    ({ objectId: id, via: 'descendant', depth: entry.depth, ancestorId: objectId, schemes: entry.schemes, ...(entry.disputed ? { disputed: true } : {}) }))];
  return { objectIds: matches.map(match => match.objectId), matches, closure: walk.source, truncated, includeDescendants: true as const, asOf: walk.asOf, families: walk.families,
    composedFamilies: Boolean(options.composeFamilies && walk.families.length > 1) };
}

const precisionOf = (metadata: any, side: 'from' | 'to'): ValidityPrecision | null => metadata?.hierarchy?.validityPrecision?.[side] || null;

/** Direct parents or children with scheme, window, review state and source, for inspectors and review. Current links
 * only unless includeHistory; disputed links are always shown (they are what a reviewer needs to see). */
export function readHierarchyLinks(owner: HierarchyReadOwner, objectId: string, input: { direction: 'parents' | 'children'; schemes?: string[]; asOf?: string; includeHistory?: boolean; limit?: number; offset?: number }) {
  const asOf = resolveAsOf(input.asOf);
  const limit = Math.max(1, Math.min(input.limit ?? 100, 500)), offset = Math.max(0, input.offset ?? 0);
  const self = input.direction === 'parents' ? 'source_object_id' : 'target_object_id';
  const index = input.direction === 'parents' ? 'idx_world_memory_relations_hierarchy_child' : 'idx_world_memory_relations_hierarchy_parent';
  const clauses = [`r.${self} = ?`, 'r.hierarchy_scheme IS NOT NULL', 'r.deleted_at IS NULL', `r.status <> 'rejected'`, `COALESCE(r.quarantine_status,'clear') = 'clear'`,
    LIVE_ENDPOINT_SQL('c'), LIVE_ENDPOINT_SQL('p')];
  const params: unknown[] = [objectId];
  if (!input.includeHistory) {
    clauses.push(`COALESCE(r.epistemic_status,'provisional') NOT IN ('rejected','superseded')`, `(r.valid_from IS NULL OR r.valid_from <= ?)`, `(r.valid_to IS NULL OR r.valid_to > ?)`);
    params.push(asOf, asOf);
  }
  const rows = owner.db.prepare(`SELECT r.*, c.display_label child_label, p.display_label parent_label
    FROM intel_world_memory_relations r INDEXED BY ${index}
    JOIN intel_world_memory_objects c ON c.id = r.source_object_id JOIN intel_world_memory_objects p ON p.id = r.target_object_id
    WHERE ${clauses.join(' AND ')} ORDER BY r.hierarchy_scheme, COALESCE(r.valid_from,'') DESC, ${input.direction === 'parents' ? 'p' : 'c'}.normalized_label, r.id`).all(...params) as any[];
  const filtered = rows.filter(row => hierarchySchemeAllowed(String(row.hierarchy_scheme), input.schemes));
  const links = filtered.slice(offset, offset + limit).map((row): HierarchyLinkView => {
    const metadata = JSON.parse(row.metadata_json || '{}');
    const spec = hierarchySchemeSpec(row.hierarchy_scheme);
    return {
      relationId: String(row.id), childId: String(row.source_object_id), childLabel: String(row.child_label), parentId: String(row.target_object_id),
      parentLabel: String(row.parent_label), relationType: String(row.relation_type), scheme: String(row.hierarchy_scheme), family: spec?.family || null,
      validFrom: row.valid_from || null, validTo: row.valid_to || null, validityPrecision: { from: precisionOf(metadata, 'from'), to: precisionOf(metadata, 'to') },
      level: metadata?.hierarchy?.level || null, status: String(row.status), epistemicStatus: String(row.epistemic_status || 'provisional'),
      disputed: String(row.epistemic_status) === 'disputed', current: hierarchyWindowCovers(row.valid_from, row.valid_to, asOf),
      originSourceId: row.origin_source_id || null, basis: metadata?.hierarchy?.basis || null,
      ownershipShare: metadata?.hierarchy?.ownershipShare ?? null, weight: metadata?.hierarchy?.weight ?? null,
      competingParentRelationId: metadata?.hierarchy?.competingParentRelationId ?? null, revision: Number(row.revision),
    };
  });
  return { objectId, direction: input.direction, asOf, links, total: filtered.length, hasMore: offset + links.length < filtered.length };
}

/** Roll-up over a parent's accepted direct children at the measure's period (contract section 6). Values are supplied
 * by the consumer from canonical observations; this read adds the children, the scheme rule and the coverage. */
export function rollupHierarchyMeasure(owner: HierarchyReadOwner, input: { parentId: string; scheme: string; measure: HierarchyMeasure; values: HierarchyMeasureValue[]; asOf?: string }): HierarchyRollupResult {
  const spec = hierarchySchemeSpec(input.scheme);
  if (!spec) throw hierarchyError(400, 'hierarchy_unknown_scheme', 'Unknown hierarchy scheme.');
  // The period a value describes sets which children existed then (a 2010 total uses the 2010 divisions).
  let asOf = nowIso();
  try { asOf = resolveAsOf(input.asOf || input.measure.period); } catch { /* a period such as 2023-Q1 is not a date; use now */ }
  const parent = owner.db.prepare('SELECT metadata_json FROM intel_world_memory_objects WHERE id = ? AND deleted_at IS NULL').get(input.parentId) as any;
  if (!parent) throw hierarchyError(404, 'hierarchy_missing_endpoint', 'The parent is not a live record.');
  const metadata = JSON.parse(parent.metadata_json || '{}');
  const declared = metadata?.hierarchyCoverage?.[spec.scheme];
  // Only children at the declared level partition the parent (a city linked straight to a country is not a region).
  const levelOf = new Map<string, string | null>();
  for (const row of owner.db.prepare(`SELECT id, json_extract(metadata_json, '$.hierarchy.level') level FROM intel_world_memory_relations
    INDEXED BY idx_world_memory_relations_hierarchy_parent WHERE target_object_id = ? AND hierarchy_scheme = ?`).all(input.parentId, spec.scheme) as any[]) levelOf.set(String(row.id), row.level ? String(row.level) : null);
  const children = readChildEdges(owner.db, [input.parentId]).filter(edge => edge.scheme === spec.scheme && hierarchyWindowCovers(edge.from, edge.to, asOf)
    && (!declared?.childLevel || levelOf.get(edge.relationId) === declared.childLevel));
  const coverageSourceLive = declared?.sourceId && owner.db.prepare('SELECT 1 FROM intel_world_memory_sources WHERE id = ? AND deleted_at IS NULL').get(declared.sourceId);
  const coverage: HierarchyCoverage | null = declared && coverageSourceLive
    ? { childLevel: declared.childLevel || null, complete: Boolean(declared.complete), expectedCount: Number(declared.expectedCount), asOf: declared.asOf || null, sourceId: String(declared.sourceId) }
    : null;
  return computeHierarchyRollup({ parentId: input.parentId, scheme: spec.scheme, partition: spec.partition, measure: input.measure, coverage,
    childIds: children.map(edge => edge.childId), values: input.values || [] });
}

/** Current accepted parents of many records at once (Neural Map clustering by parent, map level grouping). */
export function readHierarchyParentsBatch(owner: HierarchyReadOwner, objectIds: string[], input: { schemes?: string[]; asOf?: string } = {}) {
  const asOf = resolveAsOf(input.asOf);
  const ids = [...new Set(objectIds.map(String).filter(Boolean))].slice(0, 2_000);
  const parents: Record<string, Array<{ parentId: string; scheme: string; relationId: string; family: HierarchyFamily }>> = {};
  for (const [childId, edges] of readParentEdges(owner.db, ids)) {
    const current = edges.filter(edge => hierarchyWindowCovers(edge.from, edge.to, asOf) && hierarchySchemeAllowed(edge.scheme, input.schemes));
    if (current.length) parents[childId] = current.map(edge => ({ parentId: edge.parentId, scheme: edge.scheme, relationId: edge.relationId, family: edge.family }));
  }
  return { asOf, parents, requested: ids.length };
}

/** Default links from a record to what it is about. Hierarchy edges themselves are excluded. */
export const SCOPE_RECORD_RELATIONS = ['located_at', 'mentions', 'tagged_with', 'reports_on', 'describes_event', 'participates_in', 'acts_on', 'issued_by'];

/** Records linked to a scope member: the record alone unless the scope includes descendants. Each record says which
 * member it links to, through which relation, and how that member is in scope. Feed place filters, Intel Search and
 * Investigations scope with this; no text or name match is used. */
export function readRecordsInHierarchyScope(owner: HierarchyReadOwner, input: { scope: HierarchyScope; relationTypes?: string[]; kinds?: string[]; subtypes?: string[]; limit?: number; offset?: number;
  policyProfile?: WorldMemoryReadPolicyProfile }) {
  const scope = expandHierarchyScope(owner, input.scope);
  const memberMatch = new Map(scope.matches.map(match => [match.objectId, match]));
  const relationTypes = (input.relationTypes?.length ? input.relationTypes : SCOPE_RECORD_RELATIONS).slice(0, 20);
  const limit = Math.max(1, Math.min(input.limit ?? 100, 500)), offset = Math.max(0, input.offset ?? 0);
  const policy = resolveWorldMemoryReadPolicy(input.policyProfile || 'legacy-compatible');
  const byRecord = new Map<string, { objectId: string; label: string; kind: string; subtype: string; updatedAt: string; links: Array<{ memberId: string; relationType: string; relationId: string; scopeMatch: HierarchyScopeMatch; through?: { objectId: string; relationId: string } }> }>();
  const members = scope.objectIds.slice(0, 5_000);
  // A record that names a member (a news place topic `refers_to` the registry place, 28 Nov 2026) stands in for it: what
  // is linked to the topic is linked to the place, one hop, labelled with the topic it came through. Reviewed links only.
  const through = new Map<string, { memberId: string; relationId: string }>();
  for (let index = 0; index < members.length; index += 400) {
    const batch = members.slice(index, index + 400);
    for (const row of owner.db.prepare(`SELECT r.id, r.source_object_id, r.target_object_id FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_target
      WHERE r.target_object_id IN (${marks(batch.length)}) AND r.relation_type = 'refers_to' AND r.deleted_at IS NULL AND r.status = 'verified' AND COALESCE(r.quarantine_status,'clear') = 'clear'`).all(...batch) as any[])
      if (!memberMatch.has(String(row.source_object_id))) through.set(String(row.source_object_id), { memberId: String(row.target_object_id), relationId: String(row.id) });
  }
  const targets = [...members, ...through.keys()];
  for (let index = 0; index < targets.length; index += 400) {
    const batch = targets.slice(index, index + 400);
    const clauses = [`r.target_object_id IN (${marks(batch.length)})`, `r.relation_type IN (${marks(relationTypes.length)})`, 'r.hierarchy_scheme IS NULL', 'r.deleted_at IS NULL',
      `r.status <> 'rejected'`, `COALESCE(r.quarantine_status,'clear') = 'clear'`, LIVE_ENDPOINT_SQL('o')];
    const params: unknown[] = [...batch, ...relationTypes];
    if (input.kinds?.length) { clauses.push(`o.kind IN (${marks(input.kinds.length)})`); params.push(...input.kinds); }
    if (input.subtypes?.length) { clauses.push(`o.subtype IN (${marks(Math.min(20, input.subtypes.length))})`); params.push(...input.subtypes.slice(0, 20)); }
    appendWorldMemoryObjectReadPolicy(clauses, params, 'o', policy);
    const rows = owner.db.prepare(`SELECT r.id relation_id, r.relation_type, r.target_object_id member_id, o.id, o.display_label, o.kind, o.subtype, o.updated_at
      FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_target JOIN intel_world_memory_objects o ON o.id = r.source_object_id
      WHERE ${clauses.join(' AND ')} LIMIT 20000`).all(...params) as any[];
    for (const row of rows) {
      const entry = byRecord.get(row.id) || { objectId: String(row.id), label: String(row.display_label), kind: String(row.kind), subtype: String(row.subtype || ''), updatedAt: String(row.updated_at), links: [] };
      const hop = through.get(String(row.member_id)), memberId = hop ? hop.memberId : String(row.member_id);
      entry.links.push({ memberId, relationType: String(row.relation_type), relationId: String(row.relation_id), scopeMatch: memberMatch.get(memberId)!,
        ...(hop ? { through: { objectId: String(row.member_id), relationId: hop.relationId } } : {}) });
      byRecord.set(row.id, entry);
    }
  }
  const records = [...byRecord.values()].filter(record => !memberMatch.has(record.objectId) && !through.has(record.objectId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.objectId.localeCompare(b.objectId));
  return { scope: { objectId: input.scope.objectId, includeDescendants: scope.includeDescendants, memberCount: scope.objectIds.length, membersRead: members.length,
      closure: scope.closure, truncated: scope.truncated || members.length < scope.objectIds.length },
    relationTypes, records: records.slice(offset, offset + limit), total: records.length, hasMore: offset + limit < records.length };
}

/** An issuer, the organisations under it (subsidiaries, divisions) and the instruments each one issues. Existing
 * issued_by links without a scheme (Stock Desk profiles) count as issuer links; the instrument/issuer distinction stays. */
export function readIssuerFamily(owner: HierarchyReadOwner, issuerId: string, input: { asOf?: string; includeSubsidiaries?: boolean } = {}) {
  const organizations = [{ objectId: issuerId, depth: 0, schemes: [] as string[] }];
  let closure: HierarchyClosureSource | null = null;
  if (input.includeSubsidiaries) {
    const below = readHierarchyDescendants(owner, issuerId, { families: ['organization'], asOf: input.asOf });
    closure = below.closure;
    organizations.push(...below.nodes.map(node => ({ objectId: node.objectId, depth: node.depth, schemes: node.schemes })));
  }
  const ids = organizations.map(org => org.objectId);
  const instruments: Array<{ instrumentId: string; label: string; issuerId: string; relationId: string; scheme: string | null }> = [];
  for (let index = 0; index < ids.length; index += 400) {
    const batch = ids.slice(index, index + 400);
    for (const row of owner.db.prepare(`SELECT r.id, r.source_object_id instrument, r.target_object_id issuer, r.hierarchy_scheme scheme, o.display_label label
      FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_target JOIN intel_world_memory_objects o ON o.id = r.source_object_id
      WHERE r.target_object_id IN (${marks(batch.length)}) AND r.relation_type = 'issued_by' AND r.deleted_at IS NULL AND r.status <> 'rejected'
        AND COALESCE(r.epistemic_status,'provisional') NOT IN ('rejected','superseded','disputed') AND ${LIVE_ENDPOINT_SQL('o')}`).all(...batch) as any[]) {
      instruments.push({ instrumentId: String(row.instrument), label: String(row.label), issuerId: String(row.issuer), relationId: String(row.id), scheme: row.scheme || null });
    }
  }
  return { issuerId, includeSubsidiaries: Boolean(input.includeSubsidiaries), closure, organizations, instruments };
}
