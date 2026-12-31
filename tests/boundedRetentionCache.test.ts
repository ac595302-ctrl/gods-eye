import assert from 'node:assert/strict';
import { BoundedRetentionCache } from '../src/platform/cache/server/boundedRetentionCache';

let now = 0;
const cache = new BoundedRetentionCache<{ expires: number; rows: Map<string, string> }>({ maxEntries: 3, maxBytes: 256 }, value => value.expires, () => now);
const value = { expires: 10, rows: new Map([['a', 'real data']]) };
cache.set('first', value);
assert.equal(cache.get('first'), value);
assert.equal(cache.get('first')?.rows, value.rows);
for (let i = 0; i < 1000; i++) cache.set(String(i), { expires: 10, rows: new Map([['a', 'data']]) });
assert.ok(cache.size <= 3);
assert.ok(cache.stats().bytes <= 256);
cache.set('large', { expires: 10, rows: new Map([['a', 'x'.repeat(1000)]]) });
assert.equal(cache.get('large'), undefined);
now = 11;
assert.deepEqual(cache.stats(), { entries: 0, bytes: 0 });
console.log('Bounded retention preserves Map identity and evicts expired/oversized data.');
