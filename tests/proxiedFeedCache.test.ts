import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import Database from 'better-sqlite3';
import express from 'express';
import { PROXIED_FEED_POLICIES, ProxiedFeedCache, installProxiedFeedCache, type FeedRequest } from '../src/features/world-map/server/proxiedFeedCache';
import { registerWorldMapProxyRoutes } from '../src/features/world-map/server/proxyRoutes';
import { WORLD_BANK_COUNTRIES_URL, worldBankIndicatorUrl } from '../src/features/world-map/runtime/countryIndicators';

/** The proxied-feed cache: one upstream read per address per interval for any number of clients, a rolling 24-hour
 * budget per host that survives restarts, stale answers with their age, and refusal past the stale limit. Fake
 * clock and fake upstream; no network. */
const MIL = 'https://api.adsb.lol/v2/mil', POINT = 'https://api.adsb.lol/v2/point/1/2/3';
const request: FeedRequest = { timeoutMs: 1000, maxBytes: 1_000_000, json: true };
let clock = Date.parse('2026-11-27T00:00:00Z');
const now = () => clock;
const upstream: string[] = [];
let answer = (url: string) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ now: clock, url, ac: [] }) });
const fetchAnswer = async (url: string) => { upstream.push(url); await new Promise(resolve => setTimeout(resolve, 5)); return answer(url); };
const adsb = PROXIED_FEED_POLICIES.find(policy => policy.host === 'api.adsb.lol')!;

const db = new Database(':memory:');
let cache = new ProxiedFeedCache({ db, fetchAnswer, now });

// Policies: ADSB.lol keyless use stays under its 500-a-day limit even when read without pause.
assert.equal(adsb.maxPer24h, 450);
assert.ok(86_400_000 / adsb.minIntervalMs <= 450, 'evenly spaced reads of one address stay within the budget');
assert.equal(cache.policyFor('https://api.adsb.lol/v2/mil')?.label, 'ADSB.lol');
assert.equal(cache.policyFor('http://api.adsb.lol/v2/mil'), null, 'only https addresses are cached');
assert.equal(cache.policyFor('https://user:pw@api.adsb.lol/v2/mil'), null, 'addresses with credentials are never cached');
const sky = 'https://opensky-network.org/api/states/all';
assert.equal(cache.policyFor(sky)?.maxPer24h, 96);
{
  const disk = new Database(':memory:');
  let reads = 0, at = clock;
  const open = () => new ProxiedFeedCache({ db: disk, now: () => at, fetchAnswer: async () => {
    reads++;
    return { status: 429, body: '', contentType: 'text/plain', retryAfterSeconds: 3600 };
  } });
  const first = open();
  await Promise.all([first.read(sky, request), first.read(sky, request)]);
  at += 16 * 60_000;
  assert.equal((await open().read(sky + '?lamin=1', request)).state, 'refused');
  assert.equal(reads, 1);
  at += 45 * 60_000;
  assert.equal((await open().read(sky, request)).state, 'upstream_error');
  assert.equal(reads, 2);
  disk.close();
}

// Twenty clients at once: one upstream read, the same answer for all.
const many = await Promise.all(Array.from({ length: 20 }, () => cache.read(MIL, request)));
assert.equal(upstream.length, 1);
assert.ok(many.every(read => read.state === 'fresh'));
assert.equal(new Set(many.map(read => read.state === 'fresh' ? read.answer.body : '')).size, 1, 'every client gets the same answer');
// Within the interval: served from the cache, no upstream read, original timestamp kept.
clock += 30_000;
const cached = await cache.read(MIL, request);
assert.equal(cached.state, 'cached'); assert.equal(upstream.length, 1);
assert.equal(cached.state === 'cached' && JSON.parse(cached.answer.body).now, Date.parse('2026-11-27T00:00:00Z'), 'the provider timestamp is unchanged, so ages stay true');
// After the interval: one new read.
clock += adsb.minIntervalMs;
assert.equal((await cache.read(MIL, request)).state, 'fresh'); assert.equal(upstream.length, 2);

// Budget: two addresses on one host share 450 reads in any 24 hours.
upstream.length = 0;
let refusedAt = -1, staleCount = 0;
for (let step = 0; step < 500; step += 1) {
  clock += adsb.minIntervalMs / 2 + 1;
  const read = await cache.read(step % 2 ? MIL : POINT, request);
  if (read.state === 'stale') staleCount += 1;
  if (read.state === 'refused' && refusedAt < 0) refusedAt = step;
}
assert.ok(cache.stats().callsLast24h['api.adsb.lol'] <= 450, 'never more than 450 upstream reads in 24 hours');
assert.ok(staleCount > 0, 'past the budget, the last answer is served as stale while it is recent enough');

// A new address with no earlier answer, while the budget is spent: refused with a retry time, not called.
const before = upstream.length;
const refused = await cache.read('https://api.adsb.lol/v2/callsign/TEST1', request);
assert.equal(refused.state, 'refused'); assert.equal(upstream.length, before);
assert.ok(refused.state === 'refused' && refused.retryAt > clock && /450 reads in 24 hours/.test(refused.notice));

// A restart keeps the budget and the last answers (they are in the world-view database).
assert.equal((await cache.read(WORLD_BANK_COUNTRIES_URL, request)).state, 'fresh');
const beforeRestart = upstream.length;
cache = new ProxiedFeedCache({ db, fetchAnswer, now });
assert.ok(cache.stats().callsLast24h['api.adsb.lol'] >= 440, 'the rolling budget survives a restart');
const afterRestart = await cache.read(MIL, request);
assert.equal(afterRestart.state, 'refused', 'the spent budget still holds after a restart, and an 80-minute-old position is past its 30-minute limit');
const restored = await cache.read(WORLD_BANK_COUNTRIES_URL, request);
assert.equal(restored.state, 'cached', 'a recent answer is served from disk after a restart');
assert.equal(upstream.length, beforeRestart, 'no upstream read after the restart');

// After a day the budget is free again.
clock += 86_400_000 + 1;
assert.equal((await cache.read(MIL, request)).state, 'fresh');

// Errors: a provider error with an earlier answer serves that answer as stale; without one it is passed through.
answer = () => ({ status: 503, contentType: 'text/plain', body: 'busy' });
clock += adsb.minIntervalMs;
const busy = await cache.read(MIL, request);
assert.equal(busy.state, 'stale'); assert.ok(busy.state === 'stale' && /answered 503/.test(busy.notice || ''));
const fresh = new ProxiedFeedCache({ fetchAnswer, now, policies: PROXIED_FEED_POLICIES });
const passed = await fresh.read(MIL, request);
assert.equal(passed.state, 'upstream_error'); assert.equal(passed.state === 'upstream_error' && passed.answer.status, 503);
// An answer that is not JSON is not cached.
answer = () => ({ status: 200, contentType: 'application/json', body: '<html>' });
const html = await new ProxiedFeedCache({ fetchAnswer, now }).read('https://api.worldbank.org/v2/country?format=json&per_page=400', request);
assert.equal(html.state, 'upstream_error'); assert.equal(html.state === 'upstream_error' && html.answer.status, 502);
// Past the stale limit nothing old is served.
answer = (url: string) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ url }) });
const shortLived = new ProxiedFeedCache({ fetchAnswer, now });
await shortLived.read(POINT, request);
answer = () => ({ status: 503, contentType: 'text/plain', body: 'busy' });
clock += adsb.maxStaleMs + adsb.minIntervalMs;
assert.equal((await shortLived.read(POINT, request)).state, 'upstream_error');

// Bounds: the oldest answers leave first, in memory and on disk.
answer = (url: string) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ url }) });
const boundedDb = new Database(':memory:');
const bounded = new ProxiedFeedCache({ db: boundedDb, fetchAnswer, now, maxEntries: 3 });
for (const code of ['A.B', 'C.D', 'E.F', 'G.H']) { clock += 1000; await bounded.read(worldBankIndicatorUrl('SP.' + code), request); }
assert.equal(bounded.stats().entries, 3);
assert.equal((boundedDb.prepare('SELECT COUNT(*) n FROM world_view_proxied_feed_answers').get() as any).n, 3);
assert.equal(bounded.peek(worldBankIndicatorUrl('SP.A.B')), null);
assert.ok(bounded.peek(worldBankIndicatorUrl('SP.G.H')));
// Listeners hear each fresh answer once it is cached (World Bank retention uses this).
const heard: string[] = [];
bounded.onFreshAnswer(url => heard.push(url));
clock += 1000; await bounded.read(WORLD_BANK_COUNTRIES_URL, request);
assert.deepEqual(heard, [WORLD_BANK_COUNTRIES_URL]);

// Over HTTP, through the World Map proxy routes: many windows, one upstream read; other feeds unchanged.
upstream.length = 0;
answer = (url: string) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ now: 1, url, ac: [{ hex: 'abc', lat: 1, lon: 2 }] }) });
const app = express();
installProxiedFeedCache(app, new ProxiedFeedCache({ fetchAnswer: async (url: string) => { upstream.push(url); await new Promise(resolve => setTimeout(resolve, 20)); return answer(url); } }));
const passthrough: string[] = [];
const pass: express.RequestHandler = (_req, _res, next) => next();
registerWorldMapProxyRoutes(app, { expensiveApiLimiter: pass, requireSensitiveRead: pass, getEnv: () => '', safeExternalFetch: (async () => { throw Error('no network in tests'); }) as any,
  readLimitedText: async () => '', parseCsvRecords: () => [], sanitizeProxyPath: (value: string) => value,
  proxyFixedUpstream: async (res: express.Response, url: string) => { passthrough.push(url); return res.json({ passthrough: url }); } });
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
try {
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const responses = await Promise.all(Array.from({ length: 12 }, () => fetch(base + '/api/adsb/mil')));
  assert.ok(responses.every(response => response.status === 200));
  assert.equal(upstream.filter(url => url === MIL).length, 1, 'twelve windows, one ADSB.lol read');
  assert.ok(responses.every(response => ['fresh', 'cached'].includes(String(response.headers.get('x-feed-cache')))));
  assert.ok(responses[0].headers.get('age') !== null && responses[0].headers.get('x-feed-next-read'));
  assert.deepEqual((await responses[0].json()).ac, [{ hex: 'abc', lat: 1, lon: 2 }], 'the provider answer is served unchanged');
  const tfl = await (await fetch(base + '/api/tfl/Line/Mode/tube')).json();
  assert.equal(tfl.passthrough, 'https://api.tfl.gov.uk/Line/Mode/tube', 'feeds without a policy use the fixed proxy unchanged');
  await fetch(base + '/api/world-bank/countries');
  assert.ok(upstream.includes(WORLD_BANK_COUNTRIES_URL));
} finally { server.close(); }

// The publisher addresses the dataset record names are the ones the fixed proxy reads.
const routes = fs.readFileSync('src/features/world-map/server/proxyRoutes.ts', 'utf8');
assert.ok(routes.includes(`"${WORLD_BANK_COUNTRIES_URL}"`));
assert.ok(routes.includes('`' + worldBankIndicatorUrl('${req.params.code}') + '`'));
console.log('Proxied feeds: one read per interval for many clients, a 24-hour budget that survives restart, stale answers with age, refusal and bounds passed. No network.');
