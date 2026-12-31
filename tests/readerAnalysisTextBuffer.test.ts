import assert from 'node:assert/strict';
import { createAnalysisTextBuffer } from '../src/features/article-reader/runtime/analysisTextBuffer';
const timers = new Map<number, () => void>(), results: string[] = [];
let sequence = 0;
const clock = {
  schedule: (callback: () => void) => { timers.set(++sequence, callback); return sequence as any; },
  cancel: (id: any) => { timers.delete(id); },
};
const buffer = createAnalysisTextBuffer(value => results.push(value), clock);
for (let index = 0; index < 1000; index++) buffer.update('Complete snapshot ' + index);
assert.equal(timers.size, 1); assert.deepEqual(results, []);
[...timers.values()][0]();
assert.deepEqual(results, ['Complete snapshot 999']);
buffer.update('Final complete snapshot'); buffer.close();
assert.equal(timers.size, 0); assert.deepEqual(results, ['Complete snapshot 999', 'Final complete snapshot']);
buffer.update('Late output'); assert.equal(results.length, 2);
const canceled = createAnalysisTextBuffer(value => results.push(value), clock);
canceled.update('Retired work'); canceled.close(false);
assert.equal(timers.size, 0); assert.equal(results.length, 2);
console.log('Reader UI coalesces 1000 snapshots into one scheduled render and retains exact final text.');
