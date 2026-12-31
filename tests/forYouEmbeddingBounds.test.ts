import assert from 'node:assert/strict';
import { buildMemoryEmbedding } from '../src/features/unified-memory/runtime/unifiedMemoryEngine';
import {
  clearForYouEmbeddingCaches, getCachedQueryEmbedding,
  getForYouEmbeddingCacheStats, FOR_YOU_CACHE_BYTES, FOR_YOU_CACHE_TTL_MS,
} from '../src/features/global-feed/runtime/for-you/forYouEmbeddingCache';

const originalNow = Date.now;
let now = originalNow();
Date.now = () => now;
try {
  clearForYouEmbeddingCaches();
  const first = getCachedQueryEmbedding('energy markets');
  assert.equal(getCachedQueryEmbedding('energy markets'), first);
  now += FOR_YOU_CACHE_TTL_MS;
  const expired = getCachedQueryEmbedding('energy markets');
  assert.notEqual(expired, first, 'expired value is recomputed');
  assert.deepEqual(expired, first, 'expiry does not change ranking semantics');
  for (let index = 0; index < 2200; index++) getCachedQueryEmbedding(`query-${index}`);
  assert.ok(getForYouEmbeddingCacheStats().queries.entries <= 2000);
  for (let index = 0; index < 30; index++) getCachedQueryEmbedding(`${index} ${'energy '.repeat(15_000)}`);
  assert.ok(getForYouEmbeddingCacheStats().queries.encodedBytes <= FOR_YOU_CACHE_BYTES);
  const oversized = 'energy '.repeat(300_000);
  const before = getForYouEmbeddingCacheStats().queries.entries;
  assert.deepEqual(getCachedQueryEmbedding(oversized), buildMemoryEmbedding(oversized));
  assert.equal(getForYouEmbeddingCacheStats().queries.entries, before, 'oversized input computes but is not retained');
} finally {
  Date.now = originalNow;
  clearForYouEmbeddingCaches();
}
console.log('For You embedding retention contracts passed.');
