import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get as httpGet } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { WorldViewDeps } from '../src/features/world-map/ui/worldViewsMemory';
import type { WorldScene } from '../src/features/world-map/ui/worldScenes';
import type { WorldMemoryIngestRequest } from '../src/types/worldMemory';

const directory = await mkdtemp(path.join(os.tmpdir(), 'world-current-read-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: directory, GODS_EYE_WORKSPACE_DB: path.join(directory, 'runtime.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(directory, 'memory'), GODS_EYE_ENV_DIR: path.join(directory, 'env') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { registerIntelRuntimeRoutes } = await import('../src/features/intel-search/server/runtime/intelRuntimeRoutes');
const { memoryReadsFor } = await import('../src/platform/memory/server/sharedMemoryReads');
const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const { captureWorldScene, withSituationWatch, writeWorldScenes, readWorldScenes } = await import('../src/features/world-map/ui/worldScenes');
const { acceptWorldViewRecord, confirmWorldView, readCurrentWorldView, retainWorldView, worldViewRecordRef, worldViewSourceId } = await import('../src/features/world-map/ui/worldViewsMemory');
const { findRetainedAppRecord, receiveAppRecord } = await import('../src/platform/memory/adapter/appDataReceiver');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const reads = memoryReadsFor(store);
const app = express();
const permit: express.RequestHandler = (_req, _res, next) => next();
app.use(express.json({ limit: '1mb' }));
registerIntelRuntimeRoutes(app, { store, requireLocalMutation: permit, requireSensitiveRead: permit });
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const origin = 'http://127.0.0.1:' + address.port;
const api = origin + '/api/world-memory';
const signal = new AbortController().signal;
const routes: string[] = [];
const transport: typeof fetch = async (input, init) => {
  routes.push(String(input));
  return fetch(origin + String(input), init);
};
const adapter = {
  list: async (input: Parameters<typeof store.listWorldMemoryObjects>[0] & {signal?: AbortSignal}) => {
    const query = new URLSearchParams({ provenance: JSON.stringify(input.provenance), limit: String(input.limit),
      includeTotal: '0', policyProfile: 'operator-catalog' });
    const response = await transport('/api/world-memory/objects?' + query, { signal: input.signal });
    assert.equal(response.status, 200);
    return response.json();
  }, fetch: transport,
};
const reference = (source: string) => worldViewRecordRef(store.projectLibrarySource(source)!)!;
const submit = async (packet: WorldMemoryIngestRequest) => {
  const response = await fetch(api + '/ingest-v2', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createWorldMemoryIngressEnvelope(packet)) });
  assert.equal(response.status, 201, JSON.stringify(await response.json()));
};
function device(initial?: Map<string, string>) {
  const local = new Map(initial), packets: WorldMemoryIngestRequest[] = [];
  const deps: WorldViewDeps = {
    storage: { getItem: key => local.get(key) ?? null, setItem: (key, value) => { local.set(key,value); } },
    list: async () => [], find: (source, owner) => findRetainedAppRecord(source, owner, adapter),
    receive: (ref, decode, owner) => receiveAppRecord(ref, decode, owner, adapter),
    readCurrent: (id, source, owner) => readCurrentWorldView(id, source, owner, transport),
    write: async plan => { assert.equal(plan.mode, 'retained'); packets.push(plan.packet); return { status: 'queued' }; },
    withdraw: async () => assert.fail(), restore: async () => assert.fail(),
  };
  const save = async (scene: WorldScene) => {
    writeWorldScenes(deps.storage, [scene]); await retainWorldView(scene, deps); return packets.at(-1)!;
  };
  return { deps, local, save };
}
const originalCatalog = reads.catalog.bind(reads);
const originalRecord = reads.record.bind(reads);
const rawStatus = (url:string,headers:Record<string,string>) => new Promise<number|undefined>((resolve,reject) => {
  const request = httpGet(url,{headers},response => { response.resume(); resolve(response.statusCode); });
  request.on('error',reject);
});
try {
  const plain = captureWorldScene('Synthetic harbour', { camera: null, layers: {}, cameras: [] });
  const scene = withSituationWatch(plain, { createdAt: plain.savedAt, question: 'Open?', words: ['harbour'],
    verified: [], area: { west: 9, east: 11, south: 0, north: 2 } });
  const sourceId = worldViewSourceId(scene.id), first = device();
  await submit(await first.save(scene));
  const ref = reference(sourceId);
  const legacy=device(first.local); routes.length=0;
  assert.deepEqual((await confirmWorldView(scene,signal,legacy.deps,true)).scene,scene);
  assert.equal(routes.length,2,'an opening without a confirmed record locator still uses the original exact lookup');
  await acceptWorldViewRecord(scene, ref, signal, first.deps);
  const recordUrl = `/records/${encodeURIComponent(ref.recordId)}/source-data?`;
  const combinedUrl = api + recordUrl + new URLSearchParams({ sourceId, currentView: '1' });
  const oldUrl = api + recordUrl + new URLSearchParams({ sourceId, namespace: ref.namespace });

  // A previously confirmed device reaches the same record and access gate,
  // with exactly one HTTP admission instead of two. Compare the whole return.
  const old = device(first.local), current = device(first.local);
  const serviceCalls: Array<{operation:string;priority?:string}> = [];
  reads.catalog=async (query,owner,priority) => {
    serviceCalls.push({operation:'catalog',priority}); return originalCatalog(query,owner,priority);
  };
  reads.record=async (query,owner,priority) => {
    serviceCalls.push({operation:'record',priority}); return originalRecord(query,owner,priority);
  };
  routes.length=0;
  const oldConfirmed=await confirmWorldView(scene, signal, old.deps);
  assert.equal(routes.length, 2);
  assert.deepEqual(serviceCalls,[{operation:'catalog',priority:undefined},{operation:'record',priority:undefined}]);
  const oldBody = await (await fetch(oldUrl)).json();
  routes.length=0; serviceCalls.length=0;
  const currentConfirmed=await confirmWorldView(scene, signal, current.deps, true);
  assert.deepEqual(currentConfirmed, oldConfirmed);
  assert.deepEqual([...current.local], [...old.local]);
  assert.equal(routes.length, 1);
  assert.deepEqual(serviceCalls,[{operation:'catalog',priority:'restored-view'},{operation:'record',priority:'restored-view'}]);
  reads.catalog=originalCatalog; reads.record=originalRecord;
  const combined = await fetch(combinedUrl);
  assert.equal(combined.status, 200);
  assert.equal(combined.headers.get('cache-control'),'no-store');
  assert.equal(combined.headers.get('x-content-type-options'),'nosniff');
  const timing=JSON.parse(combined.headers.get('x-world-memory-timing')||'{}');
  assert.ok(Number.isFinite(timing.durationMs)&&Number.isFinite(timing.catalogMs)&&Number.isFinite(timing.sourceDataMs));
  assert.deepEqual(await combined.json(), { record: ref, body: oldBody });
  console.log('Current view response equals prior catalog + source-data; round trips 2→1, handler stages', timing.catalogMs, timing.sourceDataMs);

  // A normal saved revision retains the canonical record ID and changes only
  // its edition namespace. The opening route resolves that namespace itself.
  const revised=withSituationWatch(scene,{...scene.watch!, question:'Is access restricted?'});
  const oldDevice=device(first.local), fastDevice=device(first.local);
  await submit(await first.save(revised));
  const revisedRef=reference(sourceId);
  assert.equal(revisedRef.recordId,ref.recordId, 'normal save retains canonical identity');
  assert.notEqual(revisedRef.namespace,ref.namespace);
  const previousPath=await confirmWorldView(scene,signal,oldDevice.deps);
  const openingPath=await confirmWorldView(scene,signal,fastDevice.deps,true);
  assert.deepEqual(openingPath,previousPath);
  assert.deepEqual(openingPath.scene,revised);
  assert.deepEqual([...fastDevice.local],[...oldDevice.local]);
  assert.deepEqual(readWorldScenes(fastDevice.deps.storage),[revised]);
  const base=fastDevice.local;

  // The route is not a generic source-data or export shortcut. Wrong source,
  // wrong record, cross-feature data, direct navigation and attached grants are rejected.
  for(const url of [combinedUrl+'&namespace=x',combinedUrl+'&receiver=stock-desk-lists',combinedUrl.replace('currentView=1','currentView=0'),
    combinedUrl.replace(sourceId,'wm_app_data_notes_private')]) assert.equal((await fetch(url)).status,400);
  assert.equal((await fetch(combinedUrl,{headers:{authorization:'Bearer gek_v1.fixture'}})).status,403);
  assert.equal(await rawStatus(combinedUrl,{'Sec-Fetch-Mode':'navigate'}),403);
  assert.equal(await rawStatus(combinedUrl,{'Sec-Fetch-Dest':'document'}),403);
  assert.equal((await fetch(combinedUrl+'&download=1')).status,403);
  assert.equal((await fetch(combinedUrl.replace(encodeURIComponent(ref.recordId),'wrong-record'))).status,409);
  const otherId=worldViewSourceId(captureWorldScene('Other',{camera:null,layers:{},cameras:[]}).id);
  assert.deepEqual(await (await fetch(combinedUrl.replace(sourceId,otherId))).json(),{record:null});

  // A successful local receipt is never enough. Test the live source gate both
  // with a held source and with a withdrawal occurring between worker reads.
  const db=(store as any).db;
  const currentUrl=api+recordUrl+new URLSearchParams({sourceId,namespace:revisedRef.namespace});
  db.prepare("UPDATE intel_world_memory_sources SET quarantine_status='locked' WHERE id=?").run(sourceId);
  assert.equal((await fetch(currentUrl)).status,404);
  assert.equal((await fetch(combinedUrl)).status,404);
  db.prepare("UPDATE intel_world_memory_sources SET quarantine_status='clear' WHERE id=?").run(sourceId);
  db.prepare("UPDATE intel_world_memory_objects SET metadata_json=json_set(metadata_json,'$.privateTurn',json('true')) WHERE id=?").run(ref.recordId);
  const restrictedLegacy = await fetch(currentUrl), restrictedCombined = await fetch(combinedUrl);
  assert.equal(restrictedCombined.status,restrictedLegacy.status);
  assert.ok(!restrictedCombined.ok,'private turn cannot be read through the combined route');
  db.prepare("UPDATE intel_world_memory_objects SET metadata_json=json_remove(metadata_json,'$.privateTurn') WHERE id=?").run(ref.recordId);
  reads.catalog=async (query, owner, priority) => {
    const selected=await originalCatalog(query, owner, priority);
    if(query.provenance?.sourceId===sourceId){reads.catalog=originalCatalog;store.deleteWorldMemorySource(sourceId,{reason:'synthetic withdrawal race'});}
    return selected;
  };
  assert.equal((await fetch(combinedUrl)).status,404,'a withdrawal after catalog admission retires the body');
  assert.deepEqual(await (await fetch(combinedUrl)).json(),{record:null});
  const denied=device(base); routes.length=0;
  await assert.rejects(confirmWorldView(revised,signal,denied.deps,true),/could not confirm access/);
  assert.equal(routes.length,1,'a denied current read cannot use a second, less restrictive route');
  assert.deepEqual(readWorldScenes(denied.deps.storage),[revised]);
  assert.ok(store.restoreWorldMemorySource(sourceId));
  assert.equal((await fetch(combinedUrl)).status,200,'the original view can be read after explicit restoration');

  // A newer edition may be committed in the gap between the catalog and the
  // exact body read. Do not label an old payload with the newer confirmation.
  const updater=device(base);
  const next=withSituationWatch(revised,{...revised.watch!,question:'Latest question?'});
  const nextPacket=await updater.save(next);
  reads.catalog=async (query, owner, priority) => {
    const selected=await originalCatalog(query,owner,priority);
    if(query.provenance?.sourceId===sourceId){reads.catalog=originalCatalog;await submit(nextPacket);}
    return selected;
  };
  const crossed=await fetch(combinedUrl);
  assert.equal(crossed.status,409,'a changed namespace cannot confirm the preceding catalog revision');
  assert.equal((await fetch(combinedUrl)).status,200,'a subsequent check sees the committed new edition');

  // Synthetic recreation under the same source ID with a different record ID.
  // This cannot become an accepted replacement for an existing receipt.
  const row=store.readMemoryRecord({id:ref.recordId})!.object;
  const alternate=store.upsertWorldMemoryObject({ ...row, id:'synthetic-recreated-view',canonicalKey:'synthetic-recreated:'+sourceId });
  db.prepare(`INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,confidence,extraction_method,provenance_json,created_at,updated_at)
    SELECT ?,source_id,role,confidence,extraction_method,provenance_json,created_at,updated_at FROM intel_world_memory_object_sources WHERE object_id=?`).run(alternate.id,ref.recordId);
  db.prepare("UPDATE intel_world_memory_objects SET canonical_key=?,deleted_at=? WHERE id=?")
    .run('retired-fixture:'+sourceId,new Date().toISOString(),ref.recordId);
  db.prepare("UPDATE intel_world_memory_objects SET canonical_key=?,updated_at='2099-01-01T00:00:00.000Z' WHERE id=?")
    .run(row.canonicalKey,alternate.id);
  const previousCatalog=await findRetainedAppRecord(sourceId,signal,adapter);
  assert.equal(previousCatalog?.recordId,alternate.id);
  assert.equal((await fetch(combinedUrl)).status,409);
  const stale=device(base);
  await assert.rejects(confirmWorldView(revised,signal,stale.deps,true),/could not confirm access/);
  assert.deepEqual(readWorldScenes(stale.deps.storage),[revised]);

  // The client also refuses a malformed or foreign locator and never trusts a
  // response only because it arrived at the expected URL.
  const foreignResponse: typeof fetch = async () => Response.json({record:{...ref,sourceId:otherId},body:oldBody});
  await assert.rejects(readCurrentWorldView(ref.recordId,sourceId,signal,foreignResponse),/could not confirm access/);
  let tries=0;
  const transient: typeof fetch = async () => ++tries===1 ? new Response('{}',{status:503}) : Response.json({record:ref,body:oldBody});
  assert.deepEqual((await readCurrentWorldView(ref.recordId,sourceId,signal,transient))?.value,scene);
  assert.equal(tries,2);
  let refusals=0;
  const refusal: typeof fetch = async () => { refusals++; return new Response('{}',{status:403}); };
  await assert.rejects(readCurrentWorldView(ref.recordId,sourceId,signal,refusal),/could not confirm access/);
  assert.equal(refusals,1,'denial does not retry the combined authority read');
  const owner=new AbortController();
  let interrupted=0;
  const interruptedRead: typeof fetch = async () => { interrupted++; owner.abort(); return new Response('{}',{status:503}); };
  await assert.rejects(readCurrentWorldView(ref.recordId,sourceId,owner.signal,interruptedRead),{name:'AbortError'});
  assert.equal(interrupted,1);
  console.log('Current view keeps receipt identity, exact namespaces, refusal, withdrawal/restore and concurrent edition checks.');
} finally {
  reads.catalog=originalCatalog; reads.record=originalRecord;
  server.closeAllConnections();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  store.close();
  await rm(directory,{recursive:true,force:true});
}
