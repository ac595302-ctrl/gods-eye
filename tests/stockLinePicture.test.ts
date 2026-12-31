import assert from 'node:assert/strict';
import { dateTicks, roundTicks, thinned } from '../src/features/stock-desk/shared/linePicture';

// The shared line picture of the Portfolio and Strategies pages: round steps inside the range, months that do not touch.
// 23 over at most 5 steps is 4.6 a step, so 5; over at most 4 it is 5.75, so 10.
assert.deepEqual([roundTicks(-9, 14, 5), roundTicks(-9, 14, 4)], [[-5, 0, 5, 10], [0, 10]]);
assert.ok(roundTicks(5, 5).length <= 1, 'a flat line has no ladder of steps');
const days = ['2026-01-30', '2026-01-31', '2026-02-02', '2026-02-03', '2026-03-02', '2026-03-03'];
assert.deepEqual(dateTicks(days, (index) => index * 100, 50).map((tick) => [tick.index, tick.text]), [[2, 'Feb'], [4, 'Mar']]);
assert.equal(dateTicks(days, (index) => index * 10, 50).length, 1, 'labels without room for both are not drawn over each other');
const rows = Array.from({ length: 1000 }, (_, index) => index), kept = thinned(rows, 100);
assert.ok(kept.length <= 101 && kept[0] === 0 && kept.at(-1) === 999, 'the first and the last day stay');
console.log('Line picture: steps, months and thinning.');
