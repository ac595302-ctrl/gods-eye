import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-parent-policy-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {createWorldMemoryIngressEnvelope}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const {planAppMemoryWrite}=await import('../src/platform/memory/adapter/appDataAdapter');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
try{
 const seed=store.retainLibraryCapture(createWorldMemoryIngressEnvelope({id:'wm_app_data_files_seed',sourceApp:'files',sourceKind:'app_data',title:'Synthetic policy-boundary source',text:'Synthetic receipt fixture',sensitivity:'public',policy:{allowedApplications:['neural-map','unified-files'],modelProcessing:'allowed',exportPolicy:'allowed'}}));
 assert.ok('objectId' in seed&&seed.objectId);const parent=seed.objectId!;
 // Explicit test-only ledger setup. Sources share harmless fixture bytes, but
 // each receipt has an independent policy; this is not product identity merging.
 const db=(store as any).db,base=db.prepare('SELECT * FROM intel_world_memory_sources WHERE id=?').get('wm_app_data_files_seed');
 const columns=Object.keys(base),insert=db.prepare(`INSERT INTO intel_world_memory_sources(${columns.join(',')}) VALUES(${columns.map(()=>'?').join(',')})`);
 const link=db.prepare("INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,confidence,extraction_method,provenance_json,local_references_json,created_at,updated_at) VALUES(?,?,'derived_from',0.5,'fixture','{}','[]',?,?)");
 const append=(n:number,restricted=false)=>{const id='wm_policy_receipt_'+String(n).padStart(4,'0'),metadata=JSON.parse(base.metadata_json);if(restricted)metadata.policyEnvelope={sensitivity:'sensitive',allowedApplications:['neural-map','unified-files'],modelProcessing:'prohibited',exportPolicy:'prohibited',retention:'30_days'};insert.run(...columns.map(key=>key==='id'?id:key==='metadata_json'?JSON.stringify(metadata):key==='sensitivity'&&restricted?'sensitive':base[key]));link.run(parent,id,base.created_at,base.updated_at);return id;};
 for(let n=1;n<=50;n++)append(n);
 const privateSource=append(51,true);assert.equal(store.parentRecordPolicies([parent])[0].sources!.length,52);
 const plan=planAppMemoryWrite('node-scenes',{id:'node-scene:boundary',type:'node_scene',timestamp:Date.now(),content:{title:'Policy boundary construct'}},{memory:{record:'node_construct',parentRecordIds:[parent]}});assert.equal(plan.mode,'retained');if(plan.mode!=='retained')throw Error('Expected retention');
 const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));assert.ok('objectId' in saved&&saved.objectId);
 const source=store.getWorldMemorySourceById('wm_app_data_node-scenes_node-scene:boundary')!;
 const policy=source.metadata.policyEnvelope as any;assert.equal(source.sensitivity,'sensitive');assert.equal(policy.modelProcessing,'prohibited');assert.equal(policy.exportPolicy,'prohibited');assert.deepEqual(policy.allowedApplications,['neural-map','unified-files']);
 const object=store.getWorldMemoryObject(saved.objectId!)!;assert.equal((object.metadata.parentRecords as any[])[0].sources.length,52);
 store.deleteWorldMemorySource(privateSource,{reason:'Withdraw private receipt beyond former50-source cap'});assert.equal(store.getWorldMemoryObject(saved.objectId!),null);
 store.restoreWorldMemorySource(privateSource);assert.ok(store.getWorldMemoryObject(saved.objectId!));
 for(let n=52;n<=2000;n++)append(n);
 assert.throws(()=>store.parentRecordPolicies([parent]),(error:any)=>error.statusCode===422&&/no source policy was omitted/.test(error.message));
 console.log('Parent policy coverage: private52nd receipt constrains derived work, exact52-source lineage, withdrawal/restore, explicit2001-source refusal.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
