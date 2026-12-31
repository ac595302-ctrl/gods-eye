import assert from 'node:assert/strict';
import { mock } from 'node:test';

const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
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
mock.timers.enable({ apis: ['setTimeout'] });

let serializations = 0;
JSON.stringify = ((...args: unknown[]) => {
  const value = args[0] as { state?: { events?: unknown[] } } | undefined;
  if (Array.isArray(value?.state?.events)) serializations++;
  return Reflect.apply(originalStringify, JSON, args);
}) as typeof JSON.stringify;

try {
  const { useFlashWireStore } = await import('../src/store/useFlashWireStore');
  const events = Array.from({ length: 20 }, (_, index) => ({
    id: `event-${index}`, title: `Event ${index}`, summary: 'x'.repeat(1_600), source: 'fixture',
    sourceType: 'news' as const, url: `https://example.test/${index}`, timestamp: 100 - index,
  }));
  useFlashWireStore.getState().setEvents(events);
  win.dispatchEvent(new Event('pagehide'));
  serializations = 0;
  writes = 0;

  for (let index = 0; index < 100; index++) {
    useFlashWireStore.getState().setFetching(index % 2 === 0);
    useFlashWireStore.getState().setOpenSecretsStatus({ state: index % 2 === 0 ? 'loading' : 'fresh', checkedAt: index });
  }
  assert.equal(serializations, 0, 'transient Wire status churn does not encode the durable event projection in the foreground');
  assert.equal(writes, 0);
  mock.timers.tick(499);
  assert.equal(writes, 0);
  mock.timers.tick(1);
  assert.equal(writes, 1);
  assert.equal(serializations, 2, 'one deferred projection encode plus one backing compaction encode is required');
  const persisted = JSON.parse(data.get('flash-wire-storage')!);
  assert.equal(persisted.state.events.length, 20);
  assert.equal(persisted.state.isFetching, false, 'the existing compactor persists only the safe idle value');
  assert.equal('openSecretsStatus' in persisted.state, false);

  const durable = data.get('flash-wire-storage');
  failWrites = true;
  useFlashWireStore.getState().updateAssessment('event-0', 'quota attempt');
  mock.timers.tick(500);
  assert.equal(data.get('flash-wire-storage'), durable, 'quota failure retains the prior durable Wire snapshot');

  failWrites = false;
  useFlashWireStore.getState().updateAssessment('event-0', 'recovered');
  win.dispatchEvent(new Event('pagehide'));
  assert.equal(JSON.parse(data.get('flash-wire-storage')!).state.events[0].aiAssessment, 'recovered');
  await useFlashWireStore.persist.rehydrate();
  assert.equal(useFlashWireStore.getState().events[0].aiAssessment, 'recovered');

  // A pre-cutover browser snapshot may still contain private connector content.
  // Hydration must show neither it nor a re-enabled private polling source.
  const legacy = JSON.parse(data.get('flash-wire-storage')!);
  legacy.state.events.push({
    id: 'old-mail', title: 'Private mail', summary: 'private', source: 'Gmail',
    sourceType: 'email', url: 'https://mail.google.com/mail/u/0/#inbox/old-mail', timestamp: 101,
  });
  legacy.state.events.push({
    id: 'old-x', title: 'Private timeline', summary: 'private', source: 'X',
    sourceType: 'twitter', url: 'https://x.com/example/status/1', timestamp: 102,
  });
  legacy.state.connectedSources.email = true;
  legacy.state.connectedSources.twitter = true;
  legacy.state.gmailAccountEmail = 'old@example.test';
  legacy.state.xUsername = 'old_account';
  data.set('flash-wire-storage', originalStringify(legacy));
  await useFlashWireStore.persist.rehydrate();
  const hydrated = useFlashWireStore.getState();
  assert.equal(hydrated.events.some((event) => event.sourceType === 'email' || event.sourceType === 'twitter'), false);
  assert.equal(hydrated.connectedSources.email, false);
  assert.equal(hydrated.connectedSources.twitter, false);
  assert.equal(hydrated.gmailAccountEmail, null);
  assert.equal(hydrated.xUsername, null);
} finally {
  JSON.stringify = originalStringify;
  mock.timers.reset();
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
  else Reflect.deleteProperty(globalThis, 'document');
}

console.log('Flash Wire defers transient-status encoding and preserves durable events, quota recovery, and reload state.');
