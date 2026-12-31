import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'reviewed-identity-split-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world');
let store=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
const db=()=> (store as any).db;
const person=(key:string,label:string)=>store.upsertWorldMemoryObject({canonicalKey:key,kind:'entity',subtype:'person',displayLabel:label,sensitivity:'public'});
const source=(key:string)=>store.ingestWorldMemoryPacket({id:key,title:'Synthetic source '+key,sourceApp:'fixture',sourceKind:'app_data',text:'Synthetic retained evidence, not a real-world claim.',sensitivity:'public'},{materializeCanonical:false}).source;
try{
 const a=person('split:a','Alice Mercer'),b=person('split:b','A. Mercer'),event=store.upsertWorldMemoryObject({canonicalKey:'split:event',kind:'event',displayLabel:'Synthetic meeting',sensitivity:'public'});
 const shared=source('split-shared'),exclusive=source('split-exclusive'),later=source('split-later');
 store.upsertWorldMemoryObject({...a},{sourceId:shared.id});store.upsertWorldMemoryObject({...b},{sourceId:exclusive.id});
 const relation=store.upsertWorldMemoryRelation({sourceObjectId:b.id,targetObjectId:event.id,relationType:'participates_in',originSourceId:exclusive.id,evidence:[{text:'Original synthetic source association.'}]});
 const merge=store.mergeWorldMemoryObjects({primaryObjectId:a.id,secondaryObjectId:b.id});const mergeId=(merge.report as {mergeId:string}).mergeId;
 store.upsertWorldMemoryObject({...store.getWorldMemoryObject(a.id)!,description:'Later accepted profile details must survive the correction.'},{sourceId:later.id});
 const laterRelation=store.upsertWorldMemoryRelation({sourceObjectId:a.id,targetObjectId:event.id,relationType:'mentions',originSourceId:later.id,evidence:[{text:'A distinct later association stays on the surviving identity.'}]});
 assert.throws(()=>store.reverseWorldMemoryMerge(mergeId,{reason:'Must not roll back later evidence.'}),/Evidence changed/);
 const preview=store.previewWorldMemorySplit(mergeId);assert.equal(preview.secondary.id,b.id);assert.ok(preview.relations.some(row=>row.id===relation.id));
 const input={expectedScope:preview.scope,reason:'Source-by-source namesake correction, reviewed explicitly.',sourceAssignments:[{sourceId:exclusive.id,mode:'move' as const},{sourceId:shared.id,mode:'share' as const}],relationIds:[relation.id]};
 // F-503 (18 Dec 2026): the review was refused when ANY record in Memory changed after its preview, so a busy store
 // refused again and again. It now depends on the two identities and what is attached to the surviving one. An
 // earlier form of this test asked for the whole-store refusal; the owner asked for the narrower rule.
 person('split:unrelated','Unrelated fixture');
 assert.notEqual(store.previewWorldMemorySplit(mergeId).graphRevision,preview.graphRevision,'the store did change');
 assert.equal(store.previewWorldMemorySplit(mergeId).scope,preview.scope,'a write to another record leaves the review current');
 assert.throws(()=>store.applyWorldMemorySplit(mergeId,{...input,expectedScope:undefined as never}),/Review up to 25/,'a request with no review scope is refused');
 assert.throws(()=>store.applyWorldMemorySplit(mergeId,{...input,expectedScope:'0'.repeat(32)}),/changed after the split preview/);
 const scopes=new Set([preview.scope]),stale=(what:string)=>{const now=store.previewWorldMemorySplit(mergeId).scope;assert.ok(!scopes.has(now),what+' makes the review stale');scopes.add(now);assert.throws(()=>store.applyWorldMemorySplit(mergeId,input),/changed after the split preview/,what);assert.equal(store.getWorldMemoryObject(b.id)!.id,a.id,'the refused split changed nothing');};
 const extra=source('split-extra');store.upsertWorldMemoryObject({...store.getWorldMemoryObject(a.id)!},{sourceId:extra.id});stale('a new source on the surviving identity');
 const extraRelation=store.upsertWorldMemoryRelation({sourceObjectId:a.id,targetObjectId:event.id,relationType:'attended',originSourceId:extra.id,evidence:[{text:'A further synthetic association.'}]});stale('a new relationship on the surviving identity');
 store.upsertWorldMemoryObject({...store.getWorldMemoryObject(a.id)!,description:'Later accepted profile details must survive the correction.'});stale('an edit to the surviving identity');
 input.expectedScope=store.previewWorldMemorySplit(mergeId).scope;
 const updatePolicy=db().prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope',json(?)) WHERE id=?");
 const initialPolicy=JSON.stringify(store.getWorldMemorySourceById(exclusive.id)!.metadata.policyEnvelope || {});
 for(const policy of [{expiresAt:'2020-01-01T00:00:00.000Z'},{sensitivity:'restricted'}]){
  updatePolicy.run(JSON.stringify(policy),exclusive.id);
  const restricted=store.previewWorldMemorySplit(mergeId);
  assert.ok(!restricted.sources.some(row=>row.id===exclusive.id));
  assert.ok(!restricted.relations.some(row=>row.id===relation.id));
  assert.throws(()=>store.applyWorldMemorySplit(mergeId,input),/restricted|withdrawn/);
  assert.throws(()=>store.applyWorldMemorySplit(mergeId,{...input,sourceAssignments:[]}),/restricted|withdrawn/);
  assert.equal(store.getWorldMemoryObject(b.id)!.id,a.id,'the rejected split leaves the original identity unchanged');
 }
 updatePolicy.run(initialPolicy,exclusive.id);
 const oldEvidence=store.getWorldMemoryRelation(relation.id)!.evidence;
 const applied=store.applyWorldMemorySplit(mergeId,input);assert.equal(applied.restoredObjectId,b.id);
 assert.equal(store.getWorldMemoryObject(b.id)!.id,b.id,'the original secondary ID works again');
 assert.equal(store.getWorldMemoryObject(a.id)!.description,'Later accepted profile details must survive the correction.');
 assert.equal(store.getWorldMemoryRelation(relation.id)!.sourceObjectId,b.id,'selected relation IDs and original evidence are preserved');assert.deepEqual(store.getWorldMemoryRelation(relation.id)!.evidence,oldEvidence);
 assert.equal(store.getWorldMemoryRelation(laterRelation.id)!.sourceObjectId,a.id,'unselected later links stay untouched');assert.equal(store.getWorldMemoryRelation(extraRelation.id)!.sourceObjectId,a.id);
 const membership=(id:string,sourceId:string)=>db().prepare('SELECT count(*) n FROM intel_world_memory_object_sources WHERE object_id=? AND source_id=?').get(id,sourceId).n;
 assert.equal(membership(a.id,exclusive.id),0);assert.equal(membership(b.id,exclusive.id),1);
 assert.equal(membership(a.id,shared.id),1);assert.equal(membership(b.id,shared.id),1);assert.equal(membership(a.id,later.id),1);
 assert.throws(()=>store.mergeWorldMemoryObjects({primaryObjectId:a.id,secondaryObjectId:b.id}),/keep-separate/);
 assert.throws(()=>store.reverseWorldMemoryMerge(mergeId,{reason:'Cannot undo a selective correction as a full rollback.'}),/selectively split/);
 store.close();store=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));assert.equal(store.getWorldMemoryObject(b.id)!.id,b.id);assert.equal(store.listWorldMemoryMergeCorrections().find(row=>row.id===mergeId)?.correctionType,'reviewed_selective_split');
 // A source withdrawal cannot be undone or copied back by a late split.
 const c=person('split:c','Carol Mercer'),d=person('split:d','C. Mercer'),withdrawn=source('split-withdrawn');store.upsertWorldMemoryObject({...d},{sourceId:withdrawn.id});
 const merged=store.mergeWorldMemoryObjects({primaryObjectId:c.id,secondaryObjectId:d.id});const secondId=(merged.report as {mergeId:string}).mergeId;
 store.deleteWorldMemorySource(withdrawn.id,{reason:'Synthetic source withdrawn.'});
 const current=store.previewWorldMemorySplit(secondId);assert.ok(!current.sources.some(row=>row.id===withdrawn.id));
 assert.throws(()=>store.applyWorldMemorySplit(secondId,{expectedScope:current.scope,reason:'Invalid withdrawn source selection.',sourceAssignments:[{sourceId:withdrawn.id,mode:'move'}],relationIds:[]}),/withdrawn/);
 assert.equal(store.getWorldMemoryObject(d.id)!.id,c.id,'failed review changes nothing');
 const restored=store.applyWorldMemorySplit(secondId,{expectedScope:current.scope,reason:'Restore only the identity; keep all current contributions unchanged.',sourceAssignments:[],relationIds:[]});assert.equal(restored.restoredObjectId,d.id);
 assert.equal(membership(d.id,withdrawn.id),0,'restoring an identity does not resurrect old source memberships');
 assert.equal(store.getWorldMemorySourceById(withdrawn.id)!.deletedAt!==null,true);
 console.log('Reviewed selective identity split preserves later evidence, stable IDs, source withdrawal, negative decisions and restart.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});delete process.env.GODS_EYE_WORLD_MEMORY_DIR;}
