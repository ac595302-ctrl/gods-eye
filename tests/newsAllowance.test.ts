import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { createNewsAllowance, NEWS_VOLUMES } from '../src/features/global-feed/server/ingestion/newsAllowance';
import { createNewsCollector } from '../src/features/global-feed/server/ingestion/newsCollector';

// The background collector keeps and adds no more than the day's share; what the operator does is not counted against it.
const db = new Database(':memory:');
let now = new Date(2026, 10, 30, 0, 0).getTime(), background = true;
const allowance = createNewsAllowance(db, { now: () => now, background: () => background });
assert.equal(allowance.volume(), 'balanced');
assert.deepEqual([allowance.keepLeft(), allowance.joinLeft()], [300, 90], 'a start at midnight, not the whole day at once');
now = new Date(2026, 10, 30, 12, 0).getTime();
assert.deepEqual([allowance.keepLeft(), allowance.joinLeft()], [2800, 840]);
allowance.note(2700, 840); assert.deepEqual([allowance.keepLeft(), allowance.joinLeft()], [100, 0]);
now = new Date(2026, 10, 30, 23, 59).getTime(); assert.equal(allowance.keepLeft(), 2300, 'never past the limit');
background = false; assert.equal(allowance.joinLeft(), 0, 'nothing joins by itself on battery'); background = true;
assert.equal(allowance.status().joinedToday, 840);
now = new Date(2026, 11, 1, 6, 0).getTime(); assert.equal(allowance.status().keptToday, 0, 'a new day starts again');
allowance.setVolume('everything'); assert.equal(allowance.keepLeft(), Number.POSITIVE_INFINITY); assert.equal(allowance.status().keepLimit, null);
allowance.setVolume('light'); assert.equal(allowance.perSource(), NEWS_VOLUMES.light.perSource);

const kept: string[] = [];
const article = (i: number) => ({ id: 'a' + i, title: 'Report ' + i, link: 'https://example.org/' + i, source: 'S', pubDate: new Date(now - i * 60_000).toISOString() });
const collector = createNewsCollector({ db, now: () => now, allowance, sources: () => [{ id: 's1', name: 'S1', url: 'https://one.example/rss', topics: ['WORLD'] }] as never,
  fetch: async () => Array.from({ length: 30 }, (_, i) => article(i)) as never, admit: (articles) => { kept.push(...articles.map((item) => item.id)); return articles.length; }, setTimer: () => ({}), clearTimer: () => {} });
await collector.runOnce();
assert.equal(kept.length, 30, 'Collect now takes the whole list');
assert.equal(collector.status().allowance?.keptToday, 30);
// A tick of its own takes the newest of each list.
const ticks: Array<() => void> = []; kept.length = 0; now += 7 * 3_600_000;
const timed = createNewsCollector({ db, now: () => now, allowance, sources: () => [{ id: 's2', name: 'S2', url: 'https://two.example/rss', topics: ['WORLD'] }] as never,
  fetch: async () => Array.from({ length: 30 }, (_, i) => article(i)).reverse() as never, admit: (articles) => { kept.push(...articles.map((item) => item.id)); return articles.length; }, setTimer: (fn) => { ticks.push(fn); return {}; }, clearTimer: () => {} });
timed.start(0); ticks.shift()!(); await new Promise((resolve) => setTimeout(resolve, 600));
assert.deepEqual(kept, ['a0', 'a1', 'a2', 'a3', 'a4', 'a5'], 'the newest six of a light day');
timed.stop(); db.close();
console.log('News allowance tests passed.');
