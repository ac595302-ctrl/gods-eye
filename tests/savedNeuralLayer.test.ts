import assert from 'node:assert/strict';
import { checkedPlaces, savedPlaceRequests } from '../src/shared/savedNeuralPlaces';
import { MEMORY_MAP_LAYER_FEATURE, MEMORY_MAP_LAYER_SCHEMA } from '../src/shared/memoryMapLayer';
import { checkSavedNeuralLayer, savedPlacement } from '../src/platform/memory/server/savedNeuralLayer';
import type { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import type { WorldMemoryObject } from '../src/types/worldMemory';

const record = { id: 'r', canonicalKey: 'record:r', kind: 'event', displayLabel: 'Actual record', revision: 0,
  metadata: { lat: 12, lng: 9 }, sensitivity: 'public', reviewStatus: 'verified', quarantineStatus: 'clear' } as unknown as WorldMemoryObject;
const placement = savedPlacement(record, new Map());
assert.ok(placement);
assert.equal(placement.lat, 12);
for (const metadata of [{ x: 12, y: 9 }, { coordinates: [12, 9] }, { lat: 92, lng: 0 },
  { location: { lat: 10, lng: 8 }, geo: { lat: 11, lng: 9 } }]) {
  assert.equal(savedPlacement({ ...record, metadata }, new Map()), null);
}
const node = { id: 'object:r', entity: { metadata: { worldMemoryNodeId: 'r', graphRevision: 0 } } };
const request = savedPlaceRequests([node, { id: 'decorative', isDecorative: true }]);
assert.deepEqual(request, [{ objectId: 'r', expectedRevision: 0 }]);
assert.throws(() => savedPlaceRequests([node, node]));
assert.throws(() => savedPlaceRequests([{ ...node, id: 'object:alias' }]));
assert.throws(() => savedPlaceRequests(Array.from({ length: 5001 }, (_, i) => ({
  id: 'object:' + i, entity: { metadata: { worldMemoryNodeId: String(i), graphRevision: 0 } },
}))));
const version = 'a'.repeat(64);
const pin = { objectId: record.id, revision: 0, sources: [{ sourceId: 'source', version }] };
const places = [{ placement, pin }];
assert.equal(checkedPlaces(request, { checked: 1, places }).length, 1);
assert.throws(() => checkedPlaces(request, { checked: 0, places }));
assert.throws(() => checkedPlaces(request, { checked: 1, places: [...places, ...places] }));
assert.throws(() => checkedPlaces([{ ...request[0], expectedRevision: 1 }], { checked: 1, places }));

// Tiny deterministic source and object tables. Exercise the actual transaction
// validator and grant resolution without touching any profile or SQLite store.
let allowedApplications = ['neural-map', 'world-map'], contentHash = version;
const store = {
  listWorldMemoryObjectsByIds: () => [record], readCanonicalNewsRevisionPlaces: () => new Map(),
  db: { prepare: () => ({
    all: () => [{ owner: 'r', sourceId: 'source', witness: 'direct' }], get: () => undefined,
    iterate: () => [{ id: 'source', source_app: 'test', sensitivity: 'public', content_hash: contentHash,
      metadata_json: JSON.stringify({ policyEnvelope: { version: 1, approvedBy: 'server_policy_v1',
        approvedAt: '2025-01-01T00:00:00Z', sensitivity: 'public', modelProcessing: 'prohibited',
        allowedApplications, exportPolicy: 'restricted', retention: 'indefinite' } }) }],
  }) },
} as unknown as IntelRuntimeStore;
const id = 'layer-neural-fixture', feature = MEMORY_MAP_LAYER_FEATURE;
const layer = { id, schema: MEMORY_MAP_LAYER_SCHEMA, name: 'Map', color: '#123456', createdAt: '2026-01-01',
  from: { feature: 'neural-map', scope: 'Saved locations only' }, placements: [placement], relations: [], records: 1, unplaced: 0 };
const save = (overrides = {}) => checkSavedNeuralLayer(store, {
  id: 'wm_app_data_' + feature + '_' + id, sourceApp: feature, sourceKind: 'app_data', title: 'Map', metadata: { parentRecordPins: [pin] },
  text: JSON.stringify({ feature, id, content: { data: { ...layer, ...overrides } } }),
});
save();
assert.throws(() => save({ placements: [{ ...placement, lat: 40 }] }));
assert.throws(() => save({ relations: [{ source: 'r', target: 'other', label: 'hint' }] }));
record.revision = 1;
assert.throws(() => save());
record.revision = 0;
contentHash = 'b'.repeat(64);
assert.throws(() => save());
contentHash = version;
allowedApplications = ['neural-map'];
assert.throws(() => save());
console.log('Saved map layer identity, placement, source grant and transaction checks passed.');

import { prepareSavedMapLayer } from '../src/features/neural-map/ui/sendMapLayer';
async function pages() {
  const rows = Array.from({ length: 5000 }, (_, i) => ({
    id: 'object:' + i, entity: { metadata: { worldMemoryNodeId: String(i), graphRevision: 0 } },
  }));
  let calls = 0, count = 200;
  const read: typeof fetch = async (_, init) => {
    calls++;
    const page = JSON.parse(String(init?.body)).savedLayer as { objectId: string }[];
    assert.equal(page.length, 500);
    return new Response(JSON.stringify({ checked: page.length, places: page.filter(r => Number(r.objectId) < count).map(({ objectId }) =>
      ({ placement: { ...placement, id: objectId }, pin: { ...pin, objectId } })) }));
  };
  const controller = new AbortController();
  const { layer, pins } = await prepareSavedMapLayer(rows, id, 'Test', controller.signal, read);
  assert.equal(calls, 10);
  assert.equal(layer.placements.length, 200);
  assert.equal(layer.unplaced, 4800);
  assert.equal(pins.length, 200);
  assert.deepEqual(layer.relations, []);
  count = 201;
  await assert.rejects(prepareSavedMapLayer(rows, id, 'Test', controller.signal, read));
  controller.abort();
  await assert.rejects(prepareSavedMapLayer(rows, id, 'Test', controller.signal, read));
  assert.equal(calls, 11);
}
await pages();
