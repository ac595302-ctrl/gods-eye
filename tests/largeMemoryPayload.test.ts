import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
// Large private records live as parts under the record's own source, so its policy,
// withdrawal and restore govern them. Synthetic fixture; no provider or model calls.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-large-payload-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:dir,GODS_EYE_WORLD_MEMORY_DIR:path.join(dir,'world'),GODS_EYE_WORKSPACE_DB:path.join(dir,'w.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const db=path.join(dir,'w.sqlite');let store=new IntelRuntimeStore(db) as any;
try{
 const plan=planAppMemoryWrite('files',{id:'private-large',type:'note',timestamp:1,content:{title:'Private large note'}},{memory:{sensitivity:'sensitive',policy:{retention:'30_days'}}});
 if(plan.mode!=='retained')throw Error('not retained');
 store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
 const sourceId=plan.packet.id;
 const body={title:'Private large note',text:'é'.repeat(1_600_000)+'\u0000'.repeat(1000)};// about 3.2 MiB, with escapes and multi-byte text
 store.retainLargeMemoryPayload(sourceId,'large-body',body);
 assert.deepEqual(store.readLargeMemoryPayload(sourceId,'large-body'),body,'complete round trip, nothing truncated');
 assert.equal(store.retainLargeMemoryPayload(sourceId,'large-body',body).replayed,true,'same bytes replay');
 assert.throws(()=>store.retainLargeMemoryPayload(sourceId,'large-body',{...body,text:'changed'}),/immutable/,'a stored large payload cannot be overwritten');
 assert.equal(store.getWorldMemorySourceById(sourceId).sensitivity,'sensitive','parts live under the sensitive source');
 store.close();store=new IntelRuntimeStore(db);
 assert.deepEqual(store.readLargeMemoryPayload(sourceId,'large-body'),body,'survives restart');
 store.deleteWorldMemorySource(sourceId,{reason:'client_source_removed'});
 assert.throws(()=>store.readLargeMemoryPayload(sourceId,'large-body'),/withdrawn/,'withdrawal governs every part');
 store.restoreWorldMemorySource(sourceId);
 assert.deepEqual(store.readLargeMemoryPayload(sourceId,'large-body'),body,'restore brings it back');
 store.db.prepare("DELETE FROM intel_world_memory_payloads WHERE source_id=? AND namespace='large-body-p1'").run(sourceId);
 assert.throws(()=>store.readLargeMemoryPayload(sourceId,'large-body'),/missing/,'a missing part fails the read; nothing partial is returned');
 const objectId=store.db.prepare('SELECT object_id FROM intel_world_memory_object_sources WHERE source_id=?').get(sourceId).object_id;
 store.retainLargeMemoryPayload(sourceId,'large-0123456789abcdef0123456789abcdef',body);
 const detail=store.readMemoryRecord({id:objectId,sourceId,payloadNamespace:'large-0123456789abcdef0123456789abcdef'});
 assert.deepEqual(detail.sourceData,body,'the existing source-data read returns the joined body');
 assert.ok(!detail.payloads.some((row:any)=>/-p\d+$/.test(row.namespace)&&row.namespace.startsWith('large-')),'internal parts are not listed as separate source data');
 assert.throws(()=>store.retainLargeMemoryPayload(sourceId,'too-big',{text:'x'.repeat(33*1024*1024)}),/32 MiB/);
 assert.equal(store.db.prepare("SELECT count(*) n FROM intel_world_memory_payloads WHERE namespace LIKE 'too-big%'").get().n,0,'a refused payload leaves no parts');
 console.log('Large payloads: 3 MiB sensitive round trip in parts, replay, immutability, restart, withdrawal/restore, missing-part refusal, 32 MiB bound. No provider/model calls.');
}finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
