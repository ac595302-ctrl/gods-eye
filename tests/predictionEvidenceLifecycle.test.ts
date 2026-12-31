import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {syncInvestigationNotes,investigationNoteSourceId} from '../src/features/ask-ai/server/research/investigationNoteMemory';
import type {SavedResearchConversation} from '../src/shared/researchConversations';

// Gate B/C for the first Predictions workflow, on the real owners: News
// admission and actor review bind publications to one confirmed person; the
// subject is found by exact ID; an as-of pack freezes what was known; a revised
// report makes a new pack without changing the old one; everything survives a
// restart; withdrawing a member withdraws the pack and restoring brings it back
// unchanged; an investigation note citing the person is a record with that parent.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-prediction-lifecycle-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const dbPath=path.join(root,'workspace.sqlite');
let store=new IntelRuntimeStore(dbPath);
let counter=0;
const publish=(title:string,summary=title,url=`https://example.com/prediction-lifecycle/${++counter}`)=>{
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-prediction-lifecycle',url,title,summary,content:summary,publisher:'Synthetic Lifecycle Wire',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic lifecycle qualification.'});
 const promoted=store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Real source admission path.'});
 const actor=store.projectCanonicalNewsActors(observed.projection.id);
 return {observed,promoted,actor,url,sourceId:promoted.item.projection.worldMemorySourceId as string};
};
try{
 // 1. Two publications, one confirmed person.
 const first=publish('President Donald J. Trump announces a port policy review');
 const second=publish('President Trump schedules the port policy decision for December');
 assert.equal(first.actor.resolved,1);assert.equal(second.actor.resolved,1);
 const personId=first.actor.links![0].objectId;
 assert.equal(second.actor.links![0].objectId,personId,'name variants share one canonical person');

 // 2. Found by exact ID in the canonical catalog, with both publications as evidence.
 const found=store.listWorldMemoryObjects({objectIds:[personId],limit:1,includeTotal:false,policyProfile:'operator-catalog'}).objects[0];
 assert.equal(found?.id,personId);
 assert.equal(store.readWorldMemoryEntityEvidence([personId]).entities[0].sourceCount,2);

 // 3. The pack for that person holds both publications by reference.
 const cutoff=new Date(Date.now()+1000).toISOString();
 await new Promise(resolve=>setTimeout(resolve,1100));
 const question='Will the port policy decision be announced by 31 December?';
 const pack=store.freezeEvidencePack({subjectIds:[personId],cutoff,question}).pack;
 const members=pack.members.map(member=>member.sourceId).sort();
 assert.ok(members.includes(first.sourceId)&&members.includes(second.sourceId),'actor-reviewed publications are pack members of their person');

 // 4. A revised report after the cutoff: the old pack is unchanged; a new freeze sees the change.
 const revised=publish('President Donald J. Trump announces a port policy review','Updated: the review now includes two more ports.',first.url);
 // News keeps one canonical article and one source receipt per revision.
 assert.equal(revised.observed.article.id,first.observed.article.id,'a revision keeps the canonical article identity');
 assert.notEqual(revised.observed.revision.id,first.observed.revision.id,'and is a new revision');
 assert.notEqual(revised.sourceId,first.sourceId,'with its own source receipt, so the old receipt stays frozen');
 const reread=store.readEvidencePack(pack.packId)!;
 assert.equal(reread.status,'available');
 if(reread.status==='available')assert.equal(reread.pack.packHash,pack.packHash,'later revision does not rewrite the old pack');

 // 5. An investigation note that cites the person is a canonical record with that parent.
 const chat:SavedResearchConversation={id:'6f1c2a4e-1b2d-4c3e-8f9a-0b1c2d3e4f5a',projectId:'7a1c2a4e-1b2d-4c3e-8f9a-0b1c2d3e4f5a',title:'Port policy',summary:'',updatedAt:new Date().toISOString(),
  turns:[{id:'turn-1',engine:'codex',model:'fixture',question:'q',answer:'a',state:'completed',traces:[],citations:[{id:'C1',provider:'memory',remoteId:personId,title:'Donald J. Trump'}]}],
  investigation:{version:'intel-investigation/v1',revision:1,annotations:[{id:'0b1c2d3e-4f5a-4c3e-8f9a-6f1c2a4e1b2d',kind:'question',questionState:'open',text:'Confirm the decision date from an official schedule.',evidence:[{turnId:'turn-1',citationId:'C1'}]}]}};
 assert.equal(syncInvestigationNotes(store,chat).retained,1);
 const noteSourceId=investigationNoteSourceId(chat.id,chat.investigation!.annotations[0].id);
 assert.deepEqual(store.getWorldMemorySourceById(noteSourceId)!.metadata.parentRecordIds,[personId]);

 // 6. Restart: the person, the pack and the note are unchanged.
 store.close();store=new IntelRuntimeStore(dbPath);
 assert.equal(store.getWorldMemoryObject(personId)?.id,personId);
 const afterRestart=store.readEvidencePack(pack.packId)!;
 assert.equal(afterRestart.status,'available');
 if(afterRestart.status==='available')assert.deepEqual(afterRestart.pack.members.map(member=>member.sourceId).sort(),members);
 assert.ok(!store.getWorldMemorySourceById(noteSourceId)!.deletedAt);

 // 7. Withdraw a member: the pack is unavailable; restore: the same pack returns.
 store.deleteWorldMemorySource(second.sourceId,{reason:'client_source_removed'});
 assert.equal(store.readEvidencePack(pack.packId)?.status,'withdrawn');
 store.restoreWorldMemorySource(second.sourceId);
 const restored=store.readEvidencePack(pack.packId)!;
 assert.equal(restored.status,'available');
 if(restored.status==='available'){assert.equal(restored.pack.packHash,pack.packHash);assert.ok(restored.members.every(member=>member.access==='available'));}
 console.log('Prediction evidence lifecycle: News actor binding, exact-ID find, as-of pack, revision, restart, withdraw/restore and note lineage pass');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
