import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { SPORTS_LEAGUES, resolveSportsLeague, getSportsMatchDetails, releaseSportsCache, readSportsScoreboard } from '../src/features/global-feed/server/sports/service';
import { sportsFlights, withSportsRead } from '../src/features/global-feed/server/sports/resources';
import { readSportsEvidence } from '../src/features/global-feed/server/sports/researchEvidence';
import { selectedSportsContext, sportsReadRequest } from '../src/features/global-feed/contracts/researchSports';
import { BoundedJsonTtlCache } from '../src/platform/cache/server/boundedJsonTtlCache';

const cache = new BoundedJsonTtlCache<unknown>({ maxEntries: 2, maxBytes: 2048 });
const { read, clear } = sportsFlights(cache);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const gate = deferred<string>();
let started = 0;
const use = (signal: AbortSignal) => withSportsRead(signal, () => read('a', 60000, () => { started++; return gate.promise; }));
const first = new AbortController(), second = new AbortController();
const ab = use(first.signal), sb = use(second.signal);
first.abort();
await assert.rejects(ab, { name: 'AbortError' });
gate.resolve('game');
assert.equal(await sb, 'game');
assert.equal(await use(second.signal), 'game');
assert.equal(started, 1);
const retired = deferred<string>();
const old = read('b', 60000, () => retired.promise);
await tick();
clear();
assert.equal(await read('b', 60000, async () => 'new'), 'new');
retired.resolve('retired');
await assert.rejects(old, { name: 'AbortError' });
assert.equal(await read('b', 60000, async () => 'another'), 'new');
clear();

const original = globalThis.fetch;
const league = SPORTS_LEAGUES.NFL;
const fixture = (id: string, state = 'post') => ({
  id, name: 'Away at Home', date: '2026-02-26T12:30:00Z',
  competitions: [{ id, status: { type: { state } },
    competitors: [{ homeAway: 'away', score: 0, team: { id: 1, name: 'Away' } },
      { homeAway: 'home', score: { displayValue: '2' }, team: { id: 2, name: 'Home' } }] }],
});
try {
  let abandoned = false;
  globalThis.fetch = async (_, options) => new Promise<Response>((_, reject) => {
    options!.signal!.addEventListener('abort', () => { abandoned = true; reject(options!.signal!.reason); });
  });
  const controller = new AbortController();
  const pending = withSportsRead(controller.signal, () => readSportsScoreboard(league));
  await tick();
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(abandoned, true);
  const reads: URL[] = [];
  globalThis.fetch = async url => {
    const target = new URL(String(url)); reads.push(target);
    if (target.pathname.endsWith('/summary')) return Response.json({ header: fixture('45') });
    return Response.json({ events: [fixture('44'), { id: '91', competitions: [{}] }, fixture('')] });
  };
  await assert.rejects(readSportsScoreboard(league, '2026-02-30'), { status: 400 });
  const date = '2026-02-26';
  const current = await readSportsScoreboard(league, date);
  assert.equal(current.matches.length, 1);
  assert.equal(current.matches[0].home.score, '2');
  assert.equal(current.matches[0].away.score, '0');
  assert.equal(current.checks[0].state, 'partial');
  assert.equal(current.checks[0].omitted, 2);
  assert.equal(reads[0].search, '?dates=20260226');
  assert.equal(resolveSportsLeague('CUSTOM', 'football/nfl')?.id, 'NFL');
  const desk = selectedSportsContext('NFL',null,null,date);
  assert.equal(desk.date, date);
  const request = sportsReadRequest.parse({kind:'scoreboard',league:'NFL',date:desk.date});
  await new Promise(resolve => setTimeout(resolve, 10));
  const evidence = await readSportsEvidence(request, new AbortController().signal);
  assert.equal(evidence.capturedAt, Date.parse(current.checks[0].checkedAt!));
  assert.equal(evidence.data.truncated,true,'malformed provider rows remain disclosed even below twelve displayed games');
  assert.equal(evidence.data.scope,date);
  assert.match(evidence.note,/Partial snapshot/);
  assert.ok(evidence.url.endsWith('/scoreboard?dates=20260226'));
  assert.equal(reads.length, 1);
  await readSportsScoreboard(league);
  assert.equal(reads.length, 2);
  await assert.rejects(getSportsMatchDetails(league, '44'), { status: 409 });
  assert.equal(reads.length, 3);
  const match = await getSportsMatchDetails(league, '45');
  assert.equal(match?.match.id, '45');
  assert.equal(match?.observation?.resource, 'summary');
  assert.equal(reads.length, 4);
  releaseSportsCache();
  let active = 0, peak = 0;
  globalThis.fetch = async url => {
    peak = Math.max(peak, ++active);
    await tick();
    active--;
    if (String(url).includes('nba')) return Response.json({});
    return Response.json({ events: Array.from({ length: 25 }, (_, i) => fixture(String(i+1), i === 23 ? 'in' : 'post')) });
  };
  const home = await readSportsScoreboard(resolveSportsLeague('HOME')!);
  assert.equal(peak, 4);
  assert.equal(home.checks.length, 6);
  assert.equal(home.checks.find(row => row.league === 'NBA')?.state, 'unavailable');
  assert.equal(home.matches.length, 18);
  assert.equal(new Set(home.matches.map(row => row.league)).size, 5);
  assert.ok(home.matches.slice(0, 5).every(row => row.status === 'LIVE'));
  let throttled = 0;
  globalThis.fetch = async () => {
    throttled++;
    return new Response('', { status: 429, headers: { 'Retry-After': '30' } });
  };
  await assert.rejects(readSportsScoreboard(league, '2026-04-01'), { status: 429 });
  await assert.rejects(readSportsScoreboard(league, '2026-04-02'), { status: 429 });
  assert.equal(throttled, 1, 'do not send a second request inside the provider cool-down');
} finally { releaseSportsCache(); globalThis.fetch = original; }
console.log('Sports resource identity, cancellation, cache timing, board coverage and backoff passed.');
