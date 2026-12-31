import assert from 'node:assert/strict';
import { createQuotaSafeStorage, createDebouncedQuotaSafeStorage } from '../src/store/safeStorage';

function installMockWindow(localStorage: Storage) {
  const listeners = new Map<string, Set<() => void>>();
  (globalThis as any).window = {
    localStorage,
    addEventListener: (type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    dispatchEvent: (type: string) => {
      listeners.get(type)?.forEach((fn) => fn());
      return true;
    },
  };
  (globalThis as any).document = {
    addEventListener: (type: string, fn: () => void) => {
      if (!listeners.has(`doc:${type}`)) listeners.set(`doc:${type}`, new Set());
      listeners.get(`doc:${type}`)!.add(fn);
    },
    visibilityState: 'visible',
  };
  return {
    firePagehide: () => listeners.get('pagehide')?.forEach((fn) => fn()),
    fireBeforeunload: () => listeners.get('beforeunload')?.forEach((fn) => fn()),
    setHidden: () => {
      (globalThis as any).document.visibilityState = 'hidden';
      listeners.get('doc:visibilitychange')?.forEach((fn) => fn());
    },
  };
}

function createMapStorage(opts?: { throwWhenValueIncludes?: string }): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    getItem: (name: string) => data.get(name) ?? null,
    removeItem: (name: string) => {
      data.delete(name);
    },
    setItem: (name: string, value: string) => {
      if (opts?.throwWhenValueIncludes && value.includes(opts.throwWhenValueIncludes)) {
        const error = new DOMException('QuotaExceededError', 'QuotaExceededError');
        throw error;
      }
      data.set(name, value);
    },
  };
}

// MEM-03: getItem must not delete data when compaction write-back fails
{
  const backing = createMapStorage({ throwWhenValueIncludes: 'compacted' });
  installMockWindow(backing);
  const compact = (value: unknown) => {
    if (value && typeof value === 'object' && 'state' in value) {
      return { ...(value as object), state: { ...(value as { state: object }).state, compacted: true } };
    }
    return value;
  };
  const storage = createQuotaSafeStorage(compact);
  const original = JSON.stringify({ state: { messages: [{ id: '1', text: 'hello' }] }, version: 1 });
  backing.setItem('intel-search-store', original);

  const read = storage.getItem('intel-search-store');
  assert.ok(read, 'getItem returns compacted value even when setItem fails');
  assert.ok(read.includes('compacted'), 'compacted payload returned');
  assert.ok(backing.getItem('intel-search-store'), 'backing store was not deleted on read');
  assert.equal(backing.getItem('intel-search-store'), original, 'original blob preserved when write-back fails');
}

// MEM-01: debounced storage flushes on pagehide and beforeunload
{
  const backing = createMapStorage();
  const events = installMockWindow(backing);
  const storage = createDebouncedQuotaSafeStorage(undefined, 60_000);
  storage.setItem('news-store', JSON.stringify({ state: { topic: 'cyber' } }));

  assert.equal(backing.getItem('news-store'), null, 'not flushed before lifecycle event');
  events.firePagehide();
  assert.ok(backing.getItem('news-store')?.includes('cyber'), 'pagehide flushes pending writes');

  storage.setItem('app-store', JSON.stringify({ state: { theme: 'dark' } }));
  events.fireBeforeunload();
  assert.ok(backing.getItem('app-store')?.includes('dark'), 'beforeunload flushes pending writes');
}

// Node fallback (no window): basic round-trip
{
  delete (globalThis as any).window;
  delete (globalThis as any).document;
  const storage = createQuotaSafeStorage();
  storage.setItem('fallback-test', '{"ok":true}');
  assert.equal(storage.getItem('fallback-test'), '{"ok":true}');
}

// Chromium/WebKit wrappers may surface quota failures as Error-like objects
// instead of a DOMException. These must never crash a feature render.
{
  const backing = createMapStorage();
  backing.setItem = () => {
    const error = new Error('Setting the value exceeded the quota');
    error.name = 'QuotaExceededError';
    throw error;
  };
  installMockWindow(backing);
  const storage = createQuotaSafeStorage();
  assert.doesNotThrow(() => storage.setItem('world-map-location-history-v1', '[{"name":"Austin"}]'));
}

console.log('safeStorage.test.ts passed');
