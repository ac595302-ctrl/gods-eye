import assert from 'node:assert/strict';
import { canonicalHitToAppSearchResult } from '../src/application/adapters/search/appSearchResultPresentation';

// App-wide search now ranks canonical Unified Memory hits (keyword + meaning lanes,
// fused server-side). This checks the mapping that opens the exact canonical record.
const object = { id: 'obj-1', kind: 'evidence', subtype: 'memo', displayLabel: '  Strait   of Hormuz call ', description: 'Analyst call about maritime traffic.', metadata: { sourceApp: 'files' } } as any;
const result = canonicalHitToAppSearchResult({ object, score: 0.03, lanes: ['keyword', 'meaning'] });
assert.equal(result.id, 'obj-1');
assert.equal(result.title, 'Strait of Hormuz call', 'display text is compacted');
assert.equal(result.type, 'Note / memo', 'shared record vocabulary labels the hit');
assert.equal(result.targetApp, 'files');
assert.deepEqual(result.data, { objectId: 'obj-1', kind: 'evidence', subtype: 'memo', lanes: ['keyword', 'meaning'] }, 'opens the exact canonical record, never a client copy');
assert.equal(canonicalHitToAppSearchResult({ object: { ...object, metadata: {} }, score: 0, lanes: ['keyword'] }).source, 'Unified Memory');

console.log('appWideSearchRanking.test.ts passed');
