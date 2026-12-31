import type Database from 'better-sqlite3';
import { timedWindow } from './timedWindow';
import { CODEC_MIN_BYTES, codecDictionaries, decodePayload, encodePayload, PayloadCodecError, readPayloadText, type DictionaryLookup } from './payloadCodec';
import type { StagingDictionaries } from './stagingDictionary';
import { COLD_COLUMN, COLD_TABLE, coldLocation, ColdValueUnavailable, readColdValue, type ColdTierContext } from '../coldTier/coldTier';

/** Promotion batch receipts in the GZ1 codec (27 Nov 2026).
 *
 * `intel_world_memory_staging_batches` held 1.48 GiB of JSON on the 16 GB profile (130k completed batches; result
 * 9.5 KB and payload 2.8 KB on average). It is kept for correctness: `payload_hash` and `result_json` make promotion
 * idempotent, replays return the stored result, and the Reader and the news actor projection read the promoted
 * article's ID from it. Rows are never deleted (promotion decisions cascade from them).
 *
 * A completed batch stores both values in `payload_z` / `result_z` and empties the plain columns (`payload_json` is
 * NOT NULL, so it becomes ''). Processing and failed batches stay plain: they are small and read for diagnosis. Every
 * reader goes through `stagingBatchResult` / `stagingBatchPayload`, which return the exact original text. */
export const STAGING_CODEC_COLUMNS = ['payload_z', 'result_z'] as const;

const lookups = new WeakMap<Database.Database, DictionaryLookup>();
const dictionariesFor = (db: Database.Database) => {
  let lookup = lookups.get(db);
  if (!lookup) { lookup = codecDictionaries(db); lookups.set(db, lookup); }
  return lookup;
};

export type StagingBatchRow = { result_json?: string | null; result_z?: Buffer | null; payload_json?: string | null; payload_z?: Buffer | null };

/** The stored result text of a batch row (codec or plain), or null. */
export function stagingBatchResult(db: Database.Database, row: StagingBatchRow | undefined | null): string | null {
  if (!row) return null;
  return readPayloadText(row.result_json, row.result_z, dictionariesFor(db));
}

/** The stored admission payload text of a batch row (codec or plain). A payload moved to the Google Drive cold tier
 * cannot be read synchronously: this throws, and `readStagingBatchPayload` fetches it. It is never returned as ''. */
export function stagingBatchPayload(db: Database.Database, row: StagingBatchRow & { id?: string } | undefined | null): string | null {
  if (!row) return null;
  if (row.payload_json === '' && row.payload_z == null) {
    if (row.id && coldLocation(db, COLD_TABLE, COLD_COLUMN, row.id)) throw new ColdValueUnavailable('This admission payload is stored in Google Drive; read it with readStagingBatchPayload.');
    throw new PayloadCodecError('The admission payload of this receipt is missing locally and is not in the cold tier.');
  }
  return readPayloadText(row.payload_json === '' && row.payload_z ? null : row.payload_json, row.payload_z, dictionariesFor(db));
}

/** The admission payload of one receipt, local or fetched from the cold tier, with where it came from. */
export async function readStagingBatchPayload(db: Database.Database, batchId: string, cold: ColdTierContext, signal?: AbortSignal): Promise<{ payload: string; location: 'local' | 'google-drive' } | null> {
  const row = db.prepare('SELECT id, payload_json, payload_z FROM intel_world_memory_staging_batches WHERE id = ?').get(batchId) as (StagingBatchRow & { id: string }) | undefined;
  if (!row) return null;
  if (row.payload_json === '' && row.payload_z == null) {
    const text = await readColdValue(db, cold, COLD_TABLE, COLD_COLUMN, batchId, signal);
    if (text === undefined) throw new PayloadCodecError('The admission payload of this receipt is missing locally and is not in the cold tier.');
    return { payload: text, location: 'google-drive' };
  }
  return { payload: stagingBatchPayload(db, row)!, location: 'local' };
}

/** The column values to store for a completed batch: codec values for text over the size floor, plain otherwise. */
export function completedStagingColumns(payloadText: string, resultText: string, dictionaries: StagingDictionaries = {}) {
  const big = (text: string) => Buffer.byteLength(text, 'utf8') >= CODEC_MIN_BYTES;
  return {
    payloadJson: big(payloadText) ? '' : payloadText,
    payloadZ: big(payloadText) ? encodePayload(payloadText, dictionaries.payload) : null,
    resultJson: big(resultText) ? null : resultText,
    resultZ: big(resultText) ? encodePayload(resultText, dictionaries.result) : null,
  };
}

/** SELECT list for readers that need a batch's result (keeps the plain column for rows written before the codec). */
export const STAGING_RESULT_COLUMNS = 'result_json, result_z';

export type StagingCodecMigration = { scanned: number; converted: number; plainBytes: number; storedBytes: number; complete: boolean; cursor: number; stoppedBy?: 'deadline' | 'signal' };

/** Bounded migration of completed batches written before the codec: in rowid order from `after`, `batchRows` per
 * transaction, each value read back and compared byte for byte before the plain column is emptied. A row changed
 * since it was read (status or update time) is skipped and stays plain. Restartable from the returned cursor. */
export async function migrateStagingBatchPayloads(db: Database.Database, options: { after?: number; batchRows?: number; windowRows?: number; pauseMs?: number; deadline?: number; signal?: AbortSignal } = {}): Promise<StagingCodecMigration> {
  const batchRows = Math.max(1, Math.min(2_000, options.batchRows ?? 200)), pauseMs = options.pauseMs ?? 25;
  const result: StagingCodecMigration = { scanned: 0, converted: 0, plainBytes: 0, storedBytes: 0, complete: false, cursor: options.after ?? 0 };
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_world_memory_staging_batches'").get()) return { ...result, complete: true };
  // NOT INDEXED: a rowid range read; the planner otherwise walks an index and sorts (see cold-db notes). Each
  // statement reads a window of rowids that takes about 25 ms (timedWindow.ts), so no single query walks the whole table on the main thread.
  const window = timedWindow(Math.min(batchRows, 25), Math.max(batchRows, options.windowRows ?? 5_000));
  const last = Number((db.prepare('SELECT COALESCE(MAX(rowid), 0) n FROM intel_world_memory_staging_batches').get() as { n: number }).n);
  const page = db.prepare(`SELECT rowid, id, updated_at, payload_json, result_json FROM intel_world_memory_staging_batches NOT INDEXED
    WHERE rowid > ? AND rowid <= ? AND status = 'completed' AND payload_z IS NULL AND result_z IS NULL ORDER BY rowid LIMIT ?`);
  const update = db.prepare(`UPDATE intel_world_memory_staging_batches SET payload_json = ?, payload_z = ?, result_json = ?, result_z = ?
    WHERE id = ? AND status = 'completed' AND updated_at = ? AND payload_z IS NULL AND result_z IS NULL`);
  const lookup = dictionariesFor(db);
  for (;;) {
    if (options.signal?.aborted) return { ...result, stoppedBy: 'signal' };
    if (options.deadline !== undefined && Date.now() >= options.deadline) return { ...result, stoppedBy: 'deadline' };
    const windowRows = window.rows, takeRows = Math.min(batchRows, windowRows), began = performance.now();
    const done = db.transaction(() => {
      const rows = page.all(result.cursor, result.cursor + windowRows, takeRows) as Array<{ rowid: number; id: string; updated_at: string; payload_json: string; result_json: string | null }>;
      for (const row of rows) {
        result.scanned++;
        const columns = completedStagingColumns(row.payload_json, row.result_json ?? '');
        if (row.result_json == null) { columns.resultJson = null; columns.resultZ = null; }
        if (!columns.payloadZ && !columns.resultZ) continue;
        // Read back before the plain text is emptied: the stored value must decode to the exact original bytes.
        if (columns.payloadZ && decodePayload(columns.payloadZ, lookup) !== row.payload_json) throw Error('Codec read-back mismatch (payload).');
        if (columns.resultZ && decodePayload(columns.resultZ, lookup) !== row.result_json) throw Error('Codec read-back mismatch (result).');
        const changed = update.run(columns.payloadJson, columns.payloadZ, columns.resultJson, columns.resultZ, row.id, row.updated_at).changes;
        if (!changed) continue;
        result.converted++;
        result.plainBytes += Buffer.byteLength(row.payload_json, 'utf8') + Buffer.byteLength(row.result_json ?? '', 'utf8');
        result.storedBytes += (columns.payloadZ?.length ?? Buffer.byteLength(columns.payloadJson, 'utf8')) + (columns.resultZ?.length ?? Buffer.byteLength(columns.resultJson ?? '', 'utf8'));
      }
      result.cursor = rows.length === takeRows ? rows[rows.length - 1].rowid : Math.min(last, result.cursor + windowRows);
      return result.cursor >= last;
    })();
    window.took(performance.now() - began);
    if (done) return { ...result, complete: true };
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}
