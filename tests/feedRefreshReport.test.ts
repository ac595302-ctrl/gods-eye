import assert from 'node:assert/strict';
import { describeFeedRefresh } from '../src/features/global-feed/ui/feedRefreshReport';
import type { Article } from '../src/store/useNewsStore';

const now = new Date(2026, 10, 26, 0, 13);
const story = (id: string, pubDate: string) => ({ id, title: id, link: `https://example.com/${id}`, pubDate }) as unknown as Article;
const old = [story('a', new Date(2026, 10, 25, 22).toISOString()), story('b', new Date(2026, 10, 25, 21).toISOString())];

// The owner's report: the same stories came back, so the line must not claim a refresh brought anything.
assert.equal(describeFeedRefresh(old, old, { sourcesRead: 34, readsReused: 0, sourcesFailed: 0 }, 2, now),
  'No new stories since the last read · 34 sources read now');
// New stories are counted; one published before the window is named rather than silently missing.
const next = [story('c', new Date(2026, 10, 26, 0, 5).toISOString()), story('d', new Date(2026, 10, 22).toISOString()), ...old];
assert.equal(describeFeedRefresh(old, next, { sourcesRead: 30, readsReused: 4, sourcesFailed: 2 }, 2, now),
  '2 new stories · 1 older than the Published window · 30 sources read now · 4 read in the last minute · 2 not answering');
assert.equal(describeFeedRefresh([], [story('e', new Date(2026, 10, 26, 0, 1).toISOString())], { sourcesRead: 1 }, null, now), '1 new story · 1 source read now');
// A server without the report is not credited with reads it did not describe.
assert.equal(describeFeedRefresh(old, old, undefined, 2, now), 'No new stories since the last read · Sources checked');
console.log('Feed refresh report names new, hidden and failed reads honestly.');
