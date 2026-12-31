import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type { MemoryMapLayer } from '../src/shared/memoryMapLayer';

const dom = new JSDOM('<div id="map"></div>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
const globals = ['window', 'document', 'localStorage', 'navigator', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
const previous = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
  localStorage: dom.window.localStorage, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { useRestoredWatchReadPriority, RESTORED_WATCH_HEAD_START_MS } = await import('../src/features/world-map/ui/useRestoredWatchReadPriority');
const { useMemoryMapLayers } = await import('../src/features/world-map/ui/useMemoryMapLayers');
const { usePrimaryMapNews } = await import('../src/features/world-map/ui/usePrimaryMapNews');
const { WorldMapLiveLayerLoader } = await import('../src/features/world-map/ui/liveLayerLoader');
const { ScreenShownContext } = await import('../src/platform/sessions/screenShown');
const { intelRuntimeClient } = await import('../src/application/clients/intelRuntimeClient');
const { buildMemoryMapLayer, MEMORY_MAP_LAYER_FEATURE } = await import('../src/shared/memoryMapLayer');
const { appDataSourceId } = await import('../src/platform/memory/adapter/appDataAdapter');
const { clearNewsFeedClientForTests } = await import('../src/utils/newsFeedClient');

// Deterministic wall-clock and animation-frame witnesses. A watch can take a long
// time or fail while other map reads remain useful; the window is a one-time budget.
let nextTimer = 100_000, nextFrame = 0;
const timers = new Map<number, () => void>(), frames = new Map<number, FrameRequestCallback>();
const nativeTimeout = dom.window.setTimeout.bind(dom.window), nativeClear = dom.window.clearTimeout.bind(dom.window);
dom.window.setTimeout = ((callback: () => void, delay?: number) => {
  if (delay !== RESTORED_WATCH_HEAD_START_MS) return nativeTimeout(callback, delay);
  const id = ++nextTimer; timers.set(id, callback); return id;
}) as typeof dom.window.setTimeout;
dom.window.clearTimeout = (id?: number) => { if (id !== undefined && id > 100_000) timers.delete(id); else nativeClear(id); };
dom.window.requestAnimationFrame = callback => { const id = ++nextFrame; frames.set(id, callback); return id; };
dom.window.cancelAnimationFrame = id => { frames.delete(id); };
const pump = async () => {
  for (let frame = 0; frame < 4; frame++) await act(async () => {
    const queued = [...frames.values()]; frames.clear(); queued.forEach(callback => callback(0));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
};
const layer = buildMemoryMapLayer({ id: 'layer-1', name: 'Synthetic layer', scope: 'synthetic', nodes: [], links: [], now: new Date('2026-12-28') });
const catalogSource = appDataSourceId(MEMORY_MAP_LAYER_FEATURE, layer.id);
let catalogReads = 0;
const originalList = intelRuntimeClient.listWorldMemoryObjects;
intelRuntimeClient.listWorldMemoryObjects = async input => {
  assert.deepEqual(input?.provenance?.apps, [MEMORY_MAP_LAYER_FEATURE]);
  assert.equal(input?.policyProfile, 'operator-catalog');
  catalogReads++;
  return {
    total: 1, hasMore: false, relations: [], graphRevision: 1,
    policyProfile: 'operator-catalog', policyFingerprint: 'synthetic',
    objects: [{
      id: 'record-1', canonicalKey: catalogSource, kind: 'dataset', subtype: 'map-layer',
      displayLabel: layer.name, normalizedLabel: layer.name.toLowerCase(), description: '',
      aliases: [], identifiers: {}, epistemicClass: 'observed', quarantineStatus: 'clear',
      sensitivity: 'internal', confidence: 0, confidenceMode: 'shadow', calibratedProbability: false,
      reviewStatus: 'unreviewed', sourceCount: 1, createdAt: layer.createdAt, updatedAt: layer.createdAt,
      revision: 1, metadata: { originSourceId: catalogSource, payloadNamespace: 'layer' },
    }],
  };
};
let feeds = 0, sourceReads = 0;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith('/api/news/feed?')) {
    feeds++;
    return Response.json({ articles: [] });
  }
  assert.match(String(url), /\/api\/world-memory\/records\/record-1\/source-data/);
  assert.equal(new URL(String(url), dom.window.location.origin).searchParams.get('sourceId'), catalogSource);
  assert.equal(options?.cache, 'no-store');
  sourceReads++;
  return Response.json({ content: { data: layer } });
};

const activeLayers = { newsWorld: true };
let read!: ReturnType<typeof useMemoryMapLayers>;
function Screen({ waiting, shown = true, launch }: { waiting: boolean; shown?: boolean; launch?: MemoryMapLayer }) {
  const start = useRestoredWatchReadPriority(waiting, shown);
  const [loader] = useState(() => new WorldMapLiveLayerLoader());
  read = useMemoryMapLayers(launch, undefined, start);
  const [, setPrimarySnapshotReady] = useState(false);
  const [, setLiveLayerStatus] = useState<string | null>(null);
  usePrimaryMapNews({ readNews: shown && start, activeLayers, newsAskedAt: 0, loader, setPrimarySnapshotReady, setLiveLayerStatus });
  return <output>{String(start)}</output>;
}
const root = createRoot(dom.window.document.getElementById('map')!);
let generation = 0;
const mount = (waiting: boolean, shown = true, launch?: MemoryMapLayer) => act(async () => {
  root.render(<ScreenShownContext.Provider value={shown}><Screen key={generation} waiting={waiting} shown={shown} launch={launch}/></ScreenShownContext.Provider>);
});
const release = async () => {
  const callbacks = [...timers.values()]; timers.clear();
  await act(async () => callbacks.forEach(callback => callback()));
  await pump();
};
const invalidate = () => act(async () => dom.window.dispatchEvent(new dom.window.Event('world-memory:invalidated')));
try {
  await mount(true); await pump();
  assert.equal(catalogReads, 0); assert.equal(sourceReads, 0); assert.equal(feeds, 0);
  assert.equal(read.loading, true);
  assert.equal(timers.size, 1);
  await invalidate(); await pump();
  assert.equal(catalogReads, 0, 'invalidation does not authorize a postponed layer read');

  await mount(false); await pump();
  assert.equal(timers.size, 0);
  assert.equal(catalogReads, 1); assert.equal(sourceReads, 1); assert.equal(feeds, 1);
  assert.deepEqual(read.layers.map(item => item.name), [layer.name]);
  // A later withdrawal/uncertain access still retires the old layer immediately,
  // and cannot reactivate the initial delay or silently keep an old projection.
  await mount(true); await invalidate();
  assert.equal(read.layers.length, 0);
  await pump();
  assert.equal(catalogReads, 2); assert.equal(sourceReads, 2); assert.equal(timers.size, 0);

  generation++;
  await mount(true); await pump();
  assert.equal(catalogReads, 2); assert.equal(timers.size, 1);
  await release();
  assert.equal(catalogReads, 3); assert.equal(sourceReads, 3); assert.equal(timers.size, 0);
  assert.equal(document.querySelector('output')?.textContent, 'true', 'an unresolved watch releases independently useful reads after the bound');

  generation++;
  await mount(true, false); await pump();
  assert.equal(catalogReads, 3); assert.equal(timers.size, 0, 'an unshown host has no startup timer');
  await mount(true); await pump();
  assert.equal(timers.size, 1);
  generation++;
  await mount(false); await pump();
  assert.equal(timers.size, 0, 'retiring the old host cancels its timer');
  assert.equal(catalogReads, 4, 'no watch or an explicit alternative starts normally');

  generation++;
  await mount(true, true, layer); await pump();
  assert.equal(catalogReads, 5, 'an explicit layer handoff can run despite optional catalog deferral');
  assert.equal(read.visible[0]?.id, layer.id, 'the handoff still requires its retained payload');
} finally {
  await act(async () => root.unmount());
  assert.equal(timers.size, 0);
  assert.equal(frames.size, 0);
  intelRuntimeClient.listWorldMemoryObjects = originalList;
  clearNewsFeedClientForTests();
  for (const [key, descriptor] of previous) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as any)[key];
  dom.window.close();
}
console.log('Restored watch startup: loaded paths wait only for opening check, release on confirmation/failure budget, retain live invalidation and handoff checks.');
