import assert from 'node:assert/strict';
import { invalidatedSources } from '../src/features/unified-memory/runtime/worldMemoryInvalidation';

const event = (detail?: unknown) => Object.assign(new Event('invalidated'), { detail });
const valid = { type: 'invalidated', version: 1, at: 123, scope: 'sources', sourceIds: ['source_a', 'source_b'] };
assert.deepEqual(invalidatedSources(event(valid)), ['source_a', 'source_b']);
// Old, unscoped, partial and malformed events must never be mistaken for an unrelated source.
for (const detail of [undefined, {}, { type: 'invalidated', at: 123 },
  { ...valid, sourceIds: [] }, { ...valid, sourceIds: [''] }, { ...valid, sourceIds: [' source_a'] },
  { ...valid, sourceIds: ['source_a', 1] }, { ...valid, at: NaN }, { ...valid, scope: 'unknown' }, { ...valid, version: 2 }]) {
  assert.equal(invalidatedSources(event(detail)), undefined);
}
console.log('Memory invalidation scopes accept only complete source batches.');
