import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { createDebouncedQuotaSafeStorage } from '../src/store/safeStorage';
import { createProjectedJSONStorage } from '../src/store/projectedJSONStorage';

const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const originalWarn = console.warn;
const warnings: unknown[][] = [];
const data = new Map<string, string>();
let writes = 0;
let failure = '';
let hidden = false;
const win = new EventTarget();
const doc = new EventTarget();
const localStorage: Storage = {
  get length() { return data.size; },
  key: index => [...data.keys()][index] ?? null,
  clear: () => data.clear(),
  removeItem: name => { data.delete(name); },
  getItem: name => data.get(name) ?? null,
  setItem: (name, value) => {
    writes++;
    if (failure) { const error = new Error('synthetic persistence failure'); error.name = failure; throw error; }
    data.set(name, value);
  },
};
Object.defineProperty(win, 'localStorage', { value: localStorage });
Object.defineProperty(doc, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible' });
Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
console.warn = (...args) => { warnings.push(args); };
mock.timers.enable({ apis: ['setTimeout'] });
try {
  let serializations = 0;
  let compactions = 0;
  const storage = createDebouncedQuotaSafeStorage(value => { compactions++; return value; }, 500);
  const adapter = createProjectedJSONStorage(() => storage)!;
  const largeText = 'x'.repeat(2_000_000);
  const snapshot = { toJSON: () => { serializations++; return { content: largeText }; } };
  for (let index = 0; index < 1000; index++) adapter.setItem('app-store', { state: snapshot, version: 13 });
  assert.equal(serializations, 0, 'even oversized snapshots encode zero times on transient updates');
  assert.equal(compactions, 0);
  assert.equal(writes, 0);
  mock.timers.tick(250);
  adapter.setItem('app-store', { state: snapshot, version: 13 });
  mock.timers.tick(250);
  assert.equal(serializations, 1, 'identical projection must not postpone its original flush');
  assert.equal(compactions, 1);
  assert.equal(writes, 1);
  assert.equal(JSON.parse(data.get('app-store')!).state.content, largeText);

  let supersededReads = 0;
  adapter.setItem('app-store', { state: { toJSON: () => { supersededReads++; return { old: true }; } }, version: 13 });
  mock.timers.tick(250);
  adapter.setItem('app-store', { state: { newest: true }, version: 14 });
  mock.timers.tick(250);
  assert.equal(writes, 1, 'changed durable snapshot gets its own debounce interval');
  mock.timers.tick(250);
  assert.equal(supersededReads, 0, 'superseded snapshots must never be serialized');
  assert.deepEqual(JSON.parse(data.get('app-store')!), { state: { newest: true }, version: 14 });

  adapter.setItem('app-store', { state: { pending: ['value'] }, version: 14 });
  const pending = await adapter.getItem('app-store');
  assert.deepEqual(pending, { state: { pending: ['value'] }, version: 14 });
  assert.equal(writes, 2, 'read-your-writes hydration must not write to disk');
  (pending?.state as { pending: string[] }).pending.push('mutated copy');
  win.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(JSON.parse(data.get('app-store')!).state.pending, ['value'], 'hydration still returns a parsed copy');

  for (const event of ['beforeunload', 'visibilitychange']) {
    adapter.setItem('app-store', { state: { event }, version: 14 });
    if (event === 'visibilitychange') { hidden = true; doc.dispatchEvent(new Event(event)); }
    else win.dispatchEvent(new Event(event));
    assert.equal(JSON.parse(data.get('app-store')!).state.event, event);
  }

  const durableBeforeFailure = data.get('app-store');
  failure = 'QuotaExceededError';
  adapter.setItem('app-store', { state: { primary: 'preserved' }, version: 14 });
  mock.timers.tick(500);
  assert.equal(data.get('app-store'), durableBeforeFailure, 'quota failure cannot delete prior durable data');
  failure = '';
  adapter.setItem('app-store', { state: { primary: 'preserved' }, version: 14 });
  mock.timers.tick(500);
  assert.equal(JSON.parse(data.get('app-store')!).state.primary, 'preserved', 'subsequent calls still retry writes');

  failure = 'SecurityError';
  adapter.setItem('app-store', { state: { retry: 'latest' }, version: 14 });
  assert.doesNotThrow(() => mock.timers.tick(500));
  assert.deepEqual(await adapter.getItem('app-store'), { state: { retry: 'latest' }, version: 14 });
  failure = '';
  win.dispatchEvent(new Event('pagehide'));
  assert.equal(JSON.parse(data.get('app-store')!).state.retry, 'latest');

  let serializeFails = true;
  adapter.setItem('app-store', { state: { toJSON: () => {
    if (serializeFails) throw new Error('synthetic serializer failure');
    return { recovered: true };
  } }, version: 14 });
  assert.doesNotThrow(() => mock.timers.tick(500));
  serializeFails = false;
  win.dispatchEvent(new Event('pagehide'));
  assert.equal(JSON.parse(data.get('app-store')!).state.recovered, true);
  assert.ok(warnings.length >= 3, 'failed persistence is diagnosed, not silently accepted');

  adapter.setItem('app-store', { state: { mustNotReturn: true }, version: 14 });
  adapter.removeItem('app-store');
  mock.timers.tick(1000);
  win.dispatchEvent(new Event('pagehide'));
  assert.equal(data.has('app-store'), false, 'remove cancels pending resurrection');
  adapter.setItem('app-store', { state: { cleared: true }, version: 14 });
  storage.clear();
  mock.timers.tick(1000);
  assert.equal(data.size, 0);

  // Ordinary string callers retain their existing last-write-wins contract.
  storage.setItem('plain', '{"first":true}');
  storage.setItem('plain', '{"last":true}');
  assert.equal(storage.getItem('plain'), '{"last":true}');
  mock.timers.tick(500);
  assert.equal(data.get('plain'), '{"last":true}');
} finally {
  mock.timers.reset();
  console.warn = originalWarn;
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
  else Reflect.deleteProperty(globalThis, 'document');
}
console.log('Deferred projected storage batching, lifecycle, hydration and failure-retry contracts passed.');
