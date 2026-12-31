import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { EmbeddingIndexStore } from '../src/platform/memory/server/embedding/embeddingIndexStore';
import { EmbeddingIndexer } from '../src/platform/memory/server/embedding/embeddingIndexer';
import { createFixtureEmbeddingProvider } from '../src/platform/memory/server/embedding/embeddingProvider';

// A scan looks at every source but reads the records of unfinished ones only: finished sources are the many.
const provider = createFixtureEmbeddingProvider(256), store = new EmbeddingIndexStore(new Database(':memory:'), provider.contract);
const total = 1500, id = (index: number) => `s${String(index).padStart(5, '0')}`;
const sources = new Map(Array.from({ length: total }, (_, index) => [id(index), { updatedAt: '2026-11-01T00:00:00.000Z', revision: 'r1' }]));
let looked = 0, read: string[] = [], texts = 0;
const full = (sourceId: string) => ({ sourceId, title: sourceId, objectIds: [`o-${sourceId}`], revision: sources.get(sourceId)!.revision });
const port = {
  eligibleSources: () => { throw Error('A scan of everything must not read every source in full.'); },
  sourcesAfter: (after: string, limit: number) => { const rows = [...sources].filter(([key]) => key > after).slice(0, limit).map(([key, value]) => ({ id: key, updatedAt: value.updatedAt })); looked += rows.length; return rows; },
  eligibleSourcesByIds: (ids: string[]) => { read.push(...ids); return ids.filter(key => key !== id(700)).map(full); },
  changedSources: (since: unknown) => ({ sourceIds: [], next: since, more: false }),
  recordLeads: (ids: string[]) => ids.map(key => ({ id: key, label: `Record ${key}`, description: `About ${key}` })),
  sourceText: (sourceId: string) => { texts++; return { chunks: [{ chunkId: `${sourceId}:0`, chunkIndex: 0, text: `Text of ${sourceId}` }], next: 1, hasMore: false }; },
  original: () => null, activeSourceIds: (ids: string[]) => new Set(ids), sourceVersions: (ids: string[]) => new Map(ids.map(key => [key, sources.get(key)!.revision])),
} as never;
const indexer = new EmbeddingIndexer(store, provider, port);
indexer.setEnabled(true);
const pass = async () => { let indexed = 0, checked = 0; for (let round = 0; round < 60; round++) { const report = await indexer.run(200); indexed += report.sources; checked += report.checked; if (!report.sources && report.checked < 1000) break; } return { indexed, checked }; };

const first = await pass();
assert.equal(first.indexed, total - 1, 'every eligible source is indexed (one is not eligible)');
assert.ok(store.setting('changeCursor:' + store.spaceId), 'changes of records are followed from the first scan on');

// Everything finished: a pass looks at each source and reads the one that could not be finished.
looked = 0; read = []; texts = 0;
const second = await pass();
assert.equal(second.indexed, 0);
assert.ok(looked >= total, 'it looked at all of them');
assert.ok(read.every(key => key === id(700)), 'and read none of the finished ones');
assert.equal(texts, 0);

// A source that changed after it was finished is read and indexed again, wherever it stands.
for (const index of [3, 411, 1499]) sources.set(id(index), { updatedAt: new Date(Date.now() + 1000).toISOString(), revision: 'r2' });
read = [];
const third = await pass();
assert.equal(third.indexed, 3);
assert.deepEqual([...new Set(read)].filter(key => key !== id(700)).sort(), [id(3), id(411), id(1499)]);

// Leads pass over finished sources in the same way, and a scan that stops early goes on where it stopped.
read = [];
const leads = await indexer.runLeads(50);
assert.equal(leads.leads, 0); assert.ok(leads.checked >= 1000);
assert.ok(read.every(key => [id(3), id(411), id(1499), id(700)].includes(key)));
const partial = new EmbeddingIndexStore(new Database(':memory:'), provider.contract), slow = new EmbeddingIndexer(partial, provider, port);
slow.setEnabled(true);
const seen = new Set<string>();
for (let round = 0; round < 400 && seen.size < total - 1; round++) { read = []; await slow.run(7); for (const key of read) if (partial.sourceState(key)?.status === 'complete') seen.add(key); }
assert.equal(seen.size, total - 1, 'small runs reach every source');

// Titles wait for company: the model is asked once for many, and when the scan ends it takes the rest.
let asked = 0;
const counting = { ...provider, embed: (...values: unknown[]) => { asked++; return (provider.embed as any)(...values); } } as typeof provider;
const few = new Map(Array.from({ length: 6000 }, (_, index) => [id(index), index % 400 === 0]));
const sparse = { ...(port as object),
  sourcesAfter: (after: string, limit: number) => [...few].filter(([key]) => key > after).slice(0, limit).map(([key]) => ({ id: key, updatedAt: '2026-11-01T00:00:00.000Z' })),
  eligibleSourcesByIds: (ids: string[]) => ids.filter(key => few.get(key)).map(key => ({ sourceId: key, title: key, objectIds: [`o-${key}`], revision: 'r1' })) } as never;
const gathering = new EmbeddingIndexer(new EmbeddingIndexStore(new Database(':memory:'), provider.contract), counting, sparse);
gathering.setEnabled(true);
assert.deepEqual(await gathering.runLeads(120), { leads: 0, checked: 2000, exhausted: false });
assert.deepEqual(await gathering.runLeads(120), { leads: 0, checked: 2000, exhausted: false });
assert.equal(asked, 0, 'ten titles do not start the model');
let last = await gathering.runLeads(120);
if (!last.exhausted) last = await gathering.runLeads(120);
assert.equal(last.leads, 15);
assert.ok(asked > 0 && asked <= 3, `the model is asked for all of them together (${asked})`);
// And the next scan for titles opens none of them again.
let opened = 0;
const again = new EmbeddingIndexer((gathering as any).store, counting, { ...(sparse as object), eligibleSourcesByIds: (ids: string[]) => { opened += ids.filter(key => few.get(key)).length; return (sparse as any).eligibleSourcesByIds(ids); } } as never);
again.setEnabled(true);
for (let round = 0; round < 6 && !(await again.runLeads(120)).exhausted; round++) { /* to the end */ }
assert.equal(opened, 0);
console.log('Embedding scan tests passed.');
