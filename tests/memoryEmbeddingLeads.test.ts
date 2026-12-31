import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { EmbeddingIndexStore } from '../src/platform/memory/server/embedding/embeddingIndexStore';
import { EmbeddingIndexer } from '../src/platform/memory/server/embedding/embeddingIndexer';
import { createFixtureEmbeddingProvider } from '../src/platform/memory/server/embedding/embeddingProvider';

// Lead-first coverage: every eligible record gets a title-and-summary vector quickly, without reading
// (or decrypting) full passages; a changed summary gets a new lead; leads are found by meaning search.
const db = new Database(':memory:');
const provider = createFixtureEmbeddingProvider(256);
const store = new EmbeddingIndexStore(db, provider.contract);
const records = new Map([
  ['faa', { id: 'faa', label: 'FAA issues nationwide ground stop', description: 'Flights halted at airports across the US after an air traffic control failure.' }],
  ['ebola', { id: 'ebola', label: 'Ebola outbreak spreads', description: 'Health officials confirm new cases.' }],
]);
let sourceTextReads = 0;
const port = {
  eligibleSources: (limit: number, after = '') => [{ sourceId: 's1', title: 'FAA', objectIds: ['faa'], revision: 'r1' }, { sourceId: 's2', title: 'Ebola', objectIds: ['ebola'], revision: 'r1' }].filter((row) => row.sourceId > after).slice(0, limit),
  recordLeads: (ids: string[]) => ids.map((id) => records.get(id)!).filter(Boolean),
  sourceText: () => { sourceTextReads++; return { chunks: [], next: 0, hasMore: false }; },
  original: () => null, activeSourceIds: (ids: string[]) => new Set(ids), sourceVersions: (ids: string[]) => new Map(ids.map((id) => [id, 'r1'])),
} as never;
const indexer = new EmbeddingIndexer(store, provider, port);
indexer.setEnabled(true);
const first = await indexer.runLeads(50);
assert.equal(first.leads, 2); assert.equal(first.exhausted, true); assert.equal(sourceTextReads, 0, 'leads never read passage text');
assert.equal((await indexer.runLeads(50)).leads, 0, 'an unchanged lead is not embedded again');
records.set('ebola', { id: 'ebola', label: 'Ebola outbreak spreads', description: 'WHO confirms cases in three countries.' });
assert.equal((await indexer.runLeads(50)).leads, 1, 'a changed summary gets a new lead');
const hits = await indexer.search({ modality: 'text', role: 'query', text: 'air traffic control failure flights halted' }, { limit: 2, modalities: ['text'] });
assert.equal(hits[0].objectId, 'faa', 'a record with only a lead is found by meaning search');
assert.equal((db.prepare("SELECT COUNT(*) n FROM memory_embedding_items WHERE target_kind='lead'").get() as { n: number }).n, 2, 'one current lead per record');
// A new source revision with the same title and summary keeps the lead searchable without re-embedding.
let revision = 'r1';
const port2 = { ...(port as object), eligibleSources: (limit: number, after = '') => (port as any).eligibleSources(limit, after).map((row: any) => ({ ...row, revision })), sourceVersions: (ids: string[]) => new Map(ids.map((id) => [id, revision])) } as never;
const indexer2 = new EmbeddingIndexer(store, provider, port2);
revision = 'r2';
assert.equal((await indexer2.runLeads(50)).leads, 0, 'no new embedding for an unchanged lead');
assert.equal((await indexer2.search({ modality: 'text', role: 'query', text: 'air traffic control failure flights halted' }, { limit: 2, modalities: ['text'] }))[0]?.objectId, 'faa', 'the lead follows the new revision');
// A record with two sources has one title; it stays with the first, and a second pass writes nothing.
const shared = new Database(':memory:'), sharedStore = new EmbeddingIndexStore(shared, provider.contract);
const twoSources = { ...(port as object),
  eligibleSources: (limit: number, after = '') => [{ sourceId: 'a1', title: 'A', objectIds: ['faa'], revision: 'ra' }, { sourceId: 'b2', title: 'B', objectIds: ['faa'], revision: 'rb' }].filter((row) => row.sourceId > after).slice(0, limit),
  sourceVersions: (ids: string[]) => new Map(ids.map((id) => [id, id === 'a1' ? 'ra' : 'rb'])) } as never;
const sharing = new EmbeddingIndexer(sharedStore, provider, twoSources);
sharing.setEnabled(true);
const item = () => shared.prepare("SELECT source_id,source_revision,indexed_at FROM memory_embedding_items WHERE target_kind='lead'").all();
await sharing.runLeads(50);
const once = item();
assert.deepEqual(once.map((row: any) => [row.source_id, row.source_revision]), [['a1', 'ra']]);
const writes = (shared.prepare('SELECT total_changes() n').get() as { n: number }).n;
await sharing.runLeads(50);
assert.deepEqual(item(), once, 'the second source does not take it over');
assert.ok((shared.prepare('SELECT total_changes() n').get() as { n: number }).n - writes <= 2, 'only the scan position is written');
assert.equal((await sharing.search({ modality: 'text', role: 'query', text: 'air traffic control failure flights halted' }, { limit: 1, modalities: ['text'] }))[0]?.objectId, 'faa');
console.log('Embedding lead tests passed.');
