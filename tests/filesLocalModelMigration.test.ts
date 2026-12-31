import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-files-policy-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {planFilesLocalModelMigration,applyFilesLocalModelMigration,revertFilesLocalModelMigration}=await import('../src/platform/memory/server/sources/filesLocalModelMigration');
const {createCanonicalMemoryPort}=await import('../src/platform/memory/server/embedding/canonicalMemoryPort');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const db=(store as any).db;
try{
 const OLD={retention:'indefinite',exportPolicy:'restricted',modelProcessing:'prohibited',piiClassification:'possible'};
 const ingest=(id:string,input:{sourceApp?:string;sensitivity?:string;policy?:Record<string,string>;metadata?:Record<string,unknown>}={})=>{
  store.ingestWorldMemoryEnvelopeV2({schemaVersion:2,producerId:'research-source-retain',originClass:'raw_observation',idempotencyKey:'files-policy:'+id,
   packet:{id,title:'Saved '+id,sourceApp:input.sourceApp||'files',sourceKind:'app_data',scopeKey:'files-policy:'+id,sensitivity:input.sensitivity||'internal',
    text:'Harbor pier saved work '+id,metadata:input.metadata||{},policy:input.policy||OLD}} as any,{clientSubmission:false});
  store.upsertWorldMemoryObject({id:'obj-'+id,kind:'evidence',subtype:'memo',displayLabel:'Harbor pier '+id,sensitivity:input.sensitivity||'internal'} as any,{sourceId:id,role:'supports'});
 };
 ingest('wm_fp_memo',{metadata:{recordType:'memo'}});
 ingest('wm_fp_upload',{metadata:{originalId:'orig-1'}});
 ingest('wm_fp_explicit',{metadata:{recordType:'report',policyDefaults:['retention','exportPolicy','piiClassification']}});
 ingest('wm_fp_bio',{sensitivity:'restricted',metadata:{recordType:'biometric_assessment'},policy:{...OLD,retention:'1_year',exportPolicy:'prohibited'}});
 ingest('wm_fp_bio_internal',{metadata:{recordType:'biometric_assessment'}});
 ingest('wm_fp_retention',{policy:{...OLD,retention:'1_year'}});
 ingest('wm_fp_gmail',{sourceApp:'connector-evidence'});
 ingest('wm_fp_deleted');
 db.prepare("UPDATE intel_world_memory_sources SET deleted_at=? WHERE id='wm_fp_deleted'").run(new Date().toISOString());
 const envelope=(id:string)=>JSON.parse(db.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').get(id).metadata_json).policyEnvelope;
 const before=Object.fromEntries(['wm_fp_memo','wm_fp_upload'].map(id=>[id,envelope(id)]));
 const local=()=>store.listWorldMemoryObjects({subtypes:['memo'],limit:100,policyProfile:'operator-catalog',modelUse:'local'} as any).objects.map(row=>row.id).sort();
 const cloud=()=>store.listWorldMemoryObjects({subtypes:['memo'],limit:100,policyProfile:'operator-catalog',modelUse:'cloud'} as any).objects.map(row=>row.id).sort();
 assert.deepEqual(local(),[],'nothing old-default is locally readable before the migration');
 assert.deepEqual(cloud(),[],'nor by cloud models');

 const plan=planFilesLocalModelMigration(db);
 assert.deepEqual(plan.eligible.map(item=>item.sourceId),['wm_fp_memo','wm_fp_upload']);
 assert.deepEqual(Object.fromEntries(plan.preserved.map(item=>[item.sourceId,item.reason.split(' ')[0]])),{wm_fp_bio:'Sensitivity',wm_fp_bio_internal:'Record',wm_fp_explicit:'The',wm_fp_retention:'Non-default'});
 assert.ok(![...plan.preserved,...plan.eligible].some(item=>item.sourceId==='wm_fp_gmail'||item.sourceId==='wm_fp_deleted'),'only live Unified Files sources are in scope');
 assert.deepEqual(envelope('wm_fp_memo'),before.wm_fp_memo,'the dry run writes nothing');
 assert.throws(()=>applyFilesLocalModelMigration(db,'0'.repeat(64)),/changed since the reviewed plan/);

 const receipt=applyFilesLocalModelMigration(db,plan.planHash);
 assert.equal(receipt.changed.length,2);
 assert.equal(envelope('wm_fp_memo').modelProcessing,'local_only');
 assert.equal(envelope('wm_fp_explicit').modelProcessing,'prohibited','explicit per-record prohibition kept');
 assert.equal(envelope('wm_fp_bio').modelProcessing,'prohibited');
 assert.equal(envelope('wm_fp_memo').exportPolicy,'restricted','other policy fields unchanged');
 assert.deepEqual(local(),['obj-wm_fp_memo','obj-wm_fp_upload'],'local model (meaning search) may now read migrated records');
 // Owner, 3 Dec 2026: "local models only" must not stop the app's workflows, so cloud research reads these internal
 // records too. Only sensitive local-only records stay local (memoryModelUsePolicy); prohibited and restricted ones stay out.
 assert.deepEqual(cloud(),['obj-wm_fp_memo','obj-wm_fp_upload'],'cloud research reads migrated internal records; explicit, restricted and non-default prohibitions stay out');
 const eligible=createCanonicalMemoryPort({db,readRecord:()=>null as any,readOriginal:()=>null as any}).eligibleSources(100,'').map(item=>item.sourceId);
 assert.ok(eligible.includes('wm_fp_memo')&&!eligible.includes('wm_fp_explicit')&&!eligible.includes('wm_fp_bio'),'embedding eligibility follows the migrated policy');
 assert.equal(db.prepare("SELECT count(*) n FROM intel_world_memory_mutation_audit WHERE request_id=? AND action='policy_reclassification'").get(receipt.receiptId).n,2);

 const again=planFilesLocalModelMigration(db);
 assert.equal(again.eligible.length,0,'idempotent: a second plan finds nothing to change');
 assert.throws(()=>applyFilesLocalModelMigration(db,plan.planHash),/changed since the reviewed plan/);
 assert.equal(applyFilesLocalModelMigration(db,again.planHash).changed.length,0);

 // A newer operator decision on one record is not undone by revert.
 const memo=JSON.parse(db.prepare("SELECT metadata_json FROM intel_world_memory_sources WHERE id='wm_fp_upload'").get().metadata_json);
 memo.policyEnvelope={...memo.policyEnvelope,modelProcessing:'allowed',approvedBy:'operator'};
 db.prepare("UPDATE intel_world_memory_sources SET metadata_json=? WHERE id='wm_fp_upload'").run(JSON.stringify(memo));
 const reverted=revertFilesLocalModelMigration(db,receipt.receiptId);
 assert.deepEqual(reverted.changed.map(item=>item.sourceId),['wm_fp_memo']);
 assert.deepEqual(reverted.skipped.map(item=>item.sourceId),['wm_fp_upload']);
 assert.deepEqual(envelope('wm_fp_memo'),before.wm_fp_memo,'revert restores the exact prior envelope');
 assert.equal(envelope('wm_fp_upload').modelProcessing,'allowed');
 assert.equal(revertFilesLocalModelMigration(db,receipt.receiptId).changed.length,0,'revert is idempotent');
 console.log('Unified Files local-model policy migration: reviewed plan, explicit/restricted/non-default preserved, stale plan refused, idempotent apply, audited, exact revert passed.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
