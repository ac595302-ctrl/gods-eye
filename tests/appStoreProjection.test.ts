import assert from 'node:assert/strict';
import { createAppStorePersistedProjection, useAppStore } from '../src/store/useAppStore';
import { createProjectedJSONStorage, MAX_PROJECTED_JSON_CACHE_CHARS } from '../src/store/projectedJSONStorage';

const projection = createAppStorePersistedProjection();
let contentReads = 0;
const state = {
  settings: useAppStore.getState().settings,
  shortcuts: useAppStore.getState().shortcuts,
  storage: { fixture: [{ id: 'synthetic', type: 'text', timestamp: 1, get content() { contentReads++; return { text: 'evidence' }; } }] },
  archivedStorage: {},
};
const initial = projection(state);
const firstReads = contentReads;
for (let index = 0; index < 1000; index++) assert.equal(projection({ ...state }), initial);
assert.equal(contentReads, firstReads, 'transient root changes do not traverse durable app data');
const settingsUpdate = projection({ ...state, settings: { ...state.settings, temperature: 0.4 } });
assert.notEqual(settingsUpdate, initial);
assert.equal(settingsUpdate.storage, initial.storage, 'settings edits reuse unchanged compacted storage');
assert.equal(contentReads, firstReads);
const readerPreferences = projection({ ...state, settings: { ...state.settings, readerAnalysis: { provider: 'codex', model: 'gpt-6-luna', effort: 'medium' } } });
assert.deepEqual(readerPreferences.settings.readerAnalysis, { provider: 'codex', model: 'gpt-6-luna', effort: 'medium' });
assert.equal(readerPreferences.settings.aiProvider, state.settings.aiProvider, 'Reader routing does not change the legacy API provider');
const changed = projection({ ...state, storage: { fixture: [{ id: 'synthetic', type: 'text', timestamp: 2, content: { text: 'changed' } }] } });
assert.equal(changed.storage.fixture[0].content.text, 'changed');
const sanitized = projection({ ...state, settings: { ...state.settings, groqApiKey: 'synthetic-secret', openRouterApiKey: 'synthetic-secret' } as typeof state.settings });
assert.equal('groqApiKey' in sanitized.settings, false);
assert.equal('openRouterApiKey' in sanitized.settings, false);
const beforeNamespaceUpdate = contentReads;
const namespaceUpdate = projection({ ...state, storage: { ...state.storage, another: [{ id: 'new', type: 'text', timestamp: 1, content: 'new namespace' }] } });
assert.equal(namespaceUpdate.storage.fixture, sanitized.storage.fixture);
assert.equal(contentReads, beforeNamespaceUpdate, 'one namespace update does not recompact unchanged namespaces');
assert.equal(namespaceUpdate.storage.another[0].content, 'new namespace');
const afterRemoval = projection({ ...state, storage: { fixture: state.storage.fixture } });
assert.equal('another' in afterRemoval.storage, false, 'removed namespaces are not retained by the one-snapshot cache');

let serializations = 0;
let writes = 0;
let rejectWrite = false;
const values = new Map<string, string>();
const adapter = createProjectedJSONStorage<{ toJSON: () => { fixture: string } }>(() => ({
  getItem: name => values.get(name) ?? null,
  removeItem: name => { values.delete(name); },
  setItem: (name, value) => {
    writes++;
    if (rejectWrite) throw new Error('synthetic write failure');
    values.set(name, value);
  },
}))!;
const durable = { toJSON: () => { serializations++; return { fixture: 'preserved' }; } };
for (let index = 0; index < 1000; index++) adapter.setItem('app-store', { state: durable, version: 13 });
assert.equal(serializations, 1);
assert.equal(writes, 1000, 'serialization reuse must not suppress retries or backing persistence semantics');
rejectWrite = true;
assert.throws(() => adapter.setItem('app-store', { state: durable, version: 13 }), /write failure/);
rejectWrite = false;
adapter.setItem('app-store', { state: durable, version: 13 });
assert.equal(writes, 1002);
adapter.setItem('app-store', { state: durable, version: 14 });
assert.equal(serializations, 2, 'version changes invalidate serialization');
adapter.removeItem('app-store');
adapter.setItem('app-store', { state: durable, version: 14 });
assert.equal(serializations, 3);
await adapter.getItem('app-store');
adapter.setItem('app-store', { state: durable, version: 14 });
assert.equal(serializations, 4, 'rehydration discards memoized state');
const oversized = { toJSON: () => { serializations++; return { fixture: 'x'.repeat(MAX_PROJECTED_JSON_CACHE_CHARS) }; } };
adapter.setItem('app-store', { state: oversized, version: 14 });
adapter.setItem('app-store', { state: oversized, version: 14 });
assert.equal(serializations, 6, 'oversized serialization is written normally but not retained');
assert.equal(JSON.parse(values.get('app-store')!).state.fixture.length, MAX_PROJECTED_JSON_CACHE_CHARS);
assert.equal(createProjectedJSONStorage(() => { throw new Error('storage unavailable'); }), undefined);

console.log('App-store durable projection and one-entry serialization reuse contracts passed.');
