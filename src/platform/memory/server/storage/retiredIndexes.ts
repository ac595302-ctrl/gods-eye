import fs from 'node:fs';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';

/** Indexes the store no longer keeps, and what answers their reads now. Every article wrote a page or more to each.
 * `scripts/memory/auditIndexes.mts` finds both kinds: no recorded statement uses it, or another index starts with the
 * same columns. A new store never has them (migration 72); an existing store loses them at quiet moments, below. */
export const RETIRED_INDEXES: ReadonlyArray<{ name: string; because: string }> = [
  { name: 'idx_wm_confidence_target', because: 'the UNIQUE key of the ledger starts with the same target' },
  { name: 'idx_wm_confidence_dependency_group', because: 'dependency groups are never deleted, and no query starts from one' },
  { name: 'idx_wm_dependency_groups_type', because: 'no query reads groups by type' },
  { name: 'idx_intel_world_memory_chunks_source', because: 'the UNIQUE key (source_id, chunk_index) is the same index' },
  { name: 'idx_intel_world_memory_chunks_hash', because: 'no query reads chunks by hash' },
  { name: 'idx_news_projection_events_projection', because: 'the UNIQUE key (projection_id, sequence) is the same index' },
  { name: 'idx_news_projections_by_source', because: 'idx_news_projections_source_promotion starts with the same three columns' },
  { name: 'idx_news_observations_provider', because: 'no query reads observations by provider' },
  { name: 'idx_news_stories_recent', because: 'no query orders stories by time' },
  { name: 'idx_wm_ingress_receipts_producer', because: 'receipts are read by their keys only' },
  { name: 'idx_wm_source_lifecycle_state', because: 'lifecycles are read by source only' },
  { name: 'idx_wm_analysis_claims_analysis', because: 'the UNIQUE key (analysis_id, sort_index) is the same index' },
  { name: 'idx_intel_events_run', because: 'the UNIQUE key (run_id, sequence) is the same index' },
  { name: 'idx_memory_payload_source', because: 'the UNIQUE key (source_id, namespace) is the same index' },
];

export type IndexRetirement = { retired: string[]; longestMs: number; readPages: number; complete: boolean };

const INDEX_INTERIOR = 2;
const readPage = promisify(fs.read);
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Reads an index's pages into the system's file cache without holding the main thread. Dropping an index reads every one
 * of its pages; on a large, scattered store that is most of the cost (13 indexes: 24 s cold, 1 Dec 2026). A page that moved
 * or is still in the write-ahead log is simply read later by SQLite: this is a hint, never a source of data.
 * The descriptor stays open until the process ends: closing it would release this process's SQLite locks on the file
 * (walCheckpointLane.ts, walFrames). */
const readers = new Map<string, number>();
export async function readIndexAhead(file: string, rootPage: number, pageSize: number, options: { signal?: AbortSignal; maxPages?: number; parallel?: number } = {}) {
  let reader = readers.get(file);
  if (reader === undefined) readers.set(file, reader = fs.openSync(file, 'r'));
  const descriptor = reader, limit = options.maxPages ?? 60_000;
  let read = 0;
  const page = async (number: number) => { const bytes = Buffer.allocUnsafe(pageSize); read++; return (await readPage(descriptor, bytes, 0, pageSize, (number - 1) * pageSize)).bytesRead === pageSize ? bytes : null; };
  for (let level = [rootPage]; level.length && read < limit && !options.signal?.aborted;) {
    const next: number[] = [];
    for (let at = 0; at < level.length && read < limit && !options.signal?.aborted; at += options.parallel ?? 8) {
      for (const bytes of await Promise.all(level.slice(at, at + (options.parallel ?? 8)).map(page))) {
        if (!bytes || bytes[0] !== INDEX_INTERIOR) continue;
        const cells = bytes.readUInt16BE(3);
        next.push(bytes.readUInt32BE(8));
        for (let cell = 0; cell < cells && 12 + cell * 2 + 2 <= pageSize; cell++) { const offset = bytes.readUInt16BE(12 + cell * 2); if (offset + 4 <= pageSize) next.push(bytes.readUInt32BE(offset)); }
      }
    }
    level = next.filter(number => number > 1);
  }
  return read;
}

/** Drops the retired indexes an existing store still has, one transaction each, until the deadline. */
export async function retireIndexes(db: Database.Database, options: { signal?: AbortSignal; deadline?: number } = {}): Promise<IndexRetirement> {
  const present = db.prepare("SELECT name, rootpage FROM sqlite_schema WHERE type='index' AND name=?");
  const pageSize = Number(db.pragma('page_size', { simple: true }));
  const result: IndexRetirement = { retired: [], longestMs: 0, readPages: 0, complete: true };
  for (const { name } of RETIRED_INDEXES) {
    const index = present.get(name) as { name: string; rootpage: number } | undefined;
    if (!index) continue;
    if (options.signal?.aborted || (options.deadline && Date.now() >= options.deadline)) { result.complete = false; break; }
    if (db.name && db.name !== ':memory:') result.readPages += await readIndexAhead(db.name, index.rootpage, pageSize, { signal: options.signal }).catch(() => 0);
    if (options.signal?.aborted) { result.complete = false; break; }
    const started = performance.now();
    db.exec(`DROP INDEX IF EXISTS ${name}`);
    result.longestMs = Math.max(result.longestMs, Math.round(performance.now() - started));
    result.retired.push(name);
    await pause(250);
  }
  return result;
}
