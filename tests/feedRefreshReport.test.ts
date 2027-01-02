import assert from 'node:assert/strict';
import { describeFeedRefresh } from '../src/features/global-feed/ui/feedRefreshReport';
import type { Article } from '../src/store/useNewsStore';

const now = new Date(2026, 10, 26, 0, 13);
const story = (id: string, pubDate: string) => ({ id, title: id, link: `https://example.com/${id}`, pubDate }) as unknown as Article;
const old = [story('a', new Date(2026, 10, 25, 22).toISOString()), story('b', new Date(2026, 10, 25, 21).toISOString())];

// The owner's report: the same stories came back, so the line must not claim a refresh brought anything.
assert.equal(describeFeedRefresh(old, old, { sourcesRead: 34, readsReused: 0, sourcesFailed: 0 }, 2, now),
  'First page unchanged · Latest published 2 h ago · 34 sources read now');
// New stories are counted; one published before the window is named rather than silently missing.
const next = [story('c', new Date(2026, 10, 26, 0, 5).toISOString()), story('d', new Date(2026, 10, 22).toISOString()), ...old];
assert.equal(describeFeedRefresh(old, next, { sourcesRead: 30, readsReused: 4, sourcesFailed: 2 }, 2, now),
  '2 new stories · 1 older than the Published window · 30 sources read now · 4 read in the last minute · 2 not answering');
assert.equal(describeFeedRefresh([], [story('e', new Date(2026, 10, 26, 0, 1).toISOString())], { sourcesRead: 1 }, null, now), '1 new story · 1 source read now');
// A server without the report is not credited with reads it did not describe.
assert.equal(describeFeedRefresh(old, old, undefined, 2, now), 'First page unchanged · Latest published 2 h ago · Source counts unavailable');
assert.equal(describeFeedRefresh(old, old, { sourcesRead: 0, readsReused: 12 }, 2, now),
  'Recent results reused · Latest published 2 h ago · 12 read in the last minute');
const revised = { ...old[0], link: old[0].link + '?utm_source=wire', title: 'Revised headline' };
assert.equal(describeFeedRefresh(old, [revised, revised], { sourcesRead: 4 }, 2, now), '1 updated story · 4 sources read now');
assert.equal(describeFeedRefresh(old, [], { sourcesRead: 0, sourcesFailed: 5 }, 2, now), 'No reports returned · 0 sources read now · 5 not answering');
assert.equal(describeFeedRefresh(old, [...old, story('scheduled', new Date(now.getTime() + 60_000).toISOString())], { sourcesRead: 4 }, 2, now),
  'First page unchanged · Latest published 2 h ago · 4 sources read now');
console.log('Feed refresh report names new, hidden and failed reads honestly.');
