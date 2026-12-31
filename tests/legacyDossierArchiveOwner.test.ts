import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type {DossierData} from '../src/types/intel';

const dir=await mkdtemp(path.join(os.tmpdir(),'legacy-dossier-fixture-'));
const dbPath=path.join(dir,'workspace.sqlite');
Object.assign(process.env,{GODS_EYE_DATA_DIR:dir,GODS_EYE_WORKSPACE_DB:dbPath,GODS_EYE_WORLD_MEMORY_DIR:path.join(dir,'world'),
 GODS_EYE_WORLD_MEMORY_KEY:'disposable-legacy-dossier-key'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {registerIntelRuntimeRoutes}=await import('../src/features/intel-search/server/runtime/intelRuntimeRoutes');
const {MemoryAdapterSettingsStore}=await import('../src/platform/memory/server/adapter/memoryAdapterRoutes');
const {prepareLegacyDossierArchive,retainLegacyDossier}=await import('../src/features/report-studio/runtime/legacyDossierRetention');
const {legacyDossierArchiveNamespace,LEGACY_DOSSIER_FIXED_NAMESPACE}=await import('../src/shared/legacyDossierArchive');
const {createWorldMemoryIngressEnvelope}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const store=new IntelRuntimeStore(dbPath),settings=new MemoryAdapterSettingsStore(dbPath),db=(store as any).db;
const app=express();app.use(express.json({limit:'3mb'}));
const permit:express.RequestHandler=(req,res,next)=>req.get('x-test')==='operator'?next():void res.sendStatus(401);
registerIntelRuntimeRoutes(app,{store,requireLocalMutation:permit,requireSensitiveRead:permit});
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');const address=server.address();assert.ok(address&&typeof address!=='string');
const base='http://127.0.0.1:'+address.port,ownerRoute='/api/world-memory/legacy-dossier/archive';
const post=async(route:string,body:unknown,authorization?:string)=>{
 const response=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','x-test':'operator',
  ...(authorization?{Authorization:authorization}:{})},body:JSON.stringify(body)});
 return {status:response.status,value:await response.json() as any};
};
const owner={id:'legacy-a',updatedAt:101},data={
 profile:{name:'Same fictional name',narrativeSummary:'fixture-private-narrative',password:'fixture-secret'},
 timeline:[{date:'2020',event:'fixture-private-event',source:'local legacy report'}],
 network:[{name:'fixture-private-associate',relation:'unreviewed'}],
 evidence:[{fact:'excluded',sources:[]}],
} as unknown as DossierData;
const current=()=>settings.read();
const count=(sql:string,...params:unknown[])=>Number(db.prepare(sql).get(...params).n);
try{
 const first=await prepareLegacyDossierArchive(owner,data),id=first.packet.id;
 const edition=legacyDossierArchiveNamespace(first.archive.sha256);
 const config=current();settings.write({...config,features:{...config.features,'report-studio':{...config.features['report-studio'],contribute:false}}});
 assert.equal((await post(ownerRoute,first)).status,403);
 settings.write({...config,features:{...config.features,'report-studio':{...config.features['report-studio'],receive:false}}});
 assert.equal((await post(ownerRoute,first)).status,403);
 settings.write({...config,features:{...config.features,'report-studio':{...config.features['report-studio'],pausedSources:['report-studio']}}});
 assert.equal((await post(ownerRoute,first)).status,403);
 settings.write(config);
 assert.equal((await post(ownerRoute,first,'Bearer gek_v1.fixture')).status,403);
 assert.equal((await fetch(base+ownerRoute,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(first)})).status,401);
 const envelope=createWorldMemoryIngressEnvelope(first.packet);
 assert.throws(()=>store.ingestWorldMemoryEnvelopeV2(envelope),/private Report Studio archive owner/);
 assert.throws(()=>store.retainLibraryCapture(envelope),/private Report Studio archive owner/);
 assert.throws(()=>store.ingestWorldMemoryPacket(first.packet),/private Report Studio archive owner/);
 assert.throws(()=>store.ingestWorldMemoryPacket(first.packet,{delivery:envelope.delivery,materializeCanonical:false}),/private Report Studio archive owner/);
 assert.throws(()=>store.ingestWorldMemoryEnvelopeV2(envelope,{checkedLegacyDossierArchive:true} as any),/private Report Studio archive owner/);
 const ordinary={id:'wm_fixture',title:'Fixture',sourceApp:'fixture',sourceKind:'intel_run',text:'Synthetic text'};
 for(const extra of [{id:first.packet.id},{scopeKey:'legacy-dossier'},{metadata:{legacyDossierDigest:first.archive.sha256}},
   {metadata:{legacyDossierArchive:1}},{legacyDossierArchive:first.archive}])
   assert.equal((await post('/api/world-memory/ingest',{packet:{...ordinary,...extra}})).status,403);
 assert.equal((await post('/api/world-memory/ingest-v2',envelope)).status,403);
 assert.equal((await post('/api/world-memory/ingest',{packet:first.packet})).status,403);
 assert.equal((await post('/api/world-memory/ingest-v2',{...envelope,legacyDossierArchive:first.archive})).status,403);
 assert.ok([400,403].includes((await post('/api/world-memory/library/captures',envelope)).status));
 assert.equal(store.getWorldMemorySourceById(id),null);
 const invalid={...first,archive:{...first.archive,body:first.archive.body+' '}};
 assert.equal((await post(ownerRoute,invalid)).status,400,'changed body is rejected before source or receipt write');
 const saved=await retainLegacyDossier(owner,data,undefined,async request=>{
  const result=await post(ownerRoute,request);assert.equal(result.status,200,JSON.stringify(result.value));return result.value;
 });
 assert.equal(saved.sourceId,id);
 assert.equal(saved.digest,first.archive.sha256);
 const source=store.getWorldMemorySourceById(id)!;
 assert.equal(source.sourceKind,'intel_run');assert.equal(source.sourceApp,'report-studio');
 assert.equal(source.encryptionState,'encrypted');assert.equal(source.sensitivity,'restricted');
 assert.equal(source.projectionPolicy,'observations_only');
 const policy=source.metadata.policyEnvelope as any;
 assert.deepEqual(policy.allowedApplications,['report-studio']);
 assert.equal(policy.modelProcessing,'prohibited');assert.equal(policy.exportPolicy,'prohibited');
 assert.equal(policy.expiresAt,saved.expiresAt);
 const payload=db.prepare('SELECT * FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').get(id,edition);
 assert.ok(payload&&payload.content_text===null&&payload.content_iv&&payload.content_tag);
 assert.equal(payload.sha256,first.archive.sha256);
 const payloads=(store as any).sourcePayloads;
 assert.equal(payloads.text(payload),first.archive.body,'owner confirms exact encrypted plaintext privately');
 assert.equal(count('SELECT count(*) n FROM intel_world_memory_object_sources WHERE source_id=?',id),0);
 assert.equal(store.projectLibrarySource(id),null);
 assert.equal(store.getWorldMemorySourceIntelligence(id),null);
 assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id=?').all(id)),/fixture-private-|fixture-secret/);
 assert.doesNotMatch(JSON.stringify(source),/fixture-private-|fixture-secret|Same fictional name/);
 assert.equal(store.hasPayloadManifest(id,edition),false);
 assert.equal(store.readStructuredMemoryPayload(id,edition),null);
 assert.equal(store.readLargeMemoryPayload(id,edition),null);
 assert.throws(()=>store.retainStructuredMemoryPayload(id,'other-fixture',{}),/private Report Studio archive owner/);
 assert.throws(()=>store.retainLargeMemoryPayload(id,'large-'+('f'.repeat(32)),{}),/private Report Studio archive owner/);
 // Even if a later explicit operator link exists, the generic record inspection cannot enumerate or read the body.
 const linked=store.upsertWorldMemoryObject({canonicalKey:'fixture:dossier-link',kind:'evidence',displayLabel:'Neutral fixture attachment'},{sourceId:id});
 const page=store.readMemoryRecord({id:linked.id,sourceId:id,payloadNamespace:edition});
 assert.ok(page);assert.equal(page.sourceDataAvailable,false);assert.equal(page.sourceData,null);assert.ok(!page.payloads.some(row=>row.namespace===edition));
 const read=await fetch(base+'/api/world-memory/records/'+linked.id+'/source-data?sourceId='+encodeURIComponent(id)+'&namespace='+edition,{headers:{'x-test':'operator'}});
 assert.equal(read.status,403);
 const reopened=new IntelRuntimeStore(dbPath);
 try{assert.deepEqual(reopened.retainLegacyDossierArchive(first),saved,'a new store can verify the exact encrypted edition');}
 finally{reopened.close();}
 const replay=await post(ownerRoute,first);assert.equal(replay.status,200);assert.deepEqual(replay.value,saved);
 assert.equal(count('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?',id),1);

 const nextData={...data,profile:{...data.profile,narrativeSummary:'fixture-private-next'}};
 const conflicting=await prepareLegacyDossierArchive(owner,nextData);
 assert.equal((await post(ownerRoute,conflicting)).status,409);
 const next=await prepareLegacyDossierArchive({...owner,updatedAt:102},nextData);
 const second=await post(ownerRoute,next);assert.equal(second.status,200,JSON.stringify(second.value));
 assert.equal(second.value.sourceId,id);assert.equal(second.value.revision,102);
 assert.equal(second.value.expiresAt,saved.expiresAt,'an edit does not extend the first archive deadline');
 assert.equal(count('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?',id),2);
 assert.equal((await post(ownerRoute,first)).status,409,'a superseded receipt cannot reconfirm');
 const sameBody=await prepareLegacyDossierArchive({...owner,updatedAt:103},nextData);
 assert.equal((await post(ownerRoute,sameBody)).status,200);
 assert.equal(count('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?',id),2,'equal bytes reuse the digest namespace');
 const separate=await prepareLegacyDossierArchive({...owner,id:'namesake'},data);
 assert.notEqual(separate.packet.id,id);assert.equal((await post(ownerRoute,separate)).status,200);
 assert.equal(count("SELECT count(*) n FROM intel_world_memory_sources WHERE id LIKE 'wm_dossier_archive_v1_%'"),2);

 // Old fixed-namespace archives can be migrated only from a fully verified current body.
 const legacy=await prepareLegacyDossierArchive({...owner,id:'fixed-legacy'},data);
 const legacyEnvelope=createWorldMemoryIngressEnvelope(legacy.packet);
 // Seed the pre-owner schema through the internal fixture only. No public entry
 // can assert a private owner flag to create it today.
 const fixture=store as any;
 fixture.writeVerifiedIngress(legacyEnvelope,fixture.verifyIngress(legacyEnvelope,true));
 payloads.keep(legacy.packet.id,LEGACY_DOSSIER_FIXED_NAMESPACE,JSON.parse(legacy.archive.body),legacy.archive.body,new Date().toISOString());
 const oldExpiry=(store.getWorldMemorySourceById(legacy.packet.id)!.metadata.policyEnvelope as any).expiresAt;
 const migrated=await post(ownerRoute,legacy);
 assert.equal(migrated.status,200,JSON.stringify(migrated.value));
 assert.equal(migrated.value.expiresAt,oldExpiry,'migration must preserve the original one-year approval deadline');
 assert.deepEqual((await post(ownerRoute,legacy)).value,migrated.value);
 assert.equal(count('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?',legacy.packet.id),2);

 // Failure during complete body retention rolls back even a completed inner ingress.
 const rollback=await prepareLegacyDossierArchive({...owner,id:'rollback'},data);
 const keep=payloads.keep;
 try{
  payloads.keep=function(...args:unknown[]){throw Object.assign(Error('Fixture capacity exhausted'),{statusCode:507});};
  assert.equal((await post(ownerRoute,rollback)).status,507);
 }finally{payloads.keep=keep;}
 assert.equal(store.getWorldMemorySourceById(rollback.packet.id),null);
 assert.equal(count('SELECT count(*) n FROM intel_world_memory_ingress_receipts WHERE source_id=?',rollback.packet.id),0);

 // The operator must retain a current live exact policy; neither a stale ACK
 // nor a missing/corrupt current payload can silently create another copy.
 const oldMeta=db.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').get(id).metadata_json;
 const altered=JSON.parse(oldMeta);altered.policyEnvelope.allowedApplications=['neural-map'];
 db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(JSON.stringify(altered),id);
 assert.equal((await post(ownerRoute,sameBody)).status,409);
 db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(oldMeta,id);
 const expired=JSON.parse(oldMeta);expired.policyEnvelope.expiresAt='2000-01-01T00:00:00.000Z';
 db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(JSON.stringify(expired),id);
 assert.equal((await post(ownerRoute,sameBody)).status,409);
 db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(oldMeta,id);
 store.deleteWorldMemorySource(id,{reason:'client_source_removed'});
 assert.equal((await post(ownerRoute,sameBody)).status,409);
 store.restoreWorldMemorySource(id);
 const restored=await post(ownerRoute,sameBody);assert.equal(restored.status,200);assert.ok(restored.value.generation>saved.generation);
 const currentNamespace=legacyDossierArchiveNamespace(next.archive.sha256);
 db.prepare('UPDATE intel_world_memory_payloads SET content_iv=NULL WHERE source_id=? AND namespace=?').run(id,currentNamespace);
 assert.equal((await post(ownerRoute,sameBody)).status,409,'a corrupt private payload cannot be confirmed from its saved digest');
 db.prepare('DELETE FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').run(id,currentNamespace);
 assert.equal((await post(ownerRoute,sameBody)).status,409,'an incomplete exact current body is not reconstructed from a retry');

 const key=(store as any).worldMemoryKey;
 try{(store as any).worldMemoryKey=null;assert.equal((await post(ownerRoute,rollback)).status,503);}
 finally{(store as any).worldMemoryKey=key;}
 console.log('Legacy dossier owner: exact current edition, private encrypted storage, ingress guards, retained expiry, no implicit projection, withdrawal and rollback.');
}finally{
 await new Promise<void>(resolve=>server.close(()=>resolve()));
 settings.close();store.close();await rm(dir,{recursive:true,force:true});
}
