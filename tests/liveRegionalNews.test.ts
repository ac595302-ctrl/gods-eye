import assert from 'node:assert/strict';
import { getRegionalNewsWindows, normalizeRssItem, selectSourcesForFetch, UNIFIED_NEWS_SOURCES } from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import { liveMapArticles, mapArticleSet, mergeRegionalArticles, LIVE_NEWS_WINDOW_MS } from '../src/features/world-map/runtime/mapArticleSet';
import type { Article } from '../src/store/useNewsStore';

const now = Date.parse('2027-01-01T12:00:00Z');
const article = (id: string, pubDate: string) => ({ id, link: 'https://example.org/' + id, pubDate } as Article);
const old = article('china', '2025-01-27T19:26:00Z');
const fresh = article('china', new Date(now).toISOString());
const edge = article('boundary', new Date(now - LIVE_NEWS_WINDOW_MS).toISOString());
assert.deepEqual(liveMapArticles(2, now, [old, article('undated', ''), article('future', '2027-01-02T00:00:00Z')], [fresh, edge]), [fresh, edge]);
assert.deepEqual(liveMapArticles(2, now + 1, [edge]), []);
assert.deepEqual(mapArticleSet(1, [old]), [old]);
const asia = mergeRegionalArticles(new Map(), [edge], 'asia', 1, now);
const pacific = mergeRegionalArticles(asia, [fresh], 'oceania', 1, now);
const latest = mergeRegionalArticles(pacific, [fresh], 'asia', 1, now);
assert.deepEqual(latest.get('asia'), [fresh]);
assert.deepEqual(latest.get('oceania'), [fresh]);
assert.deepEqual(asia.get('asia'), [edge]);

const active = UNIFIED_NEWS_SOURCES.filter(source => !source.asleep);
assert.ok(!active.some(source => source.id === 'wsj-markets'));
for (const topic of ['WORLD', 'ALL']) {
  const pool = active.filter(source => topic === 'ALL' || source.topics.includes('WORLD'));
  const first = selectSourcesForFetch(pool, topic, 0, 36);
  for (const tag of ['russia', 'latin-america', 'africa', 'ukraine', 'australia', 'singapore']) {
    assert.ok(first.some(source => source.tags.includes(tag)), topic + ' missing ' + tag);
  }
  const all = Array.from({ length: Math.ceil(pool.length/36) }, (_, i) => selectSourcesForFetch(pool, topic, i, 36)).flat();
  assert.deepEqual(all.map(source => source.id).sort(), pool.map(source => source.id).sort());
}
const windows = getRegionalNewsWindows().windows;
for (const row of windows) {
  assert.ok(row.ids.length <= 32);
  const urls = row.ids.map(id => active.find(s => s.id === id)?.url);
  assert.equal(new Set(urls).size, urls.length);
}
for (const region of ['europe', 'asia']) {
  const ids = windows.find(row => row.region === region && !row.subset)!.ids;
  assert.ok(ids.some(id => /meduza|moscow-times/.test(id)), region);
}
const paper = active.find(source => source.id === 'buenos-aires-herald')!;
const snippet = 'The government published the latest election results.';
const story = normalizeRssItem(paper, paper.name, { title: 'Election results', link: 'https://buenosairesherald.com/politics/results',
  contentSnippet: snippet + ' La entrada Election results se publicó primero en Buenos Aires Herald.' }, 0);
assert.equal(story?.language, 'en');
assert.equal(story?.contentSnippet, snippet);
