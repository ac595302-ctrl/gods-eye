import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { timedWindow } from './timedWindow';
import { codecDictionaries, decodePayload, encodePayload, isCodecValue, PayloadCodecError, type CodecDictionary, type DictionaryLookup } from './payloadCodec';
import { ACTOR_RESULT_COLUMNS, actorResultColumns } from './newsReceiptColumns';

/** JSON that is written once and then read one record at a time, kept small (1 December 2026).
 *
 * These columns hold the same few shapes over and over: the metadata of a news item is 2 KB of keys and topic names around
 * 300 bytes that are its own. A value is kept as a GZ1 codec value (payloadCodec.ts) in the same column, made with a
 * dictionary of those shapes: 2,031 bytes become 302 on the operator's records, 440 bytes of a scorecard become 114.
 * Text and codec values stand side by side: a reader asks `text`, a writer asks `pack`, and a value comes back byte for byte.
 * A column that SQL looks into is read there through `cold_text(column)` (registerColdText). */
/** Article revisions are read as packed values from dec01h on, so a return to that build still opens every article.
 * GODS_EYE_PACK_REVISIONS=0 keeps new ones as text. */
export const PACK_REVISION_DETAILS = process.env.GODS_EYE_PACK_REVISIONS !== '0';
/** News receipts (5 Dec 2026): the actor resolver's result per article and the details of each projection event, about
 * 155 MB and the bulk of the event table on the operator's store. Builds from c47bb07d read them packed; packing starts
 * with the build after 5cae8c28 (6 Dec, with the owner's yes), so a return to either of those still reads every receipt.
 * New receipts are written packed and the quiet-moment storage pass packs the older ones. GODS_EYE_PACK_NEWS_RECEIPTS=0
 * keeps them as text. */
export const packNewsReceipts = () => process.env.GODS_EYE_PACK_NEWS_RECEIPTS !== '0';
export type ColdPurpose = 'news-metadata' | 'scorecard' | 'actor-result' | 'projection-event';
export type ColdColumn = {
  purpose: ColdPurpose; table: string; column: string;
  /** Packed only while this says so. */
  enabled?: () => boolean;
  /** Columns SQL reads in place of the JSON, made from a value's text and set (where still empty) in the write that packs it. */
  derive?: { columns: readonly string[]; from: (text: string) => Record<string, unknown> };
};
export const COLD_COLUMNS: ReadonlyArray<ColdColumn> = [
  ...(PACK_REVISION_DETAILS ? [{ purpose: 'news-metadata', table: 'intel_news_article_revisions', column: 'metadata_json' } as const] : []),
  { purpose: 'news-metadata', table: 'intel_news_observations', column: 'metadata_json' },
  { purpose: 'news-metadata', table: 'intel_news_articles', column: 'metadata_json' },
  { purpose: 'scorecard', table: 'intel_world_memory_objects', column: 'confidence_scorecard_json' },
  { purpose: 'scorecard', table: 'intel_world_memory_relations', column: 'confidence_scorecard_json' },
  { purpose: 'actor-result', table: 'intel_news_actor_projections', column: 'result_json', enabled: packNewsReceipts,
    derive: { columns: ACTOR_RESULT_COLUMNS, from: actorResultColumns } },
  { purpose: 'projection-event', table: 'intel_news_memory_projection_events', column: 'details_json', enabled: packNewsReceipts },
];
const coldEnabled = (cold: ColdColumn) => !cold.enabled || cold.enabled();
/** A news receipt as it is written: packed once packing is on (packNewsReceipts), text before that. */
export function packNewsReceipt(db: Database.Database, purpose: 'actor-result' | 'projection-event', text: string): string | Buffer {
  return packNewsReceipts() ? coldJson(db).pack(purpose, text) : text;
}
export type ColdJson = { pack(purpose: ColdPurpose, text: string): string | Buffer; text(value: unknown): string | null; /** Reads the kept dictionaries now: a query that runs cannot (codecDictionaries). */ prepare(): void };
/** Shorter text stays text: a frame has a fixed cost. */
export const COLD_MIN_CHARS = 160;

const lanes = new WeakMap<Database.Database, ColdJson>();

export function coldJson(db: Database.Database): ColdJson {
  const known = lanes.get(db);
  if (known) return known;
  const read: DictionaryLookup = codecDictionaries(db), newest = new Map<string, CodecDictionary>();
  let find: Database.Statement | undefined;
  const dictionary = (purpose: string) => {
    const hit = newest.get(purpose);
    if (hit) return hit;
    try { find ??= db.prepare('SELECT MAX(id) id FROM memory_codec_dictionaries WHERE purpose = ?'); } catch { return undefined; } // an older store
    const id = (find.get(purpose) as { id: number | null }).id, bytes = id ? read(id) : undefined;
    if (!id || !bytes) return undefined;
    newest.set(purpose, { id, bytes });
    return newest.get(purpose);
  };
  const lane: ColdJson = {
    pack(purpose, text) {
      const shapes = text.length < COLD_MIN_CHARS ? undefined : dictionary(purpose);
      if (!shapes) return text;
      const packed = encodePayload(text, shapes);
      return packed.length < Buffer.byteLength(text) * 0.8 ? packed : text;
    },
    text(value) {
      if (value == null) return null;
      if (typeof value === 'string') return value;
      if (!isCodecValue(value)) throw new PayloadCodecError('A stored JSON value is neither text nor a codec value.');
      return decodePayload(value, read);
    },
    prepare() {
      const purposes = [...new Set(COLD_COLUMNS.map(cold => cold.purpose))];
      let ids: Array<{ id: number }>;
      try { ids = db.prepare(`SELECT id FROM memory_codec_dictionaries WHERE purpose IN (${purposes.map(() => '?').join(',')})`).all(...purposes) as Array<{ id: number }>; } catch { return; } // an older store
      for (const { id } of ids) read(id);
    },
  };
  lanes.set(db, lane);
  return lane;
}

/** SQL on this connection reads a packed value as its text: json_extract(cold_text(metadata_json), '$.category'). */
export function registerColdText(db: Database.Database): void {
  const lane = coldJson(db);
  db.function('cold_text', { deterministic: true }, (value: unknown) => lane.text(value));
  lane.prepare();
}

/** A dictionary of the shapes of these values: keys, and text that many records share. Text of fewer records than that is
 * left out, so that a withdrawn record leaves nothing behind in it. The commonest shapes come last, where a match costs least. */
export function shapeDictionary(samples: string[], limit = 32_000): Buffer {
  const parsed = samples.flatMap(text => { try { return [JSON.parse(text) as unknown]; } catch { return []; } });
  const strings = new Map<string, number>(), shapes = new Map<string, number>();
  const collect = (value: unknown, into: Set<string>) => {
    if (typeof value === 'string') into.add(value);
    else if (value && typeof value === 'object') for (const inner of Object.values(value)) collect(inner, into);
  };
  for (const value of parsed) { const own = new Set<string>(); collect(value, own); for (const text of own) strings.set(text, (strings.get(text) || 0) + 1); }
  const shared = Math.max(20, Math.ceil(parsed.length * 0.01));
  const shape = (value: unknown): unknown => Array.isArray(value) ? value.slice(0, 6).map(shape)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]))
      : typeof value === 'string' ? ((strings.get(value) || 0) >= shared ? value : '') : typeof value === 'number' ? 0 : value;
  for (const value of parsed) { const text = JSON.stringify(shape(value)); shapes.set(text, (shapes.get(text) || 0) + 1); }
  const chosen: string[] = [];
  let size = 0;
  for (const [text] of [...shapes].sort((a, b) => b[1] - a[1])) { if (size + text.length > limit) break; size += text.length + 1; chosen.unshift(text); }
  return Buffer.from(chosen.join('\n'));
}

const SAMPLE = 2_000;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const tableExists = (db: Database.Database, name: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name));

/** Makes the dictionary of a purpose once there are enough values to see their shapes. It is never changed afterwards. */
async function ensureDictionary(db: Database.Database, purpose: ColdPurpose, options: ColdOptions): Promise<boolean> {
  if (db.prepare('SELECT 1 FROM memory_codec_dictionaries WHERE purpose = ?').get(purpose)) return true;
  const sources = COLD_COLUMNS.filter(cold => cold.purpose === purpose && tableExists(db, cold.table)), samples: string[] = [];
  for (const { table, column } of sources) {
    const { first, last } = db.prepare(`SELECT (SELECT MIN(rowid) FROM ${table}) first, (SELECT MAX(rowid) FROM ${table}) last`).get() as { first: number | null; last: number };
    if (first === null) continue;
    const want = Math.ceil(SAMPLE / sources.length), step = Math.max(1, Math.floor((last - first + 1) / want));
    const one = db.prepare(`SELECT ${column} value FROM ${table} WHERE rowid >= ? AND rowid < ? ORDER BY rowid LIMIT 1`);
    for (let at = first, taken = 0; at <= last; at += step) {
      const value = (one.get(at, at + step) as { value: unknown } | undefined)?.value;
      if (typeof value === 'string' && value.length >= COLD_MIN_CHARS) samples.push(value);
      if (++taken % 50 === 0 && options.pauseMs) { await pause(options.pauseMs); if (stopped(options)) return false; }
    }
  }
  if (samples.length < Math.min(SAMPLE / 2, options.minimumSamples ?? SAMPLE / 2)) return false;
  saveDictionary(db, purpose, samples);
  return true;
}
/** Keeps a new dictionary of these values' shapes. A kept one is never changed. */
export function saveDictionary(db: Database.Database, purpose: string, samples: string[]): void {
  const bytes = shapeDictionary(samples);
  db.prepare(`INSERT INTO memory_codec_dictionaries(id, purpose, bytes, sha256, created_at)
    VALUES((SELECT COALESCE(MAX(id), 0) + 1 FROM memory_codec_dictionaries), ?, ?, ?, ?)`).run(purpose, bytes, createHash('sha256').update(bytes).digest('hex'), new Date().toISOString());
  coldJson(db).prepare();
}

export type ColdOptions = { after?: (table: string) => number; save?: (table: string, rowid: number) => void; sliceRows?: number; windowRows?: number; pauseMs?: number; deadline?: number; signal?: AbortSignal; minimumSamples?: number };
export type ColdJsonMigration = { converted: number; plainBytes: number; storedBytes: number; complete: boolean };
const stopped = (options: ColdOptions) => Boolean(options.signal?.aborted || (options.deadline !== undefined && Date.now() >= options.deadline));

/** Packs values written before, in row order, one short transaction per slice; each is read back before it replaces the
 * text. A column whose shapes are not known yet waits. Restartable: `after` and `save` keep the place of each table. */
export async function migrateColdJson(db: Database.Database, options: ColdOptions = {}): Promise<ColdJsonMigration> {
  const result: ColdJsonMigration = { converted: 0, plainBytes: 0, storedBytes: 0, complete: true }, lane = coldJson(db);
  if (!tableExists(db, 'memory_codec_dictionaries')) return result;
  const sliceRows = options.sliceRows ?? 100, window = timedWindow(Math.min(10, sliceRows), Math.max(sliceRows, options.windowRows ?? 2_000)), pauseMs = options.pauseMs ?? 25;
  for (const { purpose, table, column, derive } of COLD_COLUMNS.filter(coldEnabled)) {
    if (!tableExists(db, table)) continue;
    if (!await ensureDictionary(db, purpose, { ...options, pauseMs })) { if (stopped(options)) return { ...result, complete: false }; continue; }
    const last = Number((db.prepare(`SELECT COALESCE(MAX(rowid), 0) n FROM ${table}`).get() as { n: number }).n);
    const page = db.prepare(`SELECT rowid, ${column} value FROM ${table} NOT INDEXED WHERE rowid > ? AND rowid <= ? AND typeof(${column}) = 'text' AND length(${column}) >= ${COLD_MIN_CHARS} ORDER BY rowid LIMIT ?`);
    const write = db.prepare(`UPDATE ${table} SET ${column} = @packed${(derive?.columns ?? []).map(name => `, ${name} = COALESCE(${name}, @${name})`).join('')} WHERE rowid = @rowid`);
    const slice = db.transaction((from: number, windowRows: number) => {
      const most = Math.min(sliceRows, windowRows), rows = page.all(from, from + windowRows, most) as Array<{ rowid: number; value: string }>;
      for (const { rowid, value } of rows) {
        const packed = lane.pack(purpose, value);
        if (typeof packed === 'string') continue;
        if (lane.text(packed) !== value) throw new PayloadCodecError('A packed value does not read back.');
        write.run({ ...derive?.from(value), packed, rowid });
        result.converted++; result.plainBytes += Buffer.byteLength(value); result.storedBytes += packed.length;
      }
      return rows.length === most ? rows[rows.length - 1].rowid : Math.min(last, from + windowRows);
    });
    for (let at = Math.min(options.after?.(table) ?? 0, last); at < last;) {
      if (stopped(options)) return { ...result, complete: false };
      const began = performance.now();
      at = slice(at, window.rows);
      window.took(performance.now() - began);
      options.save?.(table, at);
      if (pauseMs) await pause(pauseMs);
    }
  }
  return result;
}
