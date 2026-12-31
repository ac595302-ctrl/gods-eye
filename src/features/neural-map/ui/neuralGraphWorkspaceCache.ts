import {normalizeMemoryGraphSelections,type MemoryGraphSelection} from '../../../shared/memoryGraphSelection';
import type { WorldMemoryEdge, WorldMemoryGraphDiagnostics, WorldMemoryNode } from '../../../types/worldMemory';

export type NeuralGraphWorkspaceCacheMeta = {
  totalEligible: number | null;
  nextCursor?: string;
  hasMore: boolean;
  diagnostics?: WorldMemoryGraphDiagnostics;
  graphRevision?: number;
  queryFingerprint?: string;
  policyFingerprint?: string;
  returnedSeeds?: number;
  returnedContext?: number;
  supportingSources?: number;
  /**
   * Local request authority used before an opaque server fingerprint is
   * available. A cache entry may only cross a workspace switch when the
   * operator-visible query, source scope, and policy still match exactly.
   */
  requestKey?: string;
  loadedQuery?: string;
  loadedSelections?:MemoryGraphSelection[];
  connectionsIncomplete?: boolean;
  /** Unknown legacy snapshots cannot certify that a first-page re-read keeps all held records. */
  loadedPageCount?: number;
  loadedNodeLimit?: number;
};

export type NeuralGraphWorkspaceCacheEntry = {
  graph: { nodes: WorldMemoryNode[]; edges: WorldMemoryEdge[] };
  meta: NeuralGraphWorkspaceCacheMeta;
  hasLoaded: boolean;
  freshness?: 'fresh' | 'stale-revision' | 'unverified';
};

export type NeuralGraphWorkspaceRestoreIdentity = {
  graphRevision?: number | null;
  queryFingerprint?: string;
  policyFingerprint?: string;
  requestKey?: string;
};

const cache = new Map<string, NeuralGraphWorkspaceCacheEntry>();
const MAX_CACHED_WORKSPACES = 8;
const MAX_CACHED_GRAPH_ITEMS = 12_000;
const MAX_CACHED_GRAPH_BYTES = 24 * 1024 * 1024;
const costs = new WeakMap<NeuralGraphWorkspaceCacheEntry['graph'], number>();
const entryBytes = new Map<string, number>();
const recordCosts = new WeakMap<object, number>();
const arrayCosts = new WeakMap<readonly object[], { length: number; bytes: number }>();
function recordArrayBytes(records: readonly object[]) {
  const previous = arrayCosts.get(records);
  if (previous?.length === records.length) return previous.bytes;
  let bytes = records.length * 16;
  for (const record of records) {
    const cost = recordCosts.get(record) ?? neuralGraphRetainedBytes(record);
    recordCosts.set(record, cost);
    bytes += cost;
  }
  arrayCosts.set(records, { length: records.length, bytes });
  return bytes;
}
function graphBytes(graph: NeuralGraphWorkspaceCacheEntry['graph']) {
  // The stable node array is shared by successive connection pages. Do not
  // visit all its records or allocate a combined array again for every page.
  return 96 + recordArrayBytes(graph.nodes) + recordArrayBytes(graph.edges);
}

// Conservative retained-data accounting includes string storage and object
// overhead, without allocating a second huge JSON string on the UI thread.
export function neuralGraphRetainedBytes(value: unknown, seen = new WeakSet<object>()): number {
  if (typeof value === 'string') return 24 + value.length * 2;
  if (value == null || typeof value !== 'object') return 8;
  if (seen.has(value)) return 0;
  seen.add(value);
  return 48 + Object.entries(value).reduce((sum, [key, item]) => sum + key.length * 2 + neuralGraphRetainedBytes(item, seen), 0);
}

export function neuralGraphCacheUsage() {
  return { workspaces: cache.size, items: cachedGraphItemCount(), bytes: [...entryBytes.values()].reduce((a, b) => a + b, 0) };
}

function cachedGraphItemCount() {
  let total = 0;
  for (const entry of cache.values()) total += entry.graph.nodes.length + entry.graph.edges.length;
  return total;
}

function touchWorkspace(workspaceId: string, entry: NeuralGraphWorkspaceCacheEntry) {
  cache.delete(workspaceId);
  cache.set(workspaceId, entry);
}

export function neuralGraphRequestKey(input: {
  provenance?:import("../../../shared/memoryProvenance").MemoryProvenanceFilter;
  selections?:MemoryGraphSelection[];
  objectIds?:string[];
  query?: string;
  isIsolated?: boolean;
  sourceIds?: string[];
  policyProfile?: string;
}) {
  const query = String(input.query || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const sourceScope = input.isIsolated
    ? Array.from(new Set((input.sourceIds || []).map(String).filter(Boolean))).sort()
    : '*';
  const selections = input.selections?.length ? normalizeMemoryGraphSelections(input.selections) : undefined;
  return JSON.stringify({
    ...(selections ? { selections,
      ...(selections.some(item => item.objectId) ? { selectionOrdering: 'explicit-records-first-v1' } : {}),
    } : {}),
    ...(input.objectIds?.length?{objectIds:[...new Set(input.objectIds)].sort()}:{}),
    query,
    sourceScope,
    ...(input.provenance?{provenance:input.provenance}:{}),
    policyProfile: String(input.policyProfile || 'investigative'),
  });
}

export function rememberNeuralGraphWorkspace(workspaceId: string, entry: NeuralGraphWorkspaceCacheEntry) {
  const bytes = costs.get(entry.graph) ?? graphBytes(entry.graph);
  costs.set(entry.graph, bytes);
  // Disk snapshots are an optimization over canonical data, never a replacement
  // for workspace metadata, scope, drafts, or the canonical database.
  if (!entry.meta.connectionsIncomplete) void saveNeuralGraphSnapshot(workspaceId, entry, bytes);
  if (bytes > MAX_CACHED_GRAPH_BYTES || entry.graph.nodes.length + entry.graph.edges.length > MAX_CACHED_GRAPH_ITEMS) {
    cache.delete(workspaceId);
    entryBytes.delete(workspaceId);
    return;
  }
  touchWorkspace(workspaceId, entry);
  entryBytes.set(workspaceId, bytes);
  while (
    cache.size > 0
    && (cache.size > MAX_CACHED_WORKSPACES || cachedGraphItemCount() > MAX_CACHED_GRAPH_ITEMS || neuralGraphCacheUsage().bytes > MAX_CACHED_GRAPH_BYTES)
  ) {
    const oldestWorkspaceId = cache.keys().next().value;
    if (typeof oldestWorkspaceId !== 'string') break;
    cache.delete(oldestWorkspaceId);
    entryBytes.delete(oldestWorkspaceId);
  }
}

export function restoreNeuralGraphWorkspace(
  workspaceId: string,
  currentRevision?: number | null | NeuralGraphWorkspaceRestoreIdentity,
): NeuralGraphWorkspaceCacheEntry | null {
  const cached = cache.get(workspaceId);
  if (!cached) return null;
  const identity = currentRevision !== null && typeof currentRevision === 'object'
    ? currentRevision
    : { graphRevision: typeof currentRevision === 'number' ? currentRevision : undefined };
  if (identity.requestKey != null && cached.meta.requestKey !== identity.requestKey) {
    cache.delete(workspaceId);
    entryBytes.delete(workspaceId);
    return null;
  }
  if (
    identity.policyFingerprint != null
    && identity.policyFingerprint !== cached.meta.policyFingerprint
  ) {
    cache.delete(workspaceId);
    entryBytes.delete(workspaceId);
    return null;
  }
  if (
    identity.queryFingerprint != null
    && identity.queryFingerprint !== cached.meta.queryFingerprint
  ) {
    cache.delete(workspaceId);
    entryBytes.delete(workspaceId);
    return null;
  }
  const cachedRevision = cached.meta.graphRevision;
  if (typeof identity.graphRevision === 'number' && typeof cachedRevision !== 'number') {
    const unverified = { ...cached, freshness: 'unverified' as const };
    touchWorkspace(workspaceId, unverified);
    return unverified;
  }
  if (typeof identity.graphRevision === 'number' && typeof cachedRevision === 'number' && cachedRevision !== identity.graphRevision) {
    // The same workspace/query/policy remains useful while the operator decides
    // whether to pay for another bounded graph load. Callers must label it.
    const stale = { ...cached, freshness: 'stale-revision' as const };
    touchWorkspace(workspaceId, stale);
    return stale;
  }
  const restored = typeof identity.graphRevision === 'number'
    ? { ...cached, freshness: 'fresh' as const }
    : cached;
  touchWorkspace(workspaceId, restored);
  return restored;
}

/** Mount restore must not overwrite a Load that already claimed this Neural Map instance. */
export function shouldApplyNeuralGraphSessionRestore(
  sessionRestoreAllowed: boolean,
  restored: NeuralGraphWorkspaceCacheEntry | null,
): restored is NeuralGraphWorkspaceCacheEntry {
  return sessionRestoreAllowed && restored != null;
}

export function forgetNeuralGraphWorkspace(workspaceId: string) {
  cache.delete(workspaceId);
  entryBytes.delete(workspaceId);
  savedSnapshots.delete(workspaceId);
  cancelPendingSnapshot(workspaceId);
  cancelScheduledSnapshot(workspaceId);
  if (typeof indexedDB === 'undefined') return;
  const forgotten = { deleting: false };
  forgottenSnapshots.set(workspaceId, forgotten);
  void openSnapshotDb().then(db => { if (db) deleteForgottenSnapshot(db, workspaceId, forgotten); });
}

export function clearNeuralGraphWorkspaceCache() {
  cache.clear();
  entryBytes.clear();
}

let snapshotDb: Promise<IDBDatabase | null> | undefined;
function openSnapshotDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (snapshotDb) return snapshotDb;
  let resolve!: (db: IDBDatabase | null) => void;
  const opening = new Promise<IDBDatabase | null>(finish => { resolve = finish; });
  snapshotDb = opening;
  const fail = () => { if (snapshotDb === opening) snapshotDb = undefined; resolve(null); };
  try {
    const request = indexedDB.open('gods-eye-neural-graph-cache', 2);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        request.result.createObjectStore('graphs', { keyPath: 'workspaceId' });
        request.result.createObjectStore('metadata', { keyPath: 'workspaceId' });
      }
      request.result.createObjectStore('graphChunks', { keyPath: ['workspaceId', 'index'] });
    };
    request.onsuccess = () => {
      const db = request.result;
      // Forget can arrive while another window holds v1 open. Queue its
      // deletion before making the upgraded database available to restores.
      for (const [id, forgotten] of forgottenSnapshots) deleteForgottenSnapshot(db, id, forgotten);
      // A v1 connection in another window can delay an upgrade. Calls during
      // that wait may fall back to canonical reads, and later calls must use
      // the newly opened database even if the initial promise resolved null.
      const ready = Promise.resolve(db);
      snapshotDb = ready;
      const release = () => { if (snapshotDb === ready) snapshotDb = undefined; };
      db.onversionchange = () => { db.close(); release(); };
      db.onclose = release;
      resolve(db);
    };
    request.onerror = fail;
    request.onblocked = () => resolve(null);
  } catch { fail(); }
  return opening;
}

type SnapshotGraph = NeuralGraphWorkspaceCacheEntry['graph'];
type ChunkedSnapshot = {
  workspaceId: string;
  savedAt: number;
  entry: Omit<NeuralGraphWorkspaceCacheEntry, 'graph'>;
  nodeCount: number;
  edgeCount: number;
};
type SnapshotChunk = { workspaceId: string; index: number } & (
  { kind: 'nodes'; records: WorldMemoryNode[] } | { kind: 'edges'; records: WorldMemoryEdge[] }
);
type PendingSnapshot = { graph: object; meta: object; transaction?: IDBTransaction };
const savedSnapshots = new Map<string, { graph: WeakRef<object>; meta: WeakRef<object> }>();
const pendingSnapshots = new Map<string, PendingSnapshot>();
// Only workspace IDs (no graph payload) remain if storage is temporarily
// unavailable. Restore refuses these snapshots until deletion or replacement.
const forgottenSnapshots = new Map<string, { deleting: boolean }>();
const sameSnapshot = (workspaceId: string, entry: NeuralGraphWorkspaceCacheEntry) => {
  const saved = savedSnapshots.get(workspaceId);
  return saved?.graph.deref() === entry.graph && saved.meta.deref() === entry.meta;
};
const chunkRange = (workspaceId: string) => IDBKeyRange.bound([workspaceId, 0], [workspaceId, Number.MAX_SAFE_INTEGER]);
function deleteSnapshot(transaction: IDBTransaction, workspaceId: string) {
  transaction.objectStore('graphs').delete(workspaceId);
  transaction.objectStore('metadata').delete(workspaceId);
  transaction.objectStore('graphChunks').delete(chunkRange(workspaceId));
}
function deleteForgottenSnapshot(db: IDBDatabase, workspaceId: string, forgotten: { deleting: boolean }) {
  if (forgotten.deleting || forgottenSnapshots.get(workspaceId) !== forgotten) return;
  let transaction: IDBTransaction | undefined;
  try {
    transaction = db.transaction(['graphs', 'metadata', 'graphChunks'], 'readwrite');
    forgotten.deleting = true;
    transaction.oncomplete = () => {
      if (forgottenSnapshots.get(workspaceId) === forgotten) forgottenSnapshots.delete(workspaceId);
    };
    transaction.onabort = () => { forgotten.deleting = false; };
    transaction.onerror = () => { forgotten.deleting = false; };
    deleteSnapshot(transaction, workspaceId);
  } catch {
    forgotten.deleting = false;
    try { transaction?.abort(); } catch { /* Already inactive. */ }
  }
}
function cancelPendingSnapshot(workspaceId: string) {
  const pending = pendingSnapshots.get(workspaceId);
  pendingSnapshots.delete(workspaceId);
  try { pending?.transaction?.abort(); } catch { /* Already committed or aborted. */ }
}
// IndexedDB clones each value synchronously on the UI thread. A large snapshot
// is written one bounded chunk per request-success callback, all in a single
// transaction. The prior complete snapshot remains recoverable if a write is
// superseded, interrupted or fails. Small and legacy entries retain their format.
const SNAPSHOT_CHUNK_BYTES = 512 * 1024;
const SNAPSHOT_CHUNK_ITEMS = 1000;
const CHUNKED_SNAPSHOT_BYTES = 2 * 1024 * 1024;
function chunkGraphSnapshot(store: IDBObjectStore, workspaceId: string, graph: SnapshotGraph, complete: () => void) {
  let kind: 'nodes' | 'edges' = 'nodes';
  let offset = 0, index = 0;
  const next = () => {
    try {
      if (kind === 'nodes' && offset === graph.nodes.length) { kind = 'edges'; offset = 0; }
      const records = graph[kind];
      if (offset === records.length) { complete(); return; }
      const start = offset;
      let bytes = 0;
      while (offset < records.length && offset - start < SNAPSHOT_CHUNK_ITEMS) {
        const record = records[offset];
        const cost = recordCosts.get(record) ?? neuralGraphRetainedBytes(record);
        if (offset > start && bytes + cost > SNAPSHOT_CHUNK_BYTES) break;
        bytes += cost;
        offset += 1;
      }
      const request = store.put({ workspaceId, index: index++, kind, records: records.slice(start, offset) });
      request.onsuccess = next;
    } catch {
      // Quota and structured-clone failures retire the entire replacement.
      try { store.transaction.abort(); } catch { /* Already inactive. */ }
    }
  };
  next();
}
// Wait until the graph is stable briefly and the browser is idle so a burst
// of pages costs one write. This is a disposable cache of canonical records.
const SNAPSHOT_SETTLE_MS = 800;
const MAX_SNAPSHOT_WORKSPACES = 8;
const scheduledSnapshots = new Map<string, () => void>();
function cancelScheduledSnapshot(workspaceId: string) { scheduledSnapshots.get(workspaceId)?.(); scheduledSnapshots.delete(workspaceId); }
function saveNeuralGraphSnapshot(workspaceId: string, entry: NeuralGraphWorkspaceCacheEntry, bytes: number) {
  if (sameSnapshot(workspaceId, entry)) { cancelScheduledSnapshot(workspaceId); cancelPendingSnapshot(workspaceId); return; }
  const pending = pendingSnapshots.get(workspaceId);
  if (pending?.graph === entry.graph && pending.meta === entry.meta) return;
  cancelPendingSnapshot(workspaceId);
  cancelScheduledSnapshot(workspaceId);
  // Each reservation retains its source graph until commit/cancellation.
  // A burst of map switches is bounded by the same workspace count as disk.
  while (pendingSnapshots.size + scheduledSnapshots.size >= MAX_SNAPSHOT_WORKSPACES) {
    const oldest = pendingSnapshots.keys().next().value ?? scheduledSnapshots.keys().next().value;
    if (typeof oldest !== 'string') break;
    cancelPendingSnapshot(oldest);
    cancelScheduledSnapshot(oldest);
  }
  if (typeof window === 'undefined') { void writeNeuralGraphSnapshot(workspaceId, entry, bytes); return; }
  let idle = 0;
  const timer = window.setTimeout(() => {
    const write = () => { scheduledSnapshots.delete(workspaceId); void writeNeuralGraphSnapshot(workspaceId, entry, bytes); };
    if ('requestIdleCallback' in window) idle = window.requestIdleCallback(write, { timeout: 1500 }); else write();
  }, SNAPSHOT_SETTLE_MS);
  scheduledSnapshots.set(workspaceId, () => { window.clearTimeout(timer); if (idle) window.cancelIdleCallback(idle); });
}
async function writeNeuralGraphSnapshot(workspaceId: string, entry: NeuralGraphWorkspaceCacheEntry, bytes: number) {
  // Weak graph identity below avoids retaining an oversized active graph after
  // unmount; write only once per graph/metadata generation.
  if (sameSnapshot(workspaceId, entry)) return;
  const pending = pendingSnapshots.get(workspaceId);
  if (pending?.graph === entry.graph && pending.meta === entry.meta) return;
  // This is a cache admission budget, not a functional graph limit. Oversized
  // views stay fully usable and can always be loaded from canonical storage.
  const maxDiskBytes = 512 * 1024 * 1024;
  if (bytes > maxDiskBytes) return;
  const token: PendingSnapshot = { graph: entry.graph, meta: entry.meta };
  pendingSnapshots.set(workspaceId, token);
  savedSnapshots.delete(workspaceId);
  const db = await openSnapshotDb();
  if (pendingSnapshots.get(workspaceId) !== token) return;
  if (!db) { pendingSnapshots.delete(workspaceId); return; }
  const forgotten = forgottenSnapshots.get(workspaceId);
  if (forgotten) deleteForgottenSnapshot(db, workspaceId, forgotten);
  try {
    const transaction = db.transaction(['graphs', 'metadata', 'graphChunks'], 'readwrite');
    token.transaction = transaction;
    const store = transaction.objectStore('graphs');
    const metadata = transaction.objectStore('metadata');
    const savedAt = Date.now();
    const chunks = transaction.objectStore('graphChunks');
    const cleared = chunks.delete(chunkRange(workspaceId));
    cleared.onsuccess = () => {
      const publishMetadata = () => {
        const published = metadata.put({ workspaceId, bytes, savedAt });
        published.onsuccess = prune;
      };
      try {
        if (bytes <= CHUNKED_SNAPSHOT_BYTES) {
          store.put({ workspaceId, entry, savedAt });
          publishMetadata();
        } else {
          const { graph, ...header } = entry;
          chunkGraphSnapshot(chunks, workspaceId, graph, () => {
            const manifest: ChunkedSnapshot = { workspaceId, savedAt, entry: header, nodeCount: graph.nodes.length, edgeCount: graph.edges.length };
            store.put(manifest);
            publishMetadata();
          });
        }
      } catch {
        try { transaction.abort(); } catch { /* Already inactive. */ }
      }
    };
    // Bound dormant snapshots by bytes and workspace count, while retaining full
    // active 100k investigations rather than cutting their graph records.
    const evicted: string[] = [];
    const prune = () => {
      try {
        const request = metadata.getAll();
        request.onsuccess = () => {
          try {
            const entries = request.result.sort((a, b) => a.savedAt - b.savedAt);
            let total = entries.reduce((sum, item) => sum + item.bytes, 0);
            let count = entries.length;
            for (const item of entries) {
              if (item.workspaceId === workspaceId) continue;
              if (total > maxDiskBytes || count > MAX_SNAPSHOT_WORKSPACES) {
                deleteSnapshot(transaction, item.workspaceId);
                evicted.push(item.workspaceId);
                total -= item.bytes; count -= 1;
              }
            }
          } catch {
            try { transaction.abort(); } catch { /* Already inactive. */ }
          }
        };
      } catch {
        try { transaction.abort(); } catch { /* Already inactive. */ }
      }
    };
    const finish = () => { if (pendingSnapshots.get(workspaceId) === token) pendingSnapshots.delete(workspaceId); };
    transaction.oncomplete = () => {
      for (const id of evicted) savedSnapshots.delete(id);
      if (pendingSnapshots.get(workspaceId) === token) {
        savedSnapshots.set(workspaceId, { graph: new WeakRef(entry.graph), meta: new WeakRef(entry.meta) });
        if (forgotten && forgottenSnapshots.get(workspaceId) === forgotten) forgottenSnapshots.delete(workspaceId);
      }
      finish();
    };
    transaction.onabort = finish;
    transaction.onerror = finish; // quota failures remain retryable; canonical Load is unaffected
  } catch {
    if (pendingSnapshots.get(workspaceId) === token) pendingSnapshots.delete(workspaceId);
    try { token.transaction?.abort(); } catch { /* Already inactive. */ }
    /* Browser storage can be disabled; never fail the graph load. */
  }
}

export async function restoreNeuralGraphSnapshot(workspaceId: string, identity: NeuralGraphWorkspaceRestoreIdentity) {
  const memory = restoreNeuralGraphWorkspace(workspaceId, identity);
  if (memory) return memory;
  const db = await openSnapshotDb();
  if (!db) return null;
  const forgotten = forgottenSnapshots.get(workspaceId);
  if (forgotten) { deleteForgottenSnapshot(db, workspaceId, forgotten); return null; }
  return new Promise<NeuralGraphWorkspaceCacheEntry | null>((resolve) => {
    let transaction: IDBTransaction;
    try { transaction = db.transaction(['graphs', 'graphChunks'], 'readonly'); }
    catch { resolve(null); return; }
    transaction.onabort = () => resolve(null);
    transaction.onerror = () => resolve(null);
    const request = transaction.objectStore('graphs').get(workspaceId);
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const snapshot = request.result as { savedAt: number; entry: NeuralGraphWorkspaceCacheEntry } | ChunkedSnapshot | undefined;
      if (!snapshot) return resolve(null);
      const entry = snapshot.entry;
      if (!entry?.meta) return resolve(null);
      if ((identity.requestKey != null && identity.requestKey !== entry.meta.requestKey)
        || (identity.queryFingerprint != null && identity.queryFingerprint !== entry.meta.queryFingerprint)
        || (identity.policyFingerprint != null && identity.policyFingerprint !== entry.meta.policyFingerprint)) return resolve(null);
      const freshness = identity.graphRevision == null || entry.meta.graphRevision == null ? 'unverified'
        : identity.graphRevision === entry.meta.graphRevision ? 'fresh' : 'stale-revision';
      if (!('nodeCount' in snapshot) && 'graph' in entry) return resolve({ ...entry, freshness });
      if (!('nodeCount' in snapshot)) return resolve(null);
      // Restore only a complete, ordered graph from this same read transaction.
      // Reading chunks separately also avoids one large deserialize on the UI thread.
      const graph: SnapshotGraph = { nodes: [], edges: [] };
      const chunks = transaction.objectStore('graphChunks').openCursor(chunkRange(workspaceId));
      let index = 0;
      chunks.onsuccess = () => {
        const cursor = chunks.result;
        if (!cursor) {
          if (graph.nodes.length === snapshot.nodeCount && graph.edges.length === snapshot.edgeCount)
            resolve({ ...snapshot.entry, graph, freshness });
          else resolve(null);
          return;
        }
        const chunk = cursor.value as SnapshotChunk;
        if (chunk.index !== index++ || !Array.isArray(chunk.records) || !chunk.records.length
          || chunk.kind === 'nodes' && graph.edges.length) return resolve(null);
        if (chunk.kind === 'nodes') {
          for (const node of chunk.records) graph.nodes.push(node);
        } else if (chunk.kind === 'edges') {
          for (const edge of chunk.records) graph.edges.push(edge);
        } else return resolve(null);
        if (graph.nodes.length > snapshot.nodeCount || graph.edges.length > snapshot.edgeCount) return resolve(null);
        cursor.continue();
      };
    };
  });
}
