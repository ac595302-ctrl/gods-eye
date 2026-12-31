import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { createDebouncedQuotaSafeStorage } from '../src/store/safeStorage';
import { createProjectedJSONStorage } from '../src/store/projectedJSONStorage';

const win = new EventTarget(), doc = new EventTarget();
const data = new Map<string, string>();
let writes = 0, reads = 0, limit = Infinity, fail = '';
const localStorage: Storage = {
  get length() { return data.size; },
  key: index => [...data.keys()][index] ?? null,
  clear: () => data.clear(),
  removeItem: name => { data.delete(name); },
  getItem: name => { reads++; return data.get(name) ?? null; },
  setItem: (name, value) => {
    writes++;
    if (fail || value.length > limit) {
      const error = new Error('synthetic backing write failed');
      error.name = fail || 'QuotaExceededError';
      throw error;
    }
    data.set(name, value);
  },
};
Object.defineProperty(win, 'localStorage', { value: localStorage });
Object.defineProperty(doc, 'visibilityState', { value: 'visible' });
const originalWarn = console.warn;
console.warn = () => undefined;
Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true });
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const storage = createDebouncedQuotaSafeStorage(undefined, 500);
  let serializations = 0;
  const adapter = createProjectedJSONStorage<any>(() => storage, undefined, { reuseRetainedProjection: true })!;
  const stable = { toJSON() { serializations++; return { value: 'first' }; } };
  adapter.setItem('fixture', { state: stable, version: 1 });
  mock.timers.tick(500);
  assert.equal(serializations, 1);
  const initialWrites = writes;
  const initialReads = reads;
  for (let i = 0; i < 100; i++) adapter.setItem('fixture', { state: stable, version: 1 });
  assert.equal(reads, initialReads, 'transient actions must not synchronously probe backing storage');
  mock.timers.tick(500);
  assert.equal(serializations, 1);
  assert.equal(writes, initialWrites);
  assert.equal(reads, initialReads + 1);
  data.delete('fixture');
  adapter.setItem('fixture', { state: stable, version: 1 });
  mock.timers.tick(500);
  assert.equal(serializations, 2, 'missing storage key must use ordinary serialization and recovery');
  assert.equal(JSON.parse(data.get('fixture')!).state.value, 'first');

  adapter.setItem('fixture', { state: stable, version: 1 });
  data.set('fixture', JSON.stringify({ state: { value: 'other window' }, version: 1 }));
  assert.deepEqual(await adapter.getItem('fixture'), { state: { value: 'other window' }, version: 1 });
  mock.timers.tick(500);
  assert.equal(JSON.parse(data.get('fixture')!).state.value, 'other window', 'redundant own queued write must not restore stale data');
  const changed = { value: 'unsaved local change' };
  adapter.setItem('fixture', { state: changed, version: 1 });
  data.set('fixture', JSON.stringify({ state: { value: 'concurrent external change' }, version: 1 }));
  assert.deepEqual(await adapter.getItem('fixture'), { state: changed, version: 1 }, 'actual unsaved changes retain read-your-writes');
  mock.timers.tick(500);
  assert.deepEqual(JSON.parse(data.get('fixture')!).state, changed);

  const trim = { items: ['must keep'], events: ['x'.repeat(2000)] };
  limit = 200;
  adapter.setItem('fixture', { state: trim, version: 1 });
  mock.timers.tick(500);
  assert.deepEqual(JSON.parse(data.get('fixture')!).state, { items: ['must keep'], events: [] });
  limit = Infinity;
  adapter.setItem('fixture', { state: trim, version: 1 });
  mock.timers.tick(500);
  assert.deepEqual(JSON.parse(data.get('fixture')!).state, trim, 'a trimmed emergency save must not be considered an exact commit');

  const failed = { value: 'must retry' };
  const beforeFailure = data.get('fixture');
  for (const error of ['QuotaExceededError', 'SecurityError']) {
    fail = error;
    adapter.setItem('fixture', { state: failed, version: 2 });
    mock.timers.tick(500);
    assert.equal(data.get('fixture'), beforeFailure);
  }
  fail = '';
  adapter.setItem('fixture', { state: failed, version: 2 });
  mock.timers.tick(500);
  assert.deepEqual(JSON.parse(data.get('fixture')!).state, failed);
  adapter.setItem('fixture', { state: failed, version: 2 });
  storage.clear();
  mock.timers.tick(500);
  assert.equal(data.size, 0);
  adapter.setItem('fixture', { state: failed, version: 2 });
  mock.timers.tick(500);
  assert.deepEqual(JSON.parse(data.get('fixture')!).state, failed);
  adapter.removeItem('fixture');
  adapter.setItem('fixture', { state: failed, version: 2 });
  mock.timers.tick(500);
  assert.deepEqual(JSON.parse(data.get('fixture')!).state, failed);

  // The live app store follows another session's durable changes without
  // replacing this session's frames or hiding/restoring its own controls.
  const { useAppStore } = await import('../src/store/useAppStore');
  const windows = [{
    id: 'local', type: 'notepad', title: 'Local note', isMinimized: false, isMaximized: false,
    position: { x: 10, y: 20 }, size: { width: 700, height: 500 }, zIndex: 14,
  }];
  useAppStore.setState({ windows, activeWindowId: 'local', nextZIndex: 15, privacyBlur: true, customLogo: 'fixture-local-logo' });
  mock.timers.tick(500);
  const external = JSON.parse(data.get('app-store')!);
  external.state.settings.temperature = .19;
  useAppStore.getState().updateWindow('local', { position: { x: 55, y: 20 } });
  const ownWindows = useAppStore.getState().windows;
  data.set('app-store', JSON.stringify(external));
  const event = new Event('storage');
  Object.defineProperties(event, { key: { value: 'app-store' }, storageArea: { value: localStorage } });
  win.dispatchEvent(event);
  assert.equal(useAppStore.getState().settings.temperature, .19);
  assert.equal(useAppStore.getState().windows, ownWindows);
  assert.equal(useAppStore.getState().activeWindowId, 'local');
  assert.equal(useAppStore.getState().nextZIndex, 15);
  assert.equal(useAppStore.getState().privacyBlur, true);
  assert.equal(useAppStore.getState().customLogo, 'fixture-local-logo');
  mock.timers.tick(500);
  assert.equal(JSON.parse(data.get('app-store')!).state.settings.temperature, .19);
} finally {
  mock.timers.reset();
  console.warn = originalWarn;
}
console.log('Opt-in committed projection reuse, exact acknowledgement, retention, recovery and cross-window reads passed.');
