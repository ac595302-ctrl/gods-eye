import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import type Database from 'better-sqlite3';

/** Lossless compression of large canonical payload values, read in place (27 Nov 2026).
 *
 * Format `GZ1`, one self-describing value per column cell:
 *   bytes 0–2  magic 'G' 'Z' '1'
 *   bytes 3–4  dictionary id, unsigned 16-bit big-endian (0: no dictionary)
 *   bytes 5–   one zstd frame (Node's built-in zlib zstd; no package)
 * A row written before the codec keeps its plain text column and is read unchanged; a codec row has the plain column
 * emptied (NULL, or '' where the schema says NOT NULL) and the codec column set. Hashes and receipts are always
 * computed on the uncompressed text, so idempotency keys, payload hashes and recovery digests do not change.
 *
 * Dictionaries: this first slice writes id 0 (no dictionary). Measured on real-shaped promotion receipts (27 Nov), a
 * structure-only dictionary (JSON keys and values shared by at least a quarter of rows) adds 23–30% to the per-row
 * ratio. A dictionary would be stored once in `memory_codec_dictionaries`, never changed in place (a new one gets a
 * new id), and never built from one record's text, so that withdrawing a record cannot leave its content behind. The
 * reader already resolves ids through that table and fails visibly when one is missing.
 *
 * Decoding fails visibly: wrong magic, an unknown dictionary or a corrupt frame throws `PayloadCodecError`, and the
 * decoded size is bounded so a damaged value cannot exhaust memory. */
export const CODEC_MAGIC = Buffer.from('GZ1', 'latin1');
export const CODEC_HEADER_BYTES = 5;
export const CODEC_MAX_DECODED_BYTES = 256 * 1024 * 1024;
/** Values below this size stay plain: compression gains little and a frame has a fixed cost. */
export const CODEC_MIN_BYTES = 512;
export const CODEC_LEVEL = 3;

export class PayloadCodecError extends Error {
  constructor(message: string) { super(message); this.name = 'PayloadCodecError'; }
}

export type CodecDictionary = { id: number; bytes: Buffer };
export type DictionaryLookup = (id: number) => Buffer | undefined;

export function isCodecValue(value: unknown): value is Buffer {
  return Buffer.isBuffer(value) && value.length > CODEC_HEADER_BYTES && value.subarray(0, 3).equals(CODEC_MAGIC);
}

export function encodePayload(text: string, dictionary?: CodecDictionary, level = CODEC_LEVEL): Buffer {
  if (dictionary && (!Number.isInteger(dictionary.id) || dictionary.id < 1 || dictionary.id > 0xffff)) throw new PayloadCodecError('Invalid codec dictionary id.');
  const header = Buffer.alloc(CODEC_HEADER_BYTES);
  CODEC_MAGIC.copy(header);
  header.writeUInt16BE(dictionary?.id ?? 0, 3);
  const source = Buffer.from(text, 'utf8');
  const frame = zlib.zstdCompressSync(source, {
    params: { [zlib.constants.ZSTD_c_compressionLevel]: level, [zlib.constants.ZSTD_c_checksumFlag]: 1 },
    ...(dictionary ? { dictionary: dictionary.bytes } : {}),
  } as zlib.ZstdOptions);
  return Buffer.concat([header, frame]);
}

export function decodePayload(value: Buffer, dictionaries: DictionaryLookup = () => undefined): string {
  if (!isCodecValue(value)) throw new PayloadCodecError('Stored payload is not a GZ1 codec value.');
  const id = value.readUInt16BE(3);
  const dictionary = id ? dictionaries(id) : undefined;
  if (id && !dictionary) throw new PayloadCodecError(`Stored payload needs codec dictionary ${id}, which is missing.`);
  try {
    return zlib.zstdDecompressSync(value.subarray(CODEC_HEADER_BYTES), { maxOutputLength: CODEC_MAX_DECODED_BYTES, ...(dictionary ? { dictionary } : {}) } as zlib.ZstdOptions).toString('utf8');
  } catch (error) {
    throw new PayloadCodecError(`Stored payload could not be decompressed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The plain text of a column pair: the codec value when present, otherwise the plain column as stored. */
export function readPayloadText(plain: string | null | undefined, encoded: Buffer | null | undefined, dictionaries?: DictionaryLookup): string | null {
  if (encoded != null) return decodePayload(encoded, dictionaries);
  return plain ?? null;
}

function storedDictionary(db: Database.Database, id: number): Buffer | undefined {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_codec_dictionaries'").get()) return undefined;
  const row = db.prepare('SELECT bytes, sha256 FROM memory_codec_dictionaries WHERE id = ?').get(id) as { bytes: Buffer; sha256: string } | undefined;
  if (!row) return undefined;
  if (createHash('sha256').update(row.bytes).digest('hex') !== row.sha256) throw new PayloadCodecError(`Codec dictionary ${id} failed its integrity check.`);
  return row.bytes;
}
const runsAQuery = (error: unknown) => error instanceof TypeError && /busy executing a query/.test(error.message);

/** Cached, read-only view of the stored dictionaries for one connection. A dictionary row is immutable, so a cache
 * entry never goes stale; an id not yet cached is read on demand.
 *
 * SQL functions (cold_text) ask while their connection runs a query, and such a connection answers nothing else: every
 * new reader refused each packed article until something else had read the dictionary (22 Dec 2026, World Map: "The
 * stories could not be read."). Then a second connection reads that one row and is closed again. */
export function codecDictionaries(db: Database.Database): DictionaryLookup {
  const cache = new Map<number, Buffer>();
  return (id) => {
    const hit = cache.get(id);
    if (hit) return hit;
    let bytes: Buffer | undefined;
    try { bytes = storedDictionary(db, id); }
    catch (error) {
      if (!runsAQuery(error) || db.memory) throw error;
      const aside = new (db.constructor as typeof Database)(db.name, { readonly: true, fileMustExist: true });
      try { bytes = storedDictionary(aside, id); } finally { aside.close(); }
    }
    if (bytes) cache.set(id, bytes);
    return bytes;
  };
}
