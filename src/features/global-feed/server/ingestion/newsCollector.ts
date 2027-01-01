/** Background news collector (22 Nov 2026). Before this, articles were saved only while the Global Feed was open:
 * in the 14 days to 21 Nov, five days saved nothing and only 59 of 665 known publishers contributed.
 *
 * Owner: Global Feed. Purpose: keep collecting the registered public sources whether or not a feed is open.
 * Persistence: one bounded row per registered source (schedule and counts) in `news_collector_sources`, plus one
 * settings row; both are operational state, rebuildable and never research data. Articles go through the same
 * canonical admission as the feed (`admitUnifiedNewsArticles`); delivery into Unified Memory happens only when the
 * operator's automatic-delivery preference is on, mirrored from Global Feed. No model calls.
 *
 * Scheduling adapts per source: a source that keeps producing new articles is checked more often (down to 10 min),
 * a quiet one less often (up to 6 h), and failures back off (up to 12 h). Only articles published within the last
 * three days are admitted, so a first sweep does not import a source's whole archive. */
import type Database from 'better-sqlite3';
import type { UnifiedNewsArticle, UnifiedNewsSource } from './unifiedNewsService';
import fs from 'node:fs';
import path from 'node:path';
import { yieldToForeground } from '../../../../server/foregroundPriority';
import type { NewsAllowance } from './newsAllowance';
import type { BackgroundEnergy } from '../../../../server/power/backgroundEnergy';

const MIN_INTERVAL = 10 * 60_000, START_INTERVAL = 30 * 60_000, MAX_INTERVAL = 6 * 3_600_000, MAX_BACKOFF = 12 * 3_600_000;
/** A source known to offer nothing (`asleep` in the registry): a look now and then notices when that changes. */
const ASLEEP_INTERVAL = 30 * 86_400_000;
const TICK_MS = 60_000, PER_TICK = 6, RECENT_MS = 3 * 86_400_000;
/** With nobody at the app the same work is done in one burst every five minutes instead of a little each minute, so the
 * processor and the disk rest between (30 Nov 2026). */
const AWAY_MS = 2 * 60_000, AWAY_TICKS = 5, TOGETHER = 6;
const WATCH_MS = 7 * 86_400_000, WATCH_EVERY_MS = 30 * 60_000, THIN_RESULTS = 30;

import type { NewsCollectorStatus as CollectorStatus, NewsVolume } from '../../../../types/newsCollector';
/** Articles admitted per slice. Admission is synchronous; 60 at a time held the server for seconds while the feed and
 * Memory waited (23 Nov). Delivery into Memory is done one article per turn by the caller, and views are answered
 * between slices (24 Nov: a clone of the operator store showed 8-24 s stalls from this loop). */
const ADMIT_SLICE = 4;
/** An article costs about 56 KB of Memory and collection brings over 20,000 a day (measured 30 Nov 2026: 1.3 GB a day),
 * so collection goes with the room on this Mac: its usual pace, a third of it, or a stop that is stated and ends by
 * itself when there is room again. Opening a feed still reads it. */
const GB = 1_000_000_000;
export const COLLECTOR_ROOM = { full: 12 * GB, stop: 3 * GB, resume: 4 * GB };
const PACE = {
  full: { perTick: PER_TICK, minInterval: MIN_INTERVAL, waiting: 12, every: 1 }, slow: { perTick: 2, minInterval: 3 * MIN_INTERVAL, waiting: 4, every: 1 },
  /** On battery: a few sources every ten minutes, each at most every two hours, and nothing that only waits. */
  battery: { perTick: 4, minInterval: 12 * MIN_INTERVAL, waiting: 0, every: 10 },
  paused: { perTick: 0, minInterval: MIN_INTERVAL, waiting: 0, every: 1 }, hot: { perTick: 0, minInterval: MIN_INTERVAL, waiting: 0, every: 1 },
} as const;
export type CollectorPace = keyof typeof PACE;
export function collectorPace(freeBytes: number | undefined, previous: CollectorPace, energy: BackgroundEnergy = 'normal'): CollectorPace {
  if (freeBytes !== undefined && freeBytes < (previous === 'paused' ? COLLECTOR_ROOM.resume : COLLECTOR_ROOM.stop)) return 'paused';
  if (energy === 'paused') return 'hot';
  if (energy === 'reduced') return 'battery';
  return freeBytes !== undefined && freeBytes < COLLECTOR_ROOM.full ? 'slow' : 'full';
}
export type { CollectorStatus };
export interface NewsCollectorDeps {
  db: Database.Database;
  sources(): UnifiedNewsSource[];
  fetch(source: UnifiedNewsSource, signal: AbortSignal): Promise<UnifiedNewsArticle[]>;
  /** Canonical admission (and optional delivery); returns how many articles were new. */
  admit(articles: UnifiedNewsArticle[], topic: string, deliver: boolean): number | Promise<number>;
  /** Watch topics (recent operator searches with few results): the app's news search and GDELT. */
  search?(query: string, topic: string, signal: AbortSignal): Promise<UnifiedNewsArticle[]>;
  discover?(query: string, topic: string, signal: AbortSignal): Promise<UnifiedNewsArticle[]>;
  /** Optional upkeep each tick (news sitemap discovery; retrying deliveries that stopped on a storage error). `deliver`
   * is the operator's automatic-delivery preference, so upkeep never delivers while it is off. */
  upkeep?(signal: AbortSignal, deliver: boolean, waiting: number): Promise<void>;
  /** Free bytes on the store's disk; read before each tick. */
  freeBytes?(): number | undefined;
  storagePaused?(): boolean;
  /** How much background work the computer can afford (backgroundEnergy.ts). */
  energy?(): BackgroundEnergy;
  /** The day's allowance (newsAllowance.ts); without one, everything. Collect now ignores it. */
  allowance?: NewsAllowance;
  /** When a view last asked the server for something. */
  lastActivityAt?(): number;
  now?(): number;
  setTimer?(fn: () => void, ms: number): { unref?(): void } | unknown;
  clearTimer?(timer: unknown): void;
}

let activeCollector: { noteSearch(query: string, topic: string, results: number): void } | null = null;
/** Called by the Global Feed search route; a no-op when the collector is not running in this process. */
export function noteNewsSearch(query: string, topic: string, results: number) { try { activeCollector?.noteSearch(query, topic, results); } catch { /* bookkeeping only */ } }

export function createNewsCollector(deps: NewsCollectorDeps) {
  const { db } = deps;
  const now = deps.now ?? Date.now;
  db.exec(`CREATE TABLE IF NOT EXISTS news_collector_sources(source_id TEXT PRIMARY KEY,next_due INTEGER NOT NULL,interval_ms INTEGER NOT NULL,
    failures INTEGER NOT NULL DEFAULT 0,last_run INTEGER,last_new INTEGER NOT NULL DEFAULT 0,saved_total INTEGER NOT NULL DEFAULT 0,last_error TEXT);
    CREATE TABLE IF NOT EXISTS news_collector_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS news_collector_days(day TEXT PRIMARY KEY,saved INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS news_collector_watch(query TEXT PRIMARY KEY,topic TEXT NOT NULL,last_searched INTEGER NOT NULL,results INTEGER NOT NULL,last_expanded INTEGER,expanded_total INTEGER NOT NULL DEFAULT 0);`);
  const setting = (key: string, fallback: string) => (db.prepare('SELECT value FROM news_collector_settings WHERE key=?').get(key) as { value: string } | undefined)?.value ?? fallback;
  const setSetting = (key: string, value: string) => db.prepare('INSERT INTO news_collector_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
  const row = db.prepare('SELECT * FROM news_collector_sources WHERE source_id=?');
  const upsert = db.prepare(`INSERT INTO news_collector_sources(source_id,next_due,interval_ms,failures,last_run,last_new,saved_total,last_error) VALUES(@id,@due,@interval,@failures,@run,@new,@total,@error)
    ON CONFLICT(source_id) DO UPDATE SET next_due=@due,interval_ms=@interval,failures=@failures,last_run=@run,last_new=@new,saved_total=@total,last_error=@error`);
  const addDay = db.prepare('INSERT INTO news_collector_days(day,saved) VALUES(?,?) ON CONFLICT(day) DO UPDATE SET saved=saved+excluded.saved');
  let lastJoined = 1;
  let timer: unknown, stopped = true, running = false, lastRunAt: number | undefined, lastError: string | undefined;
  const controller = new AbortController();
  const freeBytes = deps.freeBytes ?? (() => { try { if (!db.name || db.memory) return undefined; const disk = fs.statfsSync(path.dirname(db.name)); return Number(disk.bavail) * Number(disk.bsize); } catch { return undefined; } });
  let pace: CollectorPace = 'full', free: number | undefined;
  const energy = deps.energy ?? (() => 'normal' as const);
  /** Ticks joined into one: five while nobody uses the app, ten on battery. Never after an explicit Collect now. */
  const joined = () => Math.max(PACE[pace].every, deps.lastActivityAt && now() - deps.lastActivityAt() >= AWAY_MS ? AWAY_TICKS : 1);
  const host = (url: string) => { try { return new URL(url).hostname; } catch { return url; } };

  function schedule(ms: number) {
    if (stopped) return;
    const handle = (deps.setTimer ?? ((fn: () => void, wait: number) => setTimeout(fn, wait)))(() => void tick(), ms) as { unref?(): void };
    handle?.unref?.(); timer = handle;
  }
  /** Sources due now, oldest first, at most one per host so a publisher is never hit in parallel. */
  function dueSources(limit: number) {
    const t = now(), hosts = new Set<string>(), out: UnifiedNewsSource[] = [];
    const candidates = deps.sources().map((source) => ({ source, state: row.get(source.id) as { next_due: number } | undefined }))
      .filter(({ state }) => !state || state.next_due <= t).sort((a, b) => (a.state?.next_due ?? 0) - (b.state?.next_due ?? 0));
    for (const { source } of candidates) { const h = host(source.url); if (hosts.has(h)) continue; hosts.add(h); out.push(source); if (out.length >= limit) break; }
    return out;
  }
  async function collect(source: UnifiedNewsSource, explicit = false) {
    const t = now(), prior = row.get(source.id) as { interval_ms: number; failures: number; saved_total: number } | undefined;
    const interval = prior?.interval_ms ?? START_INTERVAL;
    try {
      const recent = (await deps.fetch(source, controller.signal)).filter((article) => {
        const published = Date.parse(String(article.pubDate || ''));
        return !Number.isFinite(published) || t - published <= RECENT_MS;
      });
      const most = explicit || !deps.allowance ? Number.POSITIVE_INFINITY : deps.allowance.perSource();
      // The newest of a long list; a list without dates keeps the publisher's order.
      const articles = recent.length > most ? recent.map((article, index) => ({ article, index, at: Date.parse(String(article.pubDate || '')) || 0 })).sort((a, b) => b.at - a.at || a.index - b.index).slice(0, most).map(({ article }) => article) : recent;
      let created = 0;
      const topic = String(source.topics?.[0] || 'WORLD');
      for (let i = 0; i < articles.length; i += ADMIT_SLICE) {
        if (!explicit && deps.allowance && deps.allowance.keepLeft() <= 0) break;
        const added = await deps.admit(articles.slice(i, i + ADMIT_SLICE), topic, setting('deliver', 'false') === 'true');
        created += added; deps.allowance?.note(added, 0);
        await yieldToForeground();
      }
      const next = source.asleep && !created ? ASLEEP_INTERVAL : created > 0 ? Math.max(PACE[pace].minInterval, Math.round(interval * 0.6)) : Math.min(MAX_INTERVAL, Math.round(interval * 1.5));
      upsert.run({ id: source.id, due: t + next, interval: Math.min(next, MAX_INTERVAL), failures: 0, run: t, new: created, total: (prior?.saved_total ?? 0) + created, error: null });
      if (created) addDay.run(new Date(t).toISOString().slice(0, 10), created);
    } catch (error) {
      if (controller.signal.aborted) return;
      const failures = (prior?.failures ?? 0) + 1, backoff = source.asleep ? ASLEEP_INTERVAL : Math.min(MAX_BACKOFF, START_INTERVAL * 2 ** Math.min(failures, 5));
      const message = error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200);
      upsert.run({ id: source.id, due: t + backoff, interval, failures, run: t, new: 0, total: prior?.saved_total ?? 0, error: message });
      lastError = `${source.name}: ${message}`;
    }
  }
  /** A thin topic stays watched for a week after its last search and is widened at most every 30 minutes. */
  async function expandWatched() {
    if (!deps.search && !deps.discover) return;
    const t = now();
    const watched = db.prepare('SELECT query,topic,expanded_total FROM news_collector_watch WHERE last_searched>? AND results<? AND (last_expanded IS NULL OR last_expanded<?) ORDER BY COALESCE(last_expanded,0) LIMIT 2')
      .all(t - WATCH_MS, THIN_RESULTS, t - WATCH_EVERY_MS) as Array<{ query: string; topic: string; expanded_total: number }>;
    for (const item of watched) {
      const found: UnifiedNewsArticle[] = [];
      for (const source of [deps.search, deps.discover]) {
        if (!source) continue;
        try { found.push(...await source(item.query, item.topic, controller.signal)); } catch (error) { if (controller.signal.aborted) return; lastError = `${item.query}: ${error instanceof Error ? error.message.slice(0, 160) : 'search failed'}`; }
      }
      const recent = found.filter((article) => { const p = Date.parse(String(article.pubDate || '')); return !Number.isFinite(p) || t - p <= RECENT_MS; });
      let created = 0;
      for (let i = 0; i < recent.length; i += ADMIT_SLICE) { created += await deps.admit(recent.slice(i, i + ADMIT_SLICE), item.topic, setting('deliver', 'false') === 'true'); await yieldToForeground(); }
      db.prepare('UPDATE news_collector_watch SET last_expanded=?,expanded_total=expanded_total+? WHERE query=?').run(t, created, item.query);
      if (created) addDay.run(new Date(t).toISOString().slice(0, 10), created);
    }
  }
  async function tick(explicit = false) {
    if (!explicit) timer = undefined;
    if ((stopped && !explicit) || running) return;
    if (setting('enabled', 'true') !== 'true') { if (!explicit) schedule(TICK_MS); return; }
    free = freeBytes(); pace = collectorPace(free, pace, explicit ? 'normal' : energy());
    if (deps.storagePaused?.()) pace = 'paused';
    if (!PACE[pace].perTick) { if (!explicit) schedule(TICK_MS); return; }
    running = true;
    try {
      const ticks = explicit || pace === 'battery' ? 1 : lastJoined;
      const batch = !explicit && deps.allowance && deps.allowance.keepLeft() <= 0 ? [] : dueSources(PACE[pace].perTick * ticks);
      for (let index = 0; index < batch.length; index += TOGETHER) await Promise.all(batch.slice(index, index + TOGETHER).map((source) => collect(source, explicit)));
      await expandWatched();
      if (deps.upkeep) await deps.upkeep(controller.signal, setting('deliver', 'false') === 'true', PACE[pace].waiting * ticks).catch(() => undefined);
      if (batch.length) lastRunAt = now();
    } finally { running = false; if (!explicit) { lastJoined = joined(); schedule(TICK_MS * lastJoined); } }
  }
  const api = {
    start(firstDelayMs = 45_000) { if (!stopped) return; stopped = false; activeCollector = api; schedule(firstDelayMs); },
    stop() { stopped = true; controller.abort(); if (timer) (deps.clearTimer ?? ((value: unknown) => clearTimeout(value as ReturnType<typeof setTimeout>)))(timer); },
    /** One tick now (tests and the status panel's Collect now). */
    runOnce: () => tick(true),
    /** Records an operator search; searches with few results become watch topics. */
    noteSearch(query: string, topic: string, results: number) {
      const q = query.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 120);
      if (q.length < 3) return;
      db.prepare(`INSERT INTO news_collector_watch(query,topic,last_searched,results) VALUES(?,?,?,?)
        ON CONFLICT(query) DO UPDATE SET topic=excluded.topic,last_searched=excluded.last_searched,results=excluded.results`).run(q, String(topic || 'WORLD').slice(0, 40), now(), Math.max(0, Math.floor(results)));
      db.prepare('DELETE FROM news_collector_watch WHERE last_searched<?').run(now() - WATCH_MS);
    },
    settings(input: { enabled?: boolean; deliver?: boolean; volume?: NewsVolume }) {
      if (input.volume) deps.allowance?.setVolume(input.volume);
      if (typeof input.enabled === 'boolean') setSetting('enabled', String(input.enabled));
      if (typeof input.deliver === 'boolean') setSetting('deliver', String(input.deliver));
    },
    status(): CollectorStatus {
      const t = now(), ids = new Set(deps.sources().map((source) => source.id));
      free = freeBytes(); pace = deps.storagePaused?.() ? 'paused' : collectorPace(free, pace, energy());
      const rows = (db.prepare('SELECT source_id,next_due,failures,saved_total,last_error FROM news_collector_sources').all() as Array<{ source_id: string; next_due: number; failures: number; saved_total: number; last_error: string | null }>).filter((r) => ids.has(r.source_id));
      // One failure is a passing fault; three in a row, hours apart, are a source that does not answer.
      const known = new Map(rows.map((r) => [r.source_id, r]));
      const notAnswering = deps.sources().filter(({ id, asleep }) => asleep ? known.get(id)?.failures !== 0 : (known.get(id)?.failures ?? 0) >= 3).map(({ id, name, asleep }) => ({ name, reason: asleep || known.get(id)?.last_error || '' })).sort((a, b) => a.name.localeCompare(b.name));
      const today = (db.prepare('SELECT saved FROM news_collector_days WHERE day=?').get(new Date(t).toISOString().slice(0, 10)) as { saved: number } | undefined)?.saved ?? 0;
      return {
        enabled: setting('enabled', 'true') === 'true', deliver: setting('deliver', 'false') === 'true', running,
        sources: ids.size, due: ids.size - rows.filter((r) => r.next_due > t).length, failing: rows.filter((r) => r.failures > 0).length, ...(notAnswering.length ? { notAnswering } : {}),
        ...(lastRunAt ? { lastRunAt: new Date(lastRunAt).toISOString() } : {}), savedToday: today, savedTotal: rows.reduce((sum, r) => sum + r.saved_total, 0),
        watching: (db.prepare('SELECT count(*) n FROM news_collector_watch WHERE last_searched>? AND results<?').get(t - WATCH_MS, THIN_RESULTS) as { n: number }).n,
        ...(lastError ? { lastError } : {}), ...(deps.allowance ? { allowance: deps.allowance.status() } : {}), pace, ...(free === undefined ? {} : { freeBytes: free }),
      };
    },
  };
  return api;
}
