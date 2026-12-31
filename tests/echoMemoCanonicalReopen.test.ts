import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

const root=await mkdtemp(path.join(os.tmpdir(),'ge-echo-reopen-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')),originals=new OriginalStore();
try{
 const audio=originals.retain(Buffer.concat([Buffer.from('RIFF0000WAVE'),Buffer.alloc(32)]),'fixture.wav','audio/wav').original;
 // Capture the real registration plan before this file becomes an attachment.
 const planned=store.planLibraryReconcile(20,false);
 const p={id:'p1',start:0,end:30,text:'A retained quotation.'};
 const data={version:2,fileName:'Fixture',subject:'Fixture',analysis:null,audioSrc:'',original:audio,mimeType:audio.mimeType,
  passages:[p,{id:'p2',start:31,end:40,text:'Unselected passage.'}],checked:['p1'],reviewedPassages:[p],
  review:{summary:'Retained finding',findings:[{text:'Finding',passageId:p.id,quote:'retained quotation'}],questions:[]},reviewModel:'Fixture model',timestamp:100};
 function save(id:string,apps:string[],body:Record<string,unknown>=data,at=100){
  const plan=planAppMemoryWrite('files',{id,type:'file',scope:'echo-memo:'+id,timestamp:at,content:{name:'EchoMemo_Fixture.json',type:'application/json',kind:'application/json',sourceApp:'ECHO MEMOS',data:body,memoryProjection:'none'}},{memory:{record:'memo',labels:['Echo memo'],policy:{allowedApplications:apps}}});
  if(plan.mode!=='retained')throw Error('fixture was not admitted');
  const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
  if(!('result' in saved)||!saved.result||!('objectId' in saved)||!saved.objectId)throw Error('fixture not projected');
  return {recordId:saved.objectId,sourceId:plan.packet.id!,namespace:'saved-file-'+saved.result.source.contentHash};
 }
 const ref=save('memo-allowed',['files','echo']);
 const old=save('memo-old',['files']);
 const typed=save('memo-typed',['files','echo'],{version:2,analysis:null,audioSrc:'',fileName:'Typed',mimeType:'',passages:[{id:'note',start:0,end:0,text:'Typed note'}],checked:[]});
 assert.equal(store.readEchoMemoHeader(old),null,'files-only historical grant is never widened');
 assert.throws(()=>store.readEchoMemo(old),/current edition|permission/i);
 const initial=store.readEchoMemo(ref);
 assert.deepEqual(initial.memo.checked,['p1']);
 assert.deepEqual(initial.memo.reviewedPassages,[p]);
 assert.equal(initial.audio.state,'available');
 assert.ok(initial.ref.pin);
 assert.deepEqual(store.readEchoMemo(typed).memo.checked,[]);
 assert.equal(store.readEchoMemo(typed).audio.state,'none');
 assert.throws(()=>store.readEchoMemo({...ref,recordId:old.recordId}),/current edition|permission/i);
 assert.throws(()=>store.readEchoMemo({...ref,namespace:typed.namespace}),/current edition|permission/i);
 originals.trash(audio.id);
 assert.equal(store.readEchoMemo({...ref,pin:initial.ref.pin}).audio.state,'unavailable','independently trashed audio must not play');
 originals.trash(audio.id,true);
 assert.equal(store.readEchoMemo({...ref,pin:initial.ref.pin}).audio.state,'available','restore respects exact original bytes');
 // A separate file grant must remain current, even after permanent removal
 // leaves the file itself in place. Only its recording becomes unavailable.
 const ownerId='wm_original:'+audio.id;
 const until=new Date(Date.now()+60_000).toISOString();
 assert.equal(store.reconcileLibrarySources(20,planned).linkedFiles,1);
 const prior=store.getWorldMemorySourceById(ownerId)!;
 assert.equal(store.readEchoMemo(ref).audio.state,'unavailable','the initial Files-only grant must not be widened');
 // Seed a separately approved, short-lived grant in this disposable DB.
 const {worldMemoryPolicyRevision}=await import('../src/features/unified-memory/runtime/worldMemoryEngine');
 const policy={...(prior.metadata.policyEnvelope as any),allowedApplications:['files','echo'],expiresAt:until};
 const revision=worldMemoryPolicyRevision({...prior,policy});
 const db=(store as any).db;
 db.prepare(`UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,
    '$.policyEnvelope',json(?),'$.worldMemoryDelivery.policyRevision',?) WHERE id=?`).run(JSON.stringify(policy),revision,ownerId);
 db.prepare('UPDATE intel_world_memory_source_lifecycle SET policy_revision=? WHERE source_id=?').run(revision,ownerId);
 const separate=store.readEchoMemo(ref).audio;
 assert.equal(separate.state,'available');
 if(separate.state!=='available'||initial.audio.state!=='available')throw Error('missing audio');
 assert.equal(separate.expiresAt,until);
 assert.notEqual(separate.grant,initial.audio.grant);
 assert.equal(store.checkEchoMemo(initial.ref,audio).grant,separate.grant);
 store.deleteWorldMemorySource(ownerId,{reason:'user_moved_to_trash'});
 assert.equal(store.checkEchoMemo(initial.ref,audio).audio,'unavailable');
 store.restoreWorldMemorySource(ownerId);
 const restored=store.readEchoMemo(ref).audio;
 assert.equal(restored.state,'available');
 if(restored.state==='available')assert.notEqual(restored.grant,separate.grant);
 store.deleteWorldMemorySource(ownerId,{reason:'user_deleted',hard:true});
 assert.equal(store.getWorldMemorySourceById(ownerId),null);
 assert.equal(store.readEchoMemo(ref).audio.state,'unavailable');
 assert.equal(store.readEchoMemo(ref).memo.passages?.[0].text,p.text);
 store.deleteWorldMemorySource(ref.sourceId,{reason:'user_moved_to_trash'});
 assert.throws(()=>store.readEchoMemo({...ref,pin:initial.ref.pin}),/current edition|permission/i);
 store.restoreWorldMemorySource(ref.sourceId);
 assert.throws(()=>store.readEchoMemo({...ref,pin:initial.ref.pin}),/current edition|permission/i,'old launch generation cannot be reopened');
 assert.equal(store.readEchoMemo(ref).memo.fileName,'Fixture');
 assert.equal(store.listWorldMemoryObjects({subtypes:['memo'],limit:20,includeTotal:false,policyProfile:'operator-catalog'}).objects.length,3,'opening creates no duplicate or extra record');
 console.log('Echo canonical reopen validates exact memo/grant, checked passages and independent recording lifecycle.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
