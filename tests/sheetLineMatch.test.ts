import assert from 'node:assert/strict';
import { matchLines, moveSpan } from '../src/platform/sheets/shared/files/lineMatch';

const lines = (text: string) => text.split('');
const old = 'abcdefghij';
// Typed over, or added at the end: every line is its own line.
for (const next of ['abcdefghij', 'abXdefghij', 'abcdefghijkl', 'abXdeYghij', 'jihgfedcba', 'abcdefg']) assert.equal(matchLines(lines(old), lines(next)).same, true, next);
// Put in: the lines after it move down.
const added = matchLines(lines(old), lines('abcNdefghij'));
assert.deepEqual([0, 2, 3, 4, 10, 15].map(added.before), [0, 2, -1, 3, 9, 14]);
assert.deepEqual([2, 3, 9].map(added.after), [2, 4, 10]);
assert.deepEqual(moveSpan(added, 1, 5), [1, 6], 'an area grows with a row put into it');
// Taken out: the lines after it move up, and an area shrinks or goes.
const removed = matchLines(lines(old), lines('abfghij'));
assert.deepEqual([1, 2, 6].map(removed.before), [1, 5, 9]);
assert.equal(removed.after(3), -1);
assert.deepEqual(moveSpan(removed, 1, 6), [1, 3]);
assert.equal(moveSpan(removed, 2, 4), null);
// Put in at one place and typed over at another.
const both = matchLines(lines(old), lines('abcNdefgXij'));
assert.deepEqual(['d', 'g', 'i'].map((_, at) => both.after([3, 6, 8][at])), [4, 7, 9]);
assert.equal(both.before(8), 7, 'the line typed over keeps its own place');
console.log('Lines put in and taken out are told apart from lines typed over.');
