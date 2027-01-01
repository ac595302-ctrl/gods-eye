import assert from 'node:assert/strict';
import { livePublications, publicationPages } from '../src/features/global-feed/runtime/heldFeed';
import { groupByDay } from '../src/shared/newsDays';

const now = new Date(2027, 0, 1, 16);
const story = (day: number) => ({pubDate: new Date(2027, 0, day, 12).toISOString()});
const yesterday = story(0), today = story(1), nextMonth = story(40);
const undated = {pubDate: ''};
const pages = [[today, yesterday], [nextMonth, today, undated]];
const result = publicationPages(pages.map(page => livePublications(page, now.getTime())));
assert.deepEqual(result, [[today, today, yesterday, undated]]);
assert.deepEqual(groupByDay(result.flat(), a => a.pubDate, now)?.map(g => g.label), ['Today','Yesterday','Date not recorded']);
assert.equal(pages[1][0], nextMonth);
const ordered = [[today], [today, yesterday]];
assert.equal(publicationPages(ordered), ordered);
