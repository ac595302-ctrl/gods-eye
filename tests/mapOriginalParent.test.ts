import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { RetainedOriginal } from '../src/platform/workspace/shared/originals';

// Stop just after a title picture has arrived, before the app can link its
// record. Reconciliation must never create a generic original in the gap.
const dir = await mkdtemp(join(tmpdir(), 'gods-eye-map-original-'));
const db = join(dir, 'workspace.sqlite');
Object.assign(process.env, {
  GODS_EYE_DATA_DIR: dir, GODS_EYE_WORLD_MEMORY_DIR: join(dir, 'world'), GODS_EYE_WORKSPACE_DB: db,
  GODS_EYE_ENV_DIR: join(dir, 'env'), GODS_EYE_VAULT_KEY: 'isolated-map-test-vault-key', GODS_EYE_WORLD_MEMORY_KEY: 'isolated-map-test-world-key',
});
const { registerOriginalRoutes } = await import('../src/platform/workspace/server/originalRoutes');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const memory = new IntelRuntimeStore(db);
const app = express();
const pin = { objectId: 'wmobj_' + 'd'.repeat(24), revision: 7,
  sources: [{ sourceId: 'wm_app_data_world-map-views_' + crypto.randomUUID(), version: '7'.repeat(64) }] };
let permitted = false;
registerOriginalRoutes(app, (_q,_s,next)=>next(), (_q,_s,next)=>next(), async (actual, signal) => {
  signal.throwIfAborted();
  if (!permitted || !actual.sources[0] || actual.objectId !== pin.objectId || actual.revision !== pin.revision ||
    actual.sources[0].version !== pin.sources[0].version || actual.sources[0].sourceId !== pin.sources[0].sourceId) throw Error('Unavailable');
});
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = 'http://127.0.0.1:' + (server.address() as {port:number}).port + '/api/workspace/originals';
const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const header = JSON.stringify({ version: 1, pin });
const post = (value?: string) => fetch(origin + '?name=picture.png&mimeType=image/png', {
  method: 'POST', body: bytes, headers: { 'Content-Type': 'application/octet-stream', ...(value !== undefined && { 'X-GodsEye-Map-Parent': value }) },
});
try {
  assert.equal((await post('bad')).status, 403);
  assert.equal((await post(header)).status, 403);
  permitted = true;
  const saved = await post(header);
  assert.equal(saved.status, 201);
  const { original } = await saved.json() as {original: RetainedOriginal};
  assert.equal(original.role, 'map-picture');
  assert.deepEqual(original.mapParent, pin);
  assert.equal((await (await post(header)).json()).original.id, original.id);
  assert.equal((await post()).status, 409, 'a generic upload cannot drop the source restriction');
  const url = origin + '/' + original.id;
  assert.deepEqual(Buffer.from(await (await fetch(url + '/content')).arrayBuffer()), bytes);
  assert.equal((await fetch(url + '/preview')).status, 200);
  const { originalWork } = await import('../src/platform/workspace/server/originalWorker');
  const { OriginalStore } = await import('../src/platform/workspace/server/originalStore');
  const unscoped = new OriginalStore();
  assert.throws(() => unscoped.content(original.id), /source/);
  const signal = AbortSignal.timeout(6_000);
  assert.deepEqual(await originalWork({operation:'list'},signal), [], 'Lens cannot index this picture');
  await assert.rejects(originalWork({operation:'content', id:original.id},signal), /source/);
  await assert.rejects(originalWork({operation:'preview', id:original.id},signal), /source/);
  permitted = false;
  const list = await (await fetch(origin)).json();
  assert.equal(list.originals.length, 0);
  assert.equal(memory.reconcileLibrarySources().linkedFiles, 0);
  assert.ok(!memory.getWorldMemorySourceById('wm_original:' + original.id));
  for (const path of ['', '/preview', '/content', '/content?download=1']) {
    const denied = await fetch(url + path);
    assert.equal(denied.status, 403, path);
    assert.equal(denied.headers.get('cache-control'), 'no-store');
  }
  // A saved document is a checkpoint, never a second ordinary upload.
  const {planAppMemoryWrite}=await import('../src/platform/memory/adapter/appDataAdapter');
  const {createWorldMemoryIngressEnvelope}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
  const archived=unscoped.retain(Buffer.from('fixture checkpoint'),'fixture.sheet.json.gz','application/gzip','record-body').original;
  const bodyUrl=origin+'/'+archived.id;
  const save=(id:string,stamp:number,permission:'prohibited'|'restricted')=>{
    const plan=planAppMemoryWrite('files',{id,type:'file',timestamp:stamp,
      content:{name:'Saved workbook',data:{originalId:archived.id}},
      memoryContract:{record:stamp===1?'workbook':'saved_file',policy:{exportPolicy:permission,modelProcessing:'prohibited',allowedApplications:['files']}}});
    if(plan.mode!=='retained')throw Error('Expected a Files capture');
    const held=memory.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as {objectId?:string};
    assert.ok(held.objectId);
    return memory.readMemoryRecord({id:held.objectId,sourceId:plan.packet.id})!;
  };
  const locked=save('saved-checkpoint',1,'prohibited');
  const wrapper=save('other-record',2,'restricted');
  assert.notEqual(locked.object.id,wrapper.object.id);
  assert.equal((await fetch(origin).then(r=>r.json())).originals.some((row:RetainedOriginal)=>row.id===archived.id),false);
  for(const record of [locked,wrapper]){
    assert.equal(record.object.metadata.originalId,archived.id);
    const source=record.selectedSourceRecord!;
    assert.equal(source.metadata.originalId,archived.id);
    const link=new URLSearchParams({host:'files',record:record.object.id,source:source.id,sha256:archived.sha256});
    assert.equal((await fetch(bodyUrl+'/content?download=1&'+link)).status,403);
  }
  for(const suffix of ['/preview','/content?download=1','/content?download=0']){
    assert.equal((await fetch(bodyUrl+suffix)).status,403);
  }
  assert.equal((await fetch(bodyUrl+'/content',{headers:{'Sec-Fetch-Dest':'document'}})).status,403);
  assert.equal((await fetch(bodyUrl+'/trash',{method:'POST'})).status,403);
  assert.equal((await fetch(bodyUrl,{method:'DELETE'})).status,403);
  const refused=await fetch(origin+'?name=checkpoint.bin',{method:'POST',headers:{'content-type':'application/octet-stream'},body:'fixture checkpoint'});
  assert.equal(refused.status,409);
  assert.match((await refused.json()).error,/saved document/);
  const reopen=await fetch(bodyUrl+'/content');
  assert.equal(reopen.status,200);assert.doesNotMatch(reopen.headers.get('content-disposition')||'',/attachment/);
  assert.equal(await reopen.text(),'fixture checkpoint','internal restore remains intact');
  const ordinary=unscoped.retain(Buffer.from('operator upload'),'source.txt','text/plain').original;
  const fileUrl=origin+'/'+ordinary.id;
  assert.equal((await fetch(fileUrl+'/content?download=1')).status,200);
  unscoped.trash(ordinary.id);
  assert.equal((await fetch(fileUrl+'/content?download=1')).status,403);
  assert.equal((await fetch(fileUrl+'/preview')).status,200,'ordinary Trash preview is still available');
  unscoped.trash(ordinary.id,true);
  memory.reconcileLibrarySources();
  const sourceKey='wm_original:'+ordinary.id;
  assert.ok(memory.getWorldMemorySourceById(sourceKey));
  assert.equal((await fetch(fileUrl+'/content?download=1')).status,200,'normal owner defaults preserve local downloads');
  const dbOwner=(memory as any).db;
  const {originalDownloadCheck}=await import('../src/platform/workspace/server/originalDownload');
  const pinDownload=originalDownloadCheck(dbOwner,ordinary);
  pinDownload();
  const other=planAppMemoryWrite('files',{id:'forged',type:'file',timestamp:3,content:{name:'Different grant'}});
  if(other.mode!=='retained')throw Error('Expected a Files capture');
  for(const change of [{id:sourceKey,scopeKey:'other'},{id:'other',scopeKey:'retained-original:'+ordinary.id}]){
    // Even another server caller cannot authorize this by setting a serializable flag.
    const packet={...other.packet,...change,sourceApp:'other'};
    assert.throws(()=>memory.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope(packet),{clientSubmission:false}),/original|file/i);
  }
  pinDownload();
  memory.deleteWorldMemorySource(sourceKey);
  assert.equal((await fetch(fileUrl+'/content?download=1')).status,403);
  assert.ok(memory.restoreWorldMemorySource(sourceKey));
  assert.throws(pinDownload,/unavailable/,'the previous generation cannot finish its stream');
  assert.equal((await fetch(fileUrl+'/content?download=1')).status,200,'the restored owner has its own current grant');
  const prior=dbOwner.prepare('SELECT scope_key FROM intel_world_memory_sources WHERE id=?').get(sourceKey);
  dbOwner.prepare("UPDATE intel_world_memory_sources SET scope_key='wrong' WHERE id=?").run(sourceKey);
  assert.equal((await fetch(fileUrl+'/content?download=1')).status,403);
  dbOwner.prepare('UPDATE intel_world_memory_sources SET scope_key=? WHERE id=?').run(prior.scope_key,sourceKey);
  dbOwner.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.exportPolicy','prohibited') WHERE id=?").run(sourceKey);
  assert.equal((await fetch(fileUrl+'/content?download=1')).status,403,'an independent file owner cannot be overridden by another attachment');
  assert.equal((await fetch(fileUrl+'/preview')).status,200,'owner denials of export do not delete the operator preview');
  // Use tiny real encrypted data through the streamed store. Split the
  // decrypted fixture to make a withdrawal between writes deterministic.
  const {LargeOriginalStore}=await import('../src/platform/workspace/server/largeOriginalStore');
  const {Readable}=await import('node:stream');
  const large=new LargeOriginalStore({freeBytes:async()=>1e15});
  const signal2=new AbortController().signal;
  const checkpoint=Buffer.from('fixture checkpoint');
  await assert.rejects(large.retain(Readable.from([checkpoint]),checkpoint.length,'different.json','application/json',signal2),/saved document/);
  const streamBytes=Buffer.from('stream interruption');
  const retained=await large.retain(Readable.from([streamBytes]),streamBytes.length,'stream.txt','text/plain',signal2);
  await assert.rejects(large.retain(Readable.from([streamBytes]),streamBytes.length,'body.json','application/json',signal2,'record-body'),/separate upload/);
  const streamId=retained.original.id,streamKey='wm_original:'+streamId;
  const streamUrl=origin+'/'+streamId+'/content?download=1';
  const stalePlan=memory.planLibraryReconcile(20,false);
  memory.reconcileLibrarySources(20,stalePlan);
  assert.ok(memory.getWorldMemorySourceById(streamKey));
  assert.equal(await (await fetch(streamUrl)).text(),streamBytes.toString());
  const stream=LargeOriginalStore.prototype.content;
  let revoked=false;
  LargeOriginalStore.prototype.content=async function*(id,signal){
    for await(const chunk of stream.call(this,id,signal)){
      yield chunk.subarray(0,4);
      memory.deleteWorldMemorySource(streamKey,{hard:true});
      revoked=true;
      yield chunk.subarray(4);
    }
  };
  try{
    await assert.rejects(async()=>{const response=await fetch(streamUrl);await response.arrayBuffer();});
    assert.ok(revoked);
  }finally{LargeOriginalStore.prototype.content=stream;}
  assert.ok(!memory.getWorldMemorySourceById(streamKey));
  assert.equal(unscoped.get(streamId).sha256,retained.original.sha256,'the backing file survived owner deletion');
  assert.equal((await fetch(streamUrl)).status,403);
  memory.reconcileLibrarySources(20,stalePlan);
  assert.ok(!memory.getWorldMemorySourceById(streamKey),'a stale plan cannot register a withdrawn file');
  dbOwner.prepare('DELETE FROM intel_world_memory_source_lifecycle WHERE source_id=?').run(streamKey);
  assert.equal((await fetch(streamUrl)).status,403,'a remaining tombstone alone blocks release');
  memory.reconcileLibrarySources(20,stalePlan);
  assert.ok(!memory.getWorldMemorySourceById(streamKey));
  // The temporary viewer is a direct owner read. Even during initial
  // reconciliation it must never reopen an original as a generic download.
  const geo=JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',id:'one',
    properties:{building:true,unrelated:'must stay local to storage'},
    geometry:{type:'Polygon',coordinates:[[[1,2],[1.001,2],[1,2.001],[1,2]]]}}]});
  const retainFootprints=(host?:string)=>fetch(origin+'?name=city.geojson',{method:'POST',body:geo,
    headers:{'Content-Type':'application/octet-stream',...(host?{'X-GodsEye-Building-View':host}:{})}});
  const savedFile=await retainFootprints('world-map');
  assert.equal(savedFile.status,201);
  const file=(await savedFile.json()).original as RetainedOriginal;
  assert.equal(file.buildingView,'world-map');
  assert.equal((await retainFootprints()).status,409);
  const repeated = Buffer.from(geo);
  await assert.rejects(large.retain(Readable.from([repeated]), repeated.length, 'other.json', 'application/json', signal2), /view-only/);
  const replayFile=await (await retainFootprints('files')).json();
  assert.equal(replayFile.replayed,true);
  assert.equal(replayFile.original.buildingView,'world-map');
  const footprintUrl=origin+'/'+file.id;
  assert.throws(()=>unscoped.content(file.id),/view-only/);
  for(const suffix of ['/preview','/content','/content?download=1'])assert.equal((await fetch(footprintUrl+suffix)).status,403);
  const key='wm_original:'+file.id;
  memory.reconcileLibrarySources();
  const source=memory.getWorldMemorySourceById(key)!;
  const grant=source.metadata.policyEnvelope as {exportPolicy:string;modelProcessing:string;allowedApplications:string[]};
  assert.equal(grant.exportPolicy,'prohibited');
  assert.equal(grant.modelProcessing,'prohibited');
  assert.deepEqual(grant.allowedApplications,['files','world-map']);
  assert.equal((await fetch(footprintUrl+'/content?download=1')).status,403);
  const object=dbOwner.prepare('SELECT id,revision FROM intel_world_memory_objects WHERE canonical_key=?').get('source-record:'+key);
  const delivery=source.metadata.worldMemoryDelivery as {generation:number;policyRevision:string};
  const receipt={objectId:object.id,revision:object.revision,sourceId:key,version:source.contentHash,
    generation:delivery.generation,policyRevision:delivery.policyRevision,originalId:file.id,sha256:file.sha256,
    bytes:file.bytes,name:file.name,createdAt:file.createdAt};
  const view=(revision=object.revision)=>fetch(footprintUrl+'/building-view',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({host:'world-map',action:'content',confirmed:true,pin:{...receipt,revision}})});
  const first=await view();
  assert.equal(first.status,200);
  const response=await first.json();
  assert.equal(response.sha256,file.sha256);
  assert.equal(response.plan.features.length,1);
  assert.equal(JSON.stringify(response).includes('must stay local'),false);
  assert.equal((await view(object.revision+1)).status,409);
  const stale = {...receipt,generation:receipt.generation+1};
  for(const host of ['world-map','files']) {
    const changed = await fetch(footprintUrl+'/building-view',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({host,action:'check',confirmed:true,pin:stale})});
    assert.equal(changed.status,409);
  }
  const trashed=await (await fetch(footprintUrl+'/trash',{method:'POST'})).json();
  assert.equal((await view()).status,409);
  const restore=(expectedTrashAt:string)=>fetch(footprintUrl+'/restore',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({expectedTrashAt})});
  assert.equal((await restore('superseded')).status,409);
  assert.equal((await restore(trashed.original.trashedAt)).status,200);
  assert.equal((await fetch(footprintUrl+'/content')).status,403);
  assert.equal((await view()).status,409,'the prior grant cannot reactivate a stale viewer after restore');
  console.log('Interrupted map upload retains the exact grant through retry, library reconciliation, preview and download.');
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  memory.close();
  await rm(dir, { recursive: true, force: true });
}
