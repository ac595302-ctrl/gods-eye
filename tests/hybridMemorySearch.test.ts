import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bm25Scores, lexicalTokens, tokenize } from '../src/platform/memory/server/search/hybridRanking';
import { unifiedMemorySearch, type UnifiedMemorySearchDeps } from '../src/platform/memory/server/search/unifiedMemorySearch';

// Hybrid Unified Memory search (21 Nov 2026): phrase-aware BM25 over plaintext titles/summaries, fused with the
// meaning lane, with a floor that keeps weak meaning-only matches (no shared concept word) out of the results.
assert.deepEqual(tokenize('The Airlines\' outages, failures!'), ['airline', 'outage', 'failure']);
const index = lexicalTokens.index([
  { id: 'atc', title: "America's air traffic control system couldn't handle a single bad router", text: 'A router failure halted flights.' },
  { id: 'force', title: 'Air Force identifies airman killed in demonstration', text: 'Traffic on the base was closed.' },
  { id: 'radar', title: 'Waiver wire radar for week 11', text: 'Fantasy football advice.' },
]);
const lexical = bm25Scores(index, 'air traffic radar failure');
assert.equal(lexical[0].id, 'atc', 'the phrase "air traffic" plus more query words beats scattered single words');
assert.ok(lexical.find((hit) => hit.id === 'radar')!.coverage < 0.5, 'a single rare word gives low coverage');

// Lexical index in the real store: kept in step with inserts, edits and merges by the migration-61 triggers.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-hybrid-search-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
try {
  const evidence = store.ingestWorldMemoryPacket({ id: 'hybrid-evidence', title: 'Fixture', sourceApp: 'fixture', sourceKind: 'manual_packet', text: 'Fixture provenance.' });
  const make = (id: string, label: string, description: string) => store.upsertWorldMemoryObject({ id, kind: 'evidence', subtype: 'article', displayLabel: label, description, sensitivity: 'public' } as never, { sourceId: evidence.source.id, localReference: id, role: 'mentioned_by', provenance: { fixture: id } });
  const a = make('faa', 'FAA issues nationwide ground stop', 'Flights halted across the US.');
  const b = make('faa-copy', 'FAA ground stop lifted', 'Air traffic resumes after the outage.');
  assert.deepEqual(store.lexicalRecordSearch('ground stop', { limit: 10 }).map((hit) => hit.id).sort(), ['faa', 'faa-copy']);
  store.upsertWorldMemoryObject({ id: 'faa-copy', kind: 'evidence', subtype: 'article', displayLabel: 'Airline schedules recover', description: 'Carriers rebuild timetables.', sensitivity: 'public' } as never, { sourceId: evidence.source.id, localReference: 'faa-copy', role: 'mentioned_by', provenance: { fixture: 'edit' } });
  assert.ok(store.lexicalRecordSearch('timetables', { limit: 10 }).some((hit) => hit.id === b.id), 'an edited summary is searchable at once');
  store.mergeWorldMemoryObjects({ primaryObjectId: a.id, secondaryObjectId: b.id, actor: 'operator', reason: 'fixture' } as never);
  assert.ok(!store.lexicalRecordSearch('timetables', { limit: 10 }).some((hit) => hit.id === b.id), 'a merged-away record leaves the lexical results');
} finally { store.close(); fs.rmSync(directory, { recursive: true, force: true }); delete process.env.GODS_EYE_WORLD_MEMORY_DIR; }

// End to end through the unified search with fixture lanes.
const object = (id: string, label: string) => ({ id, displayLabel: label, kind: 'evidence', subtype: 'article', description: '', metadata: {} }) as never;
const records = new Map([['atc', object('atc', 'Air traffic control system fails')], ['faa', object('faa', 'FAA nationwide ground stop')], ['football', object('football', 'Game abandoned after paper plane protest')], ['kyiv', object('kyiv', 'Kyiv')]]);
const deps = (semanticOn: boolean): UnifiedMemorySearchDeps => ({
  catalog: async (query: any) => ({ objects: (query.objectIds || []).map((id: string) => records.get(id)).filter(Boolean), exactMatches: query.query === 'Kyiv' ? [records.get('kyiv')] : [], graphRevision: 1 }) as never,
  resolveRedirects: (ids) => new Map(ids.map((id) => [id, id])),
  lexical: (query) => query.includes('air') ? [{ id: 'atc', score: 9, coverage: 0.75 }] : [],
  semantic: semanticOn ? { enabled: true, search: async () => [{ objectId: 'faa', sourceId: 's', score: 0.71, matches: [] }, { objectId: 'atc', sourceId: 's', score: 0.70, matches: [] }, { objectId: 'football', sourceId: 's', score: 0.62, matches: [] }], similar: () => [] } : undefined,
});
const auto = await unifiedMemorySearch(deps(true), { query: 'air traffic radar failure', mode: 'auto' });
assert.deepEqual(auto.hits.map((hit) => hit.object.id), ['atc', 'faa'], 'word + meaning support ranks first; the weak meaning-only football story is dropped');
const meaning = await unifiedMemorySearch(deps(true), { query: 'air traffic radar failure', mode: 'meaning' });
assert.ok(!meaning.hits.some((hit) => hit.object.id === 'football'), 'meaning mode applies the same floor');
const off = await unifiedMemorySearch(deps(false), { query: 'air traffic radar failure', mode: 'auto' });
assert.deepEqual(off.hits.map((hit) => hit.object.id), ['atc'], 'with meaning search off, ranked word matches still answer');
const exact = await unifiedMemorySearch(deps(true), { query: 'Kyiv', mode: 'auto' });
assert.equal(exact.hits[0].object.id, 'kyiv', 'an exact title match stays first');
// One near-copy of the query (an earlier question) must not hide every real result in meaning mode.
const echo = new Map(records); echo.set('echo', object('echo', 'seems like radar'));
const echoDeps: UnifiedMemorySearchDeps = { ...deps(true), catalog: async (query: any) => ({ objects: (query.objectIds || []).map((id: string) => echo.get(id)).filter(Boolean), exactMatches: [], graphRevision: 1 }) as never,
  semantic: { enabled: true, search: async () => [{ objectId: 'echo', sourceId: 's', score: 0.82, matches: [] }, { objectId: 'faa', sourceId: 's', score: 0.71, matches: [] }, { objectId: 'atc', sourceId: 's', score: 0.70, matches: [] }, { objectId: 'football', sourceId: 's', score: 0.62, matches: [] }], similar: () => [] } };
const echoed = await unifiedMemorySearch(echoDeps, { query: 'air traffic radar failure', mode: 'meaning' });
assert.ok(echoed.hits.some((hit) => hit.object.id === 'faa') && echoed.hits.some((hit) => hit.object.id === 'atc'), 'real results survive a near-copy of the query');
assert.ok(!echoed.hits.some((hit) => hit.object.id === 'football'), 'the weak meaning-only match is still dropped');
console.log('Hybrid memory search tests passed.');

// F-304 (7 Dec 2026): a rare name. Two records name Kherson; a Mykolaiv story is closer in meaning than the second.
// Fusion alone gives Kherson, Mykolaiv, Kherson (0.70 * meaning + 0.30 * words + 0.15 * coverage). The asked name is
// in fewer than 25 records, so its records come first; the meaning-only neighbour stays, after them.
{
  const rare = new Map([['kherson-a', object('kherson-a', 'Shelling in Kherson')], ['kherson-b', object('kherson-b', 'Kherson bridge repaired')], ['mykolaiv', object('mykolaiv', 'Shelling in Mykolaiv')]]);
  const rareDeps = (lexicalCount: number): UnifiedMemorySearchDeps => ({
    catalog: async (query: any) => ({ objects: (query.objectIds || []).map((id: string) => rare.get(id)).filter(Boolean), exactMatches: [], graphRevision: 1 }) as never,
    resolveRedirects: (ids) => new Map(ids.map((id) => [id, id])),
    // Extra word candidates the catalog does not return stand for a common word's long tail.
    lexical: () => [{ id: 'kherson-a', score: 5, coverage: 1 }, { id: 'kherson-b', score: 4, coverage: 1 }, ...Array.from({ length: lexicalCount - 2 }, (_, index) => ({ id: 'tail-' + index, score: 1, coverage: 1 }))],
    semantic: { enabled: true, search: async () => [{ objectId: 'mykolaiv', sourceId: 's', score: 0.80, matches: [] }, { objectId: 'kherson-a', sourceId: 's', score: 0.78, matches: [] }, { objectId: 'kherson-b', sourceId: 's', score: 0.70, matches: [] }], similar: () => [] },
  });
  const named = await unifiedMemorySearch(rareDeps(2), { query: 'Kherson', mode: 'auto' });
  assert.deepEqual(named.hits.map((hit) => hit.object.id), ['kherson-a', 'kherson-b', 'mykolaiv'], 'records that name the rare word come first');
  const common = await unifiedMemorySearch(rareDeps(40), { query: 'Kherson', mode: 'auto' });
  assert.deepEqual(common.hits.map((hit) => hit.object.id), ['kherson-a', 'mykolaiv', 'kherson-b'], 'a word in many records keeps the fused order');
  const long = await unifiedMemorySearch(rareDeps(2), { query: 'Kherson shelling bridge repairs', mode: 'auto' });
  assert.equal(long.hits.length, 3, 'a longer question is not treated as a name');
}
console.log('hybridMemorySearch: rare-name guard passes');
{
  const { namedQueryWords } = await import('../src/platform/memory/server/search/unifiedMemorySearch');
  assert.deepEqual(namedQueryWords('Kherson', ['Shelling in Kherson', 'Kherson bridge repaired']), ['kherson'], 'capitalized after the first word is a name');
  assert.deepEqual(namedQueryWords('air traffic outage', ['Air traffic control fails', '']), [], 'a word written in lower case is not a name');
  assert.deepEqual(namedQueryWords('kherson shelling', ['Russian forces shelled Kherson overnight. Shelling resumed.']), ['kherson'], 'the first word of a sentence is no evidence either way');
  assert.deepEqual(namedQueryWords('Kherson', ['Kherson']), [], 'a word seen only first is not proven a name');
}

{
 const noVectors={...deps(true),semantic:{enabled:true,search:async()=>[],similar:()=>[]}};
 const fallback=await unifiedMemorySearch(noVectors,{query:'air traffic radar failure',mode:'meaning'});
 assert.equal(fallback.lanes.meaning,'empty');
 assert.deepEqual(fallback.hits.map(hit=>[hit.object.id,hit.lanes]),[['atc',['keyword']]]);
 const noImages=await unifiedMemorySearch(noVectors,{query:'air traffic radar failure',mode:'meaning',modalities:['image']});
 assert.equal(noImages.lanes.meaning,'empty');
 assert.deepEqual(noImages.hits,[],'an image-filtered meaning search cannot silently return text keyword results');
}
