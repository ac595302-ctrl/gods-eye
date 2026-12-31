import crypto, { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { codecDictionaries, CODEC_MIN_BYTES, decodePayload, encodePayload, type CodecDictionary, type DictionaryLookup } from './payloadCodec';

/** Complete copies of saved items (`intel_world_memory_payloads`): each content is kept once, and small (21 Dec 2026, F-412).
 *
 * Owner: the Memory store. One row is one kept version, named by source and namespace; a row is never changed in meaning:
 * its `sha256` and `byte_size` are those of the exact JSON text, and every read checks both. What a row may do is keep that
 * text in less room (`body_in`):
 *   NULL    the first form: the text itself, or its AES-GCM ciphertext as base64 (small texts stay so; no gain below 512 bytes)
 *   'row'   `body_z`: a GZ1 codec value (payloadCodec.ts), sealed with the Memory key when there is one. When `body_of` is
 *           set, the text of that earlier version of the same source is the compression dictionary: a version that differs
 *           by a few words takes a few hundred bytes. A version used as a dictionary never needs another one.
 *   'same'  nothing: the content is that of row `body_of` of the same source.
 * Identity is the content (`body_sha256`): the number of the save (the adapter's `timestamp`) is not part of it. It stands
 * in `saved_time` and is put back on reading, so the exact text returns.
 *
 * Rows refer only to rows of their own source: the source's grants, withdrawal and restore govern all of them, and a
 * permanent deletion removes them together. Bound: PAYLOAD_LIMIT_BYTES for the bytes that are really kept, counted by
 * triggers in `intel_world_memory_payload_usage` (migration 79). Recovery: the rows are in the Memory file and its
 * backups; older rows are repacked at quiet moments (`packSourcePayloads`), each read back before its first form goes. */
export const PAYLOAD_LIMIT_BYTES = 256 * 1024 * 1024;
/** GODS_EYE_PACK_PAYLOADS=0 keeps new copies in the first form (a build before 21 Dec 2026 reads only that one). */
export const packPayloads = () => process.env.GODS_EYE_PACK_PAYLOADS !== '0';
/** The codec's dictionary id for "an earlier version of the same source", which is no stored dictionary. */
const EARLIER_VERSION = 0xffff;
/** Bytes one row counts, for the triggers and the first count. Only the row's header is read for `length(body_z)`. */
export const payloadBytesSql = (row: string) => `CASE WHEN ${row}.body_in IS NULL THEN ${row}.byte_size WHEN ${row}.body_in = 'row' THEN COALESCE(length(${row}.body_z), 0) ELSE 0 END`;

const sha256 = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');
const TIME = '"timestamp":';

/** The content of one kept version without the number of its save, and that number. Only the adapter's own envelope has
 * one ({feature, id, type, scope, timestamp, content}); any other payload is its own content. */
export function payloadContent(payload: unknown, text: string): { body: string; time: string | null } {
  const value = payload as { feature?: unknown; timestamp?: unknown } | null;
  if (value && typeof value === 'object' && typeof value.feature === 'string' && Number.isSafeInteger(value.timestamp) && 'content' in value) {
    const time = String(value.timestamp), at = text.indexOf(TIME + time + ',"content":');
    if (at > 0) {
      const body = text.slice(0, at) + TIME + '0' + text.slice(at + TIME.length + time.length);
      if (withSaveTime(body, time) === text) return { body, time };
    }
  }
  return { body: text, time: null };
}
function withSaveTime(body: string, time: string | null): string {
  if (time === null) return body;
  const at = body.indexOf(TIME + '0,"content":');
  return at < 0 ? body : body.slice(0, at) + TIME + time + body.slice(at + TIME.length + 1);
}

export type PayloadRow = {
  payload_id: string; source_id: string; namespace: string; sha256: string; byte_size: number;
  content_text: string | null; content_ciphertext: string | null; content_iv: string | null; content_tag: string | null; created_at: string;
  body_sha256?: string | null; saved_time?: string | null; body_in?: null | 'row' | 'same'; body_of?: string | null; body_z?: Buffer | null;
};
type Sealed = { value: Buffer; iv: string | null; tag: string | null };

export class PayloadStorageFull extends Error {
  readonly statusCode = 507;
  constructor(readonly usedBytes: number) {
    super(`Memory has no room for another complete copy: ${Math.round(usedBytes / 1024 ** 2)} MB of ${PAYLOAD_LIMIT_BYTES / 1024 ** 2} MB is used. Nothing was removed, and your own copy of this item is kept. Delete saved items that you do not need, empty Trash, and save again. Unified Files > Data health shows the use.`);
    this.name = 'PayloadStorageFull';
  }
}

/** Reads and writes the kept versions of one connection. `key` answers the Memory key at the time of the call. */
export class SourcePayloads {
  private readonly dictionaries: DictionaryLookup;
  private packed: boolean | undefined;
  private readonly statements = new Map<string, Database.Statement>();
  constructor(private readonly db: Database.Database, private readonly key: () => Buffer | null) { this.dictionaries = codecDictionaries(db); }

  private sql(text: string) {
    const known = this.statements.get(text);
    if (known) return known;
    const made = this.db.prepare(text);
    this.statements.set(text, made);
    return made;
  }
  /** False on a store that has not had migration 79 (a recovery copy of an older build). */
  private hasPacked() { return this.packed ||= Boolean(this.db.prepare("SELECT 1 FROM pragma_table_info('intel_world_memory_payloads') WHERE name = 'body_z'").get()); }

  find(sourceId: string, namespace: string) { return this.sql('SELECT * FROM intel_world_memory_payloads WHERE source_id = ? AND namespace = ?').get(sourceId, namespace) as PayloadRow | undefined; }
  byId(id: string) { return this.sql('SELECT * FROM intel_world_memory_payloads WHERE payload_id = ?').get(id) as PayloadRow | undefined; }

  private seal(value: Buffer): Sealed {
    const key = this.key();
    if (!key) return { value, iv: null, tag: null };
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const sealed = Buffer.concat([cipher.update(value), cipher.final()]);
    return { value: sealed, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
  }
  private open(value: Buffer, iv: string | null, tag: string | null): Buffer {
    if (!iv || !tag) return value;
    const key = this.key();
    if (!key) throw Error('Memory decryption key is unavailable. This saved copy cannot be opened.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(value), decipher.final()]);
  }
  /** The content of a row (its text with the save number as 0). */
  private body(row: PayloadRow): string {
    if (row.body_in === 'same') {
      const holder = row.body_of ? this.byId(row.body_of) : undefined;
      if (!holder || holder.source_id !== row.source_id || holder.body_in === 'same') throw Error('The saved copy that this version shares is missing.');
      return this.body(holder);
    }
    if (row.body_in !== 'row') {
      const text = row.content_text ? String(row.content_text) : row.content_ciphertext && row.content_iv && row.content_tag && this.key()
        ? this.open(Buffer.from(row.content_ciphertext, 'base64'), row.content_iv, row.content_tag).toString('utf8') : '';
      return text;
    }
    const earlier = row.body_of ? this.byId(row.body_of) : undefined;
    if (row.body_of && (!earlier || earlier.source_id !== row.source_id || earlier.body_of)) throw Error('The earlier version that this one is kept against is missing.');
    const base = earlier ? Buffer.from(this.body(earlier), 'utf8') : undefined;
    return decodePayload(this.open(row.body_z as Buffer, row.content_iv, row.content_tag), id => id === EARLIER_VERSION ? base : this.dictionaries(id));
  }
  /** The exact JSON text of a kept version, checked against its size and hash. */
  text(row: PayloadRow): string {
    const body = this.body(row), text = row.body_in ? withSaveTime(body, row.saved_time ?? null) : body;
    if (Buffer.byteLength(text) !== row.byte_size || sha256(text) !== row.sha256) throw Error('Canonical source payload integrity check failed.');
    return text;
  }

  /** Bytes really kept, against PAYLOAD_LIMIT_BYTES. One small row, kept exact by triggers; the first call on a store that
   * has none yet adds up the table once (what every save did before). */
  usedBytes(): number {
    if (!this.hasPacked()) return Number((this.db.prepare('SELECT COALESCE(SUM(byte_size), 0) n FROM intel_world_memory_payloads').get() as { n: number }).n);
    const read = () => (this.sql('SELECT bytes FROM intel_world_memory_payload_usage WHERE id = 1').get() as { bytes: number } | undefined)?.bytes;
    const known = read();
    if (known !== undefined) return Number(known);
    const count = `SELECT 1, COUNT(*), COALESCE(SUM(${payloadBytesSql('p')}), 0) FROM intel_world_memory_payloads p`;
    try { this.db.prepare(`INSERT OR IGNORE INTO intel_world_memory_payload_usage(id, copies, bytes) ${count}`).run(); }
    catch { return Number((this.db.prepare(`SELECT COALESCE(SUM(${payloadBytesSql('p')}), 0) n FROM intel_world_memory_payloads p`).get() as { n: number }).n); } // a reader
    return Number(read() ?? 0);
  }

  /** The content identity of a kept version; read from the row, or made from its text for a row of the first form. */
  contentHash(row: PayloadRow): string {
    if (row.body_sha256) return row.body_sha256;
    const text = this.text(row);
    return sha256(payloadContent(JSON.parse(text), text).body);
  }

  /** The smallest form of a content: alone, or against the source's earlier version when that at least halves it. */
  private pack(body: string, earlier: PayloadRow | undefined): Sealed & { of: string | null } {
    const alone = encodePayload(body);
    if (earlier && alone.length > 1_024) {
      const base: CodecDictionary = { id: EARLIER_VERSION, bytes: Buffer.from(this.body(earlier), 'utf8') };
      const against = encodePayload(body, base);
      if (against.length < alone.length / 2) return { ...this.seal(against), of: earlier.payload_id };
    }
    return { ...this.seal(alone), of: null };
  }
  /** The newest version of the source that can serve as a dictionary for a version with this name. */
  private earlierVersion(sourceId: string, namespace: string, near?: string): PayloadRow | undefined {
    if (near) { const row = this.find(sourceId, near); return row?.body_in === 'row' && !row.body_of ? row : row?.body_of && row.body_in === 'row' ? this.byId(row.body_of) : undefined; }
    if (!namespace.startsWith('saved-file-')) return undefined;
    return this.sql(`SELECT * FROM intel_world_memory_payloads WHERE source_id = ? AND namespace >= 'saved-file-' AND namespace < 'saved-file.' AND body_in = 'row' AND body_of IS NULL
      ORDER BY created_at DESC, payload_id LIMIT 1`).get(sourceId) as PayloadRow | undefined;
  }
  /** Another row of the source that already keeps this content. */
  private holder(sourceId: string, bodyHash: string) {
    return this.sql("SELECT * FROM intel_world_memory_payloads WHERE source_id = ? AND body_sha256 = ? AND body_in = 'row' LIMIT 1").get(sourceId, bodyHash) as PayloadRow | undefined;
  }

  /** Keeps one version. The caller has checked the source and runs this in its transaction. `near` names an earlier copy of
   * the same part of a large body. The same version again costs nothing; the same content under another number of its save
   * costs a row without a body. */
  keep(sourceId: string, namespace: string, payload: unknown, text: string, at: string, near?: string): { sourceId: string; sha256: string; replayed: boolean } {
    const hash = sha256(text), existing = this.find(sourceId, namespace);
    if (existing) {
      if (existing.sha256 !== hash) throw Object.assign(Error('An immutable source payload cannot be overwritten.'), { statusCode: 409 });
      return { sourceId, sha256: hash, replayed: true };
    }
    const bytes = Buffer.byteLength(text), { body, time } = payloadContent(payload, text), bodyHash = sha256(body);
    const row: PayloadRow = { payload_id: 'wmpayload_' + sha256(sourceId + ':' + namespace).slice(0, 32), source_id: sourceId, namespace, sha256: hash, byte_size: bytes,
      content_text: null, content_ciphertext: null, content_iv: null, content_tag: null, created_at: at, body_sha256: bodyHash, saved_time: null, body_in: null, body_of: null, body_z: null };
    if (packPayloads() && bytes >= CODEC_MIN_BYTES) {
      row.saved_time = time;
      const holder = this.holder(sourceId, bodyHash);
      if (holder) { row.body_in = 'same'; row.body_of = holder.payload_id; }
      else { const packed = this.pack(body, this.earlierVersion(sourceId, namespace, near)); row.body_in = 'row'; row.body_of = packed.of; row.body_z = packed.value; row.content_iv = packed.iv; row.content_tag = packed.tag; }
      if (this.text(row) !== text) throw Error('A saved copy does not read back. Nothing was changed.');
    } else {
      const sealed = this.seal(Buffer.from(text, 'utf8'));
      if (sealed.iv) { row.content_ciphertext = sealed.value.toString('base64'); row.content_iv = sealed.iv; row.content_tag = sealed.tag; } else row.content_text = text;
    }
    const adds = row.body_in === 'same' ? 0 : row.body_z?.length ?? bytes, used = this.usedBytes();
    if (adds && used + adds > PAYLOAD_LIMIT_BYTES) throw new PayloadStorageFull(used);
    this.sql(`INSERT INTO intel_world_memory_payloads(payload_id, source_id, namespace, sha256, byte_size, content_text, content_ciphertext, content_iv, content_tag, created_at, body_sha256, saved_time, body_in, body_of, body_z)
      VALUES (@payload_id, @source_id, @namespace, @sha256, @byte_size, @content_text, @content_ciphertext, @content_iv, @content_tag, @created_at, @body_sha256, @saved_time, @body_in, @body_of, @body_z)`).run(row);
    return { sourceId, sha256: hash, replayed: false };
  }

  /** Puts one row of the first form into its smallest one, after the new form has given back the exact text. Returns the
   * bytes it takes now, or null when the row stays as it is (small, already packed, or not readable). */
  repack(row: PayloadRow): number | null {
    if (row.body_in || row.byte_size < CODEC_MIN_BYTES) return null;
    let text: string;
    try { text = this.text(row); } catch { return null; } // a damaged row is evidence: it is left as it is
    const { body, time } = payloadContent(JSON.parse(text), text), bodyHash = sha256(body), holder = this.holder(row.source_id, bodyHash);
    const packed = holder ? null : this.pack(body, this.earlierVersion(row.source_id, row.namespace));
    const next: PayloadRow = { ...row, content_text: null, content_ciphertext: null, content_iv: packed?.iv ?? null, content_tag: packed?.tag ?? null, body_sha256: bodyHash, saved_time: time,
      body_in: holder ? 'same' : 'row', body_of: holder ? holder.payload_id : packed!.of, body_z: packed?.value ?? null };
    if (this.text(next) !== text) throw Error('A repacked saved copy does not read back. The row was left as it was.');
    const changed = this.sql(`UPDATE intel_world_memory_payloads SET content_text = NULL, content_ciphertext = NULL, content_iv = @content_iv, content_tag = @content_tag, body_sha256 = @body_sha256,
      saved_time = @saved_time, body_in = @body_in, body_of = @body_of, body_z = @body_z WHERE payload_id = @payload_id AND sha256 = @sha256 AND body_in IS NULL`).run(next).changes;
    return changed ? next.body_z?.length ?? 0 : null;
  }
}

export type PayloadPacking = { looked: number; packed: number; shared: number; kept: number; plainBytes: number; storedBytes: number; longestMs: number; complete: boolean; cursor: number };

/** The rows written before this form, in row order, a few milliseconds per transaction with a pause between them, so the
 * oldest version of an item becomes the one that later versions are kept against. Restartable from `cursor`: a run that
 * stops loses nothing, and a row that does not read back stays as it was. */
export async function packSourcePayloads(db: Database.Database, payloads: SourcePayloads, options: { after?: number; sliceMs?: number; pauseMs?: number; windowRows?: number; deadline?: number; signal?: AbortSignal } = {}): Promise<PayloadPacking> {
  const result: PayloadPacking = { looked: 0, packed: 0, shared: 0, kept: 0, plainBytes: 0, storedBytes: 0, longestMs: 0, complete: false, cursor: options.after ?? 0 };
  const ready = db.prepare("SELECT 1 FROM pragma_table_info('intel_world_memory_payloads') WHERE name = 'body_z'").get();
  if (!ready || !packPayloads()) return { ...result, complete: true };
  const last = Number((db.prepare('SELECT COALESCE(MAX(rowid), 0) n FROM intel_world_memory_payloads').get() as { n: number }).n);
  if (result.cursor >= last) return { ...result, complete: true };
  const windowRows = options.windowRows ?? 500, sliceMs = options.sliceMs ?? 12, pauseMs = options.pauseMs ?? 25;
  const page = db.prepare(`SELECT rowid AS place, payload_id FROM intel_world_memory_payloads NOT INDEXED WHERE rowid > ? AND rowid <= ? AND body_in IS NULL AND byte_size >= ${CODEC_MIN_BYTES} ORDER BY rowid`);
  while (result.cursor < last) {
    const end = Math.min(last, result.cursor + windowRows), rows = page.all(result.cursor, end) as Array<{ place: number; payload_id: string }>;
    for (let at = 0; at < rows.length;) {
      if (options.signal?.aborted || (options.deadline !== undefined && Date.now() >= options.deadline)) return result;
      const started = performance.now();
      db.transaction(() => {
        do {
          const row = payloads.byId(rows[at].payload_id);
          result.looked++;
          const bytes = row ? payloads.repack(row) : null;
          if (row && bytes !== null) { result.packed++; result.plainBytes += row.byte_size; result.storedBytes += bytes; if (!bytes) result.shared++; } else result.kept++;
          result.cursor = rows[at].place;
          at++;
        } while (at < rows.length && performance.now() - started < sliceMs);
      })();
      result.longestMs = Math.max(result.longestMs, performance.now() - started);
      if (pauseMs) await new Promise(resolve => setTimeout(resolve, pauseMs));
    }
    result.cursor = end;
  }
  return { ...result, complete: true };
}
