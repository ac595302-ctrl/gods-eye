import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'world-memory-catalog-routes-'));
process.env.GODS_EYE_DATA_DIR = directory;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'memory');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { registerIntelRuntimeRoutes } = await import('../src/features/intel-search/server/runtime/intelRuntimeRoutes');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const app = express();
app.use(express.json());
registerIntelRuntimeRoutes(app, { store, requireLocalMutation: (_req, _res, next) => next(), requireSensitiveRead: (_req, _res, next) => next() });
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
try {
  for (const id of ['root', 'one', 'two', 'three']) store.upsertWorldMemoryObject({ id, kind: 'entity', displayLabel: `Catalog ${id}`, reviewStatus: 'verified' });
  for (const id of ['one', 'two', 'three']) store.upsertWorldMemoryRelation({ id: `link-${id}`, sourceObjectId: 'root', targetObjectId: id, relationType: 'linked_to', status: 'verified' });
  store.ingestWorldMemoryPacket({ id: 'route-recall', title: 'Recall HTTP fixture', sourceApp: 'notes', sourceKind: 'app_data', text: 'Encrypted recall route fixture with its original source context.' });
  store.upsertWorldMemoryObject({id:'atlas-exact',kind:'entity',displayLabel:'Atlas Lab',reviewStatus:'verified'});
  for(let i=0;i<10;i++)store.upsertWorldMemoryObject({id:'atlas-'+i,kind:'entity',displayLabel:'Atlas Lab report '+i,reviewStatus:'verified'});
  (store as any).db.prepare("UPDATE intel_world_memory_objects SET updated_at='2020-01-01' WHERE id='atlas-exact'").run();
  const rankedExpected=store.listWorldMemoryObjects({query:'Atlas Lab',limit:8,includeTotal:false,includeExactLabelMatches:true});
  const expected = store.listWorldMemoryObjects({ query: 'Catalog root', limit: 8, includeRelations: true, includeTotal: false, relationLimit: 2 });
  const exact = store.listWorldMemoryObjectsByIds(['root', 'three']);
  const revision = store.getWorldMemoryGraphRevision();
  // If either HTTP path falls back to synchronous writer reads, fail loudly.
  store.listWorldMemoryObjects = () => { throw Error('Main-thread catalog read is forbidden in this fixture.'); };
  store.listWorldMemoryObjectsByIds = () => { throw Error('Main-thread by-ID read is forbidden in this fixture.'); };
  const retired = await fetch(`${origin}/api/world-memory/recall`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'any' }) });
  assert.equal(retired.status, 404, 'the 384-d recall route is retired (F-002); canonical search owns retrieval');
  const response = await fetch(`${origin}/api/world-memory/objects?query=Catalog%20root&limit=8&includeRelations=1&includeTotal=0&relationLimit=2`);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result, expected);
  assert.equal(result.relations.length, 2);
  assert.equal(result.relationsHasMore, true);
  const rankedResponse=await fetch(origin+'/api/world-memory/objects?query=Atlas%20Lab&limit=8&includeTotal=0&exactLabelMatches=1');
  assert.equal(rankedResponse.status,200);assert.deepEqual(await rankedResponse.json(),rankedExpected);
  assert.equal(rankedExpected.exactMatches?.[0].id,'atlas-exact');
  assert.ok(!rankedExpected.objects.some(object=>object.id==='atlas-exact'),'exact lane is independent of ordinary page');
  assert.equal((await fetch(origin+'/api/world-memory/objects?collection=bogus')).status,400);
  const topics=await fetch(origin+'/api/world-memory/objects?collection=topics&limit=8&includeTotal=0');
  assert.equal(topics.status,200);assert.deepEqual((await topics.json()).objects,[],'unknown broad entity rows do not leak into Topics');
  const byIds = await fetch(`${origin}/api/world-memory/objects/by-ids?ids=root,three,missing`);
  assert.equal(byIds.status, 200);
  assert.deepEqual(await byIds.json(), { objects: exact, graphRevision: revision });
  for (const value of ['0', '-1', '5001', 'NaN', '1.5', '']) {
    assert.equal((await fetch(`${origin}/api/world-memory/objects?relationLimit=${value}`)).status, 400);
  }
  const all = await fetch(`${origin}/api/world-memory/objects?query=Catalog%20root&includeRelations=1`);
  const full = await all.json();
  assert.equal(all.status, 200);
  assert.equal(full.relations.length, 3, 'callers without a cap retain existing full catalog behavior');
  assert.equal(full.relationsHasMore, false);
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
console.log('Catalog HTTP worker ownership, relation bounds and snapshot parity passed.');
