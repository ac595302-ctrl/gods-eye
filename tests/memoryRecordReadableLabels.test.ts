import assert from 'node:assert/strict';
import { memoryRecordFallbackLabel } from '../src/shared/memoryRecordPresentation';
import { memoryRecordLabel as memoryRecordTypeLabel } from '../src/shared/memoryRecordLabel';

// Search rows and cards name record types in the shared vocabulary, never raw storage kinds.
assert.equal(memoryRecordTypeLabel({ kind: 'source', subtype: 'news_article' }), 'Article');
assert.equal(memoryRecordTypeLabel({ kind: 'location', subtype: 'article-place' }), 'Place mention');
assert.equal(memoryRecordTypeLabel({ kind: 'event', subtype: 'article-event' }), 'Reported event');
assert.equal(memoryRecordTypeLabel({ kind: 'entity', subtype: 'person' }), 'Person');
assert.equal(memoryRecordTypeLabel({ kind: 'entity', subtype: 'topic' }), 'Topic / hashtag', 'a topic is not a person merely because its kind is entity');
for (const record of [{ kind: 'source', subtype: 'news_article' }, { kind: 'location', subtype: 'article-place' }]) assert.doesNotMatch(memoryRecordTypeLabel(record), /[_-]/);
// The dependency-free map/search variant agrees on storage-only records.
for (const record of [{ kind: 'source', subtype: 'news_article' }, { kind: 'location', subtype: 'article-place' }, { kind: 'entity', subtype: 'topic' }]) assert.equal(memoryRecordFallbackLabel(record), memoryRecordTypeLabel(record));
console.log('memoryRecordReadableLabels: ok');
