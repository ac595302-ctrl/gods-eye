import assert from 'node:assert/strict';
import { buildNewsBrief } from '../src/features/stock-desk/ui/lib/newsBrief';
import type { NewsArticle } from '../src/features/stock-desk/ui/lib/api';

// SYNTHETIC articles about an invented company. Every brief line is a publisher's own text with numbered citations.
const now = Date.parse('2026-11-24T17:00:00Z');
const at = (hoursAgo: number) => Math.floor((now - hoursAgo * 3_600_000) / 1000);
const article = (id: number, headline: string, source: string, hoursAgo: number, summary = ''): NewsArticle =>
  ({ id, headline, source, datetime: at(hoursAgo), summary, url: `https://example.test/${id}`, image: '', related: 'NWND', category: 'company' });
const news = [
  article(1, 'Northwind wins Navy radar contract worth $2 billion', 'Wire A', 30, 'Northwind Semiconductor won a $2 billion radar contract from the US Navy, the company said on Monday. Deliveries start in 2027.'),
  article(2, 'Navy radar contract lifts Northwind shares', 'Paper B', 20, 'Shares rose after the award.'),
  article(3, 'Northwind (NWND) radar contract: what the Navy deal means', 'Blog C', 10),
  article(4, 'Northwind CFO to step down in March', 'Wire A', 5, 'Chief financial officer Dana Reyes will leave the company in March, according to a filing on Tuesday afternoon.'),
  article(5, 'Northwind opens Austin plant', 'Paper B', 24 * 9, 'Too old for a seven-day brief, so it is left out of this window.'),
];
const brief = buildNewsBrief(news, 'NWND', 'Northwind Semiconductor Corporation', now);
assert.equal(brief.articleCount, 4, 'articles older than seven days are left out');
assert.equal(brief.storyCount, 2);
assert.deepEqual(brief.stories.map((story) => story.citations.map((citation) => citation.n)), [[1], [2, 3, 4]], 'newest story first; citations numbered in order');
const [cfo, contract] = brief.stories;
assert.equal(cfo.headline, 'Northwind CFO to step down in March');
assert.equal(cfo.summary, 'Chief financial officer Dana Reyes will leave the company in March, according to a filing on Tuesday afternoon.');
assert.deepEqual(contract.citations.map((citation) => citation.source), ['Blog C', 'Paper B', 'Wire A']);
// The lead is the earliest article with its own summary (the original report), quoted to its first sentence.
assert.equal(contract.headline, 'Northwind wins Navy radar contract worth $2 billion');
assert.equal(contract.summary, 'Northwind Semiconductor won a $2 billion radar contract from the US Navy, the company said on Monday.');
assert.equal(contract.summaryCitation, 4);
assert.equal(contract.firstAt, now - 30 * 3_600_000);
// The company name and ticker never join two stories on their own.
const unrelated = buildNewsBrief([article(6, 'Northwind NWND earnings date set', 'Wire A', 2), article(7, 'Northwind NWND hires new auditor', 'Paper B', 3)], 'NWND', 'Northwind Semiconductor Corporation', now);
assert.equal(unrelated.storyCount, 2);
assert.deepEqual(buildNewsBrief([], 'NWND', '', now).stories, []);
// Found natively 24 Nov 2026: the provider's company-news list carries articles about other companies; a summary that
// repeats its headline was quoted as if it said more.
const mixed = buildNewsBrief([
  article(8, 'Axsome crossed a $1 billion revenue run rate', 'Motley Fool', 2, 'A drug maker with a growing franchise reported results this week.'),
  article(9, 'Why chip stocks fell today', 'Blog D', 3, 'Chip stocks fell after NWND guided lower for the quarter, the company said.'),
  article(10, 'Northwind hits a record', 'Wire A', 4, 'Northwind hits a record, and other things the market did today.'),
  { ...article(11, 'Supplier warns on margins', 'Wire B', 5), memory: { objectId: 'obj-11', match: 'recorded' as const, basis: 'Linked in Memory (supplier of)' } },
], 'NWND', 'Northwind Semiconductor Corporation', now);
assert.equal(mixed.articleCount, 3, 'the ticker in capitals, the company name and a Memory link count; another company does not');
assert.equal(mixed.leftOut, 1);
assert.deepEqual(mixed.stories.map((story) => story.headline), ['Why chip stocks fell today', 'Northwind hits a record', 'Supplier warns on margins']);
assert.equal(mixed.stories[1].summary, '', 'a summary that repeats its headline is not quoted');
console.log('News brief: a week of articles grouped into cited stories without a model; the name alone never merges stories.');
