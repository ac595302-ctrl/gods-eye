import assert from 'node:assert/strict';
import { buildLocalNewsRouterLayer } from '../src/features/global-feed/runtime/sources-review/newsCoverageLens';
import { cardCoverage } from '../src/features/global-feed/runtime/sources-review/cardCoverage';
import { coverageStories } from '../src/features/global-feed/ui/coverageStories';
import type { Article } from '../src/store/useNewsStore';

/** The count on a news card is the count of the page behind it: each publisher once, and nothing for a story of one publisher. */
const report = (id: string, source: string, title: string, minute: number) => ({ id, source, publisherDisplayName: source, title, link: `https://${id}.example.test/story`, pubDate: new Date(Date.UTC(2026, 11, 23, 9, minute)).toISOString(), contentSnippet: title, category: 'WORLD' }) as unknown as Article;
const articles = [report('a1', 'Reuters', 'Harbour bridge collapse closes Rotterdam port', 1), report('a2', 'Reuters', 'Rotterdam port closed after harbour bridge collapse', 2), report('b1', 'BBC News', 'Harbour bridge collapse shuts Rotterdam port', 3),
  report('c1', 'Al Jazeera', 'Rotterdam port shut by harbour bridge collapse', 4), report('d1', 'NPR', 'Quiet orchid festival opens in Lisbon', 5)];
const layer = buildLocalNewsRouterLayer(articles, 'WORLD'), cards = cardCoverage(layer, articles), page = coverageStories(layer, articles);
assert.equal(cards.length, 1); assert.deepEqual([...cards[0].ids].sort(), ['a1', 'a2', 'b1', 'c1']); assert.equal(cards[0].count, 3);
assert.equal(cards[0].count, page.find(story => story.articleIds.includes('a1'))!.publishers.length);
assert.deepEqual(cards[0].publishers.map(publisher => publisher.source).sort(), ['Al Jazeera', 'BBC', 'Reuters']); assert.match(cards[0].publishers[0].link, /^https:\/\/[a-c][12]\.example\.test$/);
// A report that the pool does not hold is not counted.
assert.equal(cardCoverage(layer, articles.filter(article => article.id !== 'c1'))[0].count, 2);
assert.deepEqual(cardCoverage(layer, articles.slice(0, 2)), []);
console.log('Card coverage tests passed.');
