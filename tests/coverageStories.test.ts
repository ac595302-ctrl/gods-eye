import assert from 'node:assert/strict';
import {buildLocalNewsRouterLayer, normalizeNewsRouterLayer} from '../src/features/global-feed/runtime/sources-review/newsCoverageLens';
import {coverageStories, openStory, selectCoverageStories} from '../src/features/global-feed/ui/coverageStories';
import type {Article} from '../src/store/useNewsStore';
const article = (id: string, source = 'BBC News', date = '2026-10-29', title = id): Article => ({id, source, title, pubDate: date, contentSnippet: title, link: 'https://example.test/' + id, image: '', biasRating: 'center'});
const articles = Array.from({length: 31}, (_, i) => article('q' + i, 'Publisher ' + i, '2026-10-29', `distinct${i} unique${i} standalone${i}`));
const layer = buildLocalNewsRouterLayer(articles);
assert.equal(layer.clusters.length, 31, 'The story overview must not silently truncate at 24 groups.');
const firstOnly = {...layer, clusters: layer.clusters.slice(0, 1)};
const repaired = normalizeNewsRouterLayer(firstOnly, articles, 'WORLD');
assert.equal(new Set(repaired.clusters.flatMap(cluster => cluster.articleIds)).size, 31, 'Server summary limits must not hide loaded articles.');
const inputs = [article('a', 'BBC News'), article('b', 'BBC News'), article('c', 'Reuters', '2026-10-28', 'Harbor repairs')];
const grouped = {...layer, clusters: [{...layer.clusters[0], id: 'group', articleIds: ['a', 'a', 'b', 'c', 'withdrawn'], leadTitle: 'Harbor repairs'}]};
const stories = coverageStories(grouped, inputs);
assert.equal(stories[0].records.length, 3, 'Ignore absent records and repeated membership IDs.');
assert.equal(stories[0].publishers.length, 2);
assert.deepEqual(stories[0].counts, {left: 0, center: 2, right: 0, unknown: 0}, 'Publisher share is not inflated by article counts.');
assert.equal(selectCoverageStories(stories, true, 'recent').length, 1);
assert.equal(selectCoverageStories([{...stories[0],publishers:[inputs[0]]}], true, 'recent').length, 0);
assert.deepEqual(inputs.map(item => item.id), ['a', 'b', 'c'], 'Sorting and filtering must not mutate the retained inputs.');
// A newer read gives the same reports another group ID: the story that is open stays open, under the ID it was opened with.
const open = openStory(stories, 'group', undefined)!;
assert.equal(open.id, 'group');
const later = coverageStories({...grouped, clusters: [{...grouped.clusters[0], id: 'other', articleIds: ['c']}, {...grouped.clusters[0], id: 'newer', articleIds: ['a', 'b']}]}, inputs);
const kept = openStory(later, 'group', open)!;
assert.deepEqual([kept.id, kept.groupId, kept.records.map(item => item.id)], ['group', 'newer', ['a', 'b']], 'The group that shares most of its reports takes its place.');
assert.equal(openStory([], 'group', open), open, 'With no such group, the story stays as it was read.');
assert.equal(openStory(later, 'group', kept)?.groupId, 'newer', 'The next read finds it again.');
assert.equal(openStory(later, 'elsewhere', open), undefined);
assert.equal(openStory(stories, '', undefined, 'c')?.id, 'group', 'A story can be opened from one of its articles.');
console.log('Coverage story completeness, counts and filtering passed.');

// Found reports are kept by weight: the story opened longest ago goes first, the one just opened always stays.
{
  const {foundForStory, keepFoundFor} = await import('../src/features/global-feed/ui/foundReports');
  const reports = (count: number) => Array.from({length: count}, (_, index) => article('found-' + index, 'Publisher ' + index, '2026-10-29', 'x'.repeat(100)));
  keepFoundFor('one', reports(10), 40_000); keepFoundFor('two', reports(10), 40_000); keepFoundFor('three', reports(30), 40_000);
  assert.deepEqual([...foundForStory.keys()], ['two', 'three']);
  keepFoundFor('four', reports(200), 40_000);
  assert.deepEqual([...foundForStory.keys()], ['four']);
  foundForStory.clear();
  // A story that one publisher carries compares nothing: it follows every story with two, in each order.
  const pair = coverageStories({...layer, clusters: [{...layer.clusters[0], id: 'new', articleIds: ['n']}, {...layer.clusters[0], id: 'pair', articleIds: ['p', 'r']}]}, [article('n', 'BBC News', '2026-10-30'), article('p', 'BBC News', '2026-10-20'), article('r', 'Reuters', '2026-10-20')]);
  assert.deepEqual(selectCoverageStories(pair, false, 'recent').map(item => item.id), ['pair', 'new']);
  assert.deepEqual(selectCoverageStories(pair, false, 'publishers').map(item => item.id), ['pair', 'new']);
}

// The headline of a story is in the app's language when one of its reports is (22 Dec 2026: a story of 25 publishers had a
// Hungarian one, because that report was the newest).
{
  const {describeStoryGroup} = await import('../src/features/global-feed/runtime/sources-review/newsCoverageLens');
  const told = (language?: string, title = 'x') => ({...article('lead-' + title, 'Publisher ' + title, '2026-12-22'), title, language});
  const story = describeStoryGroup('story', [told('hu', 'Meghalt'), told(undefined, 'Unknown'), told('en-GB', 'Dies at 96'), told('en', 'Later')]);
  assert.equal(story.leadTitle, 'Dies at 96');
  assert.deepEqual(story.articleIds, ['lead-Meghalt', 'lead-Unknown', 'lead-Dies at 96', 'lead-Later'], 'the order of the reports stays');
  assert.equal(describeStoryGroup('story', [told('hu', 'Meghalt'), told('es', 'Muere')]).leadTitle, 'Meghalt', 'without one, the newest report leads');
}

const saved = {...article('a','Independent Journal Review'),canonicalRevisionId:'old',biasRating:'unknown',factualityRating:'unknown',publisherDisplayName:'Independent Journal Review',publisherResolution:'item-source'} as Article;
const review = coverageStories(grouped,[saved])[0];
assert.equal(review.counts.right,1);
assert.equal(review.publishers[0].factualityRating,'mostly-factual');
assert.equal(review.records[0],saved);
assert.equal(saved.biasRating,'unknown');
assert.equal(coverageStories(grouped,[{...saved,publisherDisplayName:'The Pioneer'}])[0].counts.unknown,1);
const network = {...saved, publisherDisplayName:'EWTN Global Catholic Television Network'};
const online = coverageStories(grouped,[{...network,link:'https://www.ewtnnews.com/news/example'}])[0];
assert.equal(online.counts.right,1);
assert.equal(online.publishers[0].factualityRating,'unknown');
assert.equal(coverageStories(grouped,[{...network,link:'https://www.ewtn.com/tv/'}])[0].counts.unknown,1);
