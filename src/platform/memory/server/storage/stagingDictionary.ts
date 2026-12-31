import type Database from 'better-sqlite3';
import { timedWindow } from './timedWindow';
import { saveDictionary } from './coldJson';
import { codecDictionaries, decodePayload, encodePayload, PayloadCodecError, type CodecDictionary, type DictionaryLookup } from './payloadCodec';

/** Admission receipts share a few shapes: the same keys, topics and policies around each record. With a dictionary of them
 * (made from the receipts themselves, shared text only) a receipt takes 38% less, and 46% less at the level used here
 * (1 December 2026, 800 receipts: 2.46 MB, then 1.52 and 1.32 MB). Every value reads back byte for byte, and builds since
 * the codec resolve dictionaries by id, so an earlier build reads these too. */
export const STAGING_PURPOSES = { payload: 'staging-payload', result: 'staging-result' } as const;
const SAMPLE = 1_500, PACK_LEVEL = 12;
export type StagingDictionaries = { payload?: CodecDictionary; result?: CodecDictionary };

const known = new WeakMap<Database.Database, StagingDictionaries>();
/** The dictionaries new receipts use; none until a quiet pass has made them. */
export function stagingDictionaries(db: Database.Database): StagingDictionaries {
  const hit = known.get(db);
  if (hit?.payload && hit.result) return hit;
  const lookup = codecDictionaries(db), found: StagingDictionaries = {};
  try {
    for (const column of ['payload', 'result'] as const) {
      const id = (db.prepare('SELECT MAX(id) id FROM memory_codec_dictionaries WHERE purpose = ?').get(STAGING_PURPOSES[column]) as { id: number | null }).id, bytes = id ? lookup(id) : undefined;
      if (id && bytes) found[column] = { id, bytes };
    }
  } catch { return {}; } // an older store
  if (found.payload && found.result) known.set(db, found);
  return found;
}

export type StagingDictionaryRun = { packed: number; before: number; after: number; cursor: number; complete: boolean };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Receipts packed before the dictionary are packed again with it, in row order, a few per transaction, each read back first.
 * Restartable from the cursor. */
export async function repackStagingBatches(db: Database.Database, options: { after?: number; sliceRows?: number; windowRows?: number; pauseMs?: number; deadline?: number; signal?: AbortSignal; minimumSamples?: number } = {}): Promise<StagingDictionaryRun> {
  const result: StagingDictionaryRun = { packed: 0, before: 0, after: 0, cursor: options.after ?? 0, complete: false };
  const has = (name: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name));
  if (!has('intel_world_memory_staging_batches') || !has('memory_codec_dictionaries')) return { ...result, complete: true };
  const stopped = () => Boolean(options.signal?.aborted || (options.deadline !== undefined && Date.now() >= options.deadline));
  // Two reads, one per end: MIN and MAX in one SELECT read every row (1 to 2 s, each hour).
  const { first, last } = db.prepare('SELECT COALESCE((SELECT MIN(rowid) FROM intel_world_memory_staging_batches), 0) first, COALESCE((SELECT MAX(rowid) FROM intel_world_memory_staging_batches), 0) last').get() as { first: number; last: number };
  const lookup: DictionaryLookup = codecDictionaries(db), minimum = options.minimumSamples ?? SAMPLE / 2, pauseMs = options.pauseMs ?? 25;
  let dictionaries = stagingDictionaries(db);
  if (!dictionaries.payload || !dictionaries.result) {
    const step = Math.max(1, Math.floor((last - first + 1) / SAMPLE)), samples = { payload: [] as string[], result: [] as string[] };
    const one = db.prepare(`SELECT payload_z, result_z FROM intel_world_memory_staging_batches NOT INDEXED WHERE rowid >= ? AND rowid < ? AND status = 'completed' AND result_z IS NOT NULL ORDER BY rowid LIMIT 1`);
    for (let at = first, taken = 0; at <= last; at += step) {
      const row = one.get(at, at + step) as { payload_z: Buffer | null; result_z: Buffer | null } | undefined;
      if (row?.payload_z) samples.payload.push(decodePayload(row.payload_z, lookup));
      if (row?.result_z) samples.result.push(decodePayload(row.result_z, lookup));
      if (++taken % 25 === 0 && pauseMs) { await pause(pauseMs); if (stopped()) return result; }
    }
    if (samples.result.length < minimum || samples.payload.length < minimum) return { ...result, complete: true }; // too few to see their shapes yet
    for (const column of ['payload', 'result'] as const) if (!dictionaries[column]) saveDictionary(db, STAGING_PURPOSES[column], samples[column]);
    dictionaries = stagingDictionaries(db);
  }
  const sliceRows = options.sliceRows ?? 25, window = timedWindow(Math.min(5, sliceRows), Math.max(sliceRows, options.windowRows ?? 2_000));
  const page = db.prepare(`SELECT rowid, payload_z, result_z FROM intel_world_memory_staging_batches NOT INDEXED WHERE rowid > ? AND rowid <= ? AND status = 'completed'
    AND (substr(payload_z, 1, 5) = x'475A310000' OR substr(result_z, 1, 5) = x'475A310000') ORDER BY rowid LIMIT ?`);
  const write = db.prepare('UPDATE intel_world_memory_staging_batches SET payload_z = ?, result_z = ? WHERE rowid = ?');
  const again = (value: Buffer | null, dictionary: CodecDictionary | undefined) => {
    if (!value || !dictionary || value.readUInt16BE(3) !== 0) return value;
    const text = decodePayload(value, lookup), packed = encodePayload(text, dictionary, PACK_LEVEL);
    if (packed.length >= value.length) return value;
    if (decodePayload(packed, lookup) !== text) throw new PayloadCodecError('A repacked receipt does not read back.');
    return packed;
  };
  const slice = db.transaction((from: number, windowRows: number) => {
    const most = Math.min(sliceRows, windowRows), rows = page.all(from, from + windowRows, most) as Array<{ rowid: number; payload_z: Buffer | null; result_z: Buffer | null }>;
    for (const row of rows) {
      const payload = again(row.payload_z, dictionaries.payload), done = again(row.result_z, dictionaries.result), was = (row.payload_z?.length || 0) + (row.result_z?.length || 0), now = (payload?.length || 0) + (done?.length || 0);
      if (payload === row.payload_z && done === row.result_z) continue;
      write.run(payload, done, row.rowid);
      result.packed++; result.before += was; result.after += now;
    }
    return rows.length === most ? rows[rows.length - 1].rowid : Math.min(last, from + windowRows);
  });
  while (result.cursor < last) {
    if (stopped()) return result;
    const began = performance.now();
    result.cursor = slice(result.cursor, window.rows);
    window.took(performance.now() - began);
    if (pauseMs) await pause(pauseMs);
  }
  return { ...result, complete: true };
}
