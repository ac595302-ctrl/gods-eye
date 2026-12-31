import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import Database from 'better-sqlite3';
import {
  defaultFeedTopicSet, feedCategoryForTopic, feedKeywordMatcher, feedTopicWidenMatcher, FEED_KEYWORD_LIMIT, FEED_TOPIC_LABEL_MAX, normalizeFeedTopicSet, resolveFeedTopic,
} from '../src/features/global-feed/shared/feedTopics';
import { createFeedTopicStore, FeedTopicConflict } from '../src/features/global-feed/server/topics/feedTopicStore';
import { registerFeedTopicRoutes } from '../src/features/global-feed/server/topics/feedTopicRoutes';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';

// Whole-word matching: short capitals only in capitals, accents and spacing ignored elsewhere.
const ai = feedKeywordMatcher(['AI', 'Real Madrid', 'Barça', 'war']);
assert.equal(ai('New AI chips ship'), true);
assert.equal(ai('The minister said nothing'), false, '"AI" is not found inside "said"');
assert.equal(ai('ai generated'), false, 'a short capital keyword needs capitals');
assert.equal(ai('Real  Madrid win again'), true, 'spacing inside a phrase is free');
assert.equal(ai('Barca sign a striker'), true, 'accents fold both ways');
assert.equal(ai('An award for the team'), false, '"war" is not found inside "award"');
assert.equal(feedKeywordMatcher(['Barca'])('Barça sign a striker'), true);
assert.equal(feedKeywordMatcher([])('anything'), false);

// Widening a pooled topic with other sources' retained articles (14 Dec 2026): one incidental summary word is not enough.
const sportsWords = defaultFeedTopicSet().topics.find((topic) => topic.id === 'SPORTS')!.keywords;
const widens = feedTopicWidenMatcher(sportsWords);
assert.equal(widens('G20 Live Updates: Divisions Over War in Ukraine Show as Putin Addresses Summit',
  'The two-day meeting is at a golf resort outside Miami, where leaders will sign a trade agreement.'), false, 'a golf resort is not Sports');
assert.equal(widens('Scheffler leads by two as golf season ends', 'A calm final round.'), true, 'a keyword in the title is enough');
assert.equal(widens('Hull move up to sixth', 'The Premier League side won 2-0, their best football in years.'), true, 'two different keywords are enough');
assert.equal(widens('Hull move up to sixth', 'Their football was the best in years.'), false, 'one summary keyword is not');

// Normalizing: no ALL, no duplicates, bounded labels and keywords, a niche without keywords uses its name.
const normalized = normalizeFeedTopicSet({ topics: [
  { id: 'all', label: 'Everything', base: 'WORLD', keywords: [], niches: [] },
  { id: 'world', label: 'A very long world topic name', base: 'WORLD', keywords: Array.from({ length: 30 }, (_, index) => `word${index}`), niches: [{ id: 'n-1', label: 'Europe', keywords: [] }] },
  { id: 'WORLD', label: 'Duplicate', base: 'WORLD', keywords: [], niches: [] },
  { id: 'T-ABC123', label: 'Breaking', base: 'nope', keywords: ['breaking', 'BREAKING', ' urgent '], niches: [] },
] });
assert.deepEqual(normalized.topics.map((topic) => topic.id), ['WORLD', 'T-ABC123']);
assert.equal([...normalized.topics[0].label].length, FEED_TOPIC_LABEL_MAX);
assert.equal(normalized.topics[0].keywords.length, FEED_KEYWORD_LIMIT);
assert.deepEqual(normalized.topics[0].niches[0], { id: 'N-1', label: 'Europe', keywords: ['Europe'] });
assert.equal(normalized.topics[1].base, 'NONE', 'an unknown source pool becomes keyword-only');
assert.deepEqual(normalized.topics[1].keywords, ['breaking', 'urgent'], 'keywords are trimmed and deduplicated without case');

// Resolving and the category other features read.
const defaults = defaultFeedTopicSet();
assert.deepEqual(defaults.topics.map((topic) => topic.id), ['WORLD', 'TECHNOLOGY', 'FINANCE', 'SPORTS', 'CYBERSECURITY']);
assert.ok(defaults.topics.every((topic) => topic.keywords.length === FEED_KEYWORD_LIMIT), 'each built-in topic starts with 20 keywords');
const barca = resolveFeedTopic(defaults, 'sports', 'n-barca');
assert.equal(barca?.topicId, 'SPORTS');
assert.equal(barca?.niche?.label, 'Barcelona');
assert.equal(resolveFeedTopic(defaults, 'US'), null, 'regions are not topics');
assert.equal(feedCategoryForTopic(defaults.topics[3]), 'SPORTS');
assert.equal(feedCategoryForTopic({ id: 'T-ABC123', base: 'FINANCE' }), 'FINANCE');
assert.equal(feedCategoryForTopic({ id: 'T-ABC123', base: 'NONE' }), 'ALL');

// Store: versioned saves, conflicts, bounded history, restore and reset.
const db = new Database(':memory:');
let clock = Date.parse('2026-12-04T12:00:00Z');
const store = createFeedTopicStore(db, () => new Date(clock += 1000));
assert.equal(store.read().revision, 0);
const first = store.save({ topics: [...defaults.topics, { id: 'T-BREAK1', label: 'Breaking', base: 'NONE', keywords: ['breaking'], niches: [] }] }, 0);
assert.equal(first.revision, 1);
assert.equal(first.topics.at(-1)?.label, 'Breaking');
assert.throws(() => store.save({ topics: defaults.topics }, 0), FeedTopicConflict, 'a save made on an older version is refused');
assert.throws(() => store.save({ topics: [] }, 1), /at least one topic/);
for (let index = 0; index < 40; index++) store.save({ topics: [{ ...defaults.topics[0], label: `World ${index}` }] }, store.read().revision);
assert.equal(store.versions().length, 30, 'history keeps the last 30 versions');
assert.equal(store.versions()[0].revision, store.read().revision - 1, 'the newest kept version is the one before the current');
const back = store.restore(store.versions()[0].revision);
assert.equal(back.topics[0].label, 'World 38');
assert.equal(createFeedTopicStore(db).read().revision, back.revision, 'a new store reads the saved set');
assert.throws(() => store.restore(1), /no longer kept/);
assert.equal(store.reset().topics.length, 5);
db.close();

// Keyword scan reads only retained articles in the window, newest first.
const index = new FeedResearchSourceIndex(':memory:');
const now = Date.now();
index.register([
  { id: 'a', title: 'Barça beat Sevilla', source: 'Sports Desk', link: 'https://example.com/a', pubDate: new Date(now - 3600_000).toISOString(), contentSnippet: 'La Liga', image: '' },
  { id: 'b', title: 'City council meets in Barcelona', source: 'Metro', link: 'https://example.com/b', pubDate: new Date(now - 7200_000).toISOString(), contentSnippet: 'Budget', image: '' },
  { id: 'c', title: 'Barça archive story', source: 'Sports Desk', link: 'https://example.com/c', pubDate: new Date(now - 10 * 86400_000).toISOString(), contentSnippet: 'Old', image: '' },
  { id: 'd', title: 'Markets close higher', source: 'Money', link: 'https://example.com/d', pubDate: new Date(now - 600_000).toISOString(), contentSnippet: 'Stocks', image: '' },
]);
const scanned = await index.keywordScan(['Barça', 'Barcelona'], now - 3 * 86400_000);
assert.deepEqual(scanned.map((item) => item.id), ['a', 'b'], 'only recent matches, newest first');
assert.deepEqual(await index.keywordScan([], now - 86400_000), []);
index.close();

// Routes: read, save with its version, conflict answer, suggestions only with a ready model.
const routeDb = new Database(':memory:');
const routeStore = createFeedTopicStore(routeDb);
let runs = 0, answer = '{"keywords":["Bharat","India","New Delhi","india"]}';
const app = express(); app.use(express.json());
const pass: express.RequestHandler = (_req, _res, next) => next();
registerFeedTopicRoutes(app, { topics: () => routeStore, read: pass, mutate: pass, research: {
  status: async () => ({ engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'gpt-6-luna', efforts: ['low', 'medium'] }] } as any] }),
  engine: () => ({ run: async () => { runs++; return answer; } } as any),
} });
const server = http.createServer(app); await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(server.address() as any).port}`;
const call = (path: string, method = 'GET', body?: unknown) => fetch(origin + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
try {
  const read = await (await call('/api/global-feed/topics')).json();
  assert.equal(read.set.revision, 0);
  assert.equal(runs, 0, 'reading topics runs no model');
  const saved = await call('/api/global-feed/topics', 'PUT', { baseRevision: 0, set: { topics: [{ id: 'WORLD', label: 'Planet', base: 'WORLD', keywords: ['world'], niches: [] }] } });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).set.topics[0].label, 'Planet');
  const stale = await call('/api/global-feed/topics', 'PUT', { baseRevision: 0, set: { topics: [] } });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).set.revision, 1, 'a conflict answers with the newest set');
  const empty = await call('/api/global-feed/topics', 'PUT', { baseRevision: 1, set: { topics: [] } });
  assert.equal(empty.status, 400);
  assert.match((await empty.json()).error, /at least one topic/);
  const suggest = { label: 'India', keywords: ['India'], engine: 'codex', model: 'gpt-6-luna', effort: 'low' };
  const suggested = await (await call('/api/global-feed/topics/suggest', 'POST', suggest)).json();
  assert.deepEqual(suggested.keywords, ['Bharat', 'New Delhi'], 'keywords already chosen are not suggested again');
  assert.equal(runs, 1);
  assert.equal((await call('/api/global-feed/topics/suggest', 'POST', { ...suggest, effort: 'xhigh' })).status, 409, 'an unavailable reasoning level runs nothing');
  assert.equal(runs, 1);
  answer = 'Here are some keywords: India';
  assert.equal((await call('/api/global-feed/topics/suggest', 'POST', suggest)).status, 502, 'an answer that is not the expected JSON suggests nothing');
  const restored = await (await call('/api/global-feed/topics/restore', 'POST', { revision: 0 })).json();
  assert.equal(restored.set.topics.length, 5);
  assert.equal(restored.set.revision, 2);
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  routeDb.close();
}
console.log('feed topics: matcher, normalizing, store, keyword scan and routes pass');
