import assert from 'node:assert/strict';
import { blendRerank, looksEnglish } from '../src/platform/memory/server/search/crossEncoderReranker';
import { unifiedMemorySearch, type UnifiedMemorySearchDeps } from '../src/platform/memory/server/search/unifiedMemorySearch';

assert.equal(looksEnglish('air traffic radar failure'), true);
assert.equal(looksEnglish('Київська область'), false, 'non-English text is left as ranked');
assert.deepEqual(blendRerank([{ id: 'a', text: '', dense: 0.70 }, { id: 'b', text: '', dense: 0.71 }, { id: 'c', text: '', dense: 0.69 }], [5, -3, -4]), ['a', 'b', 'c'], 'a strong cross-encoder score lifts a slightly weaker meaning match');

const object = (id: string, label: string) => ({ id, displayLabel: label, kind: 'evidence', subtype: 'article', description: '', metadata: {} }) as never;
const records = new Map([['k', object('k', 'Kyiv')], ['a', object('a', 'Air traffic control fails')], ['b', object('b', 'FAA ground stop')], ['c', object('c', 'Airline outage')]]);
let calls = 0;
const deps = (order: string[] | null): UnifiedMemorySearchDeps => ({
  catalog: async (query: any) => ({ objects: (query.objectIds || []).map((id: string) => records.get(id)).filter(Boolean), exactMatches: query.query === 'Kyiv air' ? [records.get('k')] : [], graphRevision: 1 }) as never,
  resolveRedirects: (ids) => new Map(ids.map((id) => [id, id])),
  lexical: () => [{ id: 'a', score: 5, coverage: 1 }],
  semantic: { enabled: true, search: async () => [{ objectId: 'b', sourceId: 's', score: 0.71, matches: [] }, { objectId: 'a', sourceId: 's', score: 0.70, matches: [] }, { objectId: 'c', sourceId: 's', score: 0.70, matches: [] }], similar: () => [] },
  rerank: async () => { calls++; return order; },
});
const reranked = await unifiedMemorySearch(deps(['c', 'a', 'b']), { query: 'air traffic outage', mode: 'auto' });
assert.deepEqual(reranked.hits.map((hit) => hit.object.id), ['c', 'a', 'b'], 'the reranked order is used');
const unchanged = await unifiedMemorySearch(deps(null), { query: 'air traffic outage', mode: 'auto' });
assert.notDeepEqual(unchanged.hits.map((hit) => hit.object.id), ['c', 'a', 'b'], 'without a rerank result the hybrid order stands');
const pinned = await unifiedMemorySearch(deps(['c', 'a', 'b']), { query: 'Kyiv air', mode: 'auto' });
assert.equal(pinned.hits[0].object.id, 'k', 'an exact title match stays first');
calls = 0; await unifiedMemorySearch(deps(['c']), { query: 'air traffic outage', mode: 'keyword' });
assert.equal(calls, 0, 'keyword mode never reranks');
console.log('Cross-encoder reranker tests passed.');
