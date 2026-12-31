import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { intelRuntimeClient } from '../src/application/clients/intelRuntimeClient';
import { appDataSourceId } from '../src/platform/memory/adapter/appDataAdapter';
import { buildMemoryMapLayer, MEMORY_MAP_LAYER_FEATURE, type MemoryMapLayer } from '../src/shared/memoryMapLayer';
import { useMemoryMapLayers } from '../src/features/world-map/ui/useMemoryMapLayers';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
const previous = new Map(['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
let frameId = 0;
const frames = new Map<number, FrameRequestCallback>();
dom.window.requestAnimationFrame = callback => { const id = ++frameId; frames.set(id, callback); return id; };
dom.window.cancelAnimationFrame = id => { frames.delete(id); };
const frame = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback(0)); };
const pump = async () => { for (let i = 0; i < 5; i++) await act(async () => { frame(); await new Promise(resolve => setTimeout(resolve, 0)); }); };

const layer = (name: string, time: string) => buildMemoryMapLayer({ id: 'layer-sent', name, scope: 'synthetic', nodes: [], links: [], now: new Date(time) });
const old = layer('Old revision', '2026-01-01T00:00:00Z');
const launched = layer('Newly sent', '2026-01-02T00:00:00Z');
const revised = layer('Revised in Memory', '2026-01-03T00:00:00Z');
let canonical: MemoryMapLayer | null = old;
let holdResponse: (() => void) | undefined;
let delayNext = false;
let denyHandoff = false, handoffRequests = 0, fullSelection = false, handoffRevision = 2;
const originalList = intelRuntimeClient.listWorldMemoryObjects;
intelRuntimeClient.listWorldMemoryObjects = async () => ({ objects: canonical ? [{ id: 'record-1', displayLabel: canonical.name,
  metadata: { originSourceId: appDataSourceId(MEMORY_MAP_LAYER_FEATURE, canonical.id), payloadNamespace: 'layer' } }] : [] } as any);
Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (url: string, init?: RequestInit) => {
  if (String(url) === '/api/world-memory/handoff') {
    handoffRequests++;
    assert.deepEqual(JSON.parse(String(init?.body)).records, fullSelection
      ? [{ objectId: 'place-1', expectedRevision: 2 }, { objectId: 'unplaced-1', expectedRevision: 3 }]
      : [{ objectId: 'place-1' }], 'the exact selected records and available revisions are rechecked');
    return denyHandoff ? new Response('{}', { status: 404 }) : new Response(JSON.stringify({ version: 1, destination: 'world-map', items: [
      { objectId: 'place-1', revision: handoffRevision, title: 'Updated place', kind: 'location', subtype: 'city', location: { lat: 40, lng: -73, basis: 'recorded' } },
      ...(fullSelection ? [{ objectId: 'unplaced-1', revision: 3, title: 'Unplaced record', kind: 'event', subtype: null, location: null }] : []),
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  assert.match(String(url), /\/api\/world-memory\/records\/record-1\/source-data/);
  const captured = canonical;
  if (delayNext) { delayNext = false; await new Promise<void>(resolve => { holdResponse = resolve; }); }
  return new Response(JSON.stringify({ content: { data: captured } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
} });

let current!: ReturnType<typeof useMemoryMapLayers>;
function Fixture({initial,selection}:{initial:MemoryMapLayer;selection?:unknown}) { current = useMemoryMapLayers(initial,selection); return <output>{current.layers.map(item => item.name).join(',')}</output>; }
const root = createRoot(dom.window.document.getElementById('root')!);
const invalidate = async () => act(async () => { dom.window.dispatchEvent(new dom.window.Event('world-memory:invalidated')); });
try {
  await act(async () => { root.render(<Fixture initial={launched}/>); });
  assert.deepEqual(current.layers, [], 'the staged handoff is not itself proof of a committed record');
  await pump();
  assert.deepEqual(current.layers, [], 'an older saved revision cannot stand in for the sent layer');
  assert.match(current.status, /waiting for its committed Unified Memory record/i);

  canonical = launched;
  await invalidate();
  await pump();
  assert.deepEqual(current.layers.map(item => item.name), ['Newly sent']);
  assert.equal(current.visible[0]?.id, launched.id, 'the confirmed handoff opens selected');

  // Once a handoff was confirmed, a later Memory revision is authoritative too.
  canonical = revised;
  await invalidate();
  assert.deepEqual(current.layers, [], 'invalidation retires the old layer before rechecking');
  await pump();
  assert.deepEqual(current.layers.map(item => item.name), ['Revised in Memory']);

  const nextLaunch = layer('Another send', '2026-01-04T00:00:00Z');
  await act(async () => { root.render(<Fixture initial={nextLaunch}/>); });
  assert.deepEqual(current.layers, [], 'a new handoff immediately retires the prior scope');
  await pump();
  assert.deepEqual(current.layers, [], 'the previously committed revision cannot stand in for a new handoff');
  canonical = nextLaunch;
  await invalidate();
  await pump();
  assert.deepEqual(current.layers.map(item => item.name), ['Another send']);

  delayNext = true;
  await invalidate();
  await pump();
  assert.ok(holdResponse, 'the stale read is in flight');
  canonical = null;
  await invalidate();
  assert.deepEqual(current.layers, [], 'a withdrawn layer is not kept while Memory is checked');
  holdResponse!();
  await pump();
  assert.deepEqual(current.layers, [], 'a late old read cannot resurrect the withdrawn layer');
  assert.equal(current.shown.size, 0);

  // Universal handoffs are not saved map-layer records. Their selected places are read
  // back from Memory rather than being hidden forever or trusted from the launch payload.
  const transient = buildMemoryMapLayer({ id: 'handoff-memory-layer', name: 'Handoff', scope: 'universal-handoff:files',
    nodes: [{ id: 'place-1', label: 'Old place', type: 'city', metadata: { lat: 20, lng: 30 } }, { id: 'unplaced-1', label: 'Unplaced', type: 'event' }], links: [] });
  await act(async () => { root.render(<Fixture initial={transient}/>); });
  assert.deepEqual(current.layers, [], 'a transient launch is not drawn before its Memory access check');
  await pump();
  assert.equal(handoffRequests, 1);
  assert.equal(current.visible[0]?.placements[0]?.label, 'Updated place');
  assert.equal(current.visible[0]?.placements[0]?.lat, 40, 'coordinates come from the current Memory result');
  assert.equal(current.visible[0]?.notChecked, 1, 'the handoff omitted unplaced record IDs');
  assert.match(current.status, /not rechecked/);
  denyHandoff = true;
  await invalidate();
  assert.deepEqual(current.layers, []);
  await pump();
  assert.deepEqual(current.layers, [], 'a denied or withdrawn handoff cannot return');

  denyHandoff = false;
  fullSelection = true;
  const selection = [{ objectId: 'place-1', revision: 2 }, { objectId: 'unplaced-1', revision: 3 }];
  await act(async () => { root.render(<Fixture initial={transient} selection={selection}/>); });
  await pump();
  assert.equal(current.visible[0]?.placements[0]?.lat, 40);
  assert.equal(current.visible[0]?.unplaced, 1, 'the previously unplaced selection is rechecked too');
  assert.equal(current.visible[0]?.notChecked, undefined);
  assert.equal(current.status, '');

  handoffRevision = 4;
  await invalidate(); await pump();
  assert.deepEqual(current.layers, [], 'a result with a different revision cannot replace the selected revision');
  assert.match(current.status, /changed or are unavailable.*again/i);
  assert.equal(current.canRetry, true);
  handoffRevision = 2;
  await act(async () => current.retry());
  await pump();
  assert.equal(current.visible[0]?.placements[0]?.label, 'Updated place', 'Retry reads the current source again');
  assert.equal(current.canRetry, false);
} finally {
  await act(async () => root.unmount());
  intelRuntimeClient.listWorldMemoryObjects = originalList;
  for (const [key, descriptor] of previous) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as any)[key];
  dom.window.close();
}
console.log('memoryMapLayersRead: committed handoff, canonical revision and withdrawal');
