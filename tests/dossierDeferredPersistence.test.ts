import assert from 'node:assert/strict';
import { mock } from 'node:test';

const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const oldCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
const originalStringify = JSON.stringify;
const data = new Map<string, string>();
let writes = 0;
let failWrites = false;
const win = new EventTarget();
const doc = new EventTarget();
const storage: Storage = {
  get length() { return data.size; },
  key: index => [...data.keys()][index] ?? null,
  getItem: key => data.get(key) ?? null,
  removeItem: key => { data.delete(key); },
  clear: () => { data.clear(); },
  setItem: (key, value) => {
    if (failWrites) {
      const error = new Error('synthetic quota full');
      error.name = 'QuotaExceededError';
      throw error;
    }
    writes++;
    data.set(key, value);
  },
};
Object.defineProperty(win, 'localStorage', { value: storage });
Object.defineProperty(doc, 'visibilityState', { value: 'visible' });
Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
let uuid = 0;
Object.defineProperty(globalThis, 'crypto', { value: { randomUUID: () => `fixture-${++uuid}` }, configurable: true });
mock.timers.enable({ apis: ['setTimeout'] });

let serializations = 0;
JSON.stringify = ((...args: unknown[]) => {
  const value = args[0] as { state?: { sessions?: unknown[] } } | undefined;
  if (Array.isArray(value?.state?.sessions)) serializations++;
  return Reflect.apply(originalStringify, JSON, args);
}) as typeof JSON.stringify;

try {
  const { useDossierStore } = await import('../src/store/useDossierStore');
  for (let index = 0; index < 11; index++) {
    useDossierStore.getState().createSession({
      title: `Session ${index}`,
      targetName: `Target ${index}`,
      prompt: 'x'.repeat(24_000),
    }, true);
  }
  win.dispatchEvent(new Event('pagehide'));
  serializations = 0;
  writes = 0;

  for (let index = 0; index < 100; index++) useDossierStore.getState().setPrompt('p'.repeat(index + 1));
  assert.equal(serializations, 0, 'Dossier prompt edits do not encode discarded session projections in the foreground');
  assert.equal(writes, 0);
  mock.timers.tick(399);
  assert.equal(writes, 0);
  mock.timers.tick(1);
  assert.equal(writes, 1);
  assert.equal(serializations, 2, 'one deferred projection encode plus one backing compaction encode is required');
  const persisted = JSON.parse(data.get('dossier-builder-store')!);
  assert.equal(persisted.state.prompt, 'p'.repeat(100));
  assert.equal(persisted.state.sessions.length, 12, 'the existing persisted session bound is preserved');

  const durable = data.get('dossier-builder-store');
  failWrites = true;
  useDossierStore.getState().setPrompt('quota attempt');
  mock.timers.tick(400);
  assert.equal(data.get('dossier-builder-store'), durable, 'quota failure retains the prior durable Dossier snapshot');

  failWrites = false;
  useDossierStore.getState().setPrompt('recovered');
  win.dispatchEvent(new Event('pagehide'));
  assert.equal(JSON.parse(data.get('dossier-builder-store')!).state.prompt, 'recovered');
  await useDossierStore.persist.rehydrate();
  assert.equal(useDossierStore.getState().prompt, 'recovered');
  assert.equal(useDossierStore.getState().sessions.length, 12);
} finally {
  JSON.stringify = originalStringify;
  mock.timers.reset();
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
  else Reflect.deleteProperty(globalThis, 'document');
  if (oldCrypto) Object.defineProperty(globalThis, 'crypto', oldCrypto);
  else Reflect.deleteProperty(globalThis, 'crypto');
}

console.log('Dossier defers prompt encoding and preserves lifecycle flush, quota recovery, session bounds, and reload state.');
