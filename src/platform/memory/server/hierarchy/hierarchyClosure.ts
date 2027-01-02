import type Database from 'better-sqlite3';
import {yieldToForeground} from '../../../../server/foregroundPriority';
import {namedBackgroundWork} from '../../../process/server/backgroundWork';
import {
  HIERARCHY_FAMILIES, HIERARCHY_MAX_DEPTH, MEMORY_HIERARCHY_CONTRACT_VERSION, hierarchySchemeSpec, intersectHierarchyWindows,
  hierarchyWindowCovers, type HierarchyFamily,
} from '../../../../shared/memoryHierarchy';

/** Owner of the derived hierarchy closure (docs/UNIFIED_MEMORY_HIERARCHY_2026-11-27.md section 5).
 *
 * Canonical input: hierarchy edges in intel_world_memory_relations (child = source_object_id, parent =
 * target_object_id, hierarchy_scheme set). Output: intel_world_memory_hierarchy_closure, one row per ancestor,
 * descendant, path scheme set and path validity window, with the shortest depth. Triggers (intel runtime migration
 * 68) put every affected child into intel_world_memory_hierarchy_dirty, whichever code path changed an edge or an
 * endpoint; refreshHierarchyClosure() consumes that queue. Nothing here writes canonical data. */

type Db = Pick<Database.Database, 'prepare' | 'transaction'>;

export const CLOSURE_INCREMENTAL_ROW_CAP = 20_000;
export const CLOSURE_TOTAL_ROW_BUDGET = 2_000_000;
const BATCH = 400;
const rebuilding = new WeakSet<object>();
const scheduled = new WeakSet<object>();

export interface HierarchyEdge { relationId: string; childId: string; parentId: string; scheme: string; family: HierarchyFamily; from: string; to: string; disputed: boolean }
interface ClosureRow { family: HierarchyFamily; ancestorId: string; descendantId: string; depth: number; schemes: string; from: string; to: string }
export type HierarchyClosureStatus = 'ready' | 'over_budget' | 'stale' | 'building';
export interface HierarchyClosureRefresh { mode: 'none' | 'incremental' | 'rebuild' | 'deferred'; dirty: number; affected: number; rowsWritten: number; rowsRemoved: number; cycleObjectIds: string[]; status: HierarchyClosureStatus }
/** Up to this many hierarchy edges, a missing or outdated index is rebuilt in one step; above it, in background slices. */
export const CLOSURE_SYNCHRONOUS_REBUILD_EDGES = 5_000;

/** An accepted edge: not deleted, rejected, disputed, superseded or quarantined. */
export const ACCEPTED_EDGE_SQL = `r.hierarchy_scheme IS NOT NULL AND r.deleted_at IS NULL AND r.status <> 'rejected'
  AND COALESCE(r.epistemic_status,'provisional') NOT IN ('disputed','rejected','superseded')
  AND COALESCE(r.quarantine_status,'clear') = 'clear'`;
/** A reviewable edge: accepted, or disputed (kept, shown, outside the closure). */
export const REVIEWABLE_EDGE_SQL = `r.hierarchy_scheme IS NOT NULL AND r.deleted_at IS NULL AND r.status <> 'rejected'
  AND COALESCE(r.epistemic_status,'provisional') NOT IN ('rejected','superseded')
  AND COALESCE(r.quarantine_status,'clear') = 'clear'`;
/** An edge's end, always joined by its id: "+" keeps the planner from walking every live record to find it. */
export const LIVE_ENDPOINT_SQL = (alias: string) => `+${alias}.deleted_at IS NULL AND COALESCE(${alias}.quarantine_status,'clear') = 'clear'`;

const marks = (count: number) => Array.from({ length: count }, () => '?').join(',');
/** Prepared statements per connection: a rebuild runs one ancestor lookup per edge. */
const statementCache = new WeakMap<object, Map<string, Database.Statement>>();
export function cachedStatement(db: Db, sql: string) {
  let cache = statementCache.get(db);
  if (!cache) { cache = new Map(); statementCache.set(db, cache); }
  let statement = cache.get(sql);
  if (!statement) {
    if (cache.size >= 128) cache.delete(cache.keys().next().value as string);
    statement = db.prepare(sql) as Database.Statement;
    cache.set(sql, statement);
  }
  return statement;
}
const familyMarks = marks(HIERARCHY_FAMILIES.length);
function chunks<T>(items: T[], size = BATCH) { const out: T[][] = []; for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size)); return out; }

function edgeFromRow(row: any): HierarchyEdge | null {
  const spec = hierarchySchemeSpec(row.scheme);
  // Unregistered schemes, or a relation type the scheme does not use, are kept in the relations owner but never
  // enter the closure until registered.
  if (!spec || spec.relationType !== row.relation_type) return null;
  return { relationId: String(row.id), childId: String(row.child), parentId: String(row.parent), scheme: spec.scheme, family: spec.family,
    from: String(row.vf || ''), to: String(row.vt || ''), disputed: String(row.epistemic_status || '') === 'disputed' };
}

const EDGE_COLUMNS = `r.id, r.source_object_id child, r.target_object_id parent, r.relation_type, r.hierarchy_scheme scheme,
  COALESCE(r.valid_from,'') vf, COALESCE(r.valid_to,'') vt, r.epistemic_status`;

/** Accepted (or, with includeDisputed, reviewable) edges of these children, both endpoints live. */
export function readParentEdges(db: Db, childIds: string[], options: { includeDisputed?: boolean } = {}) {
  const out = new Map<string, HierarchyEdge[]>();
  const edgeSql = options.includeDisputed ? REVIEWABLE_EDGE_SQL : ACCEPTED_EDGE_SQL;
  for (const ids of chunks([...new Set(childIds)])) {
    const rows = cachedStatement(db, `SELECT ${EDGE_COLUMNS}
      FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_hierarchy_child
      JOIN intel_world_memory_objects c ON c.id = r.source_object_id
      JOIN intel_world_memory_objects p ON p.id = r.target_object_id
      WHERE r.source_object_id IN (${marks(ids.length)}) AND r.hierarchy_scheme IS NOT NULL AND ${edgeSql}
        AND ${LIVE_ENDPOINT_SQL('c')} AND ${LIVE_ENDPOINT_SQL('p')}`).all(...ids) as any[];
    for (const row of rows) { const edge = edgeFromRow(row); if (edge) out.set(edge.childId, [...(out.get(edge.childId) || []), edge]); }
  }
  return out;
}

export function readChildEdges(db: Db, parentIds: string[], options: { includeDisputed?: boolean; budget?: { remaining: number } } = {}) {
  const out: HierarchyEdge[] = [];
  const edgeSql = options.includeDisputed ? REVIEWABLE_EDGE_SQL : ACCEPTED_EDGE_SQL;
  const budget = options.budget;
  for (const ids of chunks([...new Set(parentIds)])) {
    const rows = cachedStatement(db, `SELECT ${EDGE_COLUMNS}
      FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_hierarchy_parent
      JOIN intel_world_memory_objects c ON c.id = r.source_object_id
      JOIN intel_world_memory_objects p ON p.id = r.target_object_id
      WHERE r.target_object_id IN (${marks(ids.length)}) AND r.hierarchy_scheme IS NOT NULL AND ${edgeSql}
        AND ${LIVE_ENDPOINT_SQL('c')} AND ${LIVE_ENDPOINT_SQL('p')} LIMIT ?`).all(...ids, budget ? budget.remaining + 1 : -1) as any[];
    if (budget) {
      budget.remaining -= rows.length;
      if (budget.remaining < 0) throw new CapExceeded();
    }
    for (const row of rows) { const edge = edgeFromRow(row); if (edge) out.push(edge); }
  }
  return out;
}

function readAncestorRows(db: Db, descendantId: string): ClosureRow[] {
  return (cachedStatement(db, `SELECT family, ancestor_id, descendant_id, depth, schemes, valid_from, valid_to
    FROM intel_world_memory_hierarchy_closure INDEXED BY idx_world_memory_hierarchy_closure_descendant WHERE descendant_id = ?`).all(descendantId) as any[])
    .map(row => ({ family: row.family, ancestorId: row.ancestor_id, descendantId: row.descendant_id, depth: Number(row.depth), schemes: row.schemes, from: row.valid_from, to: row.valid_to }));
}

function closureDescendants(db: Db, ancestorIds: string[], remaining: number) {
  const out = new Set<string>();
  for (const ids of chunks(ancestorIds)) {
    // Bound raw matches before deduplication. One ancestor can cover the entire graph.
    const rows = db.prepare(`SELECT descendant_id id FROM intel_world_memory_hierarchy_closure
      WHERE family IN (${familyMarks}) AND ancestor_id IN (${marks(ids.length)}) LIMIT ?`).all(...HIERARCHY_FAMILIES, ...ids, remaining + 1) as any[];
    remaining -= rows.length;
    if (remaining < 0) throw new CapExceeded();
    for (const row of rows) out.add(String(row.id));
  }
  return out;
}

/** The closure rows of one record from its direct parents' rows. A path never revisits the record itself. */
function computeRows(db: Db, childId: string, edges: HierarchyEdge[]): ClosureRow[] {
  const best = new Map<string, ClosureRow>();
  const add = (row: ClosureRow) => {
    if (row.ancestorId === childId || row.depth > HIERARCHY_MAX_DEPTH) return;
    const key = [row.family, row.ancestorId, row.schemes, row.from, row.to].join('\u0001');
    const existing = best.get(key);
    if (!existing || row.depth < existing.depth) best.set(key, row);
  };
  for (const edge of edges) {
    add({ family: edge.family, ancestorId: edge.parentId, descendantId: childId, depth: 1, schemes: edge.scheme, from: edge.from, to: edge.to });
    for (const above of readAncestorRows(db, edge.parentId)) {
      if (above.family !== edge.family) continue;
      const window = intersectHierarchyWindows({ from: above.from, to: above.to }, { from: edge.from, to: edge.to });
      if (!window) continue;
      const schemes = [...new Set([...above.schemes.split('+'), edge.scheme])].sort().join('+');
      add({ family: edge.family, ancestorId: above.ancestorId, descendantId: childId, depth: above.depth + 1, schemes, from: window.from, to: window.to });
    }
  }
  return [...best.values()];
}

/** Kahn order: a record comes after every parent it has inside `nodes`. Records on a cycle are returned apart. */
function* parentOrderSteps(nodes: Set<string>, edgesByChild: Map<string, HierarchyEdge[]>) {
  let work = 0;
  const ready: string[] = [];
  const pending = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const node of nodes) {
    const inside = [...new Set((edgesByChild.get(node) || []).map(edge => edge.parentId).filter(parent => nodes.has(parent) && parent !== node))];
    if (++work % BATCH === 0) yield;
    pending.set(node, inside.length);
    if (!inside.length) ready.push(node);
    for (const parent of inside) {
      const own = children.get(parent);
      if (own) own.push(node); else children.set(parent, [node]);
    }
  }
  // Insertion order is sufficient for independent roots.
  const order: string[] = [];
  for (let index = 0; index < ready.length; index++) {
    const node = ready[index];
    order.push(node);
    if (++work % BATCH === 0) yield;
    for (const child of children.get(node) || []) {
      if (++work % BATCH === 0) yield;
      const left = (pending.get(child) || 0) - 1;
      pending.set(child, left);
      if (left === 0) ready.push(child);
    }
  }
  const cycle: string[] = [];
  for (const [node, count] of pending) {
    if (++work % BATCH === 0) yield;
    if (count > 0) cycle.push(node);
  }
  return { order, cycle };
}

function parentsFirst(nodes: Set<string>, edgesByChild: Map<string, HierarchyEdge[]>) {
  const steps = parentOrderSteps(nodes, edgesByChild);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

const insertSql = `INSERT OR REPLACE INTO intel_world_memory_hierarchy_closure
  (family, ancestor_id, descendant_id, depth, schemes, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?, ?)`;

class CapExceeded extends Error {}

function writeRows(db: Db, order: string[], edgesByChild: Map<string, HierarchyEdge[]>, cap: number | null, counts: Map<string, number>) {
  const insert = cachedStatement(db, insertSql);
  let written = 0;
  for (const node of order) {
    const rows = computeRows(db, node, edgesByChild.get(node) || []);
    written += rows.length;
    if (cap !== null && written > cap) throw new CapExceeded();
    for (const row of rows) {
      insert.run(row.family, row.ancestorId, row.descendantId, row.depth, row.schemes, row.from, row.to);
      counts.set(row.family, (counts.get(row.family) || 0) + 1);
    }
  }
  return written;
}

function writeState(db: Db, epoch: number, status: HierarchyClosureStatus, detail: Record<string, unknown>, deltas?: Map<string, number>, exactCounts?: Map<string, number>) {
  const at = new Date().toISOString();
  const exact = exactCounts ?? new Map<string, number>();
  if (!deltas && !exactCounts) for (const row of db.prepare(`SELECT family, count(*) n FROM intel_world_memory_hierarchy_closure GROUP BY family`).all() as any[]) exact.set(row.family, Number(row.n));
  const upsert = db.prepare(`INSERT INTO intel_world_memory_hierarchy_state(family, status, row_count, built_epoch, contract_version, detail_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(family) DO UPDATE SET status = excluded.status,
      row_count = CASE WHEN ? THEN intel_world_memory_hierarchy_state.row_count + excluded.row_count ELSE excluded.row_count END,
      built_epoch = excluded.built_epoch, contract_version = excluded.contract_version, detail_json = excluded.detail_json, updated_at = excluded.updated_at`);
  for (const family of HIERARCHY_FAMILIES) {
    const value = deltas ? (deltas.get(family) || 0) : (exact.get(family) || 0);
    upsert.run(family, status, value, epoch, MEMORY_HIERARCHY_CONTRACT_VERSION, JSON.stringify(detail), at, deltas ? 1 : 0);
  }
}

function readEpoch(db: Db) {
  return Number((db.prepare('SELECT value FROM intel_world_memory_graph_revision_cache WHERE id = 1').get() as any)?.value || 0);
}

export function readHierarchyClosureState(db: Db) {
  const rows = db.prepare('SELECT family, status, row_count, built_epoch, contract_version, detail_json, updated_at FROM intel_world_memory_hierarchy_state').all() as any[];
  const dirty = Number((db.prepare('SELECT count(*) n FROM intel_world_memory_hierarchy_dirty').get() as any).n);
  const families = new Map(rows.map(row => [String(row.family), row]));
  const ready = HIERARCHY_FAMILIES.every(family => families.get(family)?.status === 'ready' && families.get(family)?.contract_version === MEMORY_HIERARCHY_CONTRACT_VERSION);
  return {
    dirty, ready: ready && dirty === 0, builtReady: ready,
    families: HIERARCHY_FAMILIES.map(family => {
      const row = families.get(family);
      return { family, status: row ? String(row.status) : 'missing', rowCount: row ? Number(row.row_count) : 0, builtEpoch: row ? Number(row.built_epoch) : 0,
        contractVersion: row ? String(row.contract_version) : null, updatedAt: row ? String(row.updated_at) : null, detail: row ? JSON.parse(row.detail_json || '{}') : {} };
    }),
  };
}

/** Recreate the whole index from the edges. Records on a cycle (possible only through writers that bypass the
 * hierarchy writer, such as a merge) get no closure rows and are listed in the state detail. */
export function rebuildHierarchyClosure(db: Db): HierarchyClosureRefresh {
  if (rebuilding.has(db)) throw Object.assign(new Error('Hierarchy closure is already rebuilding.'), { statusCode: 409 });
  return db.transaction(() => {
    const dirty = Number((db.prepare('SELECT count(*) n FROM intel_world_memory_hierarchy_dirty').get() as any).n);
    const removed = Number(db.prepare('DELETE FROM intel_world_memory_hierarchy_closure').run().changes);
    db.prepare('DELETE FROM intel_world_memory_hierarchy_dirty').run();
    const childIds = (db.prepare(`SELECT DISTINCT r.source_object_id id FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_hierarchy_child
      WHERE r.hierarchy_scheme IS NOT NULL AND ${ACCEPTED_EDGE_SQL}`).all() as any[]).map(row => String(row.id));
    const edgesByChild = readParentEdges(db, childIds);
    const nodes = new Set<string>();
    for (const [child, edges] of edgesByChild) { nodes.add(child); edges.forEach(edge => nodes.add(edge.parentId)); }
    const { order, cycle } = parentsFirst(nodes, edgesByChild);
    const counts = new Map<string, number>();
    let written = 0;
    let status: 'ready' | 'over_budget' = 'ready';
    try { written = writeRows(db, order, edgesByChild, CLOSURE_TOTAL_ROW_BUDGET, counts); }
    catch (error) {
      if (!(error instanceof CapExceeded)) throw error;
      db.prepare('DELETE FROM intel_world_memory_hierarchy_closure').run();
      status = 'over_budget';
    }
    writeState(db, readEpoch(db), status, { cycleObjectIds: cycle.slice(0, 50), cycleCount: cycle.length, mode: 'rebuild', budget: CLOSURE_TOTAL_ROW_BUDGET });
    return { mode: 'rebuild' as const, dirty, affected: nodes.size, rowsWritten: status === 'ready' ? written : 0, rowsRemoved: removed, cycleObjectIds: cycle.slice(0, 50), status };
  })();
}

/** Consume the dirty queue. Rewrites the ancestor rows of each dirty record and of every record below it (old and
 * new graph), parents first. Above CLOSURE_INCREMENTAL_ROW_CAP rows, or when the index was never built for this
 * contract version, the index is rebuilt whole instead. Runs inside the caller's transaction when there is one. */
function hierarchyEdgeCount(db: Db) {
  return Number((db.prepare(`SELECT count(*) n FROM (SELECT 1 FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_hierarchy_child
    WHERE r.hierarchy_scheme IS NOT NULL AND ${ACCEPTED_EDGE_SQL} LIMIT ?)`).get(CLOSURE_SYNCHRONOUS_REBUILD_EDGES + 1) as any).n);
}

/** Leave the rows in place but stop serving them; reads use the labelled walk until a background rebuild finishes.
 * The dirty queue is kept, and drained after the rebuild. */
function markClosureStale(db: Db, reason: string): HierarchyClosureRefresh {
  writeState(db, readEpoch(db), 'stale', { reason, markedAt: new Date().toISOString() }, new Map());
  const dirty = Number((db.prepare('SELECT count(*) n FROM intel_world_memory_hierarchy_dirty').get() as any).n);
  return { mode: 'deferred', dirty, affected: 0, rowsWritten: 0, rowsRemoved: 0, cycleObjectIds: [], status: 'stale' };
}

export function hierarchyClosureNeedsBackgroundRebuild(db: Db) {
  return readHierarchyClosureState(db).families.some(family => family.status === 'stale' || family.status === 'building');
}

export function refreshHierarchyClosure(db: Db, options: { incrementalRowCap?: number; allowSynchronousRebuild?: boolean } = {}): HierarchyClosureRefresh {
  const state = readHierarchyClosureState(db);
  const pending = state.families.find(family => family.status === 'stale' || family.status === 'building');
  if (pending) return { mode: 'deferred', dirty: state.dirty, affected: 0, rowsWritten: 0, rowsRemoved: 0, cycleObjectIds: [], status: pending.status as HierarchyClosureStatus };
  if (!state.builtReady && !state.families.some(family => family.status === 'over_budget')) {
    return options.allowSynchronousRebuild || hierarchyEdgeCount(db) <= CLOSURE_SYNCHRONOUS_REBUILD_EDGES ? rebuildHierarchyClosure(db) : markClosureStale(db, 'index_missing_or_other_contract');
  }
  if (state.families.some(family => family.status === 'over_budget')) {
    // Stay over budget until an explicit or start-up rebuild fits. Reads use the labelled fallback meanwhile; a
    // rebuild per write would make every admission pay for the whole index.
    const dirty = Number(db.prepare('DELETE FROM intel_world_memory_hierarchy_dirty').run().changes);
    return { mode: 'none', dirty, affected: 0, rowsWritten: 0, rowsRemoved: 0, cycleObjectIds: [], status: 'over_budget' };
  }
  const cap = options.incrementalRowCap ?? CLOSURE_INCREMENTAL_ROW_CAP;
  if (state.dirty > cap && !options.allowSynchronousRebuild) return markClosureStale(db, 'incremental_cap');
  const dirtyIds = (db.prepare('SELECT object_id FROM intel_world_memory_hierarchy_dirty').all() as any[]).map(row => String(row.object_id));
  if (!dirtyIds.length) return { mode: 'none', dirty: 0, affected: 0, rowsWritten: 0, rowsRemoved: 0, cycleObjectIds: [], status: 'ready' };
  try {
    return db.transaction(() => {
      // Below each dirty record in the old graph (closure) and the new graph (live child edges).
      const affected = new Set<string>(dirtyIds);
      for (const id of closureDescendants(db, dirtyIds, cap)) affected.add(id);
      if (affected.size > cap) throw new CapExceeded();
      const budget = { remaining: cap };
      let frontier = [...affected];
      while (frontier.length) {
        const next: string[] = [];
        for (const edge of readChildEdges(db, frontier, { budget })) if (!affected.has(edge.childId)) { affected.add(edge.childId); next.push(edge.childId); }
        if (affected.size > cap) throw new CapExceeded();
        frontier = next;
      }
      const ids = [...affected];
      const removedByFamily = new Map<string, number>();
      let removed = 0;
      for (const batch of chunks(ids)) {
        for (const row of db.prepare(`SELECT family, count(*) n FROM intel_world_memory_hierarchy_closure
          WHERE family IN (${familyMarks}) AND descendant_id IN (${marks(batch.length)}) GROUP BY family`).all(...HIERARCHY_FAMILIES, ...batch) as any[]) {
          removedByFamily.set(row.family, (removedByFamily.get(row.family) || 0) + Number(row.n));
        }
        removed += Number(db.prepare(`DELETE FROM intel_world_memory_hierarchy_closure WHERE family IN (${familyMarks}) AND descendant_id IN (${marks(batch.length)})`)
          .run(...HIERARCHY_FAMILIES, ...batch).changes);
      }
      const edgesByChild = readParentEdges(db, ids);
      const { order, cycle } = parentsFirst(affected, edgesByChild);
      const added = new Map<string, number>();
      const written = writeRows(db, order, edgesByChild, cap, added);
      for (const batch of chunks(dirtyIds)) db.prepare(`DELETE FROM intel_world_memory_hierarchy_dirty WHERE object_id IN (${marks(batch.length)})`).run(...batch);
      const deltas = new Map<string, number>();
      for (const family of HIERARCHY_FAMILIES) deltas.set(family, (added.get(family) || 0) - (removedByFamily.get(family) || 0));
      writeState(db, readEpoch(db), 'ready', { cycleObjectIds: cycle.slice(0, 50), cycleCount: cycle.length, mode: 'incremental' }, deltas);
      return { mode: 'incremental' as const, dirty: dirtyIds.length, affected: affected.size, rowsWritten: written, rowsRemoved: removed, cycleObjectIds: cycle.slice(0, 50), status: 'ready' as const };
    })();
  } catch (error) {
    // A write never pays for the whole index: above the cap the index is marked stale and rebuilt in slices.
    if (error instanceof CapExceeded) return options.allowSynchronousRebuild ? rebuildHierarchyClosure(db) : markClosureStale(db, 'incremental_cap');
    throw error;
  }
}

/** Rebuild the derived index in bounded transactions, including clearing the previous index and reading the
 * canonical edges. Status is 'building' meanwhile (reads use the labelled walk; writes only queue). Changes made
 * during the build are in the dirty queue and are applied incrementally at the end. An interrupted build starts
 * again on the next open, keeping the recursive fallback available until then. */
export async function rebuildHierarchyClosureInSlices(db: Db, options: { sliceNodes?: number; pause?: () => Promise<void> } = {}) {
  const isOpen = () => (db as { open?: boolean }).open !== false;
  if (rebuilding.has(db) || !isOpen()) return null;
  rebuilding.add(db);
  const pause = options.pause || (() => yieldToForeground());
  const sliceNodes = Math.max(1, options.sliceNodes ?? 128);
  let maxSliceMs = 0, slices = 0, written = 0;
  const timed = <T>(step: () => T): T => {
    const started = performance.now();
    try { return step(); }
    finally { maxSliceMs = Math.max(maxSliceMs, performance.now() - started); }
  };
  const clearRows = async () => {
    const keys = '(family, ancestor_id, descendant_id, schemes, valid_from, valid_to)';
    const clear = db.prepare(`DELETE FROM intel_world_memory_hierarchy_closure WHERE ${keys} IN
      (SELECT family, ancestor_id, descendant_id, schemes, valid_from, valid_to FROM intel_world_memory_hierarchy_closure LIMIT ?)`);
    while (isOpen()) {
      await pause();
      if (!isOpen()) return false;
      if (timed(() => db.transaction(() => clear.run(1024).changes)()) === 0) return true;
    }
    return false;
  };
  try {
    await pause();
    if (!isOpen()) return null;
    timed(() => db.transaction(() => {
      // Clear the old dirty queue once, before the plan's first read. All later changes remain queued.
      db.prepare('DELETE FROM intel_world_memory_hierarchy_dirty').run();
      writeState(db, readEpoch(db), 'building', { startedAt: new Date().toISOString() }, undefined, new Map());
    })());
    if (!await clearRows()) return null;
    const children = db.prepare(`SELECT DISTINCT r.source_object_id id FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_hierarchy_child
      WHERE r.source_object_id > ? AND r.hierarchy_scheme IS NOT NULL AND ${ACCEPTED_EDGE_SQL} ORDER BY r.source_object_id LIMIT ?`);
    const edgesByChild = new Map<string, HierarchyEdge[]>();
    const nodes = new Set<string>();
    let after = '';
    while (isOpen()) {
      await pause();
      if (!isOpen()) return null;
      const childIds = timed(() => (children.all(after, sliceNodes) as { id: string }[]).map(row => row.id));
      if (!childIds.length) break;
      after = childIds[childIds.length - 1];
      timed(() => {
        for (const [child, edges] of readParentEdges(db, childIds)) {
          edgesByChild.set(child, edges);
          nodes.add(child);
          for (const edge of edges) nodes.add(edge.parentId);
        }
      });
    }
    if (!isOpen()) return null;
    const steps = parentOrderSteps(nodes, edgesByChild);
    let step = timed(() => steps.next());
    while (!step.done) {
      await pause();
      if (!isOpen()) return null;
      step = timed(() => steps.next());
    }
    const plan = step.value;
    const counts = new Map<string, number>();
    for (let index = 0; index < plan.order.length; index += sliceNodes) {
      await pause();
      if (!isOpen()) return null;
      written += timed(() => db.transaction(() => writeRows(db, plan.order.slice(index, index + sliceNodes), edgesByChild, null, counts))());
      slices += 1;
      if (written > CLOSURE_TOTAL_ROW_BUDGET) {
        if (!await clearRows()) return null;
        db.transaction(() => writeState(db, readEpoch(db), 'over_budget', { budget: CLOSURE_TOTAL_ROW_BUDGET, mode: 'sliced_rebuild' }, undefined, new Map()))();
        return { mode: 'rebuild' as const, status: 'over_budget' as const, nodes: nodes.size, rowsWritten: 0, slices, maxSliceMs, cycleObjectIds: plan.cycle.slice(0, 50) };
      }
    }
    if (!isOpen()) return null;
    db.transaction(() => writeState(db, readEpoch(db), 'ready', { cycleObjectIds: plan.cycle.slice(0, 50), cycleCount: plan.cycle.length, mode: 'sliced_rebuild', slices, maxSliceMs: Math.round(maxSliceMs) }, undefined, counts))();
    const drained = refreshHierarchyClosure(db, { allowSynchronousRebuild: false });
    return { mode: 'rebuild' as const, status: drained.status, nodes: nodes.size, rowsWritten: written, slices, maxSliceMs, cycleObjectIds: plan.cycle.slice(0, 50), drained };
  } finally { rebuilding.delete(db); }
}

/** Fire-and-forget background rebuild for a stale index (one at a time per connection). */
export function scheduleHierarchyClosureRebuild(db: Db, log: (message: string) => void = message => console.error(message)) {
  queueRebuild(db, log, 0);
}

function queueRebuild(db: Db, log: (message: string) => void, attempt: number) {
  if (rebuilding.has(db) || scheduled.has(db)) return;
  scheduled.add(db);
  const timer = setTimeout(() => {
    scheduled.delete(db);
    void namedBackgroundWork('hierarchy-closure', async () => {
      if ((db as { open?: boolean }).open === false || !hierarchyClosureNeedsBackgroundRebuild(db)) return;
      const result = await rebuildHierarchyClosureInSlices(db);
      // A burst during planning can itself exceed the incremental cap. Give it two quiet
      // retries without turning sustained churn into an endless rebuild loop.
      if (result?.status === 'stale' && attempt < 2) queueRebuild(db, log, attempt + 1);
    }).catch(error => log('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'hierarchy-closure-rebuild-failed', message: String((error as Error)?.message || error).slice(0, 200) })));
  }, [0, 250, 1000][attempt]);
  timer.unref?.();
}

/** Bounded walk over the edges themselves: the read path while the index is stale, over budget or a read includes
 * disputed edges, and an independent check of the index. Each edge must cover asOf, so a path covers it too. */
export function walkHierarchy(db: Db, input: {
  startId: string; direction: 'down' | 'up'; families: HierarchyFamily[]; schemes?: string[]; asOf: string;
  includeDisputed?: boolean; maxDepth?: number; limit?: number;
}) {
  const maxDepth = Math.max(1, Math.min(input.maxDepth ?? HIERARCHY_MAX_DEPTH, HIERARCHY_MAX_DEPTH));
  const limit = Math.max(1, Math.min(input.limit ?? 5_000, 50_000));
  const found = new Map<string, { depth: number; schemes: Set<string>; disputed: boolean }>();
  let truncated = false;
  // One walk per family: like the index, a path never mixes families (a grouping member's own sub-places are not
  // grouping members). Results merge with the shortest depth.
  for (const family of input.families) {
    if (truncated) break;
    const own = walkOneFamily(db, { ...input, family, maxDepth, limit: limit - found.size });
    for (const [id, entry] of own.found) {
      const existing = found.get(id);
      if (!existing) found.set(id, entry);
      else if (entry.depth < existing.depth) found.set(id, { ...entry, schemes: new Set([...existing.schemes, ...entry.schemes]) });
      else existing.schemes = new Set([...existing.schemes, ...entry.schemes]);
    }
    truncated = own.truncated || found.size >= limit;
  }
  return { found, truncated };
}

function walkOneFamily(db: Db, input: { startId: string; direction: 'down' | 'up'; family: HierarchyFamily; schemes?: string[]; asOf: string; includeDisputed?: boolean; maxDepth: number; limit: number }) {
  const { maxDepth } = input;
  const limit = Math.max(1, input.limit);
  const found = new Map<string, { depth: number; schemes: Set<string>; disputed: boolean }>();
  let frontier = [{ id: input.startId, schemes: new Set<string>(), disputed: false }];
  let truncated = false;
  for (let depth = 1; depth <= maxDepth && frontier.length && !truncated; depth++) {
    const byId = new Map(frontier.map(item => [item.id, item]));
    const edges = input.direction === 'down'
      ? readChildEdges(db, [...byId.keys()], { includeDisputed: input.includeDisputed })
      : [...readParentEdges(db, [...byId.keys()], { includeDisputed: input.includeDisputed }).values()].flat();
    const next: typeof frontier = [];
    for (const edge of edges) {
      if (edge.family !== input.family) continue;
      if (input.schemes?.length && !input.schemes.some(entry => entry === edge.scheme || entry === edge.scheme.split(':')[0])) continue;
      if (!hierarchyWindowCovers(edge.from, edge.to, input.asOf)) continue;
      const fromId = input.direction === 'down' ? edge.parentId : edge.childId;
      const toId = input.direction === 'down' ? edge.childId : edge.parentId;
      if (toId === input.startId || found.has(toId)) continue;
      const via = byId.get(fromId)!;
      const entry = { depth, schemes: new Set([...via.schemes, edge.scheme]), disputed: via.disputed || edge.disputed };
      found.set(toId, entry);
      next.push({ id: toId, schemes: entry.schemes, disputed: entry.disputed });
      if (found.size >= limit) { truncated = true; break; }
    }
    frontier = next;
  }
  return { found, truncated };
}
