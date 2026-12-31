import assert from 'node:assert/strict';
import type { Article } from '../src/store/useNewsStore';
import { classifyNewsCategory, newsArticlePlaceItem } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
for (const [title, expected] of [
  ['Ferry services return to Havana', 'world'], ['Who reports from Ukraine?', 'world'],
  ['Transport resumes at two ports', 'infrastructure'], ['Rail lines reopen', 'infrastructure'],
  ['Government supports Ukraine', 'politics'], ['WHO issues new advice', 'health'],
  ['Report on AI chips in California', 'technology'], ['Fed announces rate cuts', 'finance'],
  ['Playoffs to resume', 'sports'], ['World Cup transfer', 'sports'], ['Flooding affects homes', 'climate'],
]) assert.equal(classifyNewsCategory({ title, summary: 'Local reporting', sourceType: 'unified-news' }), expected, title);
console.log('News layer placement uses words and phrases, including multi-word terms and plurals.');

// A changed report or a modified display array must never inherit earlier classifications.
const report: Article = {
  id: 'tag-revision', image: '', title: 'Iran opens a new hospital in Tehran',
  contentSnippet: 'Hospital staff welcomed patients.', pubDate: '2026-12-27', source: 'Fixture', link: 'https://example.com/article',
};
const first = newsArticlePlaceItem(report).tags!;
assert.ok(first.length > 0);
first.push('local-only');
assert.ok(!newsArticlePlaceItem(report).tags!.includes('local-only'));
report.title = 'Canada sets new ice hockey attendance record';
report.contentSnippet = 'The tournament was held in Toronto.';
const latest = newsArticlePlaceItem(report).tags!;
assert.deepEqual(latest, newsArticlePlaceItem({...report}).tags);
assert.notDeepEqual(latest, first.slice(0, -1));
