import assert from 'node:assert/strict';
import {addRead, readingHabits, readKeys, type ReadEntry} from '../src/features/global-feed/runtime/readHistory';

const day = 86_400_000, now = Date.UTC(2026, 11, 17);
const entry = (id: string, side: ReadEntry['side'], publisher: string, ago: number): ReadEntry => ({id, link: `https://example.com/${id}`, publisher, side, at: now - ago});
let list: ReadEntry[] = [];
list = addRead(list, entry('a', 'left', 'Vox', 2 * day), now);
list = addRead(list, entry('b', 'center', 'AP', day), now);
list = addRead(list, entry('a', 'left', 'Vox', 0), now);
assert.deepEqual(list.map(item => item.id), ['a', 'b'], 'reading an article again moves it to the front; it is kept once');
list = addRead(list, entry('old', 'right', 'X', 0), now + 91 * day);
assert.deepEqual(list.map(item => item.id), ['old'], 'entries older than 90 days drop on the next write');
let many: ReadEntry[] = [];
for (let n = 0; n < 1_600; n++) many = addRead(many, entry(`n${n}`, 'unknown', 'P', 0), now);
assert.equal(many.length, 1_500, 'at most 1,500 entries');

const isRead = readKeys([entry('a', 'left', 'Vox', 0), {id: '', link: 'https://example.com/only-link', publisher: 'P', side: 'unknown', at: now}]);
assert.equal(isRead({id: 'a', link: ''}), true);
assert.equal(isRead({id: 'other', link: 'https://example.com/only-link'}), true, 'a link match counts when ids differ');
assert.equal(isRead({id: 'c', link: 'https://example.com/c'}), false);

const habits = readingHabits([entry('1', 'left', 'Vox', day), entry('2', 'left', 'Vox', day), entry('3', 'center', 'AP', day), entry('4', 'right', 'Fox', 40 * day)], 30, now);
assert.equal(habits.total, 3, 'only the last 30 days');
assert.deepEqual(habits.counts, {left: 2, center: 1, right: 0, unknown: 0});
assert.deepEqual(habits.publishers, [['Vox', 2], ['AP', 1]]);
// Factuality and ownership (18 Dec 2026): the kinds kept when the article was read count; an older entry without them
// takes what the catalogue gives its publisher's name, and a publisher the catalogue does not know is not assessed.
const kinds = readingHabits([
  {...entry('k1', 'left', 'Vox', day), factuality: 'high', ownership: 'private'},
  {...entry('k2', 'center', 'AP', day), factuality: 'high', ownership: 'nonprofit'},
  {...entry('k3', 'right', 'Fox', day), factuality: 'mixed', ownership: 'public-company'},
  entry('k4', 'unknown', 'Unlisted Gazette of Nowhere', day),
], 30, now);
assert.deepEqual(kinds.factuality, {'very-high': 0, high: 2, 'mostly-factual': 0, mixed: 1, low: 0, unknown: 1});
assert.deepEqual(kinds.ownership, {'public-company': 1, private: 1, nonprofit: 1, 'public-broadcaster': 0, 'state-funded': 0, unknown: 1});
const {publisherKindsByName} = await import('../src/features/global-feed/runtime/sources-review/publisherKinds');
const rated = publisherKindsByName('Reuters');
assert.ok(rated.factuality !== 'unknown' && rated.ownership !== 'unknown', 'the catalogue knows a rated publisher by its readable name');
const older = readingHabits([entry('o1', 'center', 'Reuters', day)], 30, now);
assert.equal(older.factuality[rated.factuality], 1, 'an older entry takes its publisher\'s catalogue factuality');
assert.equal(older.ownership[rated.ownership], 1, 'and its ownership');
console.log('Read history: one entry per article, 90 days and 1,500 entries at most, habits by side, factuality and ownership for 30 days.');
