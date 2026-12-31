import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type {WorldMemoryIngestRequest} from '../src/types/worldMemory';

const dir=await mkdtemp(path.join(os.tmpdir(),'files-proof-'));
const file=path.join(dir,'workspace.sqlite');
Object.assign(process.env,{GODS_EYE_DATA_DIR:dir,GODS_EYE_WORKSPACE_DB:file,GODS_EYE_WORLD_MEMORY_DIR:path.join(dir,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {registerIntelRuntimeRoutes}=await import('../src/features/intel-search/server/runtime/intelRuntimeRoutes');
const {createWorldMemoryIngressEnvelope:send}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const {planAppMemoryWrite}=await import('../src/platform/memory/adapter/appDataAdapter');
const {memoryAdapterIngestGuard,MemoryAdapterSettingsStore}=await import('../src/platform/memory/server/adapter/memoryAdapterRoutes');
const {requireSavedFile}=await import('../src/shared/fileCaptureReceipt');
const {ingestWorldMemory}=await import('../src/features/unified-memory/runtime/worldMemoryClient');
const store=new IntelRuntimeStore(file);
const settings=new MemoryAdapterSettingsStore(file);
const db=(store as any).db;
const migrate='/api/world-memory/library/captures', normal='/api/world-memory/ingest-v2';
const app=express();
app.use(express.json({limit:'3mb'}));
const operator:express.RequestHandler=(req,res,next)=>req.get('x-test')==='local'?next():void res.sendStatus(401);
app.post([normal,migrate],operator,memoryAdapterIngestGuard(settings));
registerIntelRuntimeRoutes(app,{store,requireLocalMutation:operator,requireSensitiveRead:operator});
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const address=server.address();
assert.ok(address && typeof address!=='string');
const post=async(route:string,body:unknown,credential='')=>{
  const response=await fetch('http://127.0.0.1:'+address.port+route,{method:'POST',
    headers:{'Content-Type':'application/json','x-test':'local',...(credential?{Authorization:credential}:{})},body:JSON.stringify(body)});
  return {status:response.status,value:await response.json() as any};
};
const make=(id:string,timestamp:number,text='Recorded tide',policy?:WorldMemoryIngestRequest['policy'])=>{
  const plan=planAppMemoryWrite('files',{id,type:'file',timestamp,content:{name:'Tide diary',data:{text}}},{memory:{policy}});
  if(plan.mode!=='retained')throw Error('No Files fixture.');
  return send(plan.packet);
};
const held=(id:string)=>db.prepare('SELECT source_revision_number,content_revision,policy_revision FROM intel_world_memory_source_lifecycle WHERE source_id=?').get(id);
const check=(result:Awaited<ReturnType<typeof post>>,request:ReturnType<typeof make>)=>{
  assert.ok([200,201].includes(result.status),JSON.stringify([result.status,result.value.error]));
  requireSavedFile(request,result.value);
  const {receipt,objectId,fileProof,result:{source}}=result.value;
  assert.equal(receipt.status,'completed');
  assert.equal(receipt.sourceId,request.packet.id);
  const object=store.getWorldMemoryObject(objectId)!;
  assert.equal(object.metadata.originSourceId,source.id);
  assert.deepEqual(fileProof,{version:1,requestKey:request.delivery!.deliveryKey,sourceId:request.packet.id,
    sourceRevisionNumber:request.delivery!.sourceRevisionNumber,objectId,objectRevision:object.revision,
    contentHash:source.contentHash,namespace:'saved-file-'+source.contentHash});
  assert.equal(object.metadata.librarySourceRevision,fileProof.contentHash);
  assert.equal(object.metadata.payloadNamespace,fileProof.namespace);
  return fileProof;
};
try{
  // A direct attachment is authorized for exactly the selected live owner and payload.
  {
    const {selectedSourceOffer}=await import('../src/features/unified-memory/runtime/sourceExport');
    const {exportSelectedSource}=await import('../src/platform/memory/server/sourceDataExport');
    const policy={allowedApplications:['files'],exportPolicy:'allowed' as const,modelProcessing:'prohibited' as const,retention:'30_days' as const};
    const input=make('checked-release',71,'Current source only',policy);
    const saved=check(await post(normal,input),input);
    const path='/api/world-memory/records/'+saved.objectId+'/source-export';
    const page=store.readMemoryRecord({id:saved.objectId,sourceId:saved.sourceId})!;
    const selected=page.selectedSourceRecord!;
    const offer=selectedSourceOffer(page.object,selected,'files',page.payloads);
    assert.ok(offer?.payload&&offer.pin.expiresAt,'a still-live dated approval retains its export');
    // Reconstruct only a granted retention interval. A changed explicit
    // cutoff remains part of the source identity, even when still live.
    for(const offset of [-1,1]){
      const edited={...selected.metadata.policyEnvelope as object,expiresAt:new Date(Date.parse(offer.pin.expiresAt)+offset).toISOString()};
      assert.equal(selectedSourceOffer(page.object,{...selected,metadata:{...selected.metadata,policyEnvelope:edited}},'files',page.payloads),null);
    }
    const request={...offer.pin,payload:offer.payload};
    const receipt=await post(path,{...request,payload:null});
    assert.equal(receipt.status,200,JSON.stringify(receipt.value));
    assert.equal(receipt.value.sourceId,saved.sourceId);
    assert.deepEqual(Object.keys(receipt.value).sort(),['schema','recordId','recordRevision','sourceId','sourceApp','sourceKind','title','contentHash','updatedAt'].sort());
    const allowed=await post(path,request);
    assert.equal(allowed.status,200,JSON.stringify(allowed.value));
    assert.deepEqual(allowed.value,JSON.parse(input.packet.text!));
    assert.equal((await post(path,request,'Bearer gek_v1.fixture')).status,403);
    for(const invalid of [{host:'neural-map'},{sourceId:'unrelated'},{policyRevision:'other'},
      {generation:81},{expiresAt:null},{objectRevision:page.object.revision+1},{destination:'model'},
      {payload:{...request.payload,namespace:'other'}},{payload:{...request.payload,sha256:'0'.repeat(64)}}]){
      const result=await post(path,{...request,...invalid});
      assert.ok([400,403,409].includes(result.status),JSON.stringify(invalid));
      assert.ok(!JSON.stringify(result.value).includes('Current source only'));
    }
    assert.equal(selectedSourceOffer(page.object,selected,'files',page.payloads,Date.parse(offer.pin.expiresAt)),null);
    for(const flag of [{privateTurn:true},{parentRecords:[{}]},{deskPermits:['desk']},{originalId:'file'},
      {policyEnvelope:{...(selected.metadata.policyEnvelope as object),exportPolicy:'prohibited'}}])
      assert.equal(selectedSourceOffer(page.object,{...selected,metadata:{...selected.metadata,...flag}},'files',page.payloads),null);
    // Attachment pointers do not authorize receipt or payload release.
    for(const attachment of [{retainedPayloadOriginalId:'checkpoint'},{originalIds:['checkpoint']}]){
      assert.equal(selectedSourceOffer({...page.object,metadata:{...page.object.metadata,...attachment}},selected,'files',page.payloads),null);
      assert.equal(selectedSourceOffer(page.object,{...selected,metadata:{...selected.metadata,...attachment}},'files',page.payloads),null);
    }
    // Simulate a policy change after the worker read. The final proof must deny both content and audit release.
    await assert.rejects(exportSelectedSource(store,{record:async query=>{
      const result=store.readMemoryRecord(query);
      db.prepare("UPDATE intel_world_memory_source_lifecycle SET policy_revision='withdrawn' WHERE source_id=?").run(saved.sourceId);
      return result;
    }},saved.objectId,request,new AbortController().signal),/selected source changed/i);
    db.prepare("UPDATE intel_world_memory_source_lifecycle SET policy_revision=? WHERE source_id=?").run(request.policyRevision,saved.sourceId);
    const replacement=make('checked-release',72,'New source',policy);
    const newer=check(await post(normal,replacement),replacement);
    assert.equal(newer.objectId,saved.objectId);
    assert.notEqual((await post(path,request)).status,200,'old content cannot be downloaded as the current edition');
    assert.equal(db.prepare("SELECT count(*) n FROM intel_world_memory_mutation_audit WHERE target_id=? AND action IN ('source_payload_release','source_receipt_release')").get(saved.sourceId).n,2);
  }
  const first=make('file-id',1), second=make('file-id',2), id=first.packet.id!;
  const start=check(await post(normal,first),first);
  const earlier=held(id);
  const scoped=send({...make('scoped-owner',1).packet,projectId:'project-tide',datasetId:'dataset-tide'});
  const scopeOwner=check(await post(normal,scoped),scoped);
  const replacement=make('scoped-owner',2,'Corrected text');
  assert.equal((await post(normal,replacement)).status,409);
  assert.equal(store.getWorldMemorySourceById(scoped.packet.id!)?.projectId,'project-tide');
  check(await post(normal,send({...replacement.packet,projectId:'project-tide',datasetId:'dataset-tide'})),
    send({...replacement.packet,projectId:'project-tide',datasetId:'dataset-tide'}));
  const different=send({...replacement.packet,projectId:'project-tide',datasetId:'different'});
  assert.equal((await post(normal,different)).status,409);
  db.prepare('UPDATE intel_world_memory_objects SET dataset_id=? WHERE id=?').run('different',scopeOwner.objectId);
  const scopedEdit=(time:number)=>send({...make('scoped-owner',time,'Corrected text').packet,projectId:'project-tide',datasetId:'dataset-tide'});
  assert.equal((await post(normal,scopedEdit(2))).status,409,'a split scope cannot be reacknowledged');
  assert.equal((await post(migrate,scopedEdit(3))).status,409,'resaving must not conceal a split scope');
  assert.equal(held(scopeOwner.sourceId).source_revision_number,2);
  const edition=make('client-proof',5);
  const response=await post(normal,edition);
  check(response,edition);
  const fetchReal=globalThis.fetch;
  try{
    let current=response.value;
    globalThis.fetch=async()=>new Response(JSON.stringify(current),{status:200});
    assert.equal((await ingestWorldMemory(edition.packet)).source.id,edition.packet.id);
    for(const bad of [undefined, ...Object.entries(response.value.fileProof).map(([key,value])=>({
      ...response.value.fileProof,[key]:typeof value==='number'?-1:'altered'
    }))]){
      current={...response.value,fileProof:bad};
      await assert.rejects(ingestWorldMemory(edition.packet),/could not confirm/);
    }
  }finally{globalThis.fetch=fetchReal;}
  const wrongIdentity={...second,delivery:{...second.delivery,contentRevision:'different'}};
  for(const route of [migrate,normal]){
    assert.equal((await post(route,wrongIdentity)).status,409);
    assert.equal((await post(route,send(second.packet,{sourceRevisionNumber:200}))).status,400);
    assert.equal((await post(route,send({...second.packet,chunks:[{text:'different body'}]}))).status,400);
    assert.equal((await post(route,send({...second.packet,metadata:{...second.packet.metadata,appDataId:'another'}}))).status,400);
    assert.equal((await post(route,second,'Bearer gek_v1.fixture')).status,403);
    assert.deepEqual(held(id),earlier);
  }
  const foreign=send({...second.packet,sourceApp:'other'});
  assert.ok((await post(normal,foreign)).status>=400);
  assert.equal((await post('/api/world-memory/ingest',foreign.packet)).status,409);
  const otherOwner=send({...second.packet,id:'wm_app_data_notepad-notes_file-id',metadata:{}});
  assert.equal((await post(normal,otherOwner)).status,400);
  assert.equal(store.getWorldMemorySourceById(otherOwner.packet.id!),null);
  assert.deepEqual(held(id),earlier);

  const kept=check(await post(migrate,second),second);
  assert.equal(kept.objectId,start.objectId);
  assert.equal(kept.objectRevision,start.objectRevision);
  assert.equal(kept.contentHash,start.contentHash);
  assert.equal(held(id).source_revision_number,2);
  assert.deepEqual(check(await post(normal,second),second),kept);
  assert.equal((await post(normal,make('file-id',2,'Unapproved replacement'))).status,409);
  assert.equal((await post(migrate,first)).status,409,'superseded is not a retained file');
  const fourth=make('file-id',4,'New observation');
  settings.write({features:{files:{contribute:false}}});
  for(const route of [migrate,normal])assert.equal((await post(route,fourth)).status,409);
  assert.equal(held(id).source_revision_number,2);
  settings.write({features:{files:{contribute:true}}});
  const next=check(await post(migrate,fourth),fourth);
  assert.equal(next.objectId,start.objectId);
  assert.notEqual(next.contentHash,kept.contentHash);

  // Preserve operator intent across a new default, an explicit restatement, and a dated replay.
  const limited=make('limited',1,'Private',{allowedApplications:['files'],modelProcessing:'prohibited',
    exportPolicy:'prohibited',sensitivity:'sensitive',retention:'30_days'});
  const prior=await post(migrate,limited);
  check(prior,limited);
  check(await post(normal,limited),limited);
  const expiry=prior.value.result.source.metadata.policyEnvelope.expiresAt;
  assert.ok(expiry);
  for(const attempt of [make('limited',2,'Revision'),make('limited',3,'Revised again',
    {modelProcessing:'allowed',exportPolicy:'allowed',allowedApplications:['files','report-studio'],retention:'indefinite'})]){
    const update=await post(normal,attempt);
    check(update,attempt);
    const policy=update.value.result.source.metadata.policyEnvelope;
    assert.deepEqual(policy.allowedApplications,['files']);
    assert.equal(policy.sensitivity,'sensitive');
    assert.equal(policy.modelProcessing,'prohibited');
    assert.equal(policy.exportPolicy,'prohibited');
    assert.equal(policy.expiresAt,expiry);
    check(await post(migrate,attempt),attempt);
  }
  const approved=make('approved',1,'Report',{allowedApplications:['files','report-studio'],modelProcessing:'prohibited',exportPolicy:'prohibited'});
  const allowed=await post(normal,approved);
  check(allowed,approved);
  assert.deepEqual(allowed.value.result.source.metadata.policyEnvelope.allowedApplications,['files','report-studio']);
  const inherited=make('in-project',1,'Project document',{allowedApplications:['files','report-studio'],modelProcessing:'prohibited',exportPolicy:'prohibited'});
  const unsupported=await post(normal,send({...inherited.packet,projectId:'tide',
    metadata:{...inherited.packet.metadata,recordType:'report',deskPermits:['10000000-1111-4222-8333-444444444444']}}));
  assert.equal(unsupported.status,409);
  assert.match(unsupported.value.error,/outside a project or dataset/);
  assert.equal(store.getWorldMemorySourceById(inherited.packet.id!),null);
  const locked=make('limited',4,'Desk owner requested',{allowedApplications:['files','report-studio'],modelProcessing:'prohibited',exportPolicy:'prohibited'});
  const denied=await post(normal,send({...locked.packet,metadata:{...locked.packet.metadata,recordType:'report',deskPermits:['10000000-1111-4222-8333-444444444444']}}));
  assert.equal(denied.status,409);
  assert.match(denied.value.error,/needs approval/);
  assert.equal(held(limited.packet.id!).source_revision_number,3);

  // Keep the old migration schema and cap. Numbered captures use the adapter bound.
  const legacy=send({id:'wm_app_data_files_legacy',sourceApp:'files',sourceKind:'app_data',title:'Old notes',
    text:JSON.stringify({content:{name:'Old notes'}}),metadata:{appDataId:'legacy',timestamp:1}});
  assert.equal((await post(migrate,legacy)).status,200);
  const large=make('legacy',2,'Sea '.repeat(63000));
  assert.equal((await post(migrate,send({...legacy.packet,text:large.packet.text}))).status,400);
  check(await post(migrate,large),large);

  // A previously completed receipt is never proof that a rejected, quarantined
  // or removed record is still active. The source update rolls back as a unit.
  const original=held(id);
  for(const set of ["review_status='rejected'","review_status='merged'","quarantine_status='quarantined'","deleted_at='2026-01-01'"]){
    db.prepare('UPDATE intel_world_memory_objects SET '+set+' WHERE id=?').run(start.objectId);
    assert.equal((await post(migrate,fourth)).status,409);
    assert.equal((await post(normal,make('file-id',5,'New observation'))).status,409);
    assert.equal((await post(normal,make('file-id',6,'Changed'))).status,409,set);
    assert.equal(store.projectLibrarySource(id),null,set);
    assert.ok(db.prepare('SELECT 1 FROM intel_world_memory_objects WHERE id=? AND '+set).get(start.objectId),set);
    assert.deepEqual(held(id),original);
    db.prepare("UPDATE intel_world_memory_objects SET deleted_at=NULL,review_status='unreviewed',quarantine_status='clear' WHERE id=?").run(start.objectId);
  }
  store.deleteWorldMemorySource(id);
  assert.deepEqual((await post(migrate,fourth)).value,{skipped:true,reason:'withdrawn'});
  assert.equal((await post(normal,fourth)).status,409);
  store.restoreWorldMemorySource(id);
  const restored=make('file-id',7,'Restored');
  check(await post(normal,restored),restored);
  check(await post(migrate,restored),restored);
  // A canonical membership removed by another owner cannot be repaired by a save.
  const detached=make('detached',1);
  const detachedRecord=check(await post(normal,detached),detached);
  db.prepare('DELETE FROM intel_world_memory_object_sources WHERE object_id=? AND source_id=?')
    .run(detachedRecord.objectId,detachedRecord.sourceId);
  assert.equal(store.projectLibrarySource(detachedRecord.sourceId),null);
  assert.equal((await post(normal,make('detached',2,'Attempted repair'))).status,409);
  assert.equal(held(detachedRecord.sourceId).source_revision_number,1);

  // The lifecycle is ahead of the stored snapshot after a same-body save.
  // Withdraw/restore must not permit the older response to overwrite it.
  const ten=make('ordered',10), thirty=make('ordered',30);
  const base=check(await post(normal,ten),ten);
  check(await post(migrate,thirty),thirty);
  store.deleteWorldMemorySource(base.sourceId);
  assert.equal(held(base.sourceId).source_revision_number,30);
  store.restoreWorldMemorySource(base.sourceId);
  assert.equal(held(base.sourceId).source_revision_number,30);
  const late=await post(normal,make('ordered',20,'Delayed change'));
  assert.equal(late.value.outcome,'stale');
  assert.equal(late.value.result,undefined);
  assert.equal((await post(migrate,make('ordered',30,'Same number, changed body'))).status,409);
  const acknowledged=check(await post(normal,thirty),thirty);
  assert.equal(acknowledged.contentHash,base.contentHash);
  assert.deepEqual(check(await post(migrate,thirty),thirty),acknowledged);

  // An exact retry of the materialized source under the newly live
  // generation keeps its original absolute expiry and object identity.
  const dated=make('dated',2,'Expiry',{retention:'30_days'});
  const admitted=await post(normal,dated);
  const before=check(admitted,dated);
  store.deleteWorldMemorySource(before.sourceId);
  store.restoreWorldMemorySource(before.sourceId);
  const accepted=await post(normal,dated);
  assert.equal(check(accepted,dated).objectId,before.objectId);
  assert.equal(accepted.value.result.source.metadata.policyEnvelope.expiresAt,
    admitted.value.result.source.metadata.policyEnvelope.expiresAt);
  assert.ok(accepted.value.receipt.generation>admitted.value.receipt.generation);
  assert.notEqual(accepted.value.receipt.id,admitted.value.receipt.id);

  const oldFile=send({...legacy.packet,id:'wm_app_data_files_before',metadata:{appDataId:'before',timestamp:4}});
  assert.equal((await post(migrate,oldFile)).status,200);
  store.deleteWorldMemorySource(oldFile.packet.id!);
  store.restoreWorldMemorySource(oldFile.packet.id!);
  assert.equal(held(oldFile.packet.id!).source_revision_number,null);
  assert.equal((await post(migrate,oldFile)).status,200);
  const numbered=make('before',5,'First numbered edit');
  check(await post(normal,numbered),numbered);
  const parentRequest=make('evergreen',1);
  const parent=check(await post(normal,parentRequest),parentRequest);
  const withParent=(timestamp:number,text:string)=>{
    const draft=make('derived-dated',timestamp,text,{retention:'30_days'});
    return send({...draft.packet,metadata:{...draft.packet.metadata,parentRecordIds:[parent.objectId]}});
  };
  const dependent=withParent(1,'Dated saved report');
  const firstDependent=await post(normal,dependent);
  const dependentProof=check(firstDependent,dependent);
  const retryDependent=await post(migrate,dependent);
  assert.deepEqual(check(retryDependent,dependent),dependentProof);
  assert.equal(firstDependent.value.receipt.id,retryDependent.value.receipt.id);
  const ceiling=firstDependent.value.result.source.metadata.policyEnvelope.expiresAt;
  const amended=withParent(2,'Scheduled revision');
  const newer=await post(normal,amended);
  check(newer,amended);
  assert.equal(newer.value.result.source.metadata.policyEnvelope.expiresAt,ceiling);
  check(await post(normal,amended),amended);

  // F-066 is a real server policy owner. A string pretending to be that
  // owner is insufficient. A genuine reviewed upgrade permits later edits.
  const {applyFilesLocalModelMigration,planFilesLocalModelMigration}=await import('../src/platform/memory/server/sources/filesLocalModelMigration');
  const template=make('policy-transition',1,'Historical default',{modelProcessing:'prohibited'});
  const previousDefault=send({...template.packet,metadata:{...template.packet.metadata,policyDefaults:['modelProcessing']}});
  const policyOwner=check(await post(normal,previousDefault),previousDefault);
  const plan=planFilesLocalModelMigration(db);
  assert.ok(plan.eligible.some(row=>row.sourceId===policyOwner.sourceId));
  applyFilesLocalModelMigration(db,plan.planHash);
  const reviewed=store.getWorldMemorySourceById(policyOwner.sourceId)!;
  const edit=make('policy-transition',2,'Later approved edit');
  db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.exportPolicy','allowed') WHERE id=?")
    .run(policyOwner.sourceId);
  assert.equal((await post(normal,edit)).status,409,'the approval is bound to the exact reviewed policy');
  db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?')
    .run(JSON.stringify(reviewed.metadata),policyOwner.sourceId);
  const acceptedEdit=await post(normal,edit);
  assert.equal(check(acceptedEdit,edit).objectId,policyOwner.objectId);
  assert.equal(acceptedEdit.value.result.source.metadata.policyEnvelope.modelProcessing,'local_only');
  assert.deepEqual(acceptedEdit.value.result.source.metadata.policyEnvelope.allowedApplications,['files']);
  console.log('Files capture owner, bound delivery, replay, policy continuity and transactional materialization passed.');
}finally{
  server.closeAllConnections();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  settings.close();
  store.close();
  await rm(dir,{recursive:true,force:true});
}
