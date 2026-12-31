import type Database from 'better-sqlite3';
import { codecDictionaries, decodePayload, encodePayload, type DictionaryLookup } from './payloadCodec';

/** Per-source graph rows, one GZ1 value per source (27 Nov 2026).
 *
 * Every ingested source keeps the graph `buildWorldMemoryGraph` derived from it (source, chunk, app, scope, tag,
 * entity and event nodes, and the edges between them). Canonical records and relations are materialised from that
 * graph at ingest; the per-source rows themselves are read only one source at a time: the unchanged-ingest reply, the
 * v1 export bundle, the legacy graph read (bounded to a chosen source list) and status counts. On the operator's
 * profile they held 515k node rows and 728k edge rows: 486 MiB of rows plus 294 MiB of indexes, 30% of the store.
 * Stored as one compressed value per source they take about 59 MiB (measured 10.4:1 on a 3,000-source sample).
 *
 * `intel_world_memory_source_graphs` holds the value; the old `intel_world_memory_nodes` / `_edges` tables stay as the
 * legacy home of sources not yet converted. Readers go through `readSourceGraphs`, which returns the exact stored
 * rows (same columns and values) from whichever home a source is in. Conversion is lossless and checked: a source's
 * rows are removed only after its stored value decodes to rows identical to the originals; a source that does not
 * round-trip keeps its rows. Withdrawal is unchanged: deleting a source cascades to its graph value. */
export const SOURCE_GRAPH_TABLE = 'intel_world_memory_source_graphs';
const FORMAT = 1;

export type SourceGraphNodeRow = { id: string; source_id: string; node_key: string; label: string; kind: string; weight: number; metadata_json: string; created_at: string; updated_at: string };
export type SourceGraphEdgeRow = { id: string; source_id: string; source_node_key: string; target_node_key: string; relation: string; weight: number; metadata_json: string; created_at: string; updated_at: string };
export type SourceGraphRows = { nodes: SourceGraphNodeRow[]; edges: SourceGraphEdgeRow[] };

// Row columns in table order; the stored arrays leave out `source_id`, which is the value's key.
const NODE_ROW = ['id', 'source_id', 'node_key', 'label', 'kind', 'weight', 'metadata_json', 'created_at', 'updated_at'] as const;
const EDGE_ROW = ['id', 'source_id', 'source_node_key', 'target_node_key', 'relation', 'weight', 'metadata_json', 'created_at', 'updated_at'] as const;
const NODE_COLUMNS = NODE_ROW.filter(column => column !== 'source_id');
const EDGE_COLUMNS = EDGE_ROW.filter(column => column !== 'source_id');
const NODE_SELECT = NODE_ROW.join(', ');
const EDGE_SELECT = EDGE_ROW.join(', ');
const ID_BATCH = 400;

const lookups = new WeakMap<Database.Database, DictionaryLookup>();
const dictionariesFor = (db: Database.Database) => {
  let lookup = lookups.get(db);
  if (!lookup) { lookup = codecDictionaries(db); lookups.set(db, lookup); }
  return lookup;
};
const tableReady = (db: Database.Database) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(SOURCE_GRAPH_TABLE));
const chunks = <T>(values: T[], size: number) => Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, index * size + size));

/** The stored text of one source's graph: rows as value arrays in a fixed column order; `source_id` is the key. */
export function sourceGraphText(rows: SourceGraphRows) {
  return JSON.stringify({ v: FORMAT, nodes: rows.nodes.map(row => NODE_COLUMNS.map(column => row[column])), edges: rows.edges.map(row => EDGE_COLUMNS.map(column => row[column])) });
}

export function rowsFromSourceGraphText(sourceId: string, text: string): SourceGraphRows {
  const value = JSON.parse(text) as { v?: number; nodes?: unknown[][]; edges?: unknown[][] };
  if (value?.v !== FORMAT || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) throw Error(`Source graph ${sourceId} has an unknown stored format.`);
  const row = (layout: readonly string[], values: unknown[]) => {
    if (!Array.isArray(values) || values.length !== layout.length - 1) throw Error(`Source graph ${sourceId} has a damaged row.`);
    let next = 0;
    return Object.fromEntries(layout.map(column => [column, column === 'source_id' ? sourceId : values[next++]]));
  };
  return { nodes: value.nodes.map(values => row(NODE_ROW, values) as SourceGraphNodeRow), edges: value.edges.map(values => row(EDGE_ROW, values) as SourceGraphEdgeRow) };
}

/** Rows exactly as the old per-row upserts left them for one build: a later duplicate key updates the earlier row's
 * values (label/kind/weight/metadata for nodes; weight/metadata for edges) and keeps its id, creation time and place. */
export function sourceGraphRowsFromBuild(sourceId: string, graph: { nodes: Array<{ id: string; nodeKey: string; label: string; kind: string; weight: number; metadata?: Record<string, unknown> }>; edges: Array<{ id: string; sourceNodeKey: string; targetNodeKey: string; relation: string; weight: number; metadata?: Record<string, unknown> }> }, at: string): SourceGraphRows {
  const nodes = new Map<string, SourceGraphNodeRow>(), edges = new Map<string, SourceGraphEdgeRow>();
  for (const node of graph.nodes) {
    const metadata = JSON.stringify(node.metadata || {}), existing = nodes.get(node.nodeKey);
    if (existing) Object.assign(existing, { label: node.label, kind: node.kind, weight: node.weight, metadata_json: metadata, updated_at: at });
    else nodes.set(node.nodeKey, { id: node.id, source_id: sourceId, node_key: node.nodeKey, label: node.label, kind: node.kind, weight: node.weight, metadata_json: metadata, created_at: at, updated_at: at });
  }
  for (const edge of graph.edges) {
    const key = JSON.stringify([edge.sourceNodeKey, edge.targetNodeKey, edge.relation]), metadata = JSON.stringify(edge.metadata || {}), existing = edges.get(key);
    if (existing) Object.assign(existing, { weight: edge.weight, metadata_json: metadata, updated_at: at });
    else edges.set(key, { id: edge.id, source_id: sourceId, source_node_key: edge.sourceNodeKey, target_node_key: edge.targetNodeKey, relation: edge.relation, weight: edge.weight, metadata_json: metadata, created_at: at, updated_at: at });
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** Replaces one source's graph (call inside the ingest transaction). Legacy rows for the source are removed. */
export function writeSourceGraph(db: Database.Database, sourceId: string, rows: SourceGraphRows, at: string) {
  const text = sourceGraphText(rows), value = encodePayload(text);
  db.prepare('DELETE FROM intel_world_memory_edges WHERE source_id = ?').run(sourceId);
  db.prepare('DELETE FROM intel_world_memory_nodes WHERE source_id = ?').run(sourceId);
  db.prepare(`INSERT INTO ${SOURCE_GRAPH_TABLE}(source_id, graph_z, node_count, edge_count, plain_bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_id) DO UPDATE SET graph_z = excluded.graph_z, node_count = excluded.node_count, edge_count = excluded.edge_count,
      plain_bytes = excluded.plain_bytes, updated_at = excluded.updated_at`).run(sourceId, value, rows.nodes.length, rows.edges.length, Buffer.byteLength(text, 'utf8'), at);
  return { plainBytes: Buffer.byteLength(text, 'utf8'), storedBytes: value.length };
}

/** The graph rows of each listed source (missing sources are absent from the map), from the compressed value or,
 * for a source not converted yet, from the legacy row tables. Values are the stored ones, unchanged. */
export function readSourceGraphs(db: Database.Database, sourceIds: string[]): Map<string, SourceGraphRows> {
  const result = new Map<string, SourceGraphRows>(), ids = [...new Set(sourceIds.filter(Boolean))];
  if (!ids.length) return result;
  const lookup = dictionariesFor(db), ready = tableReady(db);
  for (const batch of chunks(ids, ID_BATCH)) {
    const marks = batch.map(() => '?').join(',');
    if (ready) for (const row of db.prepare(`SELECT source_id, graph_z FROM ${SOURCE_GRAPH_TABLE} WHERE source_id IN (${marks})`).all(...batch) as Array<{ source_id: string; graph_z: Buffer }>) {
      result.set(row.source_id, rowsFromSourceGraphText(row.source_id, decodePayload(row.graph_z, lookup)));
    }
    const legacy = batch.filter(id => !result.has(id));
    if (!legacy.length) continue;
    const legacyMarks = legacy.map(() => '?').join(',');
    for (const row of db.prepare(`SELECT ${NODE_SELECT} FROM intel_world_memory_nodes WHERE source_id IN (${legacyMarks}) ORDER BY rowid`).all(...legacy) as SourceGraphNodeRow[]) {
      const entry = result.get(row.source_id) || { nodes: [], edges: [] };
      entry.nodes.push(row); result.set(row.source_id, entry);
    }
    for (const row of db.prepare(`SELECT ${EDGE_SELECT} FROM intel_world_memory_edges WHERE source_id IN (${legacyMarks}) ORDER BY rowid`).all(...legacy) as SourceGraphEdgeRow[]) {
      const entry = result.get(row.source_id) || { nodes: [], edges: [] };
      entry.edges.push(row); result.set(row.source_id, entry);
    }
  }
  return result;
}

/** Row totals across both homes (status counts); read from stored counts, never by decoding. */
export function sourceGraphTotals(db: Database.Database) {
  const count = (sql: string) => Number((db.prepare(sql).get() as { n: number | null } | undefined)?.n || 0);
  const stored = tableReady(db) ? db.prepare(`SELECT COALESCE(SUM(node_count), 0) nodes, COALESCE(SUM(edge_count), 0) edges FROM ${SOURCE_GRAPH_TABLE}`).get() as { nodes: number; edges: number } : { nodes: 0, edges: 0 };
  return { nodes: Number(stored.nodes) + count('SELECT COUNT(*) n FROM intel_world_memory_nodes'), edges: Number(stored.edges) + count('SELECT COUNT(*) n FROM intel_world_memory_edges') };
}

/** True when both row sets hold the same rows in the same order with identical column values (Object.is: -0 and NaN,
 * which JSON cannot keep, count as different). */
export function sameRows(a: SourceGraphRows, b: SourceGraphRows) {
  const same = (layout: readonly string[], left: Array<Record<string, unknown>>, right: Array<Record<string, unknown>>) =>
    left.length === right.length && left.every((row, index) => layout.every(column => Object.is(row[column], right[index][column])));
  return same(NODE_ROW, a.nodes, b.nodes) && same(EDGE_ROW, a.edges, b.edges);
}

export type SourceGraphMigration = { scanned: number; converted: number; kept: number; plainBytes: number; storedBytes: number; rowsRemoved: number; checkpoints: number; complete: boolean; cursor: number; stoppedBy?: 'signal' | 'deadline' };

/** Moves legacy per-row graphs into one value per source, a few sources per short transaction, from `after`
 * (a source rowid) onwards. A source's rows are deleted only when its value decodes to identical rows; one that does
 * not (for example a non-finite weight JSON cannot hold) keeps its rows and is counted in `kept`. */
export async function migrateSourceGraphs(db: Database.Database, options: { after?: number; batchSources?: number; targetMs?: number; pauseMs?: number; deadline?: number; signal?: AbortSignal;
  /** Given when the caller turned this connection's automatic checkpoint off: called between transactions every
   * `checkpointEverySources` converted sources, and once at the end. */
  checkpoint?: () => Promise<unknown>; checkpointEverySources?: number } = {}): Promise<SourceGraphMigration> {
  // Each transaction blocks the app's server while it runs. Measured on a copy of the operator's store (27 Nov), a fixed
  // 10 sources took 55 ms at the median and 162 ms at p95 (cold pages, seven indexes per deleted row). So the batch
  // adapts: halve it after a transaction over 1.5x the target, grow it after one under half the target. One source is
  // the floor; a single very large source can still exceed the target.
  const targetMs = Math.max(5, options.targetMs ?? 40), maxBatch = Math.max(1, Math.min(500, options.batchSources ?? 20)), pauseMs = options.pauseMs ?? 25;
  let batchSources = Math.min(maxBatch, 4);
  // Deleting a source's rows touches pages in seven indexes: 7.7 GB of write-ahead log for 32,161 sources with no
  // checkpoint, measured on a fresh copy of the operator's store. With the connection's automatic checkpoint on, those
  // checkpoints ran inside commits (p99 278 ms, one 3.6 s). With a worker checkpoint every 800 sources instead:
  // p50 30 ms, p95 63, p99 110, max 496; the log peaked at 421 MB. Every 400 sources halves that peak.
  const checkpointEvery = Math.max(1, options.checkpointEverySources ?? 400);
  let sinceCheckpoint = 0;
  const settle = async (value: SourceGraphMigration) => {
    if (options.checkpoint && sinceCheckpoint > 0 && value.stoppedBy !== 'signal') { await options.checkpoint(); value.checkpoints++; }
    return value;
  };
  const result: SourceGraphMigration = { scanned: 0, converted: 0, kept: 0, plainBytes: 0, storedBytes: 0, rowsRemoved: 0, checkpoints: 0, complete: false, cursor: options.after ?? 0 };
  if (!tableReady(db)) return { ...result, complete: true };
  const last = Number((db.prepare('SELECT COALESCE(MAX(rowid), 0) n FROM intel_world_memory_sources').get() as { n: number }).n);
  const page = db.prepare('SELECT rowid, id FROM intel_world_memory_sources WHERE rowid > ? ORDER BY rowid LIMIT ?');
  const hasRows = db.prepare('SELECT EXISTS(SELECT 1 FROM intel_world_memory_nodes WHERE source_id = ?) OR EXISTS(SELECT 1 FROM intel_world_memory_edges WHERE source_id = ?) AS n');
  const hasValue = db.prepare(`SELECT 1 FROM ${SOURCE_GRAPH_TABLE} WHERE source_id = ?`);
  const nodesOf = db.prepare(`SELECT ${NODE_SELECT} FROM intel_world_memory_nodes WHERE source_id = ? ORDER BY rowid`);
  const edgesOf = db.prepare(`SELECT ${EDGE_SELECT} FROM intel_world_memory_edges WHERE source_id = ? ORDER BY rowid`);
  const insert = db.prepare(`INSERT INTO ${SOURCE_GRAPH_TABLE}(source_id, graph_z, node_count, edge_count, plain_bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const removeNodes = db.prepare('DELETE FROM intel_world_memory_nodes WHERE source_id = ?'), removeEdges = db.prepare('DELETE FROM intel_world_memory_edges WHERE source_id = ?');
  const lookup = dictionariesFor(db);
  for (;;) {
    if (options.signal?.aborted) return { ...result, stoppedBy: 'signal' };
    if (options.deadline !== undefined && Date.now() >= options.deadline) return settle({ ...result, stoppedBy: 'deadline' });
    const startedAt = performance.now(), convertedBefore = result.converted;
    const done = db.transaction(() => {
      const sources = page.all(result.cursor, batchSources) as Array<{ rowid: number; id: string }>;
      for (const source of sources) {
        result.scanned++;
        if (!(hasRows.get(source.id, source.id) as { n: number }).n) continue;
        // A source re-ingested since it was listed already has a value; its leftover legacy rows cannot exist (the
        // ingest write removes them), but never let a stale row set overwrite a newer value.
        if (hasValue.get(source.id)) continue;
        const rows: SourceGraphRows = { nodes: nodesOf.all(source.id) as SourceGraphNodeRow[], edges: edgesOf.all(source.id) as SourceGraphEdgeRow[] };
        const text = sourceGraphText(rows), value = encodePayload(text);
        let identical = false;
        try { identical = sameRows(rowsFromSourceGraphText(source.id, decodePayload(value, lookup)), rows); } catch { identical = false; }
        if (!identical) { result.kept++; continue; }
        insert.run(source.id, value, rows.nodes.length, rows.edges.length, Buffer.byteLength(text, 'utf8'), new Date().toISOString());
        result.rowsRemoved += removeEdges.run(source.id).changes + removeNodes.run(source.id).changes;
        result.converted++;
        result.plainBytes += Buffer.byteLength(text, 'utf8');
        result.storedBytes += value.length;
      }
      result.cursor = sources.length ? sources[sources.length - 1].rowid : last;
      return sources.length < batchSources || result.cursor >= last;
    })();
    sinceCheckpoint += result.converted - convertedBefore;
    if (done) return settle({ ...result, complete: true });
    const elapsed = performance.now() - startedAt;
    if (options.checkpoint && sinceCheckpoint >= checkpointEvery) { await options.checkpoint(); result.checkpoints++; sinceCheckpoint = 0; }
    if (elapsed > targetMs * 1.5) batchSources = Math.max(1, Math.floor(batchSources / 2));
    else if (elapsed < targetMs / 2) batchSources = Math.min(maxBatch, batchSources + 2);
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}
