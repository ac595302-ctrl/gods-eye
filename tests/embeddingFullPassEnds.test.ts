import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { EmbeddingIndexStore } from '../src/platform/memory/server/embedding/embeddingIndexStore';
import { EmbeddingIndexer } from '../src/platform/memory/server/embedding/embeddingIndexer';
import { createEmbeddingAutoIndexer } from '../src/platform/memory/server/embedding/embeddingAutoIndexer';
import { createFixtureEmbeddingProvider } from '../src/platform/memory/server/embedding/embeddingProvider';

// 3 Dec 2026: on the installed app the automatic full pass never ended. Each run wrapped from the last source to the
// first, looked at 1,000 sources, reported more work, and the next run came three seconds later: 2 MB read from disk
// every 3 s with nobody at the Mac, and "up to date" was never saved. The pass must end at the last source.
const provider = createFixtureEmbeddingProvider(256), store = new EmbeddingIndexStore(new Database(':memory:'), provider.contract);
const total = 1500, id = (index: number) => `s${String(index).padStart(5, '0')}`;
let looked = 0;
const port = {
  eligibleSources: () => { throw Error('not used by a scan of everything'); },
  sourcesAfter: (after: string, limit: number) => { const rows = Array.from({ length: total }, (_, index) => id(index)).filter(key => key > after).slice(0, limit).map(key => ({ id: key, updatedAt: '2026-11-01T00:00:00.000Z' })); looked += rows.length; return rows; },
  eligibleSourcesByIds: (ids: string[]) => ids.map(sourceId => ({ sourceId, title: sourceId, objectIds: [`o-${sourceId}`], revision: 'r1' })),
  changedSources: (since: unknown) => ({ sourceIds: [], next: since, more: false }),
  recordLeads: (ids: string[]) => ids.map(key => ({ id: key, label: `Record ${key}`, description: `About ${key}` })),
  sourceText: (sourceId: string) => ({ chunks: [{ chunkId: `${sourceId}:0`, chunkIndex: 0, text: `Text of ${sourceId}` }], next: 1, hasMore: false }),
  original: () => null, activeSourceIds: (ids: string[]) => new Set(ids), sourceVersions: (ids: string[]) => new Map(ids.map(key => [key, 'r1'])),
} as never;
const indexer = new EmbeddingIndexer(store, provider, port);
indexer.setEnabled(true);

// A manual "Index next" run still goes on from the first source after the last.
store.setSetting('sourceCursor:' + store.spaceId, id(total - 40));
const manual = await indexer.run(200);
assert.equal(manual.passEnded, undefined, 'a manual run wraps to the first source and goes on');
assert.ok(manual.checked > 40);

// The automatic indexer: timers are fired by hand; leads first, then the full pass.
const timers: Array<{ fn: () => void; ms: number }> = [];
let saved: { marker: string; at: number } | undefined;
const auto = createEmbeddingAutoIndexer({ indexer, provider, allowed: () => true, changeMarker: () => 'm1',
  firstDelayMs: 1, busyDelayMs: 3_000, idleDelayMs: 600_000,
  idleState: { load: () => undefined, save: value => { saved = value; } },
  setTimer: (fn, ms) => { timers.push({ fn, ms }); return {}; }, clearTimer: () => { timers.length = 0; } });
auto.start();
const fire = async () => { const next = timers.shift(); assert.ok(next, 'a next check is always scheduled'); next.fn(); for (let wait = 0; wait < 400 && !timers.length; wait++) await new Promise(resolve => setImmediate(resolve)); return next.ms; };
let ticks = 0;
await fire();
while (auto.status().state !== 'up-to-date' && ticks < 400) { await fire(); ticks++; }
assert.equal(auto.status().state, 'up-to-date', `the full pass ends (${ticks} checks)`);
assert.ok(ticks < 120, `about one run per 25 sources, not an endless walk (${ticks})`);
assert.ok(saved && saved.marker === 'm1', '"up to date" is saved, so a restart does not start a cold pass');
assert.equal(timers[0].ms, 600_000, 'then it checks again in ten minutes, not in three seconds');
for (let index = 0; index < total; index++) assert.equal(store.sourceState(id(index))?.status, 'complete');

// Nothing changed: the next checks read nothing.
looked = 0;
for (let round = 0; round < 3; round++) { assert.equal(await fire(), 600_000); }
assert.equal(looked, 0, 'no source is looked at while the index is up to date and nothing changed');
auto.stop();
console.log('The automatic meaning-index pass ends at the last source and stays quiet until something changes.');
