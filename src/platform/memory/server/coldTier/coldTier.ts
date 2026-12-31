import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { timedWindow } from '../storage/timedWindow';
import { codecDictionaries, decodePayload } from '../storage/payloadCodec';
import { readCursor, readStorageSettings, saveCursor, type StorageSettings } from '../storage/storageSettings';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { buildSegment, coldTierKey, ColdSegmentError, MANIFEST_SCHEMA, openManifest, openSegment, sealManifest, sha256, type ColdManifest } from './coldSegment';

/** Google Drive cold tier, first slice (27 Nov 2026). Off unless the owner turns `coldTier` on.
 *
 * What moves: the admission payload of completed promotion receipts (`intel_world_memory_staging_batches.payload_z`)
 * older than `coldTierAfterDays`. No app path reads it synchronously (replays use the payload hash and the result,
 * which stay local), so a cold payload never makes a view wait on the network. The catalog row, its hash, result and
 * promotion decisions stay local; only the payload value moves.
 *
 * Order, so local data is never the only copy lost: build an immutable segment (segment.ts) → upload → check Drive's
 * size and MD5 → download it again and verify the content address, authentication and every value against the local
 * text → only then, in one transaction, record the segment and its rows and empty the local values (each guarded on
 * the exact bytes that went into the segment; a value that changed meanwhile stays local) → upload a new versioned
 * manifest, read it back, then trash the previous manifest. A failure at any step before the transaction leaves
 * every local value in place.
 *
 * Reading a cold value fetches its whole segment once into a bounded on-disk cache (LRU by access time), verifies it
 * and serves the value. Offline, it fails with a clear "stored in Google Drive" error and a retry later works.
 * External Apps owns the Drive connection; this module only sees the `ColdStorageTransport` it is given. */
export interface ColdStorageTransport {
  readonly provider: 'google-drive';
  put(name: string, bytes: Buffer, properties: Record<string, string>, signal?: AbortSignal): Promise<{ id: string; bytes: number; md5: string }>;
  get(id: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer>;
  /** To the provider's trash, never a permanent delete. */
  trash(id: string, signal?: AbortSignal): Promise<void>;
}
export class ColdValueUnavailable extends Error { constructor(message: string, readonly cause?: unknown) { super(message); this.name = 'ColdValueUnavailable'; } }

export const COLD_TABLE = 'intel_world_memory_staging_batches', COLD_COLUMN = 'payload';
export const COLD_SEGMENT_BOUNDS = { rows: 2_048, plainBytes: 8 * 1024 * 1024, windowRows: 5_000 };

export function ensureColdTierTables(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS memory_cold_segments (
      segment_id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_file_id TEXT NOT NULL, bytes INTEGER NOT NULL, md5 TEXT NOT NULL,
      plain_sha256 TEXT NOT NULL, plain_bytes INTEGER NOT NULL, row_count INTEGER NOT NULL, table_name TEXT NOT NULL, column_name TEXT NOT NULL,
      committed_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS memory_cold_rows (
      table_name TEXT NOT NULL, column_name TEXT NOT NULL, row_id TEXT NOT NULL,
      segment_id TEXT NOT NULL REFERENCES memory_cold_segments(segment_id), sha256 TEXT NOT NULL, bytes INTEGER NOT NULL,
      PRIMARY KEY (table_name, column_name, row_id));
    CREATE INDEX IF NOT EXISTS idx_memory_cold_rows_segment ON memory_cold_rows(segment_id);`);
}
const hasColdTables = (db: Database.Database) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_cold_rows'").get());
const md5 = (bytes: Buffer) => createHash('md5').update(bytes).digest('hex');

/** Where a value lives: undefined when it is not in the cold tier. */
export function coldLocation(db: Database.Database, table: string, column: string, rowId: string) {
  if (!hasColdTables(db)) return undefined;
  return db.prepare(`SELECT r.sha256, r.bytes, s.segment_id, s.provider_file_id, s.bytes segment_bytes FROM memory_cold_rows r JOIN memory_cold_segments s ON s.segment_id = r.segment_id
    WHERE r.table_name = ? AND r.column_name = ? AND r.row_id = ?`).get(table, column, rowId) as { sha256: string; bytes: number; segment_id: string; provider_file_id: string; segment_bytes: number } | undefined;
}

/** Bounded on-disk cache of verified segment files, evicted by least-recent access. */
export class ColdSegmentCache {
  constructor(readonly directory: string, readonly limitBytes: number) {}
  private file(id: string) { if (!/^[a-f0-9]{64}$/.test(id)) throw new ColdSegmentError('Invalid segment id.'); return path.join(this.directory, id + '.seg'); }
  get(id: string): Buffer | undefined {
    const file = this.file(id);
    let bytes: Buffer;
    try { bytes = fs.readFileSync(file); } catch { return undefined; }
    if (sha256(bytes) !== id) { fs.rmSync(file, { force: true }); return undefined; }
    const now = new Date(); try { fs.utimesSync(file, now, now); } catch { /* access order is best effort */ }
    return bytes;
  }
  put(id: string, bytes: Buffer) {
    if (bytes.length > this.limitBytes) return;
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const temporary = this.file(id) + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, bytes, { mode: 0o600 }); fs.renameSync(temporary, this.file(id));
    this.evict(id);
  }
  entries() {
    let names: string[] = [];
    try { names = fs.readdirSync(this.directory).filter((name) => /^[a-f0-9]{64}\.seg$/.test(name)); } catch { return []; }
    return names.map((name) => { const stat = fs.statSync(path.join(this.directory, name)); return { id: name.slice(0, 64), bytes: stat.size, usedAt: stat.mtimeMs }; });
  }
  bytes() { return this.entries().reduce((sum, entry) => sum + entry.bytes, 0); }
  private evict(keep: string) {
    const entries = this.entries().sort((a, b) => a.usedAt - b.usedAt);
    let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
    for (const entry of entries) { if (total <= this.limitBytes) break; if (entry.id === keep) continue; fs.rmSync(this.file(entry.id), { force: true }); total -= entry.bytes; }
  }
}

export type ColdTierContext = { transport: ColdStorageTransport | null; memoryKey: Buffer | null; cache: ColdSegmentCache };

/** External Apps registers how to reach Google Drive (null while it is not connected). */
let transportProvider: (() => ColdStorageTransport | null) | null = null;
export function registerColdStorageTransport(provider: (() => ColdStorageTransport | null) | null) { transportProvider = provider; }
export function currentColdStorageTransport() { try { return transportProvider?.() ?? null; } catch { return null; } }

/** The cold-tier context for the Memory store: the registered transport, a copy of the Memory key (the caller zeroes
 * it) and the bounded segment cache in the data folder. */
export function memoryColdTierContext(store: { worldMemoryRecallReaderContext(): { key: Buffer | null }; readStorageSettings(): StorageSettings }): ColdTierContext {
  const key = store.worldMemoryRecallReaderContext().key;
  return { transport: currentColdStorageTransport(), memoryKey: key ? Buffer.from(key) : null, cache: memoryColdCache(store.readStorageSettings()) };
}
export const memoryColdCache = (settings: StorageSettings) => new ColdSegmentCache(godsEyeDataPath('memory-cold-cache'), settings.coldCacheBytes);
const flights = new Map<string, Promise<Buffer>>();

/** Read one cold value: the segment from the cache or from Drive (coalesced), verified, then the value's digest. */
export async function readColdValue(db: Database.Database, context: ColdTierContext, table: string, column: string, rowId: string, signal?: AbortSignal): Promise<string | undefined> {
  return (await readColdBytes(db, context, table, column, rowId, signal))?.toString('utf8');
}
/** The same for a value kept as bytes (a photo). */
export async function readColdBytes(db: Database.Database, context: ColdTierContext, table: string, column: string, rowId: string, signal?: AbortSignal): Promise<Buffer | undefined> {
  const location = coldLocation(db, table, column, rowId);
  if (!location) return undefined;
  if (!context.memoryKey) throw new ColdValueUnavailable('This value is stored in Google Drive, and the Memory key needed to open it is unavailable.');
  const key = coldTierKey(context.memoryKey);
  try {
    let bytes = context.cache.get(location.segment_id);
    if (!bytes) {
      if (!context.transport) throw new ColdValueUnavailable('This value is stored in Google Drive. Connect Google Drive in External Apps to open it.');
      const transport = context.transport;
      let flight = flights.get(location.segment_id);
      if (!flight) {
        flight = transport.get(location.provider_file_id, location.segment_bytes, signal).finally(() => flights.delete(location.segment_id));
        flights.set(location.segment_id, flight);
      }
      bytes = await flight;
      if (sha256(bytes) !== location.segment_id) throw new ColdSegmentError('Google Drive returned a different segment than was stored.');
      context.cache.put(location.segment_id, bytes);
    }
    const segment = await openSegment(key, location.segment_id, bytes);
    const value = segment.bytes(rowId);
    if (sha256(value) !== location.sha256) throw new ColdSegmentError('The cold value failed its digest.');
    return value;
  } catch (error) {
    if (error instanceof ColdValueUnavailable) throw error;
    throw new ColdValueUnavailable(`This value is stored in Google Drive and could not be read: ${error instanceof Error ? error.message : String(error)}`, error);
  } finally { key.fill(0); }
}

export type ColdOffload = {
  /** `deferred`: the owner's switch is on, but this maintenance run reached its time limit before the cold-tier step. */
  state: 'off' | 'deferred' | 'not-connected' | 'no-key' | 'nothing-to-move' | 'offloaded' | 'failed';
  kind?: string; segmentId?: string; rows?: number; segmentBytes?: number; plainBytes?: number; freedBytes?: number; manifestVersion?: number; message?: string;
};

/** One kind of data that keeps a copy in Google Drive (20 Dec 2026: the owner does not want idle data taking room in any
 * feature). A feature registers its kind once; each offload run moves at most one segment, taking the enabled kinds in
 * turn. The order of steps above is the same for every kind; a kind only chooses its values and its local change. */
export type ColdCandidate = { id: string; value: Buffer; stored: unknown };
export type ColdValues = { rows: ColdCandidate[]; next: number };
export interface ColdKind {
  /** Stable name: the cursor key and the name in the status. */
  readonly name: string;
  readonly table: string; readonly column: string;
  /** The owner's switch for this kind. */
  enabled(settings: StorageSettings): boolean;
  /** The next values to copy: at most `maxRows`, and `maxBytes` unless a single value is larger. `cursor` 0 starts at the
   * beginning; `next` is where the following run goes on (0: the whole table was looked at). */
  collect(db: Database.Database, options: { now: number; settings: StorageSettings; cursor: number; maxRows: number; maxBytes: number; signal?: AbortSignal }): ColdValues | Promise<ColdValues>;
  /** In the commit transaction, after Google Drive returned every value intact: the local change (empty the value, or
   * nothing when the feature shrinks it later). The bytes freed, or null when the local value changed meanwhile (then no
   * cold row is recorded and the value stays only local). */
  release(db: Database.Database, row: ColdCandidate): number | null;
}

/** The first kind (27 Nov 2026): admission payloads of completed promotion receipts older than `coldTierAfterDays`. */
const breathe = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const emptyPayload = new WeakMap<Database.Database, Database.Statement>();
export const stagingColdKind: ColdKind = {
  name: 'coldStaging', table: COLD_TABLE, column: COLD_COLUMN,
  enabled: (settings) => settings.coldTier === 'on',
  async collect(db, { now, settings, cursor, maxRows, maxBytes, signal }) {
    const cutoff = new Date(now - settings.coldTierAfterDays * 86_400_000).toISOString();
    const last = Number((db.prepare(`SELECT COALESCE(MAX(rowid), 0) n FROM ${COLD_TABLE}`).get() as { n: number }).n);
    const candidates = db.prepare(`SELECT rowid, id, payload_z FROM ${COLD_TABLE} NOT INDEXED
      WHERE rowid > ? AND rowid <= ? AND status = 'completed' AND payload_z IS NOT NULL AND committed_at < ? ORDER BY rowid LIMIT ?`);
    const rows: Array<ColdCandidate & { rowid: number }> = [], dictionaries = codecDictionaries(db);
    let plainBytes = 0, full = false;
    // One short read at a time, with a pause for the requests that wait: over the whole table this was one stop of 1.3 to
    // 2.2 s each hour (24 Dec 2026).
    const window = timedWindow(25, COLD_SEGMENT_BOUNDS.windowRows);
    while (cursor < last && !full) {
      if (signal?.aborted) return { rows: [], next: cursor };
      const windowRows = window.rows, began = performance.now(), most = Math.min(maxRows - rows.length, 200);
      const page = candidates.all(cursor, cursor + windowRows, cutoff, most) as Array<{ rowid: number; id: string; payload_z: Buffer }>;
      for (const row of page) {
        const value = Buffer.from(decodePayload(row.payload_z, dictionaries), 'utf8');
        if (rows.length && plainBytes + value.length > maxBytes) { full = true; break; }
        rows.push({ rowid: row.rowid, id: row.id, value, stored: row.payload_z }); plainBytes += value.length;
        if (rows.length >= maxRows) { full = true; break; }
      }
      // A full segment or page resumes after its last value; otherwise the whole window was read.
      cursor = full ? rows[rows.length - 1].rowid : page.length === most ? page[page.length - 1].rowid : Math.min(last, cursor + windowRows);
      window.took(performance.now() - began);
      await breathe(2);
    }
    return { rows, next: !rows.length || cursor >= last ? 0 : cursor };
  },
  release(db, row) {
    let empty = emptyPayload.get(db);
    if (!empty) { empty = db.prepare(`UPDATE ${COLD_TABLE} SET payload_z = NULL WHERE id = ? AND status = 'completed' AND payload_json = '' AND payload_z = ?`); emptyPayload.set(db, empty); }
    return empty.run(row.id, row.stored).changes ? (row.stored as Buffer).length : null;
  },
};

const kinds: ColdKind[] = [stagingColdKind];
/** A feature's kind joins the offload (a kind with the same name is replaced). */
export function registerColdKind(kind: ColdKind) { const at = kinds.findIndex((known) => known.name === kind.name); if (at >= 0) kinds[at] = kind; else kinds.push(kind); }
export const coldKinds = (): readonly ColdKind[] => kinds;
/** Whether any kind is switched on (maintenance runs the offload step only then). */
export const coldOffloadEnabled = (settings: StorageSettings) => kinds.some((kind) => kind.enabled(settings));

/** One bounded offload step: at most one segment (2,048 values or 8 MiB), from the next enabled kind that has values due. */
export async function offloadColdPayloads(db: Database.Database, context: ColdTierContext, options: { now?: number; signal?: AbortSignal; settings?: StorageSettings } = {}): Promise<ColdOffload> {
  const settings = options.settings ?? readStorageSettings(db);
  const enabled = kinds.filter((kind) => kind.enabled(settings));
  if (!enabled.length) return { state: 'off' };
  if (!context.transport) return { state: 'not-connected' };
  if (!context.memoryKey) return { state: 'no-key' };
  ensureColdTierTables(db);
  const now = options.now ?? Date.now(), turn = readCursor(db, 'coldTurn');
  for (let step = 0; step < enabled.length; step++) {
    const kind = enabled[(turn + step) % enabled.length];
    const { rows, next } = await kind.collect(db, { now, settings, signal: options.signal, cursor: readCursor(db, kind.name), maxRows: COLD_SEGMENT_BOUNDS.rows, maxBytes: COLD_SEGMENT_BOUNDS.plainBytes });
    if (options.signal?.aborted) return { state: 'deferred', kind: kind.name };
    if (!rows.length) { saveCursor(db, kind.name, 0); continue; }
    saveCursor(db, 'coldTurn', (turn + step + 1) % enabled.length);
    return moveSegment(db, context, kind, rows, next, options.signal);
  }
  return { state: 'nothing-to-move' };
}

async function moveSegment(db: Database.Database, context: ColdTierContext, kind: ColdKind, rows: ColdCandidate[], next: number, signal?: AbortSignal): Promise<ColdOffload> {
  const transport = context.transport!, key = coldTierKey(context.memoryKey!);
  const plainBytes = rows.reduce((sum, row) => sum + row.value.length, 0);
  let uploaded: { id: string; bytes: number; md5: string } | undefined;
  try {
    const segment = await buildSegment(key, kind.table, kind.column, rows.map((row) => ({ id: row.id, bytes: row.value })));
    uploaded = await transport.put(`memory-cold-${segment.id}.seg`, segment.bytes, { godsEyeColdSegment: segment.id, godsEyeColdKind: kind.name, schema: 'gods-eye.memory-cold-segment/v1' }, signal);
    if (uploaded.bytes !== segment.bytes.length || uploaded.md5 !== md5(segment.bytes)) throw new ColdSegmentError(`Google Drive stored a different file than was sent (${uploaded.bytes} of ${segment.bytes.length} bytes).`);
    const readBack = await transport.get(uploaded.id, segment.bytes.length, signal);
    const opened = await openSegment(key, segment.id, readBack);
    for (const row of rows) if (!opened.bytes(row.id).equals(row.value)) throw new ColdSegmentError('A value read back from Google Drive differs from the local copy.');
    if (signal?.aborted) throw new ColdSegmentError('Cold-tier offload cancelled.');
    const at = new Date().toISOString();
    let moved = 0, freedBytes = 0;
    // The segment is recorded with its first values, the others follow a few at a time: each value and its place in Drive
    // change together, so a stop in between leaves every other value here, where it was.
    const record = db.prepare('INSERT OR IGNORE INTO memory_cold_rows(table_name, column_name, row_id, segment_id, sha256, bytes) VALUES (?, ?, ?, ?, ?, ?)');
    const slice = db.transaction((values: ColdCandidate[], first: boolean) => {
      if (first) db.prepare(`INSERT INTO memory_cold_segments(segment_id, provider, provider_file_id, bytes, md5, plain_sha256, plain_bytes, row_count, table_name, column_name, committed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(segment.id, transport.provider, uploaded!.id, segment.bytes.length, uploaded!.md5, segment.plainSha256, segment.plainBytes, 0, kind.table, kind.column, at);
      for (const row of values) {
        const freed = kind.release(db, row);
        if (freed === null) continue; // changed since it was read: stays local
        if (!record.run(kind.table, kind.column, row.id, segment.id, sha256(row.value), row.value.length).changes) continue;
        moved++; freedBytes += freed;
      }
      db.prepare('UPDATE memory_cold_segments SET row_count = ? WHERE segment_id = ?').run(moved, segment.id);
    });
    const window = timedWindow(5, 200);
    for (let from = 0; from < rows.length;) {
      const values = rows.slice(from, from + window.rows), began = performance.now();
      slice(values, from === 0);
      window.took(performance.now() - began);
      from += values.length;
      if (from < rows.length) await breathe(10);
    }
    saveCursor(db, kind.name, next);
    context.cache.put(segment.id, segment.bytes);
    const manifestVersion = await publishManifest(db, context, key, signal).catch(() => undefined);
    return { state: 'offloaded', kind: kind.name, segmentId: segment.id, rows: moved, segmentBytes: segment.bytes.length, plainBytes, freedBytes, manifestVersion, ...(manifestVersion === undefined ? { message: 'The segment is stored and verified; the Drive manifest will be updated on the next run.' } : {}) };
  } catch (error) {
    // Nothing local changed. A file that reached Drive but failed verification goes to Drive's trash.
    if (uploaded && !(db.prepare('SELECT 1 FROM memory_cold_segments WHERE provider_file_id = ?').get(uploaded.id))) await transport.trash(uploaded.id).catch(() => undefined);
    return { state: 'failed', kind: kind.name, message: error instanceof Error ? error.message : String(error) };
  } finally { key.fill(0); }
}

/** Upload the manifest of every committed segment as a new version, read it back, then trash the previous one. */
async function publishManifest(db: Database.Database, context: ColdTierContext, key: Buffer, signal?: AbortSignal) {
  const previous = readManifestPointer(db);
  const manifest: ColdManifest = {
    schema: MANIFEST_SCHEMA, version: (previous?.version ?? 0) + 1, createdAt: new Date().toISOString(),
    segments: (db.prepare('SELECT * FROM memory_cold_segments ORDER BY committed_at, segment_id').all() as any[]).map((row) => ({ id: row.segment_id, providerFileId: row.provider_file_id, bytes: row.bytes, md5: row.md5, plainSha256: row.plain_sha256, plainBytes: row.plain_bytes, rows: row.row_count, table: row.table_name, column: row.column_name, committedAt: row.committed_at })),
  };
  const sealed = sealManifest(key, manifest);
  const stored = await context.transport!.put(`memory-cold-manifest-v${manifest.version}.gecm`, sealed, { godsEyeColdManifest: String(manifest.version), schema: MANIFEST_SCHEMA }, signal);
  if (stored.bytes !== sealed.length || stored.md5 !== md5(sealed)) { await context.transport!.trash(stored.id).catch(() => undefined); throw new ColdSegmentError('The manifest upload did not verify.'); }
  const check = openManifest(key, await context.transport!.get(stored.id, sealed.length, signal));
  if (check.version !== manifest.version || check.segments.length !== manifest.segments.length) throw new ColdSegmentError('The manifest read back differs.');
  db.prepare("INSERT INTO memory_storage_settings(key, value, updated_at) VALUES ('cold.manifest', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .run(JSON.stringify({ version: manifest.version, providerFileId: stored.id, bytes: sealed.length }), new Date().toISOString());
  if (previous?.providerFileId) await context.transport!.trash(previous.providerFileId, signal).catch(() => undefined);
  return manifest.version;
}
function readManifestPointer(db: Database.Database): { version: number; providerFileId: string; bytes: number } | undefined {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_storage_settings'").get()) return undefined;
  const row = db.prepare("SELECT value FROM memory_storage_settings WHERE key = 'cold.manifest'").get() as { value: string } | undefined;
  try { return row ? JSON.parse(row.value) : undefined; } catch { return undefined; }
}

/** Honest sizes for Unified Files: what is on this Mac, what is in Google Drive, and the sum. */
export function coldTierUsage(db: Database.Database, databasePath: string, cache: ColdSegmentCache) {
  const size = (file: string) => { try { return fs.statSync(file).size; } catch { return 0; } };
  const pageSize = Number(db.pragma('page_size', { simple: true })), free = Number(db.pragma('freelist_count', { simple: true })) * pageSize;
  const databaseBytes = size(databasePath), walBytes = size(databasePath + '-wal'), cacheBytes = cache.bytes();
  const cold = hasColdTables(db) ? db.prepare('SELECT count(*) segments, COALESCE(SUM(bytes), 0) bytes, COALESCE(SUM(row_count), 0) rows, COALESCE(SUM(plain_bytes), 0) plain FROM memory_cold_segments').get() as { segments: number; bytes: number; rows: number; plain: number } : { segments: 0, bytes: 0, rows: 0, plain: 0 };
  const manifest = readManifestPointer(db);
  const driveBytes = Number(cold.bytes) + (manifest?.bytes ?? 0), localBytes = databaseBytes + walBytes + cacheBytes;
  return {
    local: { databaseBytes, walBytes, cacheBytes, totalBytes: localBytes, reclaimableBytes: free },
    googleDrive: { segments: Number(cold.segments), values: Number(cold.rows), bytes: driveBytes, plainBytes: Number(cold.plain), manifestVersion: manifest?.version ?? null },
    totalBytes: localBytes + driveBytes,
    settings: readStorageSettings(db),
  };
}
