import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// One tracked status per identity decision (23 Nov 2026): suggested -> merged -> undone -> merged again, and
// kept separate. SYNTHETIC store; expectations written out here.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-merge-lifecycle-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {readMergeLifecycles}=await import('../src/platform/memory/server/identity/mergeLifecycle');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const db=(store as unknown as {db:import('better-sqlite3').Database}).db;
const object=(key:string,input:Record<string,unknown>)=>store.upsertWorldMemoryObject({canonicalKey:key,description:'',metadata:{},...input} as any);
try{
 // Two copies of one article: merged from Possible duplicates, undone, then merged again.
 const head=object('fx:article-a',{kind:'source',subtype:'news_article',displayLabel:'Harbour contract signed'});
 const copy=object('fx:article-b',{kind:'source',subtype:'news_article',displayLabel:'Harbour contract signed (copy)'});
 const first=store.mergeWorldMemoryObjects({primaryObjectId:head.id,secondaryObjectId:copy.id,reason:'identity_review_queue'}) as any;
 let [life]=readMergeLifecycles(db,head.id);
 assert.deepEqual(life.steps.map(step=>step.stage),['suggested','merged']);
 assert.equal(life.steps[0].timeKnown,false,'a record pair from Possible duplicates has no recorded suggestion time');
 assert.equal(life.state,'merged');
 assert.equal(life.summary,'Harbour contract signed (copy) was merged into this record');
 const mergeId=first.mergeId||first.merge?.id||life.latestMergeId;
 store.reverseWorldMemoryMerge(mergeId,{reason:'Different editions'});
 [life]=readMergeLifecycles(db,head.id);
 assert.deepEqual(life.steps.map(step=>step.stage),['suggested','merged','undone'],'the keep-separate written by the undo is part of that step');
 assert.equal(life.state,'undone');
 assert.equal(life.summary,'Merge with Harbour contract signed (copy) undone; kept separate');
 assert.equal(life.other.live,true,'the copy is back');
 // Merge again (Identity correction history): the exclusion the undo wrote is lifted for this pair first.
 db.prepare('DELETE FROM intel_world_memory_identity_exclusions WHERE left_id=? AND right_id=?').run(...[head.id,copy.id].sort());
 store.mergeWorldMemoryObjects({primaryObjectId:head.id,secondaryObjectId:copy.id,reason:'merge_again'});
 [life]=readMergeLifecycles(db,head.id);
 assert.deepEqual(life.steps.map(step=>step.stage),['suggested','merged','undone','merged-again']);
 assert.equal(life.state,'merged-again');
 assert.equal(life.summary,'Harbour contract signed (copy) was merged into this record again, after an undo');
 // Read from the merged-away side: the same pair key, told from that side.
 const [fromCopy]=readMergeLifecycles(db,copy.id);
 assert.equal(fromCopy.key,life.key);
 assert.equal(fromCopy.summary,'This record was merged into Harbour contract signed again, after an undo');

 // Two organisations kept separate by the operator, and an open suggestion from the last Possible duplicates read.
 const north=object('fx:org-north',{kind:'entity',subtype:'organization',displayLabel:'Northwind Trading'});
 const northCo=object('fx:org-north-co',{kind:'entity',subtype:'organization',displayLabel:'Northwind Trading Co'});
 const other=object('fx:org-other',{kind:'entity',subtype:'organization',displayLabel:'Northwind Logistics'});
 store.keepWorldMemoryEntitiesSeparate(north.id,other.id,'Different companies');
 const lives=readMergeLifecycles(db,north.id,20,[{otherId:northCo.id,at:'2026-11-23T10:00:00.000Z',score:0.91}]);
 assert.deepEqual(lives.map(item=>[item.other.label,item.state]).sort(),[['Northwind Logistics','kept-separate'],['Northwind Trading Co','suggested']]);
 assert.equal(lives.find(item=>item.state==='suggested')!.summary,'Suggested as the same as Northwind Trading Co');
 // The record view carries the same lifecycle.
 const dossier=store.readRecordDossier(head.id)!;
 assert.equal(dossier.identity!.length,1);assert.equal(dossier.identity![0].state,'merged-again');
 assert.deepEqual(readMergeLifecycles(db,object('fx:lonely',{kind:'entity',subtype:'person',displayLabel:'Ada Lonely'}).id),[]);
 console.log('mergeLifecycle: suggested -> merged -> undone -> merged again, kept separate and open suggestions, one status per pair from either side');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
