import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Following records: follow, what is new since the last look, mark as seen, merge redirects, withdrawal, restart,
// the limit and the attention item. SYNTHETIC FIXTURES; no model or provider calls. Expected values are written out.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-follows-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite'),GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const follows=await import('../src/platform/memory/server/attention/follows');
const dbPath=path.join(root,'workspace.sqlite');
let store=new IntelRuntimeStore(dbPath) as any;
const owner=()=>store.recordOwner();
const object=(key:string,input:Record<string,unknown>)=>store.upsertWorldMemoryObject({canonicalKey:key,description:'',metadata:{},...input});
const link=(from:string,to:string,type:string)=>store.upsertWorldMemoryRelation({sourceObjectId:from,targetObjectId:to,relationType:type,label:type.replace(/_/g,' '),metadata:{}});
try{
 const company=object('fx:follow-co',{kind:'entity',subtype:'organization',displayLabel:'Northgate Harbour Co.'});
 const early=object('fx:follow-early',{kind:'event',subtype:'reader_reported_event',displayLabel:'Earlier event'});
 link(early.id,company.id,'participates_in');

 // Not followed: nothing to show, and marking seen is refused.
 assert.deepEqual(follows.readFollowState(owner(),company.id),{following:false});
 assert.throws(()=>follows.markFollowSeen(owner(),company.id),/do not follow/);
 assert.throws(()=>follows.followRecord(owner(),'wmo_missing'),/not found/);

 // Following starts the clock at now: the link written before it is not new.
 const pause=()=>new Promise(resolve=>setTimeout(resolve,5));
 await pause();
 const followedAt=new Date();
 let state=follows.followRecord(owner(),company.id,followedAt);
 assert.equal(state.following,true);
 assert.equal(state.changes!.newestAt,null,'nothing is new right after following');
 assert.equal(follows.followRecord(owner(),company.id).followedAt,followedAt.toISOString(),'following again changes nothing');

 // Two new linked records arrive after the follow.
 await pause();
 const recall=object('fx:follow-recall',{kind:'event',subtype:'reader_reported_event',displayLabel:'Product recall announced'});
 const ceo=object('fx:follow-ceo',{kind:'entity',subtype:'person',displayLabel:'Dana Example'});
 link(recall.id,company.id,'participates_in');link(company.id,ceo.id,'employs');
 state=follows.readFollowState(owner(),company.id);
 assert.equal(state.changes!.newLinks,2);
 assert.deepEqual(state.changes!.links.map(item=>item.label).sort(),['Dana Example','Product recall announced']);
 assert.ok(state.changes!.links.every(item=>item.at>followedAt.toISOString()),'only links written after the last look');
 assert.equal(state.changes!.links.find(item=>item.label==='Dana Example')!.link,'employs');

 // The attention list carries it as one changed item that opens the record's follow section.
 const contributor=follows.followAttention(owner);
 let items=contributor.read(Date.now());
 assert.equal(items.length,1);
 assert.deepEqual([items[0].key,items[0].group,items[0].open],[`followed:${company.id}`,'changed',{kind:'record',objectId:company.id,focus:'following',label:'See what is new'}]);
 assert.ok(items[0].facts.includes('2 new linked records'));
 const markerBefore=contributor.marker();

 // Mark as seen: nothing new, the attention item leaves and the marker changes.
 state=follows.markFollowSeen(owner(),company.id,new Date(Date.now()+1000));
 assert.equal(state.changes!.newestAt,null);
 assert.equal(contributor.read(Date.now()).length,0);
 assert.notEqual(contributor.marker(),markerBefore);

 // A follow survives a restart.
 store.close();store=new IntelRuntimeStore(dbPath);
 assert.equal(follows.readFollowState(owner(),company.id).following,true);
 assert.equal(follows.listFollows(owner()).length,1);

 // A duplicate merged into the followed record is followed through it; following the old ID adds nothing.
 const duplicate=object('fx:follow-dup',{kind:'entity',subtype:'organization',displayLabel:'Northgate Harbour Company'});
 const other=object('fx:follow-other',{kind:'entity',subtype:'organization',displayLabel:'Other Co.'});
 follows.followRecord(owner(),other.id);
 store.mergeWorldMemoryObjects({primaryObjectId:company.id,secondaryObjectId:other.id,reason:'follow-test'});
 assert.equal(follows.currentRecordId(store.db,other.id),company.id);
 const list=follows.listFollows(owner());
 assert.deepEqual(list.map(item=>item.objectId),[company.id],'two rows for one merged record show once');
 assert.equal(follows.readFollowState(owner(),other.id).following,true);

 // Unfollow removes every row of the record (merged ones too) and removes nothing from Memory.
 assert.deepEqual(follows.unfollowRecord(owner(),company.id),{following:false});
 assert.equal(follows.listFollows(owner()).length,0);
 assert.equal(store.db.prepare('SELECT count(*) n FROM intel_world_memory_follows').get().n,0);
 assert.ok(owner().readObject(company.id),'the record itself is untouched');

 // A withdrawn record stays followed and reads as withdrawn, under the label it had when followed.
 follows.followRecord(owner(),duplicate.id);
 store.db.prepare("UPDATE intel_world_memory_objects SET deleted_at=?,deleted_reason='operator' WHERE id=?").run(new Date().toISOString(),duplicate.id);
 const withdrawn=follows.listFollows(owner()).find(item=>item.objectId===duplicate.id)!;
 assert.deepEqual([withdrawn.withdrawn,withdrawn.label,withdrawn.changes],[true,'Northgate Harbour Company',undefined]);

 // The store's methods (what the routes call) use the same owner: follow, read, seen, list, unfollow.
 assert.equal(store.setFollow(ceo.id,true).following,true);
 assert.equal(store.readFollowState(ceo.id).following,true);
 assert.equal(store.markFollowSeen(ceo.id).changes.newestAt,null);
 assert.ok(store.listFollows().some((item:any)=>item.objectId===ceo.id));
 assert.equal(store.setFollow(ceo.id,false).following,false);
 assert.equal(store.followAttention().id,'follows');

 // The limit is enforced with a readable reason.
 const insert=store.db.prepare("INSERT INTO intel_world_memory_follows(object_id,label,followed_at,last_seen_at) VALUES(?, 'x', '2026-01-01', '2026-01-01')");
 for(let index=0;index<199;index++)insert.run('wmo_fill_'+index);
 assert.throws(()=>follows.followRecord(owner(),company.id),/200 records/);
 console.log('Follows: new links since the last look, mark as seen, attention item, restart, merge redirect, unfollow, withdrawal and limit pass. No model calls.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
