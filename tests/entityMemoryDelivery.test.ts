import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EntityMemoryDelivery,type EntityMemoryOperation,type EntityMemoryOperationStore,type EntityMemoryTransport} from '../src/features/unified-memory/runtime/entityMemoryDelivery';
import type {JournalEntry} from '../src/features/unified-memory/runtime/worldMemoryDeliveryJournal';

// F-036: inspector entity/link edits are canonical writes. A failed request must
// not leave the edit only in the map's (unpersisted) local store: it stays in the
// delivery journal, survives a restart, is delivered in dependency order, and a
// write that cannot succeed is held for recovery rather than dropped.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-entity-delivery-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));

/** Same token semantics as the encrypted IndexedDB journal: one row per target,
 * an older acknowledgement cannot remove a newer edit, held rows are kept. */
class MemoryJournal implements EntityMemoryOperationStore{
  rows=new Map<string,{token:string;packet:EntityMemoryOperation;state:'pending'|'recovery';failureCode?:string;at:number}>();
  private clock=0;
  async stage(packet:EntityMemoryOperation,token:string){this.rows.set(packet.id,{token,packet:structuredClone(packet),state:'pending',at:++this.clock});}
  async complete(id:string,token:string){if(this.rows.get(id)?.token!==token)return false;this.rows.delete(id);return true;}
  async requireRecovery(id:string,token:string,code:string){const row=this.rows.get(id);if(row?.token!==token)return false;Object.assign(row,{state:'recovery',failureCode:code,at:++this.clock});return true;}
  async recover(limit:number,pendingOnly:boolean):Promise<JournalEntry<EntityMemoryOperation>[]>{
    return [...this.rows.entries()].sort(([,a],[,b])=>a.at-b.at).filter(([,row])=>!pendingOnly||row.state==='pending').slice(0,limit)
      .map(([id,row])=>({id,token:row.token,packet:structuredClone(row.packet),state:row.state,...(row.failureCode?{failureCode:row.failureCode}:{})}));
  }
  async status(){const failureCounts:Record<string,number>={};for(const row of this.rows.values())if(row.failureCode)failureCounts[row.failureCode]=(failureCounts[row.failureCode]||0)+1;return {items:this.rows.size,failureCounts};}
}

/** The canonical store behind the same HTTP semantics as the routes; `down` simulates an unreachable server. */
function transport(state:{down:boolean;calls:string[]}):EntityMemoryTransport{
  const gate=(call:string)=>{state.calls.push(call);if(state.down)throw new TypeError('Failed to fetch');};
  const notFound=()=>Object.assign(new Error('not found'),{status:404});
  return {
    upsertObject:async(input)=>{gate('object:'+input.id);return store.upsertWorldMemoryObject(input as any);},
    deleteObject:async(id,reason)=>{gate('delete-object:'+id);if(!store.deleteWorldMemoryObject(id,{reason}))throw notFound();},
    upsertRelation:async(input)=>{gate('relation:'+input.id);return store.upsertWorldMemoryRelation(input);},
    deleteRelation:async(id,reason)=>{gate('delete-relation:'+id);if(!store.deleteWorldMemoryRelation(id,reason))throw notFound();},
  };
}
const fast={attempts:3,baseMs:2,maxMs:10,flushDelayMs:1};
const settle=async(delivery:EntityMemoryDelivery,ms=120)=>{const end=Date.now()+ms;while(Date.now()<end){await delivery.flush();await new Promise(resolve=>setTimeout(resolve,5));}};
const object=(id:string,label:string)=>({kind:'object-upsert' as const,input:{id,kind:'entity' as const,displayLabel:label,canonicalKey:'workspace-object:'+id}});
const link=(id:string,source:string,target:string)=>({kind:'relation-upsert' as const,input:{id,sourceObjectId:source,targetObjectId:target,relationType:'advises',label:'advises',status:'draft' as const}});
const liveRelation=(id:string)=>{const relation=store.getWorldMemoryRelation(id) as any;return relation&&!relation.deletedAt?relation:null;};

try{
  const journal=new MemoryJournal();

  // 1. Server unreachable. The link is created before its endpoints exist locally
  //    in queue order; nothing is lost and nothing is reported as delivered.
  const offline={down:true,calls:[] as string[]};
  const first=new EntityMemoryDelivery(transport(offline),journal,{},fast);
  await first.enqueue(link('conn-1','ent-a','ent-b'));
  await first.enqueue(object('ent-a','Avery Stone'));
  await first.enqueue(object('ent-b','Harbor Authority'));
  await first.enqueue(link('conn-gone','ent-a','ent-b'));
  await first.enqueue({kind:'relation-delete',relationId:'conn-gone',reason:'entity_connection_deleted'});
  await first.flush();
  assert.equal(journal.rows.size,4,'every undelivered edit is journaled; a later delete replaces its undelivered create');
  assert.equal(journal.rows.get('relation:conn-gone')?.packet.kind,'relation-delete');
  assert.equal(liveRelation('conn-1'),null);
  assert.ok((await first.status()).waiting>=1,'failed delivery is visible as waiting, not silently logged');
  first.dispose();

  // 2. Restart with the server back: the journal is replayed in dependency order.
  const online={down:false,calls:[] as string[]};
  const second=new EntityMemoryDelivery(transport(online),journal,{},fast);
  assert.equal(await second.resume(),4);
  assert.deepEqual(online.calls.slice(0,2).sort(),['object:ent-a','object:ent-b'],'endpoint objects are written before the link');
  const relation=liveRelation('conn-1');
  assert.ok(relation,'the link reaches canonical Memory after restart');
  assert.equal(relation.sourceObjectId,'ent-a');assert.equal(relation.targetObjectId,'ent-b');
  assert.equal(liveRelation('conn-gone'),null,'a superseded create is never resurrected');
  assert.equal(journal.rows.size,0,'acknowledged writes leave the journal');

  // 3. A local entity whose canonical identity already exists is remapped; its
  //    pending link is delivered against the canonical ID, not the stale local one.
  const existing=store.upsertWorldMemoryObject({kind:'entity',displayLabel:'Avery Stone',canonicalKey:'person:avery-stone'} as any);
  const remapped:string[]=[];
  let delivered=0;const changes:boolean[]=[];
  const third=new EntityMemoryDelivery(transport(online),journal,{objectDelivered:(local,canonical)=>remapped.push(local+'→'+canonical),delivered:(revoked)=>{delivered++;changes.push(revoked);}},fast);
  await third.enqueue(link('conn-2','local-avery','ent-b'));
  await third.enqueue({kind:'object-upsert',input:{id:'local-avery',kind:'entity',displayLabel:'Avery Stone',canonicalKey:'person:avery-stone'}});
  await third.flush();
  assert.deepEqual(remapped,['local-avery→'+existing.id],'the store learns the canonical ID');
  assert.equal(liveRelation('conn-2')?.sourceObjectId,existing.id,'the pending link follows the canonical identity');
  assert.equal(delivered,1,'one signal for a flush that wrote, so an open list reads the saved records');
  assert.equal(changes[0],false,'ordinary writes are not broadcast as withdrawals');

  // 4. A link whose endpoint never arrives retries (it may still be in flight),
  //    then is held with its reason rather than dropped or retried forever.
  await third.enqueue(link('conn-orphan','ent-a','ent-missing'));
  await settle(third);
  const held=journal.rows.get('relation:conn-orphan');
  assert.equal(held?.state,'recovery');assert.equal(held?.failureCode,'http-409');
  assert.equal((await third.status()).held,1,'held edits are counted for the Memory sync notice');

  // 5. An invalid edit is held at once (no retry loop), and explicit recovery retries it.
  const before=online.calls.length;
  await third.enqueue(link('conn-self','ent-a','ent-a'));
  await third.flush();
  assert.equal(online.calls.length-before,1,'a client error is not retried automatically');
  assert.equal(journal.rows.get('relation:conn-self')?.failureCode,'http-400');
  store.upsertWorldMemoryObject({id:'ent-missing',kind:'entity',displayLabel:'Pilot office',canonicalKey:'workspace-object:ent-missing'} as any);
  assert.equal(await third.resume(true),2,'recovery requeues held edits');
  await settle(third,40);
  assert.ok(liveRelation('conn-orphan'),'once the endpoint exists the held link is delivered');
  assert.equal(journal.rows.get('relation:conn-self')?.state,'recovery','an edit that still cannot succeed stays held, never discarded');

  // 6. Deletes are idempotent: removing a link the server never received completes.
  await third.enqueue({kind:'relation-delete',relationId:'conn-never-sent',reason:'entity_connection_deleted'});
  await third.enqueue({kind:'relation-delete',relationId:'conn-1',reason:'entity_connection_deleted'});
  await third.flush();
  assert.equal(liveRelation('conn-1'),null,'a delivered delete withdraws the canonical link');
  assert.equal(changes.at(-1),true,'a delivered withdrawal is identified once for cross-window invalidation');
  assert.equal(journal.rows.has('relation:conn-never-sent'),false);

  // 7. A newer edit made while an older one is in flight is not lost to the older acknowledgement.
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  const slow={...transport(online),upsertObject:async(input:any)=>{if(input.displayLabel==='Harbor v1')await gate;return store.upsertWorldMemoryObject(input);}};
  const fourth=new EntityMemoryDelivery(slow,journal,{},fast);
  await fourth.enqueue({kind:'object-upsert',input:{id:'ent-b',kind:'entity',displayLabel:'Harbor v1',canonicalKey:'workspace-object:ent-b'}});
  const inFlight=fourth.flush();
  await fourth.enqueue({kind:'object-upsert',input:{id:'ent-b',kind:'entity',displayLabel:'Harbor Authority (renamed)',canonicalKey:'workspace-object:ent-b'}});
  release();await inFlight;await settle(fourth,40);
  assert.equal((store.getWorldMemoryObject('ent-b') as any).displayLabel,'Harbor Authority (renamed)','the newest edit wins');
  assert.equal(journal.rows.has('object:ent-b'),false);
  for(const delivery of [second,third,fourth])delivery.dispose();
  console.log('Entity memory delivery: journaled while offline, replayed in dependency order after restart, canonical remap, bounded retry then hold, explicit recovery, idempotent deletes, newest edit wins.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
