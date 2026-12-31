import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { createNewsCollector } from '../src/features/global-feed/server/ingestion/newsCollector';
import { gdeltArticles, gdeltQuery } from '../src/features/global-feed/server/ingestion/gdeltDiscovery';

// Recent searches with few results become watch topics: the collector widens them with the app's news search and
// GDELT, at most every 30 minutes, for a week after the last search. Searches with plenty of results are not watched.
let clock = Date.parse('2026-11-22T12:00:00Z');
const calls: string[] = []; const admitted: string[][] = [];
const collector = createNewsCollector({
  db: new Database(':memory:'), sources: () => [], now: () => clock, setTimer: () => ({}),
  fetch: async () => [],
  search: async (query) => { calls.push('search:' + query); return [{ id: 's1', title: query + ' news', link: 'https://a.example/1', pubDate: new Date(clock - 3_600_000).toISOString() }] as never; },
  discover: async (query) => { calls.push('gdelt:' + query); return [{ id: 'g1', title: query + ' report', link: 'https://b.example/1', pubDate: new Date(clock - 10 * 86_400_000).toISOString() }] as never; },
  admit: (articles) => { admitted.push(articles.map((a: any) => a.id)); return articles.length; },
});
collector.noteSearch('  New  Startup Funding ', 'TECH', 4);
collector.noteSearch('premier league', 'SPORTS', 120);
collector.noteSearch('ai', 'TECH', 0);
await collector.runOnce();
assert.deepEqual(calls, ['search:new startup funding', 'gdelt:new startup funding'], 'only the thin search is widened; very short queries are ignored');
assert.deepEqual(admitted, [['s1']], 'older-than-three-days discoveries are not imported');
assert.equal(collector.status().watching, 1);
calls.length = 0; clock += 10 * 60_000; await collector.runOnce(); assert.deepEqual(calls, [], 'not again within 30 minutes');
clock += 25 * 60_000; await collector.runOnce(); assert.equal(calls.length, 2, 'widened again after 30 minutes');
clock += 8 * 86_400_000; calls.length = 0; await collector.runOnce(); assert.deepEqual(calls, [], 'a week after the last search it is no longer watched');

// GDELT: short names as an exact phrase, longer searches as all words, English sources, titles and links only.
assert.equal(gdeltQuery('Premier League'), '"Premier League" sourcelang:english');
assert.equal(gdeltQuery('air traffic radar failure newark'), 'air traffic radar failure newark sourcelang:english');
const fake = (async () => new Response(JSON.stringify({ articles: [{ url: 'https://www.bbc.co.uk/news/x', title: 'Radar outage', seendate: '20261122T113000Z', domain: 'bbc.co.uk' }, { url: 'ftp://bad', title: 'x' }] }))) as typeof fetch;
const items = await gdeltArticles('radar outage', 'WORLD', new AbortController().signal, fake);
assert.equal(items.length, 1); assert.equal(items[0].pubDate, '2026-11-22T11:30:00Z'); assert.equal(items[0].source, 'bbc.co.uk'); assert.equal(items[0].sourceId, 'gdelt');
console.log('News collector watch-topic tests passed.');
