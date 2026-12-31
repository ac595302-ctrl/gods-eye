import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { MemoryAdapterSettingsStore, serverReceiveRefusal } from '../src/platform/memory/server/adapter/memoryAdapterRoutes';
import { registerWorldPlaceRoutes } from '../src/features/world-map/server/worldPlaceRoutes';
import { normalizeMemoryAdapterConfig, memoryReceiveDecision } from '../src/shared/memoryAdapterContracts';

// F-257 (7 Dec 2026). World Map reads Unified Memory beyond search: its place cards read the place record, its parents,
// children, figures and linked news. The operator's "Read from Memory" switch for World Map now stops those reads too,
// with the adapter's own reason. Neural Map always reads: its map is a view of Memory, like the Library.
const dir = mkdtempSync(path.join(tmpdir(), 'world-map-read-switch-'));
const settings = new MemoryAdapterSettingsStore(path.join(dir, 'runtime.sqlite'));
const app = express();
const pass: express.RequestHandler = (_req, _res, next) => next();
let reads = 0;
const store = () => ({ getWorldMemoryObject: () => { reads++; return null; }, readWorldMemoryHierarchyLinks: () => ({ links: [] }),
  readWorldMemoryRecordsInHierarchyScope: () => ({ records: [] }), getWorldMemoryRelation: () => null }) as never;
registerWorldPlaceRoutes(app, { read: pass, store });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
try {
  assert.equal(serverReceiveRefusal('world-map'), null, 'reading is on by default');
  assert.equal((await fetch(base + '/api/world-map/places/record/wm_place_fixture')).status, 404, 'on: the place read reaches Memory');
  assert.equal(reads, 1);

  settings.write({ features: { 'world-map': { contribute: true, receive: false } } });
  for (const route of ['/api/world-map/places/record/wm_place_fixture', '/api/world-map/places/country/USA', '/api/world-map/places/picture/wm_place_fixture', '/api/world-map/places/picture-file/abc']) {
    const response = await fetch(base + route);
    assert.equal(response.status, 409, route);
    const body = await response.json() as { error: string; adapter: unknown };
    assert.match(body.error, /Reading from Memory is off for World Map/);
    assert.deepEqual(body.adapter, { featureId: 'world-map', direction: 'receive' });
  }
  assert.equal(reads, 1, 'off: no place read reaches Memory');

  settings.write({ features: { 'world-map': { contribute: true, receive: true } } });
  assert.equal((await fetch(base + '/api/world-map/places/country/USA')).status, 404);
  assert.equal(reads, 2, 'on again: reads resume');

  const neural = normalizeMemoryAdapterConfig({ features: { 'neural-map': { receive: false } } });
  assert.equal(neural.features['neural-map'].receive, true, 'Neural Map reading cannot be switched off');
  assert.equal(memoryReceiveDecision(neural, 'neural-map').allowed, true);
  console.log('worldMapReadSwitch: place reads obey World Map reading; Neural Map always reads');
} finally {
  server.close();
  settings.close();
  rmSync(dir, { recursive: true, force: true });
}
