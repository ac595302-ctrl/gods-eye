import assert from 'node:assert/strict';
import { groupCoverage, sameStory, titleOverlap } from '../src/features/global-feed/ui/searchCoverageGroups';

// SYNTHETIC reports. One story told by three publishers groups under the first in rank order; a different story with
// a shared word stays apart; a week-apart repeat of a headline stays apart; nothing is dropped.
const at = (day: number) => new Date(Date.UTC(2026, 11, day, 12)).toISOString();
const reports = [
  { id: 'a', title: 'Port of Harbor City reopens after three-day strike', source: 'Synthetic Wire', pubDate: at(5), link: 'https://wire.example.test/harbor' },
  { id: 'b', title: 'Harbor City port strike ends as pier reopens', source: 'Synthetic Daily', pubDate: at(4) },
  { id: 'c', title: 'Harbor City strike: port reopens after three days', source: 'Synthetic Times', pubDate: at(5) },
  { id: 'd', title: 'Harbor City council approves new budget', source: 'Synthetic Daily', pubDate: at(5) },
  { id: 'e', title: 'Port of Harbor City reopens after three-day strike', source: 'Synthetic Wire', pubDate: at(14) },
  { id: 'f', title: 'Port of Harbor City reopens after three-day strike', source: 'Synthetic Mirror', link: 'https://www.wire.example.test/harbor?ref=feed' },
];
assert.ok(titleOverlap(reports[0].title, reports[1].title).share >= 0.5, 'the same story in other words overlaps');
assert.ok(titleOverlap(reports[0].title, reports[3].title).share < 0.3, 'a shared place name alone does not');
assert.equal(sameStory({ id: 'x', title: 'Giants article 0', pubDate: at(5) }, { id: 'y', title: 'Giants article 1', pubDate: at(5) }), false, 'short titles that differ by a number stay apart');
assert.equal(sameStory({ id: 'x', title: 'Harbor City earnings Q3 2025', pubDate: at(5) }, { id: 'y', title: 'Harbor City earnings Q3 2026', pubDate: at(5) }), false, 'another year is another report');
assert.equal(sameStory(reports[0], reports[4]), false, 'the same headline nine days later is another report');
assert.equal(sameStory(reports[0], reports[5]), true, 'one address is one report, with or without a date');
const groups = groupCoverage(reports);
assert.deepEqual(groups.map((group) => [group.lead.id, group.also.map((item) => item.id)]), [['a', ['b', 'c', 'f']], ['d', []], ['e', []]]);
assert.equal(groups.reduce((sum, group) => sum + 1 + group.also.length, 0), reports.length, 'nothing is dropped');
assert.deepEqual(groupCoverage([]), []);
console.log('Search coverage groups: one story from several publishers groups in rank order; other stories and later repeats stay apart; nothing is dropped.');
