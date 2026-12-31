import {createRequire} from 'node:module';
import type Database from 'better-sqlite3';
import type {VectorUpgrade} from './vectorTableUpgrade';

const require=createRequire(typeof __filename==='string'?__filename:import.meta.url);

/** Compaction of the derived sqlite-vec tables by chunk relocation (27 Nov 2026).
 *
 * sqlite-vec 0.1.9 stores vectors in chunks of 1,024 slots, inserts only into its newest chunk and drops a chunk only
 * when every row in it is deleted. The re-index churn fixed on 26 Nov left old chunks mostly empty (88% dead space on
 * the 16 GB profile). sqlite-vec cannot rename a vec0 table (its shadow tables keep the old name), so a rebuild-and-swap
 * would hold the write lock for the whole rebuild. Instead, the live rows of a sparse chunk are deleted and inserted
 * again with their own stored embedding under the same rowid. They land in the newest chunk, the emptied chunk is
 * dropped, and its pages go to SQLite's free list for reuse. Rowids, vectors and search results do not change.
 *
 * It runs on the app's own connection, in slices of a few dozen rows (about 6–11 ms each at 768 dimensions, measured),
 * with a pause between slices. Not in a worker: the app is single-writer by design, and a second writer connection that
 * commits between an app transaction's read and its write makes that app transaction fail with "database is locked"
 * (reproduced in tests/memoryVectorCompactionAuto.test.ts during design). A stop between slices leaves a consistent index.
 * Live counts come from each chunk's validity bitmap (128 bytes per chunk), so a check never scans the rowid map. */

export type VectorTableUsage = {
  chunks: number; slots: number; live: number;
  allocatedBytes: number; liveBytes: number; deadBytes: number; deadRatio: number;
};
export type VectorCompactionThresholds = { minDeadRatio: number; minDeadBytes: number };
export type VectorChunkRelocation = { relocatedRows: number; relocatedChunks: number; slices: number; complete: boolean; stoppedBy?: 'deadline' | 'signal' };

export const VECTOR_COMPACTION_DEFAULTS = {
  /** Compact only when this share of allocated slots is dead... */
  minDeadRatio: 0.3,
  /** ...and the dead space is at least this large (16 MiB; 22 chunks of 768-dimension vectors). */
  minDeadBytes: 16 * 1024 * 1024,
  /** Relocate a chunk only when at most this share of it is live: freeing it gains more than the rows it rewrites. */
  maxLiveRatio: 0.8,
  /** Rows per transaction (one slice of main-thread work). */
  sliceRows: 64,
  /** Pause between slices so requests and the app's own commits run in between. */
  pauseMs: 25,
  /** Bound for one automatic run; the rest waits for the next run. */
  maxMs: 120_000,
};

/** The vec0 table that finds one embedding space's nearest vectors (8-bit numbers, storedVector.ts). */
export const vectorTableForSpace = (spaceId: string) => 'memory_embedding_vec8_' + spaceId.slice(4, 16);
/** The table it replaces (32-bit floats). It is moved over and dropped by vectorTableUpgrade.ts. */
export const floatTableForSpace = (spaceId: string) => 'memory_embedding_vec_' + spaceId.slice(4, 16);

export const checkedVectorTable = (table: string) => {
  if (!/^memory_embedding_vec8?_[a-z0-9_]+$/i.test(table)) throw Error('Unexpected vector table name.');
  return table;
};
const checked = checkedVectorTable;
const holdsBytes = (table: string) => table.startsWith('memory_embedding_vec8_');
/** How a bound value is given to this table. */
export const vectorValue = (table: string) => (holdsBytes(table) ? 'vec_int8(?)' : '?');
const POPCOUNT = Uint8Array.from({ length: 256 }, (_, value) => { let bits = 0; for (let v = value; v; v >>= 1) bits += v & 1; return bits; });
const liveIn = (validity: Buffer, size: number) => { let live = 0; for (let index = 0; index < Math.ceil(size / 8) && index < validity.length; index++) live += POPCOUNT[validity[index]]; return live; };

type ChunkLive = { id: number; size: number; live: number };
function chunkLiveCounts(db: Database.Database, table: string): ChunkLive[] {
  return (db.prepare(`SELECT chunk_id id, size, validity FROM ${checked(table)}_chunks ORDER BY chunk_id`).all() as Array<{ id: number; size: number; validity: Buffer }>)
    .map((chunk) => ({ id: chunk.id, size: chunk.size, live: liveIn(chunk.validity, chunk.size) }));
}

export function vectorTableUsage(db: Database.Database, table: string, dimensions: number): VectorTableUsage {
  const chunks = chunkLiveCounts(db, table);
  const slots = chunks.reduce((sum, chunk) => sum + chunk.size, 0), live = chunks.reduce((sum, chunk) => sum + chunk.live, 0), vectorBytes = dimensions * (holdsBytes(table) ? 1 : 4);
  return { chunks: chunks.length, slots, live, allocatedBytes: slots * vectorBytes, liveBytes: live * vectorBytes, deadBytes: (slots - live) * vectorBytes, deadRatio: slots ? (slots - live) / slots : 0 };
}

export function needsVectorCompaction(usage: VectorTableUsage, thresholds: VectorCompactionThresholds = VECTOR_COMPACTION_DEFAULTS) {
  return usage.deadRatio > thresholds.minDeadRatio && usage.deadBytes > thresholds.minDeadBytes;
}

/** Chunks worth relocating, oldest first. The newest chunk is excluded: relocated rows land there. */
function sparseChunks(db: Database.Database, table: string, maxLiveRatio: number) {
  const chunks = chunkLiveCounts(db, table);
  if (chunks.length < 2) return [];
  return chunks.slice(0, -1).filter((chunk) => chunk.live < chunk.size && chunk.live <= chunk.size * maxLiveRatio).map((chunk) => chunk.id);
}

/** Up to `limit` live rows of one chunk (none: the chunk is gone). */
export function rowsOfChunk(db: Database.Database, table: string, chunkId: number, limit: number): bigint[] {
  const chunk = db.prepare(`SELECT size, validity, rowids FROM ${checked(table)}_chunks WHERE chunk_id = ?`).get(chunkId) as { size: number; validity: Buffer; rowids: Buffer } | undefined;
  const rowids: bigint[] = [];
  for (let offset = 0; chunk && offset < chunk.size && rowids.length < limit; offset++) {
    if (chunk.validity[offset >> 3] & (1 << (offset & 7))) rowids.push(chunk.rowids.readBigInt64LE(offset * 8));
  }
  return rowids;
}

/** Move up to `limit` live rows of one chunk to the newest chunk in one transaction. The chunk's slots are read inside
 * the transaction, so rows the app moved or deleted since are not touched. Returns the rows moved (0: chunk is gone). */
function relocateSlice(db: Database.Database, table: string, chunkId: number, limit: number) {
  const name = checked(table);
  return db.transaction(() => {
    const rowids = rowsOfChunk(db, name, chunkId, limit);
    const read = db.prepare(`SELECT embedding FROM ${name} WHERE rowid = ?`);
    const remove = db.prepare(`DELETE FROM ${name} WHERE rowid = ?`);
    const insert = db.prepare(`INSERT INTO ${name}(rowid, embedding) VALUES (?, ${vectorValue(name)})`);
    let moved = 0;
    for (const rowid of rowids) {
      const row = read.get(rowid) as { embedding: Buffer } | undefined;
      if (!row) continue;
      const embedding = Buffer.from(row.embedding);
      remove.run(rowid);
      insert.run(rowid, embedding);
      moved++;
    }
    return moved;
  })();
}

/** Synchronous full compaction (every chunk that is not full), for maintenance with the app idle and for tests. */
export function compactVectorTableNow(db: Database.Database, table: string): VectorChunkRelocation {
  let relocatedRows = 0, relocatedChunks = 0, slices = 0;
  for (const chunkId of sparseChunks(db, table, 1)) {
    for (let moved; (moved = relocateSlice(db, table, chunkId, 1024)) > 0;) { relocatedRows += moved; slices++; }
    relocatedChunks++;
  }
  return { relocatedRows, relocatedChunks, slices, complete: true };
}

/** Bounded, cancellable compaction: one slice per transaction, a pause between slices, stops at `deadline`/`signal`. */
export async function compactVectorTable(db: Database.Database, table: string, options: { maxLiveRatio?: number; sliceRows?: number; pauseMs?: number; deadline?: number; signal?: AbortSignal; onSlice?: (progress: { relocatedRows: number; relocatedChunks: number }) => void } = {}): Promise<VectorChunkRelocation> {
  const pauseMs = options.pauseMs ?? VECTOR_COMPACTION_DEFAULTS.pauseMs, sliceRows = Math.max(1, options.sliceRows ?? VECTOR_COMPACTION_DEFAULTS.sliceRows);
  let relocatedRows = 0, relocatedChunks = 0, slices = 0;
  const stop = (): VectorChunkRelocation['stoppedBy'] => options.signal?.aborted ? 'signal' : options.deadline !== undefined && Date.now() >= options.deadline ? 'deadline' : undefined;
  for (const chunkId of sparseChunks(db, table, options.maxLiveRatio ?? VECTOR_COMPACTION_DEFAULTS.maxLiveRatio)) {
    for (;;) {
      const stoppedBy = stop();
      if (stoppedBy) return { relocatedRows, relocatedChunks, slices, complete: false, stoppedBy };
      const moved = relocateSlice(db, table, chunkId, sliceRows);
      if (!moved) break;
      relocatedRows += moved; slices++;
      options.onSlice?.({ relocatedRows, relocatedChunks });
      if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    relocatedChunks++;
  }
  return { relocatedRows, relocatedChunks, slices, complete: true };
}

export type VectorSpaceCompaction = {
  spaceId: string; table: string; before: VectorTableUsage; after: VectorTableUsage;
  action: 'compacted' | 'below-threshold' | 'no-table';
} & Partial<VectorChunkRelocation>;
export type VectorCompactionRun = { startedAt: number; ms: number; spaces: VectorSpaceCompaction[]; freelistPages: number; pageSize: number; upgrade?: VectorUpgrade };

/** The vec0 module on this connection (loaded the same way EmbeddingIndexStore loads it), or false without it. */
export function vectorModuleReady(db: Database.Database) {
  try { db.prepare('SELECT vec_version()').get(); return true; } catch { /* not loaded on this connection yet */ }
  try { (require('sqlite-vec') as { load?: (db: Database.Database) => void }).load?.(db); db.prepare('SELECT vec_version()').get(); return true; } catch { return false; }
}

/** Check every embedding space and compact the ones over the thresholds, within one time budget. */
export async function compactVectorSpaces(db: Database.Database, options: Partial<typeof VECTOR_COMPACTION_DEFAULTS> & { signal?: AbortSignal } = {}): Promise<VectorCompactionRun> {
  const settings = { ...VECTOR_COMPACTION_DEFAULTS };
  for (const key of Object.keys(settings) as Array<keyof typeof settings>) if (typeof options[key] === 'number') settings[key] = options[key] as number;
  const startedAt = Date.now(), deadline = startedAt + settings.maxMs, spaces: VectorSpaceCompaction[] = [];
  const hasSpaces = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_embedding_spaces'").get()) && vectorModuleReady(db);
  for (const space of hasSpaces ? db.prepare('SELECT space_id, dimensions FROM memory_embedding_spaces ORDER BY space_id').all() as Array<{ space_id: string; dimensions: number }> : []) {
    const table = vectorTableForSpace(space.space_id);
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = ? AND sql LIKE '%vec0%'").get(table) || !db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(table + '_chunks')) {
      spaces.push({ spaceId: space.space_id, table, before: EMPTY, after: EMPTY, action: 'no-table' });
      continue;
    }
    const before = vectorTableUsage(db, table, space.dimensions);
    if (!needsVectorCompaction(before, settings)) { spaces.push({ spaceId: space.space_id, table, before, after: before, action: 'below-threshold' }); continue; }
    const relocation = await compactVectorTable(db, table, { ...settings, deadline, signal: options.signal });
    spaces.push({ spaceId: space.space_id, table, before, after: vectorTableUsage(db, table, space.dimensions), action: 'compacted', ...relocation });
    if (!relocation.complete) break;
  }
  return { startedAt, ms: Date.now() - startedAt, spaces, freelistPages: Number(db.pragma('freelist_count', { simple: true })), pageSize: Number(db.pragma('page_size', { simple: true })) };
}
const EMPTY: VectorTableUsage = { chunks: 0, slots: 0, live: 0, allocatedBytes: 0, liveBytes: 0, deadBytes: 0, deadRatio: 0 };
