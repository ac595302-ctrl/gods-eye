import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Research retention kept at most 16 cited receipts and 24 KB of excerpts per
// turn, and clipped the retained text at 32 KB with "the full original output
// remains in its feature history", making chat history the only home of the
// rest. Every cited receipt is now retained and linked, and the canonical
// source keeps the complete text; only the record's display description is shortened.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-research-complete-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:path.join(root,'data'),GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_ENV_DIR:path.join(root,'env')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {ResearchMemoryRetention}=await import('../src/features/ask-ai/server/research/researchMemory');
const memory=new IntelRuntimeStore(path.join(root,'memory.sqlite')) as any;
const sourceText=(objectId:string)=>{
  const sourceId=memory.db.prepare('SELECT source_id FROM intel_world_memory_object_sources WHERE object_id=? LIMIT 1').get(objectId).source_id;
  return memory.db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index').all(sourceId).map((row:any)=>memory.decryptWorldMemoryText(row)).join('');
};
try{
  const evidence=Array.from({length:40},(_,index)=>({
    citation:{id:'C'+index,provider:'news' as const,remoteId:'harbor-'+index,title:'Harbor report '+index,url:`https://example.test/harbor/${index}`,author:'Fixture publisher',date:'2026-10-21T12:00:00Z'},
    excerpt:`Report ${index}: berth inspection notes. `+'Observed detail. '.repeat(120)+`End of report ${index}.`,
    coverage:'publisher_read_excerpt',
  }));
  const answer='The inspections agree on the berth closure [C0]. '+'Supporting analysis paragraph. '.repeat(1900)+'FINAL CONCLUSION SENTENCE.';
  assert.ok(Buffer.byteLength(answer)>55_000&&evidence.reduce((sum,item)=>sum+item.excerpt.length,0)>24_000);
  const receipt=new ResearchMemoryRetention(memory).retainCompleted({surface:'intel-search',engine:'codex',model:'fixture',question:'What do the harbor inspections establish?',answer,evidence});
  assert.equal(receipt.status,'retained');
  assert.equal(receipt.sourceCount,40,'every cited receipt is retained, not the first 16');
  assert.equal(receipt.omittedCount,0);
  const analysis=memory.getWorldMemoryObject(receipt.objectId);
  assert.ok(analysis.description.length<=20_000,'the display description stays within the stored bound');
  assert.match(analysis.description,/complete text is retained in this record's source/);
  assert.doesNotMatch(analysis.description,/feature history/);
  const full=sourceText(receipt.objectId);
  assert.match(full,/FINAL CONCLUSION SENTENCE\./,'the canonical source keeps the complete answer');
  const links=memory.db.prepare("SELECT COUNT(*) n FROM intel_world_memory_relations WHERE source_object_id=? AND relation_type='derived_from' AND deleted_at IS NULL").get(receipt.objectId).n;
  assert.equal(links,40,'the analysis links every cited record');
  const last=memory.db.prepare("SELECT o.id FROM intel_world_memory_objects o WHERE o.display_label='Harbor report 39'").get();
  assert.match(sourceText(last.id),/End of report 39\./,'the 40th receipt keeps its whole excerpt');
  // F-043/F-076: an analysis citing a private record keeps that record's restrictions.
  const createdAt=new Date(Date.now()-10*86_400_000).toISOString();
  memory.ingestWorldMemoryPacket({id:'private-mail',title:'Private contract email',sourceApp:'gmail-secure-reader',sourceKind:'app_data',sensitivity:'sensitive',createdAt,text:'Private contract terms for the harbor lease.',policy:{retention:'30_days',modelProcessing:'local_only',exportPolicy:'prohibited',allowedApplications:['intel-search','external-apps']},
    graph:{nodes:[{id:'mail',label:'Harbor lease email',type:'evidence'}],edges:[]}} as any);
  const privateId=memory.db.prepare("SELECT object_id FROM intel_world_memory_object_sources WHERE source_id='private-mail' LIMIT 1").get()?.object_id;
  assert.ok(privateId,'fixture produced a canonical private record');
  const memoryReceipt={citation:{id:'M1',provider:'memory' as const,remoteId:privateId,title:'Harbor lease email'},excerpt:JSON.stringify({recordRevision:1}),coverage:'canonical_record_reference'};
  const retention=new ResearchMemoryRetention(memory);
  const observedMemory=new Map();
  const originalRevision=memory.getWorldMemoryObject(privateId).revision;
  retention.observeMemoryRead(observedMemory,privateId,originalRevision);
  const turn={surface:'intel-search',engine:'codex',model:'fixture',question:'What does the lease email say?',answer:'The lease terms are private [M1].',evidence:[memoryReceipt]};
  assert.equal(retention.retainCompleted(turn).status,'skipped','an unpinned Memory read cannot authorize retention');

  const storedSource=memory.db.prepare('SELECT metadata_json,content_hash FROM intel_world_memory_sources WHERE id=?').get('private-mail');
  const permissive=JSON.stringify({...JSON.parse(storedSource.metadata_json),policyEnvelope:{retention:'indefinite',sensitivity:'internal',modelProcessing:'allowed',exportPolicy:'allowed'}});
  const sourceUpdate=memory.db.prepare('UPDATE intel_world_memory_sources SET metadata_json=?,content_hash=? WHERE id=?');
  sourceUpdate.run(permissive,storedSource.content_hash,'private-mail');
  assert.equal(retention.retainCompleted({...turn,observedMemory}).status,'skipped','a policy-only change cannot upgrade the old answer');
  sourceUpdate.run(storedSource.metadata_json,'a'.repeat(64),'private-mail');
  assert.equal(retention.retainCompleted({...turn,observedMemory}).status,'skipped','a source-only revision cannot relabel what the model read');
  sourceUpdate.run(storedSource.metadata_json,storedSource.content_hash,'private-mail');
  // The record's own words change (a revision alone, with the same words and sources, stands: researchSharedMemory).
  memory.db.prepare("UPDATE intel_world_memory_objects SET revision=revision+1,description='Other words.' WHERE id=?").run(privateId);
  assert.equal(retention.retainCompleted({...turn,evidence:[evidence[0]],observedMemory}).status,'skipped','omitting a stale private citation does not bypass the check');
  assert.equal(memory.db.prepare("SELECT COUNT(*) n FROM intel_world_memory_objects WHERE display_label=?").get(turn.question).n,0,'rejected runs wrote no result');
  const conflicting=new Map(observedMemory);
  retention.observeMemoryRead(conflicting,privateId,originalRevision+1);
  assert.equal(retention.retainCompleted({...turn,observedMemory:conflicting}).status,'skipped','a later reread cannot erase an earlier version from the turn');
  const currentReads=new Map();
  retention.observeMemoryRead(currentReads,privateId,originalRevision+1);
  const derived=retention.retainCompleted({...turn,observedMemory:currentReads});
  assert.equal(derived.status,'retained');
  const derivedSource=memory.db.prepare("SELECT s.sensitivity,json_extract(s.metadata_json,'$.policyEnvelope') policy FROM intel_world_memory_object_sources os JOIN intel_world_memory_sources s ON s.id=os.source_id WHERE os.object_id=?").get(derived.objectId);
  const policy=JSON.parse(derivedSource.policy);
  assert.equal(derivedSource.sensitivity,'sensitive','the analysis is as sensitive as its private parent');
  assert.equal(policy.modelProcessing,'local_only');assert.equal(policy.exportPolicy,'prohibited');
  assert.deepEqual(policy.allowedApplications,['intel-search','external-apps'],'no broader application grant than the parent');
  assert.equal(Date.parse(policy.expiresAt),Date.parse(createdAt)+30*86_400_000,'it expires with its parent, not 30 days from now');
  assert.equal(memory.getWorldMemoryObject(derived.objectId).metadata.parentRecords[0].objectId,privateId,'the parent and its version are recorded');
  // Revocation: withdrawing the private parent withdraws the derived analysis and its text.
  const derivedSourceId=memory.db.prepare('SELECT source_id FROM intel_world_memory_object_sources WHERE object_id=?').get(derived.objectId).source_id;
  memory.deleteWorldMemorySource('private-mail',{reason:'operator_deleted'});
  assert.equal(memory.getWorldMemoryObject(derived.objectId),null,'the derived analysis is withdrawn with its parent');
  assert.ok(memory.getWorldMemorySourceById(derivedSourceId).deletedAt,'and its retained text leaves retrieval');
  memory.restoreWorldMemorySource('private-mail');
  assert.equal(memory.getWorldMemoryObject(derived.objectId)?.id,derived.objectId,'restoring the parent restores it');
  assert.equal(memory.getWorldMemorySourceById(derivedSourceId).deletedAt,null);
  memory.deleteWorldMemoryObject(derived.objectId,{reason:'operator_archived'});
  memory.deleteWorldMemorySource('private-mail',{reason:'operator_deleted'});memory.restoreWorldMemorySource('private-mail');
  assert.equal(memory.getWorldMemoryObject(derived.objectId),null,'an operator withdrawal is never undone by a parent restore');
  console.log('Research retention: all 40 cited receipts retained and linked; complete answer kept in the canonical source; display description bounded; private parents bound and revoke derived analyses.');
}finally{memory.close();fs.rmSync(root,{recursive:true,force:true});}
