import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {ECHO_DELETE_REASON,ECHO_MOVE_REASON,echoMemoSourceId,type EchoMemoLifecycle} from '../src/shared/echoMemoLifecycle';
import {changeEchoMemo} from '../src/features/echo-memos/runtime/echoMemoLifecycle';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-echo-lifecycle-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')),originals=new OriginalStore();
try{
 const id='echo-fixture',sourceId=echoMemoSourceId(id);
 const audio=originals.retain(Buffer.from('fake recording'),'fixture.wav','audio/wav').original;
 const plan=planAppMemoryWrite('files',{id,type:'file',scope:'fixture',timestamp:1234,content:{sourceApp:'ECHO MEMOS',name:'Fixture memo',data:{original:{id:audio.id},passages:[]}}},{memory:{record:'memo'}});
 if(plan.mode!=='retained')throw Error('fixture denied');
 store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
 const state=()=>store.echoMemoLifecycle(id);
 const live=state();
 assert.equal(live.state,'live');assert.equal(live.revision,1234);assert.ok(live.pin);
 const move=ECHO_MOVE_REASON+live.pin+'.'+live.bodyDigest;
 assert.throws(()=>store.withdrawEchoMemo(sourceId,ECHO_DELETE_REASON+live.pin+'.'+live.bodyDigest,true),/changed|unavailable/);
 assert.equal(store.withdrawEchoMemo(sourceId,move,false),true);
 const trashed=state();
 assert.equal(trashed.state,'trashed');
 assert.equal(store.withdrawEchoMemo(sourceId,move,false),true,'a lost acknowledgement is idempotent');
 assert.equal(Boolean(originals.get(audio.id).trashedAt),false);
 assert.equal(store.restoreEchoMemo(sourceId,trashed.pin!).status,'restored');
 assert.equal(state().state,'live');
 assert.throws(()=>store.withdrawEchoMemo(sourceId,move,false),/changed|unavailable/,'an old recovery intent cannot remove a restored edition');
 assert.equal(store.withdrawEchoMemo(sourceId,ECHO_MOVE_REASON+state().pin+'.'+state().bodyDigest,false),true);
 const forever=ECHO_DELETE_REASON+state().pin+'.'+state().bodyDigest;
 assert.equal(store.withdrawEchoMemo(sourceId,forever,true),true);
 assert.equal(state().state,'deleted');assert.equal(state().revision,1234);
 assert.equal(store.withdrawEchoMemo(sourceId,forever,true),true,'a lost hard-delete acknowledgement is idempotent');
 assert.equal(store.getWorldMemorySourceById(sourceId),null);
 assert.equal(store.readTrashedAppData().records.some(item=>item.sourceId===sourceId),false);
 assert.equal(Boolean(originals.get(audio.id).trashedAt),false);
 assert.throws(()=>store.restoreEchoMemo(sourceId,trashed.pin!),/changed|unavailable/);
 const fakeLive:EchoMemoLifecycle={id,state:'live',revision:1234,pin:'a'.repeat(64),bodyDigest:'b'.repeat(64)};
 let requests=0;
 const deps={
  read:async()=>fakeLive,
  withdraw:async()=>{requests++;return 'pending' as const;},
  restore:async()=>{},cancelCapture:async()=>{},localOnly:()=>false,
 };
 assert.match(await changeEchoMemo(id,1234,'b'.repeat(64),'move',deps),/not acknowledged/);assert.equal(requests,1);
 assert.match(await changeEchoMemo(id,1234,'c'.repeat(64),'move',deps),/editions differ/);assert.equal(requests,1);
 assert.match(await changeEchoMemo(id,1235,'b'.repeat(64),'move',deps),/editions differ/);assert.equal(requests,1);
 assert.match(await changeEchoMemo(id,1234,'b'.repeat(64),'delete',deps),/expected place/);assert.equal(requests,1);
 const absent:EchoMemoLifecycle={id,state:'absent',revision:null,pin:null,localOnly:true};
 let cancelled=false;
 assert.equal(await changeEchoMemo(id,1234,'b'.repeat(64),'restore',{...deps,read:async()=>absent,localOnly:()=>true,cancelCapture:async()=>{cancelled=true;}}),'');
 assert.equal(cancelled,true);
 assert.match(await changeEchoMemo(id,1234,'b'.repeat(64),'delete',{...deps,read:async()=>absent,localOnly:()=>true}),/no authoritative removal receipt/);
 assert.equal(requests,1,'local-only restore never stages a new source');
 console.log('Echo lifecycle exact move, recovery, restore, final deletion and independent attachment');
}finally{store.close();await rm(root,{recursive:true,force:true});}
