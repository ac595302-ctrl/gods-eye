import { z } from 'zod';
import type { ResearchTool } from '../../../shared/externalResearch';

/** What the app can read right now, for every AI surface (owner, 26 Dec 2026: an investigation could not see X, Bluesky,
 * YouTube, the aircraft or the other World Map layers, because each of them answered only its own page).
 *
 * Each feature registers its own reader here; nothing in this file knows a provider. Research, agent chats and forecasts
 * offer the same two tools: `live_search` (posts, videos and news by words) and `live_map` (what is near a place). A read
 * says for each source whether it answered, found nothing, failed or is not connected, so an empty answer is never taken
 * for "nothing happens there". Rows are untrusted source text. Nothing here writes: posts and videos are kept in Unified
 * Memory by the feature that owns them, and the sources that an answer cites are kept with the answer. */
export interface LiveRow {
  id: string; title: string; text?: string; author?: string; url?: string; date?: string; image?: string;
  lat?: number; lng?: number; facts?: Record<string, string | number | boolean>;
}
export interface LiveCoverage { state: 'complete' | 'partial' | 'unknown'; requested?: number; answered?: number }
export interface LiveRead {
  rows: LiveRow[]; note?: string; total?: number;
  /** The acquisition clock of the underlying source when known. */
  acquiredAt?: string; freshness?: 'fresh' | 'cached' | 'stale' | 'unknown'; coverage?: LiveCoverage;
  /** When the source's own cache permits a new read. */
  nextReadAt?: string;
}
export interface LiveSearchRequest { query: string; accounts: string[]; limit: number; now: number }
export interface LiveMapRequest { lat: number; lng: number; radiusKm: number; limit: number; now: number }
interface SourceBase {
  /** Do not serve a completed response when access must be checked on every read. */
  recheckAccess?: boolean;
  /** Opaque, server-only read boundary. A null value is a denial. Never returned to callers. */
  accessKey?(): string | null;
  id: string; label: string;
  /** What a reader finds here, in a few words for the model. */
  covers: string;
  /** null when it can be read; otherwise why not, and where the person can change that. */
  missing?(): string | null;
}
export interface LiveSearchSource extends SourceBase { kind: 'search'; read(request: LiveSearchRequest, signal: AbortSignal): Promise<LiveRead> }
export interface LiveMapSource extends SourceBase { kind: 'map'; read(request: LiveMapRequest, signal: AbortSignal): Promise<LiveRead> }
export type LiveSource = LiveSearchSource | LiveMapSource;
export interface LiveSourceResult extends LiveRead {
  /** The original bounded adapter read; a cache hit never changes it. */
  readAt?: string; delivery?: 'read' | 'cache'; omittedRows?: number;
  source: string; label: string; state: 'read' | 'nothing' | 'failed' | 'not_connected';
}

/** One source may take this long; the others do not wait for more than that. */
export const LIVE_READ_MS = 14_000;
const LIVE_CACHE_MS = 45_000, LIVE_CACHE_ENTRIES = 60;

export function createLiveSources(now: () => number = Date.now) {
  type Slot = {
    source: LiveSource; access: string; owner: AbortController; users: number; settled: boolean;
    value: Promise<LiveSourceResult>; retired?: LiveSourceResult; completedAt?: number; nextReadAt?: number;
  };
  const sources = new Map<string, LiveSource>(), kept = new Map<string, Slot>(), active = new Set<Slot>();
  let clearVersion = 0;
  const registrations = new Map<string, symbol>();
  const receipts = new WeakMap<LiveSourceResult, { source: LiveSource; access: string; version: number; registration: symbol }>();
  const denied = (source: Pick<LiveSource, 'id' | 'label'>, note = 'Access changed during the read. Check the connection and retry.'): LiveSourceResult =>
    ({ source: source.id, label: source.label, state: 'not_connected', rows: [], note, coverage: { state: 'unknown' } });
  const busy = (source: LiveSource): LiveSourceResult => ({    source: source.id, label: source.label, state: 'failed', rows: [],
    note: 'Live-source read capacity is busy. Try again after the current reads finish.', coverage: { state: 'unknown' }  });
  const list = <K extends LiveSource['kind']>(kind: K) => [...sources.values()].filter((source): source is Extract<LiveSource, { kind: K }> => source.kind === kind);
  const check = (source: LiveSource) => {
    try { return { source, missing: source.missing?.() ?? null, key: source.accessKey ? source.accessKey() : '' }; }
    catch { return { source, missing: 'Source access could not be checked.', key: null }; }
  };
  const validTime = (value: string | undefined) => value && Number.isFinite(Date.parse(value)) ? value : undefined;
  const readOne = async (source: LiveSource, request: LiveSearchRequest | LiveMapRequest, signal: AbortSignal): Promise<LiveSourceResult> => {
    const base = { source: source.id, label: source.label };
    const limited = AbortSignal.any([signal, AbortSignal.timeout(LIVE_READ_MS)]);
    try {
      limited.throwIfAborted();
      const work = (source.read as (request: object, signal: AbortSignal) => Promise<LiveRead>)(request, limited);
      let cancel!: () => void;
      const stopped = new Promise<never>((_resolve, reject) => {
        cancel = () => reject(Error('It did not answer in time.'));
        if (limited.aborted) cancel(); else limited.addEventListener('abort', cancel, { once: true });
      });
      const read = await Promise.race([work, stopped]).finally(() => limited.removeEventListener('abort', cancel));
      if (!Array.isArray(read.rows)) throw Error('The source returned no qualified row list.');
      const rows = read.rows.slice(0, request.limit), omittedRows = read.rows.length - rows.length;
      const stamp = validTime(read.acquiredAt);
      const acquiredAt = stamp && Date.parse(stamp) <= now() + 30_000 ? stamp : undefined, nextReadAt = validTime(read.nextReadAt);
      return {        ...base, readAt: new Date(now()).toISOString(), delivery: 'read', state: rows.length ? 'read' : 'nothing', rows,
        ...(acquiredAt ? { acquiredAt } : {}), ...(nextReadAt ? { nextReadAt } : {}), freshness: read.freshness ?? 'unknown',
        coverage: { ...read.coverage, state: omittedRows ? 'partial' : read.coverage?.state ?? 'unknown' },
        ...(omittedRows ? { omittedRows } : {}), ...(read.note ? { note: read.note } : {}),
        ...(read.total === undefined ? {} : { total: read.total })      };
    } catch (error) {
      if (signal.aborted) throw error;
      // Provider exceptions can carry request URLs, API keys or connector content.
      if (source.accessKey || source.recheckAccess) {
        return {          ...base, state: 'failed', rows: [], coverage: { state: 'unknown' }, note: limited.aborted
            ? 'The source did not answer in time.' : 'The authorized source read failed. Check its connection and retry.'        };
      }
      return { ...base, state: 'failed', rows: [], coverage: { state: 'unknown' }, note: error instanceof Error ? error.message.slice(0, 200) : 'It did not answer.' };
    }
  };
  const forgetSlot = (slot: Slot) => { for (const [key, held] of kept) if (held === slot) kept.delete(key); };
  const retireSlot = (slot: Slot, reason?: string) => {
    slot.retired = denied(slot.source, reason);
    forgetSlot(slot);
    if (!slot.settled) slot.owner.abort();
  };
  const retire = (source: LiveSource) => { for (const slot of new Set([...active, ...kept.values()])) if (slot.source === source) retireSlot(slot); };
  const reconcile = (source: LiveSource, access: string | null, missing: string | null) => {
    for (const slot of new Set([...active, ...kept.values()])) if (slot.source.id === source.id &&
      (slot.source !== source || missing || access === null || slot.access !== access)) retireSlot(slot, missing ?? undefined);
  };
  const wait = (slot: Slot, signal: AbortSignal, cacheHit = false) => new Promise<LiveSourceResult>((resolve, reject) => {
    slot.users++;
    let done = false;
    const finish = () => {
      if (done) return false;
      done = true; signal.removeEventListener('abort', cancel);
      if (--slot.users === 0 && !slot.settled) { forgetSlot(slot); slot.owner.abort(); }
      return true;
    };
    const cancel = () => { if (finish()) reject(signal.reason); };
    slot.value.then(result => {
      if (finish()) resolve(slot.retired ?? (cacheHit ? { ...result, delivery: 'cache' } : result));
    }, error => {
      if (finish()) {
        if (slot.retired) resolve(slot.retired);
        else reject(error);
      }
    });
    if (signal.aborted) cancel(); else signal.addEventListener('abort', cancel, { once: true });
  });
  const expired = (slot: Slot) => slot.settled && (
    slot.completedAt === undefined || now() - slot.completedAt >= LIVE_CACHE_MS ||
    (slot.nextReadAt !== undefined && now() >= slot.nextReadAt));
  const prune = () => { for (const [key, slot] of kept) if (expired(slot) || slot.retired) kept.delete(key); };
  const shared = (source: LiveSource, request: LiveSearchRequest | LiveMapRequest, signal: AbortSignal, access: string) => {
    const { now: _now, ...asked } = request;
    const key = JSON.stringify([source.id, access, asked]), shareable = !source.recheckAccess || Boolean(source.accessKey);
    prune();
    const held = shareable ? kept.get(key) : undefined;
    if (held && !held.owner.signal.aborted && !held.retired) return wait(held, signal, held.settled);
    // Never evict active reads: a later waiter for the same request must join
    // its original transport. Refuse a new scope when all owners are occupied.
    if (active.size >= LIVE_CACHE_ENTRIES) return Promise.resolve(busy(source));
    if (shareable && kept.size >= LIVE_CACHE_ENTRIES) {
      const completed = [...kept].find(([, slot]) => slot.settled);
      if (completed) kept.delete(completed[0]); else return Promise.resolve(busy(source));
    }
    const owner = new AbortController();
    const slot: Slot = { source, access, owner, users: 0, settled: false, value: readOne(source, request, owner.signal) };
    active.add(slot); if (shareable) kept.set(key, slot);
    void slot.value.then(result => {
      slot.settled = true; slot.completedAt = now(); slot.nextReadAt = result.nextReadAt ? Date.parse(result.nextReadAt) : undefined; active.delete(slot);
      if (slot.retired || source.recheckAccess || result.state === 'failed' || result.state === 'not_connected' || result.freshness === 'stale') forgetSlot(slot);
    }, () => { slot.settled = true; active.delete(slot); forgetSlot(slot); });
    return wait(slot, signal);
  };
  const many = async (kind: LiveSource['kind'], asked: string[] | undefined, request: LiveSearchRequest | LiveMapRequest, signal: AbortSignal) => {
    signal.throwIfAborted();
    const version = clearVersion, available = list(kind), byId = new Map(available.map(source => [source.id, source]));
    const requested = asked === undefined ? available.map(source => source.id) : [...new Set(asked)];
    const checks = requested.map(id => { const source = byId.get(id); return source ? { ...check(source), registration: registrations.get(id)! } : null; });
    const results = await Promise.all(checks.map((selected, index) => {
      if (!selected) return Promise.resolve(denied({ id: requested[index], label: requested[index] }, 'This source is not registered for the requested read.'));
      const { source, missing, key } = selected;
      reconcile(source, key, missing);
      return missing || key === null ? Promise.resolve(denied(source, missing ?? undefined)) : shared(source, request, signal, key);
    }));
    signal.throwIfAborted();
    return checks.map((selected, index) => {
      if (!selected) return results[index];
      const { source, key, missing } = selected;
      if (version !== clearVersion) return denied(source, 'The live-source selection was cleared.');
      if (missing || key === null) return results[index];
      const current = check(source);
      if (registrations.get(source.id) !== selected.registration) return denied(source);
      if (current.missing || current.key !== key) { reconcile(source, current.key, current.missing); return denied(source); }
      const result = results[index];
      receipts.set(result, { source, access: key, version, registration: selected.registration });
      return result;
    });
  };
  return {
    register(source: LiveSource) {
      // A new registration is a new owner even if the caller reuses the same adapter object.
      const prior = sources.get(source.id); if (prior) retire(prior);
      const registration = Symbol(source.id);
      registrations.set(source.id, registration);
      sources.set(source.id, source);
      return () => { if (registrations.get(source.id) === registration) { registrations.delete(source.id); sources.delete(source.id); retire(source); } };
    },
    describe: () => [...sources.values()].map(source => { const access = check(source); return { id: source.id, kind: source.kind, label: source.label, covers: source.covers, missing: access.missing ?? (access.key === null ? 'Source access unavailable.' : null) }; }),
    // Consumer release is another synchronous check. The opaque binding is
    // held in a WeakMap, never serialized to HTTP or a model.
    validateResults(results: LiveSourceResult[]) {
      return results.map(result => {
        const proof = receipts.get(result);
        if (!proof) return result.state === 'not_connected' || result.state === 'failed' ?
          { ...result, rows: [] } : denied({ id: result.source, label: result.label });
        if (proof.version !== clearVersion || registrations.get(proof.source.id) !== proof.registration) return denied(proof.source);
        const current = check(proof.source);
        if (current.missing || current.key !== proof.access) { reconcile(proof.source, current.key, current.missing); return denied(proof.source); }
        return result;
      });
    },
    ids: (kind: LiveSource['kind']) => list(kind).map(source => source.id),
    search: (input: LiveSearchInput, signal: AbortSignal) => many('search', input.sources,
      { query: input.query, accounts: (input.accounts || []).map(value => value.replace(/^@/, '')), limit: input.limit ?? 12, now: now() }, signal),
    map: (input: LiveMapInput, signal: AbortSignal) => many('map', input.layers,
      { lat: input.lat, lng: input.lng, radiusKm: input.radiusKm ?? 300, limit: input.limit ?? 25, now: now() }, signal),
    clear() { clearVersion++; for (const slot of new Set([...active, ...kept.values()])) retireSlot(slot, 'The live-source selection was cleared.'); kept.clear(); },
  };
}
export type LiveSources = ReturnType<typeof createLiveSources>;
/** The app's one register of live sources. */
export const liveSources = createLiveSources();

const ids = z.array(z.string().min(1).max(40)).max(20).optional();
export const liveSearchInput = z.object({ query: z.string().trim().min(2).max(200), sources: ids, accounts: z.array(z.string().trim().min(1).max(80)).max(12).optional(), limit: z.number().int().min(1).max(30).optional() }).strict();
export const liveMapInput = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), radiusKm: z.number().min(1).max(2000).optional(), place: z.string().trim().max(120).optional(), layers: ids, limit: z.number().int().min(1).max(60).optional() }).strict();
export type LiveSearchInput = z.infer<typeof liveSearchInput>;
export type LiveMapInput = z.infer<typeof liveMapInput>;
export const LIVE_TOOL_NAMES = ['live_search', 'live_map'] as const;

/** The two tools as every engine gets them. A source that is not connected is named, so the model can say so. */
export function liveTools(sources: Pick<LiveSources, 'describe'> = liveSources): ResearchTool[] {
  const all = sources.describe(), words = (kind: LiveSource['kind']) => all.filter(source => source.kind === kind).map(source => `${source.id} (${source.covers}${source.missing ? '; not connected now' : ''})`).join('; ');
  const search = all.filter(source => source.kind === 'search').map(source => source.id), map = all.filter(source => source.kind === 'map').map(source => source.id);
  return [
    ...(search.length ? [{ name: 'live_search', description: `Search what the app's own live sources hold NOW, not what is kept in Memory. Use it for every question about a current event, before you say that nothing is reported. Sources: ${words('search')}. Use few distinctive words. accounts: public X or Bluesky account names whose newest posts to read too; name the ones that report first on this subject (officials, reporters on the spot, monitors). Posts are claims, not facts: look for a second independent source, and say who posted and when.`,
      inputSchema: { type: 'object', properties: { query: { type: 'string', minLength: 2, maxLength: 200 }, sources: { type: 'array', items: { type: 'string', enum: search }, maxItems: 20 }, accounts: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 80 }, maxItems: 12 }, limit: { type: 'integer', minimum: 1, maximum: 30 } }, required: ['query'], additionalProperties: false } }] : []),
    ...(map.length ? [{ name: 'live_map', description: `Read the World Map layers near a place NOW: ${words('map')}. Give the coordinates of the place and a radius in km (300 when not given). Use it when an event has a place: a crisis, a military movement, a disaster, an outage. A layer with nothing in it does not prove that nothing is there: military aircraft and ships often send no position.`,
      inputSchema: { type: 'object', properties: { lat: { type: 'number', minimum: -90, maximum: 90 }, lng: { type: 'number', minimum: -180, maximum: 180 }, radiusKm: { type: 'number', minimum: 1, maximum: 2000 }, place: { type: 'string', maxLength: 120 }, layers: { type: 'array', items: { type: 'string', enum: map }, maxItems: 20 }, limit: { type: 'integer', minimum: 1, maximum: 60 } }, required: ['lat', 'lng'], additionalProperties: false } }] : []),
  ];
}

/** Which sources answered, in words for the person: "X 8 · Bluesky 12 · YouTube not connected". */
export const liveResultWords = (results: readonly LiveSourceResult[]) => results.length ? results.map(result => {
  const outcome = result.state === 'read' ? String(result.rows.length) : result.state === 'nothing' ? 'no matching rows' : result.state === 'failed' ? 'did not answer' : 'not connected';
  const details = [result.freshness === 'stale' ? 'stale' : result.delivery === 'cache' || result.freshness === 'cached' ? 'cached' : '',
  result.coverage?.state === 'partial' ? 'partial coverage' : ''].filter(Boolean);
  return result.label + ' ' + outcome + (details.length ? ' (' + details.join(', ') + ')' : '');
}).join(' · ') : 'No sources selected';

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'near', 'news', 'latest', 'breaking', 'today', 'now', 'about', 'what', 'will', 'has', 'have', 'are', 'was', 'were', 'into', 'over']);
const plain = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** The words of a question that a post must hold: a post that shares one of two or more is not about it by itself. */
export const liveWords = (query: string) => [...new Set(plain(query).match(/[\p{L}\p{N}]{2,}/gu) || [])].filter(word => !STOP.has(word) && (word.length > 2 || /\d/.test(word) || /^(us|uk|eu|un|ai)$/.test(word)));
/** How many of the question's words a text holds, 0 to 1. The beginning of a word is enough: "Cuba" finds "Cuban". */
export function liveMatch(text: string, words: readonly string[]) {
  if (!words.length) return 0;
  const tokens: string[] = plain(text).match(/[\p{L}\p{N}]+/gu) || [];
  return words.filter(word => tokens.some(token => token === word || word.length >= 4 && token.startsWith(word))).length / words.length;
}
/** Rows about the question first, newest first among equals. The first word (the subject) or half of all words must be there. */
export function rankLive<T>(items: readonly T[], query: string, read: (item: T) => { text: string; date?: string }, limit: number): T[] {
  const words = liveWords(query);
  return items.map(item => { const { text, date } = read(item); return { item, share: liveMatch(text, words), at: Date.parse(date || '') || 0 }; })
    .filter(row => row.share >= Math.min(1, 1.01 / Math.max(1, Math.min(2, words.length))) || row.share >= 0.5)
    .sort((a, b) => Math.round(b.share * 2) - Math.round(a.share * 2) || b.at - a.at).slice(0, limit).map(row => row.item);
}
export const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad, h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
