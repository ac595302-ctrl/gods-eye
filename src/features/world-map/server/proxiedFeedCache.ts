import type { Database } from 'better-sqlite3';
import type express from 'express';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import {NWS_STORM_ALERT_REFRESH_MS,NWS_STORM_ALERT_MAX_AGE_MS} from '../runtime/stormAlerts';

/** Bounded server-side cache for the World Map's proxied public feeds.
 *
 * - One upstream read per feed address per interval, however many windows or clients ask. Reads in flight are shared.
 * - Where a provider sets a call limit, a rolling 24-hour budget per upstream host. The budget is reserved before the
 *   call and kept in the world-view database, so a restart or a crash cannot reset it.
 * - When the interval or the budget says wait, the last answer is served with its age, up to a stated limit; past it
 *   the request is refused with Retry-After. Nothing is extrapolated: the answer is the provider's, unchanged.
 * - Entries are rebuildable provider snapshots, never research records. Retention in Unified Memory is a separate,
 *   explicit owner (`worldBankMemory.ts` reads answers from here so it never calls the provider again). */

export interface ProxiedFeedPolicy {
  host: string;
  label: string;
  /** At most one upstream read per address in this interval. */
  minIntervalMs: number;
  /** Upstream reads allowed for this host (all addresses) in any rolling 24 hours. */
  maxPer24h?: number;
  /** An older answer is never served. */
  maxStaleMs: number;
  /** Why these numbers. */
  basis: string;
}

const MINUTE = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
export const PROXIED_FEED_POLICIES: readonly ProxiedFeedPolicy[] = [
  // OpenSky anonymous: 400 state credits/day, 4 for a global snapshot.
  // Count every address at the maximum cost, even smaller or failed reads.
  { host: 'opensky-network.org', label: 'OpenSky', minIntervalMs: 15 * MINUTE, maxPer24h: 96, maxStaleMs: 30 * MINUTE,
    basis: 'Anonymous state vectors, up to 384 credits a day. https://openskynetwork.github.io/opensky-api/rest.html#api-credits' },
  // ADSB.lol without a key: 500 calls a day per address (provider terms, read 26 Nov 2026). 450 leaves a margin, and
  // spacing them evenly gives one read every 192 s; the 30 s map refresh is served from here in between.
  { host: 'api.adsb.lol', label: 'ADSB.lol', minIntervalMs: Math.ceil(DAY / 450), maxPer24h: 450, maxStaleMs: 30 * MINUTE,
    basis: 'Keyless limit of 500 calls a day per address; 450 a day, evenly spaced.' },
  // World Bank indicators are revised a few times a year; the dataset record reads the same answers from here.
  { host: 'api.worldbank.org', label: 'World Bank', minIntervalMs: 6 * HOUR, maxStaleMs: 7 * DAY,
    basis: 'Indicators change with publisher revisions, not by the minute.' },
  // USGS summary feeds are regenerated every minute.
  { host: 'earthquake.usgs.gov', label: 'USGS', minIntervalMs: MINUTE, maxStaleMs: HOUR, basis: 'Summary feeds update once a minute.' },
  { host: 'eonet.gsfc.nasa.gov', label: 'NASA EONET', minIntervalMs: 5 * MINUTE, maxStaleMs: 6 * HOUR, basis: 'Natural-event records change over hours.' },
  { host: 'api.weather.gov', label: 'US NWS', minIntervalMs: NWS_STORM_ALERT_REFRESH_MS, maxStaleMs: NWS_STORM_ALERT_MAX_AGE_MS,
    basis: 'NWS recommends no more than one request every 30 seconds; this user-enabled research layer reads every five minutes. https://www.weather.gov/documentation/services-web-alerts' },
];

export interface FeedRequest { headers?: Record<string, string>; timeoutMs: number; maxBytes: number; json?: boolean; base64?: boolean }
export interface FeedAnswer { status: number; contentType: string; body: string; fetchedAt: number; retryAfterSeconds?: number }
export type FeedRead =
  | { state: 'fresh' | 'cached' | 'stale'; answer: FeedAnswer; nextReadAt: number; notice?: string }
  /** The provider answered with an error and no usable earlier answer exists. Not cached. */
  | { state: 'upstream_error'; answer: FeedAnswer }
  | { state: 'refused'; retryAt: number; notice: string };

export interface ProxiedFeedCacheOptions {
  db?: Database;
  fetchAnswer(url: string, request: FeedRequest, signal: AbortSignal): Promise<Omit<FeedAnswer, 'fetchedAt'>>;
  policies?: readonly ProxiedFeedPolicy[];
  now?: () => number;
  /** Bounds for the answers kept on disk (in memory without a database). */
  maxEntries?: number;
  maxTotalBytes?: number;
  /** With a database, memory holds only the last answers up to this size; the rest is read from there. */
  maxHeldBytes?: number;
}

type Entry = FeedAnswer & { url: string; host: string; bytes: number };
const STATE_TABLES = `
  CREATE TABLE IF NOT EXISTS world_view_proxied_feed_answers (url TEXT PRIMARY KEY, host TEXT NOT NULL, status INTEGER NOT NULL,
    content_type TEXT NOT NULL, body TEXT NOT NULL, fetched_at INTEGER NOT NULL, bytes INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS world_view_proxied_feed_reads (url TEXT PRIMARY KEY, host TEXT NOT NULL, reserved_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS world_view_proxied_feed_calls (host TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_world_view_proxied_feed_calls ON world_view_proxied_feed_calls(host, at);`;

export class ProxiedFeedCache {
  private readonly policies: readonly ProxiedFeedPolicy[];
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly maxHeldBytes: number;
  /** Insertion order is recency: a hit moves the entry to the end. */
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, Promise<FeedRead>>();
  /** Without a database the reservations live here (tests, or a host without the world-view store). */
  private readonly reads = new Map<string, number>();
  private readonly calls = new Map<string, number[]>();
  private readonly listeners = new Set<(url: string, answer: FeedAnswer) => void>();
  private totalBytes = 0;

  constructor(private readonly options: ProxiedFeedCacheOptions) {
    this.policies = options.policies || PROXIED_FEED_POLICIES;
    this.now = options.now || Date.now;
    this.maxEntries = options.maxEntries ?? 64;
    this.maxTotalBytes = options.maxTotalBytes ?? 48_000_000;
    this.maxHeldBytes = options.db ? options.maxHeldBytes ?? 6_000_000 : this.maxTotalBytes;
    options.db?.exec(STATE_TABLES);
  }

  policyFor(url: string) {
    let host = '';
    try { const parsed = new URL(url); if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null; host = parsed.hostname; } catch { return null; }
    return this.policies.find(policy => policy.host === host) || null;
  }

  /** Told about each fresh answer the provider sent with status 200, after it is cached. */
  onFreshAnswer(listener: (url: string, answer: FeedAnswer) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }

  /** The last answer for an address, without calling the provider. Never older than the policy allows. */
  peek(url: string): FeedAnswer | null {
    const policy = this.policyFor(url), entry = policy ? this.entry(url) : null;
    return policy && entry && this.now() - entry.fetchedAt <= policy.maxStaleMs ? { status: entry.status, contentType: entry.contentType, body: entry.body, fetchedAt: entry.fetchedAt } : null;
  }

  async read(url: string, request: FeedRequest, signal?: AbortSignal): Promise<FeedRead> {
    const policy = this.policyFor(url);
    if (!policy) throw Error('No feed policy for this address.');
    signal?.throwIfAborted();
    const now = this.now(), entry = this.entry(url);
    if (entry && now - entry.fetchedAt < policy.minIntervalMs) return { state: 'cached', answer: entry, nextReadAt: entry.fetchedAt + policy.minIntervalMs };
    let shared = this.inFlight.get(url);
    if (!shared) {
      const reservation = this.reserve(policy, url, now);
      if ('retryAt' in reservation) return this.stale(policy, entry, now, reservation.retryAt, reservation.notice);
      shared = this.load(policy, url, request, entry, reservation.nextReadAt).finally(() => this.inFlight.delete(url));
      this.inFlight.set(url, shared);
    }
    // A client that leaves stops waiting; the reserved read still finishes and is cached for the others.
    if (!signal) return shared;
    return Promise.race([shared, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))]);
  }

  /** The copies in memory go; the database keeps the answers. Without one they are the only copies, and stay. */
  release() { if (this.options.db) { this.entries.clear(); this.totalBytes = 0; } }

  stats() {
    return { entries: this.entries.size, bytes: this.totalBytes, inFlight: this.inFlight.size,
      callsLast24h: Object.fromEntries(this.policies.map(policy => [policy.host, this.callsSince(policy.host, this.now() - DAY).length])) };
  }

  private stale(policy: ProxiedFeedPolicy, entry: Entry | null, now: number, retryAt: number, notice: string): FeedRead {
    if (entry && now - entry.fetchedAt <= policy.maxStaleMs) return { state: 'stale', answer: entry, nextReadAt: retryAt, notice };
    return { state: 'refused', retryAt, notice };
  }

  private async load(policy: ProxiedFeedPolicy, url: string, request: FeedRequest, previous: Entry | null, nextReadAt: number): Promise<FeedRead> {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(new DOMException('Feed read timed out.', 'TimeoutError')), request.timeoutMs);
    let answer: FeedAnswer;
    try { answer = { ...(await this.options.fetchAnswer(url, request, controller.signal)), fetchedAt: this.now() }; }
    catch (error) {
      const notice = `${policy.label} did not answer (${error instanceof Error ? error.name : 'error'}).`;
      if (previous && this.now() - previous.fetchedAt <= policy.maxStaleMs) return { state: 'stale', answer: previous, nextReadAt, notice };
      throw error;
    } finally { clearTimeout(timer); }
    let usable = answer.status === 200;
    if (usable && request.json) { try { JSON.parse(answer.body); } catch { usable = false; answer = { ...answer, status: 502, body: JSON.stringify({ error: `${policy.label} returned a response that is not JSON.` }), contentType: 'application/json; charset=utf-8' }; } }
    if (!usable) {
      if (answer.status === 429 && answer.retryAfterSeconds && Number.isFinite(answer.retryAfterSeconds) && answer.retryAfterSeconds > 0) {
        nextReadAt = Math.max(nextReadAt, this.now() + Math.min(DAY, answer.retryAfterSeconds * 1000));
        // A provider embargo covers every address for that host and survives a restart.
        const key = 'retry:' + policy.host;
        if (this.options.db) this.options.db.prepare('INSERT INTO world_view_proxied_feed_reads(url,host,reserved_at) VALUES(?,?,?) ON CONFLICT(url) DO UPDATE SET reserved_at = MAX(reserved_at,excluded.reserved_at)').run(key, policy.host, nextReadAt);
        else this.reads.set(key, Math.max(nextReadAt, this.reads.get(key) ?? 0));
      }
      if (previous && this.now() - previous.fetchedAt <= policy.maxStaleMs) return { state: 'stale', answer: previous, nextReadAt, notice: `${policy.label} answered ${answer.status}.` };
      return { state: 'upstream_error', answer };
    }
    if (request.json) answer = { ...answer, contentType: 'application/json; charset=utf-8' };
    this.store({ ...answer, url, host: policy.host, bytes: Buffer.byteLength(answer.body) });
    for (const listener of this.listeners) { try { listener(url, answer); } catch (error) { console.warn('Feed answer listener failed:', error instanceof Error ? error.message : error); } }
    return { state: 'fresh', answer, nextReadAt };
  }

  /** Reserves one upstream read: per-address spacing and the host's rolling budget, both checked and recorded at once. */
  private reserve(policy: ProxiedFeedPolicy, url: string, now: number): { ok: true; nextReadAt: number } | { ok: false; retryAt: number; notice: string } {
    const run = () => {
      const retryAt = this.lastReservation('retry:' + policy.host);
      if (retryAt && retryAt > now) return { ok: false as const, retryAt, notice: policy.label + ' requested a pause.' };
      const last = this.lastReservation(url);
      if (last !== null && now - last < policy.minIntervalMs && now >= last) {
        return { ok: false as const, retryAt: last + policy.minIntervalMs, notice: `${policy.label} is read at most once every ${Math.round(policy.minIntervalMs / 1000)} s.` };
      }
      if (policy.maxPer24h) {
        const recent = this.callsSince(policy.host, now - DAY);
        if (recent.length >= policy.maxPer24h) {
          return { ok: false as const, retryAt: recent[recent.length - policy.maxPer24h] + DAY, notice: `${policy.label} reached ${policy.maxPer24h} reads in 24 hours (${policy.basis})` };
        }
      }
      this.recordReservation(policy.host, url, now);
      return { ok: true as const, nextReadAt: now + policy.minIntervalMs };
    };
    return this.options.db ? this.options.db.transaction(run).immediate() : run();
  }

  private lastReservation(url: string) {
    if (!this.options.db) return this.reads.get(url) ?? null;
    const row = this.options.db.prepare('SELECT reserved_at FROM world_view_proxied_feed_reads WHERE url = ?').get(url) as { reserved_at: number } | undefined;
    return row ? row.reserved_at : null;
  }

  private callsSince(host: string, since: number) {
    if (!this.options.db) return (this.calls.get(host) || []).filter(at => at > since);
    return (this.options.db.prepare('SELECT at FROM world_view_proxied_feed_calls WHERE host = ? AND at > ? ORDER BY at').all(host, since) as { at: number }[]).map(row => row.at);
  }

  private recordReservation(host: string, url: string, at: number) {
    if (!this.options.db) {
      this.reads.set(url, at);
      this.calls.set(host, [...(this.calls.get(host) || []).filter(value => value > at - DAY), at]);
      return;
    }
    const db = this.options.db;
    db.prepare('INSERT INTO world_view_proxied_feed_reads(url, host, reserved_at) VALUES(?,?,?) ON CONFLICT(url) DO UPDATE SET reserved_at = excluded.reserved_at').run(url, host, at);
    db.prepare('INSERT INTO world_view_proxied_feed_calls(host, at) VALUES(?,?)').run(host, at);
    db.prepare('DELETE FROM world_view_proxied_feed_calls WHERE at <= ?').run(at - DAY);
    // Addresses not read for a day hold no reservation worth keeping.
    db.prepare('DELETE FROM world_view_proxied_feed_reads WHERE reserved_at <= ?').run(at - DAY);
  }

  private entry(url: string): Entry | null {
    const held = this.entries.get(url);
    if (held) { this.entries.delete(url); this.entries.set(url, held); return held; }
    const row = this.options.db?.prepare('SELECT * FROM world_view_proxied_feed_answers WHERE url = ?').get(url) as any;
    if (!row) return null;
    const restored: Entry = { url, host: String(row.host), status: Number(row.status), contentType: String(row.content_type), body: String(row.body), fetchedAt: Number(row.fetched_at), bytes: Number(row.bytes) };
    if (restored.fetchedAt > this.now() + MINUTE) return null;
    this.remember(restored);
    return restored;
  }

  private store(entry: Entry) {
    if (entry.bytes > this.maxTotalBytes / 4) return; // A single answer may not crowd out the rest.
    this.remember(entry);
    const db = this.options.db;
    if (!db) return;
    db.prepare(`INSERT INTO world_view_proxied_feed_answers(url, host, status, content_type, body, fetched_at, bytes) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(url) DO UPDATE SET host=excluded.host, status=excluded.status, content_type=excluded.content_type, body=excluded.body, fetched_at=excluded.fetched_at, bytes=excluded.bytes`)
      .run(entry.url, entry.host, entry.status, entry.contentType, entry.body, entry.fetchedAt, entry.bytes);
    // The same bounds on disk: newest first, by count and by bytes.
    const rows = db.prepare('SELECT url, bytes FROM world_view_proxied_feed_answers ORDER BY fetched_at DESC').all() as { url: string; bytes: number }[];
    let kept = 0, bytes = 0;
    const drop = db.prepare('DELETE FROM world_view_proxied_feed_answers WHERE url = ?');
    for (const row of rows) { kept += 1; bytes += row.bytes; if (kept > this.maxEntries || bytes > this.maxTotalBytes) drop.run(row.url); }
  }

  private remember(entry: Entry) {
    const old = this.entries.get(entry.url);
    if (old) { this.totalBytes -= old.bytes; this.entries.delete(entry.url); }
    this.entries.set(entry.url, entry);
    this.totalBytes += entry.bytes;
    for (const [url, held] of this.entries) {
      if (this.entries.size <= this.maxEntries && this.totalBytes <= this.maxHeldBytes) break;
      if (url === entry.url && !this.options.db) continue;
      this.entries.delete(url);
      this.totalBytes -= held.bytes;
    }
  }
}

type FixedProxy = (res: express.Response, url: string, label: string, options?: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string>; json?: boolean }) => Promise<unknown>;
const ASCII = (text: string) => text.replace(/[^\x20-\x7e]/g, ' ').slice(0, 300);

/** The World Map fixed proxy with the feed cache in front of it. Addresses without a policy go straight to the
 * original proxy, unchanged. */
export function withProxiedFeedCache(original: FixedProxy, cache: ProxiedFeedCache | null | undefined): FixedProxy {
  if (!cache) return original;
  return async (res, url, label, options = {}) => {
    if (!cache.policyFor(url)) return original(res, url, label, options);
    const lifetime = createHttpRequestLifetime(res.req, res);
    try {
      const read = await cache.read(url, { headers: options.headers, timeoutMs: options.timeoutMs ?? 8000, maxBytes: options.maxBytes ?? 8_000_000, json: options.json }, lifetime.signal);
      if (lifetime.signal.aborted || res.destroyed) return;
      if (read.state === 'refused') {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil((read.retryAt - Date.now()) / 1000))));
        return res.status(429).json({ error: read.notice, retryAt: new Date(read.retryAt).toISOString() });
      }
      const { answer } = read;
      res.setHeader('Content-Type', answer.contentType);
      if (read.state === 'upstream_error' && answer.status === 429 && answer.retryAfterSeconds && Number.isFinite(answer.retryAfterSeconds) && answer.retryAfterSeconds > 0)
        res.setHeader('Retry-After', String(Math.ceil(answer.retryAfterSeconds)));
      if (read.state === 'upstream_error') return res.status(answer.status).send(answer.body.slice(0, 200_000) || `${label} returned ${answer.status}`);
      res.setHeader('X-Feed-Cache', read.state);
      res.setHeader('X-Feed-Fetched-At', new Date(answer.fetchedAt).toISOString());
      res.setHeader('X-Feed-Next-Read', new Date(read.nextReadAt).toISOString());
      res.setHeader('Age', String(Math.max(0, Math.floor((Date.now() - answer.fetchedAt) / 1000))));
      if (read.notice) res.setHeader('X-Feed-Notice', ASCII(read.notice));
      return res.status(200).send(answer.body);
    } catch (error: any) {
      if (lifetime.signal.aborted || res.destroyed) return;
      const timedOut = error?.name === 'AbortError' || error?.name === 'TimeoutError';
      console.warn(`${label} proxy failed:`, error?.message || error);
      if (res.headersSent) return res.end();
      return res.status(timedOut ? 504 : 502).json({ error: timedOut ? `${label} timed out` : `${label} unavailable` });
    } finally { lifetime.dispose(); }
  };
}

/** The cache lives on the Express app, so each app (and each test) has its own. */
const APP_KEY = 'godsEyeProxiedFeedCache';
export function installProxiedFeedCache(app: express.Express, cache: ProxiedFeedCache) { app.locals[APP_KEY] = cache; return cache; }
export function installedProxiedFeedCache(app: express.Express): ProxiedFeedCache | null { return app.locals?.[APP_KEY] instanceof ProxiedFeedCache ? app.locals[APP_KEY] : null; }
