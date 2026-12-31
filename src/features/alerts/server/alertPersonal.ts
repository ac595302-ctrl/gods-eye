import type Database from 'better-sqlite3';
import type { AlertSignal } from '../shared/alertRanking';
import type { Alert, AlertRankingState } from '../shared/alertTypes';
import type { AlertEngine } from './alertEngine';
import type { AlertArticle } from './alertRules';
import { createInterestReader, type AlertInterest, type InterestStore } from './alertInterests';

/** Alerts compared with what this person follows, holds, watches, investigates and decided before (F-401 C, 21 Dec 2026).
 * All of it runs on this computer and starts no model.
 *
 * By name: a new report that opens or joins an alert is checked for the names the person follows, holds or watches.
 * By meaning: the search index already gives each article one vector for its title and summary, some minutes after the
 * article arrives. When a round of that index ends, the open alerts of the last three days are compared in one pass with
 * the vectors of the followed and investigated records and of the alerts decided before. Stored vectors are read; none is
 * made. "Close" is relative: a record that is near to every alert says nothing about one of them, so an alert counts only
 * when it stands out from the other alerts by two standard deviations and passes the floor.
 * Without the index (off, on battery, not yet built) the names and the fixed rules rank, and the Rules page says so.
 *
 * Work: at most 200 alerts, 3 reports each, 400 vectors to compare with; it gives way every 8 ms; it stops at the first
 * step when neither the alerts, the decisions nor the records changed. Vectors of up to 1,200 records stay in memory
 * during one pass only. */
const HOUR = 3_600_000, WINDOW = 72 * HOUR, POOL = 200, REPORTS = 3, DECIDED = 100, DECISION_DELAY = 5_000;
/** Two texts on one event score about 0.6 or more in this space, two unrelated ones well below (hybridRanking.ts uses 0.45
 * as its floor for a question against a record). With few alerts to compare with, the floor is higher. */
export const NEAR_FLOOR = 0.6, NEAR_FLOOR_FEW = 0.72, NEAR_SPREAD = 2, FEW = 12;
const NAME_POINTS: Record<AlertInterest['kind'], number> = { follow: 12, holding: 14, watch: 8, investigation: 10 };
const NEAR_POINTS = 8;
const SIGNAL_OF: Record<AlertInterest['kind'], AlertSignal['id']> = { follow: 'you-follow', holding: 'you-hold', watch: 'you-watch', investigation: 'you-investigate' };
const NAMED_BY_REPORTS = new Set<AlertSignal['id']>(['you-follow', 'you-hold', 'you-watch', 'you-investigate']);

const nameReason = (item: AlertInterest) => item.kind === 'follow' ? `It names ${item.name}, which you follow.` : item.kind === 'holding' ? `It names ${item.name}, which you hold.`
  : item.kind === 'watch' ? `It names ${item.name}, which is on your watchlist.` : `It names ${item.name}, which is in your investigation “${item.within}”.`;
const nearReason = (item: AlertInterest) => item.kind === 'investigation' ? `Its reports are close to “${item.name}” in your investigation “${item.within}”.` : `Its reports are close to “${item.name}”, which you follow.`;

const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}+/gu, '');
const letter = /[\p{L}\p{N}]/u;
/** No long word of a headline is in small letters, connecting words aside: there a capital letter says nothing about a name. */
const titleCase = (text: string) => !text.split(/[^\p{L}]+/u).some(word => word.length > 3 && /^\p{Ll}/u.test(word) && !/^(with|from|that|this|than|after|over|into|amid|upon|near|under|about|between|against)$/.test(word));
/** A whole name in one of the texts. A name of one word must stand with a capital letter in a text that is not in title
 * case ("rebels target a town", "Apple Harvest Starts" name no company); a symbol or a short name must stand exactly. */
export function namesIt(texts: readonly string[], name: string, subject = false): boolean {
  const wanted = fold(name.trim()), one = !/\s/.test(wanted), exact = one && !subject && (wanted.length < 4 || !/^\p{L}+$/u.test(wanted)), low = wanted.toLowerCase();
  if (!wanted) return false;
  return texts.some(raw => {
    if (!raw || (one && !exact && !subject && titleCase(raw))) return false;
    const text = fold(raw), source = exact ? text : text.toLowerCase(), key = exact ? wanted : low;
    for (let at = source.indexOf(key); at >= 0; at = source.indexOf(key, at + 1)) {
      const before = source[at - 1] || ' ', after = source[at + key.length] || ' ';
      if ((letter.test(before) && letter.test(key[0])) || (letter.test(after) && letter.test(key[key.length - 1]))) continue;
      if (exact || subject || !one || /\p{Lu}/u.test(text[at])) return true;
    }
    return false;
  });
}

/** What the person did with an alert, as a direction for alerts like it. A clear mark says more than a dismissal. */
export function decisionOf(alert: Pick<Alert, 'feedback' | 'state' | 'deliveries'>): { points: number; words: string } | null {
  if (alert.feedback === 'important') return { points: 8, words: 'that you marked important' };
  if (alert.feedback === 'not-important') return { points: -12, words: 'that you marked not important' };
  if (alert.state === 'dismissed') return { points: -6, words: 'that you dismissed' };
  if (alert.state === 'handled' || alert.deliveries.some(item => item.outcome === 'done')) return { points: 4, words: 'that you acted on' };
  return null;
}

type Vector = { values: Float32Array; norm: number };
const unit = (values: Float32Array): Vector => { let sum = 0; for (let i = 0; i < values.length; i += 1) sum += values[i] * values[i]; return { values, norm: Math.sqrt(sum) || 1 }; };
const cosine = (a: Vector, b: Vector) => { let sum = 0; const n = Math.min(a.values.length, b.values.length); for (let i = 0; i < n; i += 1) sum += a.values[i] * b.values[i]; return sum / (a.norm * b.norm); };
const mean = (list: Float32Array[]): Vector => {
  if (list.length === 1) return unit(list[0]);
  const out = new Float32Array(list[0].length);
  for (const values of list) for (let i = 0; i < out.length; i += 1) out[i] += values[i] / list.length;
  return unit(out);
};
export type AlertVectors = { enabled(): boolean; read(objectIds: string[]): Map<string, Float32Array> };

export function createAlertPersonal(deps: { engine: () => AlertEngine; db: () => Database.Database; store: () => InterestStore;
  companyName?: (symbol: string) => string | null; pause?: () => Promise<unknown>; now?: () => number; decisionDelayMs?: number }) {
  const now = deps.now || Date.now, interests = createInterestReader({ db: deps.db, store: deps.store, companyName: deps.companyName, now });
  let vectors: AlertVectors | null = null, running: Promise<number> | null = null, again = false, done = '', missing: string[] = [], matched = false, timer: ReturnType<typeof setTimeout> | null = null;

  /** The names of this person's records in one report. The caller holds a report that already opened an alert. */
  const names = (article: Pick<AlertArticle, 'title' | 'summary'>): AlertSignal[] => {
    const texts = [article.title, article.summary], out: AlertSignal[] = [], said = new Set<string>();
    for (const item of interests.read().items) {
      if (!item.words.length || said.has(item.name) || !item.words.some(word => namesIt(texts, word, item.subject))) continue;
      said.add(item.name);
      out.push({ id: SIGNAL_OF[item.kind], points: NAME_POINTS[item.kind], text: nameReason(item) });
      if (out.length >= 4) break;
    }
    return out;
  };

  const currentMarketReasons=()=>new Set(interests.read().items
    .filter(item=>item.kind==='holding'||item.kind==='watch').map(nameReason));
  const compare = async (): Promise<number> => {
    if (!vectors?.enabled()) return 0;
    const engine = deps.engine(), at = now(), recent = engine.rankable(at - WINDOW, POOL);
    const decided = engine.rankable(0, DECIDED, alert => Boolean(decisionOf(alert))).flatMap(alert => { const decision = decisionOf(alert); return decision ? [{ alert, ...decision }] : []; });
    if (!recent.length) return 0;
    const interestsNow=interests.read(true).items;
    const wanted = interestsNow.filter(item => item.objectId);
    const key = JSON.stringify([recent.map(alert => [alert.id, alert.sourceCount]), decided.map(item => [item.alert.id, item.points]), wanted.map(item => item.objectId),interestsNow.filter(item=>!item.objectId).map(nameReason)]);
    // One canonical record per article; the vectors are read by record.
    const object = deps.db().prepare('SELECT id FROM intel_world_memory_objects WHERE canonical_key=? AND deleted_at IS NULL LIMIT 1');
    const records = new Map<string, string[]>();
    for (const alert of [...recent, ...decided.map(item => item.alert)]) {
      if (records.has(alert.id)) continue;
      records.set(alert.id, alert.sources.slice(0, REPORTS).flatMap(source => { const row = object.get(`upstream:evidence:canonical-news-article:${source.articleId.toLowerCase()}`) as { id: string } | undefined; return row ? [row.id] : []; }));
    }
    const ids = [...new Set([...records.values()].flat().concat(wanted.map(item => item.objectId!)))], found = new Map<string, Float32Array>();
    // Nothing changed, and none of the records without a vector has one now: the last pass still holds.
    if (key === done) { let news = 0; for (let from = 0; from < missing.length && !news; from += 100) news += vectors.read(missing.slice(from, from + 100)).size; if (!news) return 0; }
    let last = performance.now();
    const giveWay = async () => { if (performance.now() - last > 8) { await (deps.pause?.() ?? new Promise(resolve => setImmediate(resolve))); last = performance.now(); } };
    for (let from = 0; from < ids.length; from += 100) { for (const [id, value] of vectors.read(ids.slice(from, from + 100))) found.set(id, value); await giveWay(); }
    const vectorOf = (alert: Alert) => { const list = (records.get(alert.id) || []).flatMap(id => found.get(id) || []); return list.length ? mean(list) : null; };
    const pool = recent.map(alert => ({ alert, vector: vectorOf(alert), near: [] as Array<{ gap: number; signal: AlertSignal }> })).filter((item): item is { alert: Alert; vector: Vector; near: Array<{ gap: number; signal: AlertSignal }> } => Boolean(item.vector));
    matched = pool.length > 0;
    /** Marks every alert of the pool that stands out in its closeness to this vector. */
    const mark = (vector: Vector, own: string | null, signal: AlertSignal) => {
      const scores = pool.map(item => item.alert.id === own ? null : cosine(vector, item.vector)), others = scores.filter((value): value is number => value !== null);
      if (!others.length) return;
      const average = others.reduce((sum, value) => sum + value, 0) / others.length, spread = Math.sqrt(others.reduce((sum, value) => sum + (value - average) ** 2, 0) / others.length);
      const line = others.length < FEW ? NEAR_FLOOR_FEW : Math.max(NEAR_FLOOR, average + NEAR_SPREAD * spread);
      scores.forEach((value, index) => { if (value !== null && value >= line) pool[index].near.push({ gap: value - line, signal }); });
    };
    for (const item of wanted) { const value = found.get(item.objectId!); if (value) mark(unit(value), null, { id: SIGNAL_OF[item.kind], points: NEAR_POINTS, text: nearReason(item) }); await giveWay(); }
    for (const item of decided) { const value = vectorOf(item.alert); if (value) mark(value, item.alert.id, { id: item.points > 0 ? 'like-before' : 'unlike-before', points: item.points, text: `Its reports are close to an alert ${item.words}: “${item.alert.title}”.` }); await giveWay(); }
    const changed = engine.applyPersonal(pool.filter(item => item.alert.state === 'open').map(item => {
      // The names found in its reports stay; of the near records, the closest of each kind counts.
      const byName = (item.alert.personal?.signals || []).filter(signal => NAMED_BY_REPORTS.has(signal.id) && signal.text.startsWith('It names '));
      const nearest = new Map<string, AlertSignal>();
      for (const near of item.near.sort((a, b) => b.gap - a.gap)) if (!nearest.has(near.signal.id) && !byName.some(signal => signal.id === near.signal.id)) nearest.set(near.signal.id, near.signal);
      return { id: item.alert.id, signals: [...byName, ...nearest.values()] };
    }));
    done = key; missing = ids.filter(id => !found.has(id));
    return changed;
  };
  /** One pass at a time; a call during a pass runs one more after it. */
  const refresh = (): Promise<number> => {
    if (running) { again = true; return running; }
    running = compare().catch(() => 0).finally(() => { running = null; if (again) { again = false; void refresh(); } });
    return running;
  };
  return {
    names, currentMarketReasons,
    /** Connected once the meaning search is mounted; `refresh` runs when a round of its index ends. */
    useVectors(source: AlertVectors) { vectors = source; },
    refresh,
    /** A decision changes what the next alerts are compared with; several quick ones are one pass. */
    decided() { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; void refresh(); }, deps.decisionDelayMs ?? DECISION_DELAY); timer.unref?.(); },
    state(): AlertRankingState['personal'] {
      const known = interests.read(), decided = deps.engine().rankable(0, 500, alert => Boolean(decisionOf(alert))).length;
      return { follows: known.follows, holdings: known.holdings, watched: known.watched, investigations: known.investigations, decided, meaning: !vectors?.enabled() ? 'off' : matched ? 'on' : 'waiting' };
    },
    stop() { if (timer) clearTimeout(timer); timer = null; },
  };
}
export type AlertPersonalRanker = ReturnType<typeof createAlertPersonal>;
