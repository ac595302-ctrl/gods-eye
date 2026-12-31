import assert from 'node:assert/strict';
import { mock } from 'node:test';
import type { NewsMapLayer } from '../src/store/useNewsMapLayerStore';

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
  const value = args[0] as { state?: { layers?: unknown[] } } | undefined;
  if (Array.isArray(value?.state?.layers)) serializations++;
  return Reflect.apply(originalStringify, JSON, args);
}) as typeof JSON.stringify;

try {
  const { useNewsMapLayerStore } = await import('../src/store/useNewsMapLayerStore');
  const articles = Array.from({ length: 140 }, (_, index) => ({
    id: `article-${index}`,
    title: `Article ${index}`,
    contentSnippet: 'c'.repeat(2_000),
    url: `https://example.test/${index}`,
    link: `https://example.test/${index}`,
    source: 'Fixture News',
    image: '',
    pubDate: new Date(index).toISOString(),
    embedding: [1, 2, 3],
  }));
  const layers: NewsMapLayer[] = Array.from({ length: 12 }, (_, index) => ({
    id: `layer-${index}`,
    name: `Layer ${index}`,
    query: 'fixture',
    locationName: 'Fixture Place',
    lat: index,
    lng: index,
    region: 'global',
    color: '#00ffff',
    enabled: true,
    articles,
    createdAt: index,
    updatedAt: index,
  }));
  useNewsMapLayerStore.setState({ layers });
  win.dispatchEvent(new Event('pagehide'));
  serializations = 0;
  writes = 0;

  for (let index = 0; index < 100; index++) useNewsMapLayerStore.getState().toggleLayer(`layer-${index % 12}`);
  assert.equal(serializations, 0, 'map-layer toggles do not encode retained article snapshots in the foreground');
  assert.equal(writes, 0);
  mock.timers.tick(499);
  assert.equal(writes, 0);
  mock.timers.tick(1);
  assert.equal(writes, 1);
  assert.equal(serializations, 2, 'one deferred projection encode plus one backing compaction encode is required');
  const persisted = JSON.parse(data.get('news-map-layers-storage')!);
  assert.equal(persisted.state.layers.length, 12);
  assert.equal(persisted.state.layers[0].articles.length, 120, 'the existing persisted article cap is preserved');
  assert.equal('embedding' in persisted.state.layers[0].articles[0], false, 'embeddings remain excluded');
  assert.equal(persisted.state.layers[0].articles[0].contentSnippet.length, 1614, 'the existing text truncation marker is preserved');

  const durable = data.get('news-map-layers-storage');
  failWrites = true;
  useNewsMapLayerStore.getState().toggleLayer('layer-0');
  mock.timers.tick(500);
  assert.equal(data.get('news-map-layers-storage'), durable, 'quota failure retains the prior durable map-layer snapshot');

  failWrites = false;
  useNewsMapLayerStore.getState().updateLayer('layer-0', { name: 'Recovered Layer' });
  win.dispatchEvent(new Event('pagehide'));
  assert.equal(JSON.parse(data.get('news-map-layers-storage')!).state.layers[0].name, 'Recovered Layer');
  await useNewsMapLayerStore.persist.rehydrate();
  assert.equal(useNewsMapLayerStore.getState().layers[0].name, 'Recovered Layer');
  assert.equal(useNewsMapLayerStore.getState().layers[0].articles.length, 120);
} finally {
  JSON.stringify = originalStringify;
  mock.timers.reset();
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
  else Reflect.deleteProperty(globalThis, 'document');
}

console.log('News Map layers defer article encoding and preserve compaction, lifecycle flush, quota recovery, and reload state.');
