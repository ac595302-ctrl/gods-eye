import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {listRetainedAppRecords,findRetainedAppRecord,receiveAppRecord,retainedAppRecordRef,APP_MEMORY_RECEIVE_CONTRACT} from '../src/platform/memory/adapter/appDataReceiver';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {restoreWithdrawnAppData} from '../src/platform/memory/server/sources/appDataRestore';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

// Receive half: exact identity, the caller's decoder, explicit unavailable/unsupported outcomes.
{
 const calls:any[]=[];
 const objects=[
  {id:'obj-a',displayLabel:'Layer A',metadata:{originSourceId:'wm_app_data_world-computed-layers_a',payloadNamespace:'saved-file-1'}},
  {id:'obj-b',displayLabel:'Unbound',metadata:{}},
 ] as any[];
 const responses:Record<string,{status:number;body?:unknown}>={
  'obj-a':{status:200,body:{content:{points:[1]}}},
  'obj-gone':{status:404},
  'obj-old':{status:200,body:{content:{legacy:true}}},
 };
 const deps={
  list:async(input:any)=>{calls.push(['list',input]);return {objects:input.provenance.sourceId?objects.filter(o=>o.metadata.originSourceId===input.provenance.sourceId):objects};},
  fetch:(async(url:string,init:RequestInit)=>{calls.push(['fetch',url,init]);const id=decodeURIComponent(url.split('/')[4]);const r=responses[id];return {ok:r.status<300,status:r.status,json:async()=>r.body} as Response;}) as typeof fetch,
 };
 const refs=await listRetainedAppRecords('world-computed-layers',{limit:500},deps);
 assert.deepEqual(refs,[{recordId:'obj-a',sourceId:'wm_app_data_world-computed-layers_a',namespace:'saved-file-1',title:'Layer A'}],'a catalog object without an exact payload reference is not receivable');
 assert.deepEqual(calls[0][1].provenance,{apps:['world-computed-layers']});assert.equal(calls[0][1].limit,200,'list is bounded');
 assert.equal(retainedAppRecordRef({id:'x',displayLabel:'x',metadata:{originSourceId:'',payloadNamespace:'n'}} as any),null);
 assert.equal((await findRetainedAppRecord('wm_app_data_world-computed-layers_a',undefined,deps))?.recordId,'obj-a');
 assert.equal(await findRetainedAppRecord('missing',undefined,deps),null,'an uncommitted save is not found');
 const decode=(payload:any)=>Array.isArray(payload?.content?.points)?payload.content.points as number[]:null;
 const got=await receiveAppRecord(refs[0],decode,undefined,deps);
 assert.equal(got.status,'received');assert.equal(got.contract,APP_MEMORY_RECEIVE_CONTRACT);if(got.status==='received')assert.deepEqual(got.value,[1]);
 const [,url,init]=calls.at(-1);
 assert.equal(url,'/api/world-memory/records/obj-a/source-data?sourceId=wm_app_data_world-computed-layers_a&namespace=saved-file-1','exact record, source and payload namespace');
 assert.equal(init.credentials,'same-origin');assert.equal(init.cache,'no-store');assert.equal(init.redirect,'error');
 const gone=await receiveAppRecord({...refs[0],recordId:'obj-gone'},decode,undefined,deps);
 assert.equal(gone.status,'unavailable');assert.match((gone as any).message,/withdrawn/);
 const old=await receiveAppRecord({...refs[0],recordId:'obj-old'},decode,undefined,deps);
 assert.equal(old.status,'unsupported','an unreadable format is reported, never coerced');
}

// Restore half: operator withdrawal returns under the same ID and policy; other cases refuse.
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-receive-restore-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const db=path.join(root,'workspace.sqlite');let store=new IntelRuntimeStore(db);
try{
 const save=(feature:string,id:string,content:unknown,memory:any={})=>{
  const plan=planAppMemoryWrite(feature,{id,type:'fixture_snapshot',timestamp:Date.now(),content},{memory:{titleFields:['content.title'],...memory}});
  if(plan.mode!=='retained')throw Error('not retained');
  const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;
  assert.ok(saved.objectId,'saved');return {objectId:saved.objectId as string,sourceId:plan.packet.id!};
 };
 const layer=save('world-computed-layers','computed-layer:instance-1',{title:'Synthetic layer',points:[{lat:1,lng:2,value:3}]});
 const before=store.getWorldMemorySourceById(layer.sourceId)!;
 assert.deepEqual(restoreWithdrawnAppData(store,layer.sourceId),{status:'already_live',sourceId:layer.sourceId},'restoring a live record is a no-op');
 store.deleteWorldMemorySource(layer.sourceId,{reason:'client_source_removed'});
 assert.equal(store.readMemoryRecord({id:layer.objectId}),null,'withdrawn');
 store.close();store=new IntelRuntimeStore(db);
 assert.deepEqual(restoreWithdrawnAppData(store,layer.sourceId),{status:'restored',sourceId:layer.sourceId},'restore after restart');
 const after=store.getWorldMemorySourceById(layer.sourceId)!;
 assert.equal(store.readMemoryRecord({id:layer.objectId})?.object.id,layer.objectId,'same canonical ID');
 assert.equal(after.contentHash,before.contentHash,'same revision');
 assert.deepEqual(after.metadata.policyEnvelope,before.metadata.policyEnvelope,'same policy');
 assert.equal(after.sensitivity,before.sensitivity);

 const owned=save('world-computed-layers','computed-layer:instance-2',{title:'Owner-withdrawn layer'});
 store.deleteWorldMemorySource(owned.sourceId,{reason:'parent_withdrawn'});
 const ownerRefusal=restoreWithdrawnAppData(store,owned.sourceId);
 assert.equal(ownerRefusal.status,'refused');assert.equal((ownerRefusal as any).reason,'owner_withdrawal');
 assert.equal(store.readMemoryRecord({id:owned.objectId}),null,'refusal leaves it withdrawn');

 const short=save('world-computed-layers','computed-layer:instance-3',{title:'Short retention layer'},{policy:{retention:'30_days'}});
 const shortPolicy=store.getWorldMemorySourceById(short.sourceId)!.metadata.policyEnvelope as any;
 assert.equal(shortPolicy.retention,'30_days');
 store.deleteWorldMemorySource(short.sourceId,{reason:'client_source_removed'});
 const later=Date.parse(shortPolicy.expiresAt||shortPolicy.approvedAt)+31*86_400_000;
 assert.ok(Number.isFinite(later),'dated retention has an anchor');
 const expired=restoreWithdrawnAppData(store,short.sourceId,later);
 assert.equal(expired.status,'refused');assert.equal((expired as any).reason,'expired','retention period is not reset by restore');

 const parent=save('files','fixture-parent',{title:'Parent source'});
 const child=save('node-scenes','node-scene:derived',{title:'Derived construct'},{record:'node_construct',parentRecordIds:[parent.objectId]});
 store.deleteWorldMemorySource(child.sourceId,{reason:'client_source_removed'});
 store.deleteWorldMemorySource(parent.sourceId,{reason:'client_source_removed'});
 const orphan=restoreWithdrawnAppData(store,child.sourceId);
 assert.equal(orphan.status,'refused');assert.equal((orphan as any).reason,'parent_unavailable');
 assert.equal(restoreWithdrawnAppData(store,parent.sourceId).status,'restored');
 assert.equal(restoreWithdrawnAppData(store,child.sourceId).status,'restored','restored once its parent is live');

 const hard=save('world-computed-layers','computed-layer:instance-4',{title:'Hard removed'});
 assert.equal(((store as any).db.prepare('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?').get(hard.sourceId)).n,1,'a Library capture holds its structured payload');
 store.deleteWorldMemorySource(hard.sourceId,{reason:'user_permanently_deleted_file',hard:true});
 assert.equal(((store as any).db.prepare('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?').get(hard.sourceId)).n,0,'permanent removal removes its payload instead of failing on the foreign key');
 assert.equal((restoreWithdrawnAppData(store,hard.sourceId) as any).reason,'not_found','a hard delete cannot be restored');

 store.ingestWorldMemoryPacket({id:'wm_fixture_external',sourceApp:'global-feed',sourceKind:'article',scopeKey:'fixture',title:'Not app data',text:'Synthetic article fixture',sensitivity:'public'} as any);
 assert.equal(store.getWorldMemorySourceById('wm_fixture_external')?.sourceKind,'article');
 store.deleteWorldMemorySource('wm_fixture_external',{reason:'client_source_removed'});
 assert.equal((restoreWithdrawnAppData(store,'wm_fixture_external') as any).reason,'not_app_data','other owners restore their own records');
 // The Removed list in Unified Files uses the same rules as Restore.
 const listed=()=>store.readTrashedAppData({limit:50}).records.map(row=>row.sourceId);
 const removed=save('files','fixture-removed',{title:'Removed note'});
 store.deleteWorldMemorySource(removed.sourceId,{reason:'user_permanently_deleted_file'});
 assert.ok(listed().includes(removed.sourceId),'an operator-removed record is listed');
 assert.equal(listed().includes(owned.sourceId),false,'an owner-withdrawn record is not listed');
 assert.equal(listed().includes(child.sourceId),false,'a record whose parent is gone is not listed');
 assert.equal(restoreWithdrawnAppData(store,removed.sourceId).status,'restored');
 assert.equal(listed().includes(removed.sourceId),false,'a restored record leaves the list');
 console.log('Receive/restore: exact-ID receive with explicit unavailable/unsupported; operator restore after restart keeps ID, revision and policy; owner withdrawal, expired retention, withdrawn parent, hard delete and foreign owner refused. No provider/model calls.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
