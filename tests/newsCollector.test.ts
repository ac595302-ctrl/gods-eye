import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { createNewsCollector } from '../src/features/global-feed/server/ingestion/newsCollector';

// The collector keeps saving registered sources without an open feed: one publisher host at a time, recent articles
// only, adaptive per-source intervals, back-off on failure, an off switch and delivery only when the operator's
// automatic-delivery preference is on.
let clock = Date.parse('2026-11-22T12:00:00Z');
const db = new Database(':memory:');
const sources = [
  { id: 'busy', name: 'Busy', url: 'https://busy.example/rss', topics: ['WORLD'] },
  { id: 'busy-2', name: 'Busy two', url: 'https://busy.example/other', topics: ['TECH'] },
  { id: 'quiet', name: 'Quiet', url: 'https://quiet.example/rss', topics: ['SPORTS'] },
  { id: 'broken', name: 'Broken', url: 'https://broken.example/rss', topics: ['WORLD'] },
] as never[];
const seen = new Set<string>(); const admitted: Array<{ topic: string; deliver: boolean; titles: string[] }> = []; const fetched: string[] = [];
const article = (id: string, hoursAgo: number) => ({ id, title: id, link: `https://x.example/${id}`, pubDate: new Date(clock - hoursAgo * 3_600_000).toISOString() });
let storagePaused = true;
const collector = createNewsCollector({
  storagePaused: () => storagePaused,
  db, sources: () => sources, now: () => clock, setTimer: () => ({}), clearTimer: () => undefined,
  fetch: async (source: any) => {
    fetched.push(source.id);
    if (source.id === 'broken') throw Error('timeout');
    if (source.id === 'quiet') return [article('old-quiet', 1)] as never;
    return [article(`${source.id}-${clock}`, 1), article(`${source.id}-archive`, 24 * 30)] as never;
  },
  admit: (articles: any[], topic, deliver) => { admitted.push({ topic, deliver, titles: articles.map((a) => a.title) }); let created = 0; for (const a of articles) if (!seen.has(a.title)) { seen.add(a.title); created++; } return created; },
});
await collector.runOnce();
assert.equal(collector.status().pace,'paused');
assert.deepEqual(fetched,[], 'over the database limit, no background feed is fetched');
storagePaused = false;
await collector.runOnce();
assert.deepEqual(fetched.sort(), ['broken', 'busy', 'quiet'], 'one source per publisher host per tick');
assert.ok(admitted.every((call) => !call.titles.some((t) => t.endsWith('-archive'))), 'articles older than three days are not imported');
assert.equal(admitted.find((call) => call.titles[0].startsWith('busy'))?.topic, 'WORLD');
assert.ok(admitted.every((call) => call.deliver === false), 'no Memory delivery unless the operator turned automatic delivery on');
let status = collector.status();
assert.equal(status.sources, 4); assert.equal(status.failing, 1); assert.equal(status.savedToday, 2); assert.match(status.lastError || '', /Broken: timeout/);

// The second busy source (same host) runs on the next tick.
fetched.length = 0; await collector.runOnce(); assert.deepEqual(fetched, ['busy-2']);

// Adaptive intervals: new articles shorten the wait, a quiet source lengthens it, failures back off.
const state = (id: string) => db.prepare('SELECT interval_ms, next_due, failures FROM news_collector_sources WHERE source_id=?').get(id) as any;
assert.equal(state('busy').interval_ms, 18 * 60_000, 'new articles: 30 min -> 18 min');
clock += 31 * 60_000; fetched.length = 0; await collector.runOnce();
assert.ok(fetched.includes('busy') && fetched.includes('quiet'));
assert.equal(state('quiet').interval_ms, 27 * 60_000, 'first article new (30 -> 18 min), then nothing new (18 -> 27 min)');
assert.ok(!fetched.includes('broken'), 'a failing source waits for its back-off'); assert.equal(state('broken').failures, 1);

// Off switch and delivery preference.
collector.settings({ enabled: false }); fetched.length = 0; clock += 7 * 3_600_000; await collector.runOnce(); assert.deepEqual(fetched, [], 'off: nothing is fetched');
collector.settings({ enabled: true, deliver: true }); await collector.runOnce();
assert.ok(admitted.at(-1)!.deliver, 'delivery follows the mirrored preference');
status = collector.status(); assert.equal(status.enabled, true); assert.equal(status.deliver, true);
collector.stop();
console.log('News collector tests passed.');

// Collection goes with the room on the disk (30 Nov 2026): its usual pace, a third of it, or a stated stop that ends by itself.
{
  const { collectorPace, COLLECTOR_ROOM } = await import('../src/features/global-feed/server/ingestion/newsCollector');
  assert.equal(collectorPace(undefined, 'full'), 'full', 'an unknown disk changes nothing');
  assert.equal(collectorPace(COLLECTOR_ROOM.full, 'full'), 'full');
  assert.equal(collectorPace(COLLECTOR_ROOM.full - 1, 'full'), 'slow');
  assert.equal(collectorPace(COLLECTOR_ROOM.stop - 1, 'slow'), 'paused');
  assert.equal(collectorPace(COLLECTOR_ROOM.stop + 1, 'paused'), 'paused', 'it does not start again at the edge it stopped at');
  assert.equal(collectorPace(COLLECTOR_ROOM.resume, 'paused'), 'slow');
  assert.equal(collectorPace(COLLECTOR_ROOM.stop + 1, 'slow'), 'slow');
  const { createNewsCollector } = await import('../src/features/global-feed/server/ingestion/newsCollector');
  const { default: Database } = await import('better-sqlite3');
  const source = (id: string) => ({ id, name: id, url: `https://${id}.example/rss`, topics: ['WORLD'] }) as never;
  const run = async (free: number) => {
    let fetched = 0, waiting = -1;
    const collector = createNewsCollector({ db: new Database(':memory:'), sources: () => ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(source), fetch: async () => { fetched++; return []; }, admit: () => 0, upkeep: async (_signal, _deliver, count) => { waiting = count; }, freeBytes: () => free });
    await collector.runOnce();
    return { fetched, waiting, status: collector.status() };
  };
  const full = await run(50e9), slow = await run(8e9), stopped = await run(2e9);
  assert.deepEqual([full.fetched, full.waiting, full.status.pace], [6, 12, 'full']);
  assert.deepEqual([slow.fetched, slow.waiting, slow.status.pace], [2, 4, 'slow']);
  assert.deepEqual([stopped.fetched, stopped.waiting, stopped.status.pace, stopped.status.freeBytes], [0, -1, 'paused', 2e9]);
  console.log('News collector room tests passed.');
}

// A source that offers nothing (`asleep` in the registry) is looked at once in thirty days, also after a failure, and is
// named with its reason; an article from it ends the sleep.
{
  let at = Date.parse('2026-12-01T12:00:00Z'), offers = false; const asked: string[] = [];
  const one = createNewsCollector({
    db: new Database(':memory:'), now: () => at, setTimer: () => ({}), clearTimer: () => undefined,
    sources: () => [{ id: 'awake', name: 'Awake', url: 'https://awake.example/rss', topics: ['WORLD'] }, { id: 'silent', name: 'Silent', url: 'https://silent.example/rss', topics: ['WORLD'], asleep: 'HTTP 403' }] as never,
    fetch: async (source: any) => { asked.push(source.id); if (source.id === 'silent' && !offers) throw Error('HTTP 403'); return [{ id: `${source.id}-${at}`, title: 'Invented', link: `https://${source.id}.example/${at}`, pubDate: new Date(at - 3_600_000).toISOString() }] as never; },
    admit: (articles: unknown[]) => articles.length,
  } as never);
  const looks = () => asked.filter((id) => id === 'silent').length;
  await one.runOnce(); assert.equal(looks(), 1);
  assert.deepEqual(one.status().notAnswering, [{ name: 'Silent', reason: 'HTTP 403' }], 'named at the first failure, with the reason of the check');
  at += 29 * 86_400_000; await one.runOnce(); assert.equal(looks(), 1, 'not asked again for thirty days'); assert.ok(asked.filter((id) => id === 'awake').length > 1);
  at += 2 * 86_400_000; offers = true; await one.runOnce(); assert.equal(looks(), 2);
  assert.equal(one.status().notAnswering, undefined, 'an answer takes it off the line');
  at += 6 * 3_600_000; await one.runOnce(); assert.equal(looks(), 3, 'a source that offers news again is read like the others');
  console.log('News collector sleep tests passed.');
}
