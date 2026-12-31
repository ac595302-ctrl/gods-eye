import assert from 'node:assert/strict';
import { memorySourceCounts } from '../src/platform/memory/server/adapter/memoryAdapterRoutes';

/** The Memory button's counts (30 Nov 2026: counting on the writer's thread held the server 1-3 s each time): read in
 * pages from the read worker, shared while running, kept for a minute, and an old answer is returned at once. */
let reads = 0, fail = false;
const pages = [{ counts: { feed: 5 }, next: 'a' }, { counts: { notes: 2 }, next: null }];
const reader = { originPage: async (after = '') => { reads++; if (fail) throw new Error('busy'); return after ? pages[1] : pages[0]; } };
const counts = memorySourceCounts(() => reader, 40);
const [one, two] = await Promise.all([counts(), counts()]);
assert.deepEqual(one, { feed: 5, notes: 2 });assert.deepEqual(two, one);assert.equal(reads, 2, 'two askers share one count of two pages');
await counts();assert.equal(reads, 2, 'a fresh answer is reused');
await new Promise(resolve => setTimeout(resolve, 60));
fail = true;
assert.deepEqual(await counts(), one, 'an old answer is returned at once');
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(reads, 3, 'and refreshed behind it');
fail = false;assert.deepEqual(await counts(), one, 'a failed refresh keeps the last answer');
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(reads, 5);
console.log('memorySourceCounts: ok');
