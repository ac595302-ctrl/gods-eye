import assert from 'node:assert/strict';
import { BoundedJsonTtlCache } from '../src/platform/cache/server/boundedJsonTtlCache';

let now = 1_000;
const cache = new BoundedJsonTtlCache<{ body: string }>({ maxEntries: 2, maxBytes: 90 }, () => now);

assert.equal(cache.set('a', { body: 'a'.repeat(20) }, 100), true);
assert.equal(cache.set('b', { body: 'b'.repeat(20) }, 100), true);
assert.deepEqual(cache.stats().entries, 2);
assert.deepEqual(cache.get('a'), { body: 'a'.repeat(20) }, 'reads refresh LRU order');
assert.equal(cache.set('c', { body: 'c'.repeat(20) }, 100), true);
assert.equal(cache.get('b'), undefined, 'least-recently-used entry is evicted by count');
assert.ok(cache.stats().bytes <= 90, 'retained UTF-8 bytes are hard bounded');

assert.equal(cache.set('oversized', { body: 'x'.repeat(200) }, 100), false);
assert.equal(cache.get('oversized'), undefined, 'oversized values are usable by callers but not retained');

now += 101;
assert.equal(cache.get('a'), undefined);
assert.equal(cache.get('c'), undefined);
assert.deepEqual(cache.stats(), { entries: 0, bytes: 0 }, 'expired values release their byte accounting');

const cyclic: Record<string, unknown> = {};
cyclic.self = cyclic;
assert.equal(cache.set('cyclic', cyclic as { body: string }, 100), false, 'unmeasurable values fail closed instead of bypassing the byte cap');

// A forced feed refresh refuses values stored before it, without dropping them for ordinary readers.
cache.clear();
now = 5_000;
cache.set('feed', { body: 'read at 5000' }, 1_000);
now = 5_400;
assert.equal(cache.get('feed', { storedAfter: 5_200 }), undefined, 'a value stored before the bound counts as missing');
assert.deepEqual(cache.get('feed', { storedAfter: 4_900 }), { body: 'read at 5000' }, 'a value stored after the bound is reused');
assert.deepEqual(cache.get('feed'), { body: 'read at 5000' }, 'ordinary readers still get the older value');

console.log('Bounded JSON TTL cache policies passed.');
