import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import { createWorldMemoryIngressEnvelope } from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import { sanitizeWorldMemoryLabel } from '../src/features/unified-memory/runtime/worldMemoryEngine';
import { APP_MEMORY_RECORD_TYPES } from '../src/shared/memoryRecordContracts';
import { planAppMemoryWrite } from '../src/platform/memory/adapter/appDataAdapter';
import { memoryAdapterFeatureForSource } from '../src/shared/memoryAdapterContracts';
import {
  SEARCH_HISTORY_FEATURES, SEARCH_HISTORY_LIMIT, clearSearchHistory, flushSearchHistory, normalizeSearchKey, readSearchHistoryState, recentSearches,
  recordSearch, removeSearch, resetSearchHistoryForTests, searchHistoryDetail, searchHistoryEntries, searchHistoryRecordId, searchHistorySource,
  setSearchHistoryEnabled, setSearchHistoryMemory, type SearchHistoryEntry,
} from '../src/features/unified-memory/searchHistory/searchHistory';

// Search history (owner, 6 Dec 2026): searches per feature in Unified Memory, with how often and the record opened from
// each; off overall or per feature; clear per feature and overall.
const writes: Array<{ source: string; entry: SearchHistoryEntry }> = [], withdrawn: Array<{ source: string; id: string }> = [];
setSearchHistoryMemory({ write: async (source, entry) => { writes.push({ source, entry: structuredClone(entry) }); }, withdraw: async (source, id) => { withdrawn.push({ source, id }); } });
resetSearchHistoryForTests();
const t0 = Date.UTC(2026, 11, 6, 12);

// Every history host writes through its own Memory adapter source, so the feature's "Saves" switch applies.
for (const feature of SEARCH_HISTORY_FEATURES) assert.equal(memoryAdapterFeatureForSource(searchHistorySource(feature))?.id !== undefined, true, `${feature.id} maps to an adapter feature`);
assert.equal(memoryAdapterFeatureForSource('global-feed-search-history')?.id, 'global-feed');

// One entry per feature and normalized words; the count rises, the newest words are kept.
recordSearch('global-feed', '  Port  strike ', undefined, t0);
recordSearch('global-feed', 'port strike', undefined, t0 + 60_000 * 5);
recordSearch('global-feed', 'Ukraine grain', undefined, t0 + 60_000 * 6);
recordSearch('neural-map', 'port strike', undefined, t0 + 60_000 * 7);
let feed = searchHistoryEntries('global-feed');
assert.deepEqual(feed.map((entry) => [entry.query, entry.count]), [['Ukraine grain', 1], ['port strike', 2]]);
assert.equal(feed[1].firstAt, t0);
assert.equal(searchHistoryEntries('neural-map').length, 1, 'features keep their own history');
assert.equal(normalizeSearchKey('  Port  STRIKE '), 'port strike');

// Opening a record from the search keeps it with the search, without counting a second search.
recordSearch('global-feed', 'port strike', { id: 'wmobj_port', label: 'Port of Rotterdam' }, t0 + 60_000 * 5 + 10_000);
feed = searchHistoryEntries('global-feed');
assert.equal(feed[0].query, 'port strike');
assert.equal(feed[0].count, 2);
assert.deepEqual(feed[0].related, [{ id: 'wmobj_port', label: 'Port of Rotterdam' }]);
assert.equal(searchHistoryDetail(feed[0], t0 + 60_000 * 65), 'Searched 2 times · 1 h ago');

// Too short or unknown hosts are not kept.
recordSearch('global-feed', 'a', undefined, t0); recordSearch('not-a-host', 'port strike', undefined, t0);
assert.equal(searchHistoryEntries('global-feed').length, 2);

// Recent rows: newest first when empty; matching other searches when typing.
assert.deepEqual(recentSearches('global-feed', '', 8).map((entry) => entry.query), ['port strike', 'Ukraine grain']);
assert.deepEqual(recentSearches('global-feed', 'grai', 3).map((entry) => entry.query), ['Ukraine grain']);
assert.deepEqual(recentSearches('global-feed', 'port strike', 3), [], 'the same words are not suggested back');

// Memory: one write per changed search after the quiet delay, under a stable id and the feature's source.
flushSearchHistory();
const sources = writes.map((write) => `${write.source}:${write.entry.key}`).sort();
assert.deepEqual(sources, ['global-feed-search-history:port strike', 'global-feed-search-history:ukraine grain', 'neural-map-search-history:port strike']);
assert.equal(writes.find((write) => write.entry.key === 'port strike' && write.source.startsWith('global'))?.entry.count, 2);
const named = (key: string, firstAt = t0) => searchHistoryRecordId({ key, firstAt, own: true });
assert.equal(named('port strike'), named('port strike'));
assert.notEqual(named('port strike'), named('port strikes'));
assert.equal(searchHistoryRecordId({ key: 'port strike', firstAt: t0 }), named('port strike').split('-')[0], 'an entry kept by an earlier build keeps its record');

// A record that gives an earlier time (a look-up saved after it was kept) is a newer version for Memory, not an older one.
recordSearch('tactical-tools', 'example.com', undefined, t0 + 5, 'domain');
recordSearch('tactical-tools', 'example.com', { id: 'wmobj_saved', label: 'example.com' }, t0 + 4, 'domain');
const kept = searchHistoryEntries('tactical-tools')[0];
assert.deepEqual([kept.lastAt, kept.count, kept.related.length], [t0 + 6, 1, 1]);
removeSearch('tactical-tools', kept.key); flushSearchHistory(); writes.length = 0;

// The record is a typed search_history record, kept to models on this Mac even when the feature lets research read.
assert.deepEqual(APP_MEMORY_RECORD_TYPES.search_history, { kind: 'dataset', label: 'Search history' });
const plan = planAppMemoryWrite('global-feed-search-history', { id: named('port strike'), type: 'search_history', timestamp: t0, content: { title: 'Search in Global Feed: port strike', data: { query: 'port strike', count: 2 } },
  memoryContract: { record: 'search_history', labels: ['Search history', 'Global Feed'], sensitivity: 'internal', policy: { modelProcessing: 'local_only', exportPolicy: 'restricted' } } });
assert.equal(plan.mode, 'retained');
if (plan.mode === 'retained') {
  assert.equal(plan.packet.id, `wm_app_data_global-feed-search-history_${named('port strike')}`);
  assert.equal(plan.packet.policy?.modelProcessing, 'local_only');
  assert.equal((plan.packet.metadata as Record<string, unknown>).recordType, 'search_history');
}

// Remove one row: gone here and withdrawn from Memory.
removeSearch('global-feed', 'ukraine grain');
assert.deepEqual(searchHistoryEntries('global-feed').map((entry) => entry.key), ['port strike']);
assert.deepEqual(withdrawn.at(-1), { source: 'global-feed-search-history', id: named('ukraine grain', t0 + 60_000 * 6) });
// The same words again: a record of their own, because Memory never writes a removed one again (it was refused, and the
// app warned that a change was waiting).
writes.length = 0;
recordSearch('global-feed', 'Ukraine grain', undefined, t0 + 60_000 * 8); flushSearchHistory();
assert.equal(searchHistoryRecordId(writes[0].entry), named('ukraine grain', t0 + 60_000 * 8));
removeSearch('global-feed', 'ukraine grain');

// Off for one feature: nothing new is kept and its rows are hidden; others go on. Kept searches stay until cleared.
setSearchHistoryEnabled(false, 'global-feed');
recordSearch('global-feed', 'shipping rates', undefined, t0 + 60_000 * 9);
assert.deepEqual(searchHistoryEntries('global-feed'), []);
recordSearch('neural-map', 'shipping rates', undefined, t0 + 60_000 * 9);
assert.equal(searchHistoryEntries('neural-map').length, 2);
setSearchHistoryEnabled(true, 'global-feed');
assert.deepEqual(searchHistoryEntries('global-feed').map((entry) => entry.key), ['port strike']);

// Off overall: nothing is kept anywhere; turning one feature on turns history on again.
setSearchHistoryEnabled(false);
recordSearch('neural-map', 'container ships', undefined, t0 + 60_000 * 10);
assert.deepEqual(searchHistoryEntries('neural-map'), []);
setSearchHistoryEnabled(true, 'neural-map');
assert.equal(searchHistoryEntries('neural-map').length, 2);

// The declared bound: the oldest search past the limit leaves the list and Memory.
writes.length = 0; withdrawn.length = 0;
for (let index = 0; index < SEARCH_HISTORY_LIMIT; index++) recordSearch('world-map', `place ${index}`, undefined, t0 + index * 1000);
assert.equal(searchHistoryEntries('world-map').length, SEARCH_HISTORY_LIMIT);
recordSearch('world-map', 'one more place', undefined, t0 + 10_000_000);
assert.equal(searchHistoryEntries('world-map').length, SEARCH_HISTORY_LIMIT);
assert.deepEqual(withdrawn, [{ source: 'world-map-search-history', id: named('place 0') }]);

// Clear one feature, then all: every kept search is withdrawn; a queued write for a cleared search is not sent.
recordSearch('files', 'grain contracts', undefined, t0 + 20_000_000);
withdrawn.length = 0; writes.length = 0;
clearSearchHistory('world-map');
assert.equal(withdrawn.length, SEARCH_HISTORY_LIMIT);
assert.equal(searchHistoryEntries('world-map').length, 0);
assert.equal(searchHistoryEntries('files').length, 1);
clearSearchHistory();
flushSearchHistory();
assert.deepEqual(writes, [], 'nothing cleared is written afterwards');
for (const feature of SEARCH_HISTORY_FEATURES) assert.equal(searchHistoryEntries(feature.id).length, 0);

// Stored state is validated: unknown hosts, empty words and bad times are dropped, never guessed.
const read = readSearchHistoryState(JSON.stringify({ version: 1, enabled: true, features: { 'global-feed': { enabled: true, entries: [{ query: 'Port strike', count: 3, firstAt: 1, lastAt: 2, related: [{ id: 'x', label: 'X' }, { id: '', label: 'no id' }] }, { query: '', lastAt: 5 }, { query: 'no time' }] }, evil: { entries: [{ query: 'x', lastAt: 1 }] } } }));
assert.deepEqual(Object.keys(read.features), ['global-feed']);
assert.deepEqual(read.features['global-feed'].entries, [{ query: 'Port strike', key: 'port strike', count: 3, firstAt: 1, lastAt: 2, related: [{ id: 'x', label: 'X' }] }]);
assert.equal(readSearchHistoryState('{not json').features['global-feed'], undefined);

// A save already paused with a title Memory cannot read (a long one-word query) is kept when resumed, under a short
// title: Resume resends the same packet, so refusing it never cleared.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-search-history-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'), GODS_EYE_WORLD_MEMORY_KEY: 'search-history-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
try {
  const long = '1234567890'.repeat(20);
  const paused = planAppMemoryWrite('neural-map-search-history', { id: 'qpaused', type: 'search_history', timestamp: t0,
    content: { title: `Search in Neural Map: ${long}`, data: { query: long, featureLabel: 'Neural Map' } }, memoryContract: { record: 'search_history' } });
  assert.equal(paused.mode, 'retained');
  if (paused.mode === 'retained') {
    const kept = store.retainLibraryCapture(createWorldMemoryIngressEnvelope(paused.packet)) as { objectId?: string };
    assert.equal(store.getWorldMemoryObject(kept.objectId!)?.displayLabel, 'Long search in Neural Map');
  }
} finally { fs.rmSync(root, { recursive: true, force: true }); }

// New writes already send a title Memory accepts: the default write names a too-long one by its feature.
assert.equal(sanitizeWorldMemoryLabel(`Search in Neural Map: ${'port strike '.repeat(30).trim().slice(0, 200)}`, 220), '');
assert.match(fs.readFileSync(new URL('../src/features/unified-memory/searchHistory/searchHistory.ts', import.meta.url), 'utf8'), /sanitizeWorldMemoryLabel\(`Search in \$\{feature\.label\}: \$\{entry\.query\}`, 220\) \|\| `Long search in/);
console.log('searchHistory: ok');
