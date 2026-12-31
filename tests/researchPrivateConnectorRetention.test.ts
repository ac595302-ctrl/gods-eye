import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Private research turns (Gmail/X reads) were never retained: the whole turn stayed in
// chat history. A first turn whose every private read is saved connector evidence is now
// retained under that evidence: it inherits the saved items' policy and is withdrawn and
// restored with them. Anything the host cannot bind stays in the scoped history.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-private-research-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:path.join(root,'data'),GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_ENV_DIR:path.join(root,'env'),GODS_EYE_WORLD_MEMORY_KEY:'private-research-disposable-world-memory-key'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {ResearchMemoryRetention}=await import('../src/features/ask-ai/server/research/researchMemory');
const {createConnectorEvidenceService,connectorEvidenceIdentityMatches,connectorEvidenceSourceIdFor}=await import('../src/features/external-apps/server/connectors/connectorEvidenceService');
const memory=new IntelRuntimeStore(path.join(root,'memory.sqlite')) as any;
const key='private-research-disposable-identity-key-0123456789';
const connection={accountId:'operator@example.test',generation:'fixture-generation-1'};
const operator={kind:'operator' as const};
let live:{accountId:string;connectionGeneration:string}|null|'unresolved'=null;
const evidence=createConnectorEvidenceService({identityKey:key,worldMemory:memory,
  authorizeConnection:({accountId,connectionGeneration})=>accountId===connection.accountId&&connectionGeneration===connection.generation,
  authorizeLifecycleRevocation:()=>true,
  currentConnection:()=>{if(live==='unresolved')throw Error('not resolved');return live;}});
const identity=(remoteId:string)=>({connectorId:'gmail' as const,accountId:connection.accountId,connectionGeneration:connection.generation,remoteId});
// The same resolver contract as the server: current connection, verified saved source.
const resolver=(read:{provider:'gmail'|'x';remoteId:string})=>{
  const sourceId=connectorEvidenceSourceIdFor(key,identity(read.remoteId));
  const source=sourceId?memory.getWorldMemorySourceById(sourceId):null;
  return source&&connectorEvidenceIdentityMatches(key,source,identity(read.remoteId))?source.id:null;
};
const retention=new ResearchMemoryRetention(memory,{savedPrivateEvidence:resolver});
const save=(remoteId:string,kept:'30_days'|'session'='30_days')=>{
  const item={...identity(remoteId),title:'Harbor lease '+remoteId,text:'Private lease terms for '+remoteId+'.',contentFormat:'text/plain' as const,observedAt:'2026-10-20T12:00:00.000Z',sourceRevisionNumber:1};
  const preview=evidence.preview({principal:operator,item,retention:kept});
  return evidence.save({principal:operator,item,retention:kept,previewDigest:preview.previewDigest,confirmed:true});
};
const turn=(reads:string[],extra:Record<string,unknown>={})=>retention.retainCompleted({surface:'external-apps',engine:'codex',model:'fixture',question:'What do the lease emails say?',
  answer:'The lease terms are private [C1].',evidence:[],privateReads:reads.map(remoteId=>({provider:'gmail' as const,remoteId})),...extra});
try{
  const saved=save('msg-1');
  assert.ok(['created','reused'].includes(saved.state));

  const unsaved=turn(['msg-1','msg-2']);
  assert.equal(unsaved.status,'skipped');assert.match(unsaved.reason,/1 of 2 private items .* not saved/,'one unsaved read keeps the whole turn private');
  assert.equal(memory.listWorldMemoryObjects({limit:50,includeTotal:false}).objects.filter((o:any)=>o.subtype==='research_analysis').length,0,'nothing was admitted');
  assert.match(turn(['msg-1'],{continuedConversation:true}).reason,/continues earlier turns/,'earlier private turns cannot be listed, so a continued conversation is not retained');
  assert.match(turn([],{privateScope:true,continuedConversation:true}).reason,/continues earlier turns/,'a continued private-scope turn stays private even without new reads');
  assert.match(turn(['msg-1'],{privateContext:true}).reason,/Plugin and mailbox-action research/,'plugins and mailbox actions have no admission owner');
  assert.equal(new ResearchMemoryRetention(memory).retainCompleted({surface:'external-apps',engine:'codex',model:'fixture',question:'q',answer:'a [C1].',evidence:[],privateReads:[{provider:'gmail',remoteId:'msg-1'}]}).status,'skipped','without a resolver nothing private is retained');

  const kept=turn(['msg-1']);
  assert.equal(kept.status,'retained');assert.equal(kept.sourceCount,1);
  const record=memory.getWorldMemoryObject(kept.objectId);
  assert.deepEqual(record.metadata.parentRecords,[{sources:[{sourceId:saved.sourceId,version:memory.getWorldMemorySourceById(saved.sourceId).contentHash}]}],'the saved item and its version are the parent');
  const own=memory.db.prepare("SELECT s.id,s.sensitivity,json_extract(s.metadata_json,'$.policyEnvelope') policy FROM intel_world_memory_object_sources os JOIN intel_world_memory_sources s ON s.id=os.source_id WHERE os.object_id=?").get(kept.objectId);
  const policy=JSON.parse(own.policy);
  assert.deepEqual(policy.allowedApplications,['external-apps'],'no broader application grant than the saved evidence');
  const parentPolicy=memory.getWorldMemorySourceById(saved.sourceId).metadata.policyEnvelope;
  assert.equal(policy.exportPolicy,'prohibited');assert.equal(policy.modelProcessing,parentPolicy.modelProcessing,'model use follows the saved evidence');
  assert.notEqual(policy.modelProcessing,'allowed');assert.equal(own.sensitivity,memory.getWorldMemorySourceById(saved.sourceId).sensitivity);
  assert.ok(policy.expiresAt&&Date.parse(policy.expiresAt)<=Date.now()+30*86_400_000,'it expires with the 30-day saved evidence');
  assert.equal(memory.listWorldMemoryObjects({objectIds:[kept.objectId],limit:1,includeTotal:false,policyProfile:'investigative',modelUse:'cloud'}).objects.length,0,'model research on other surfaces cannot read it');
  assert.equal(turn(['msg-1']).objectId,kept.objectId,'a replay reuses the same record');

  evidence.revokeItem({principal:operator,identity:identity('msg-1'),reason:'operator_revoked'});
  assert.equal(memory.getWorldMemoryObject(kept.objectId),null,'revoking the saved item withdraws the analysis');
  assert.ok(memory.getWorldMemorySourceById(own.id).deletedAt,'and its retained text');
  assert.equal(turn(['msg-1']).status,'skipped','a revoked item no longer binds a new turn');
  memory.restoreWorldMemorySource(saved.sourceId);
  assert.equal(memory.getWorldMemoryObject(kept.objectId)?.id,kept.objectId,'restoring the saved item restores the analysis');

  // F-043: evidence saved for this session ends with the connection; dated evidence stays until it expires.
  const session=save('msg-3','session');
  const sessionTurn=turn(['msg-3']);
  assert.equal(sessionTurn.status,'retained');
  live={accountId:connection.accountId,connectionGeneration:connection.generation};
  assert.deepEqual(evidence.endSessionEvidence('gmail'),{revoked:0,kept:2,more:false},'the live session keeps its evidence');
  live='unresolved';
  assert.throws(()=>evidence.endSessionEvidence('gmail'),/not resolved/,'an unresolved connection withdraws nothing');
  assert.equal(memory.getWorldMemorySourceById(session.sourceId).deletedAt,null);

  connection.generation='fixture-generation-2';
  assert.match(turn(['msg-1']).reason,/not saved .* current connection/,'evidence saved under an earlier connection does not bind a reconnected account');
  live={accountId:connection.accountId,connectionGeneration:connection.generation};
  assert.deepEqual(evidence.endSessionEvidence('gmail'),{revoked:1,kept:1,more:false},'a reconnect ends the earlier session');
  assert.ok(memory.getWorldMemorySourceById(session.sourceId).deletedAt,'the session item is withdrawn');
  assert.equal(memory.getWorldMemoryObject(sessionTurn.objectId),null,'and so is the research derived from it');
  assert.equal(memory.getWorldMemorySourceById(saved.sourceId).deletedAt,null,'30-day evidence stays');
  assert.equal(memory.getWorldMemoryObject(kept.objectId)?.id,kept.objectId,'with its research');
  live=null;
  assert.deepEqual(evidence.endSessionEvidence('gmail'),{revoked:0,kept:1,more:false},'a disconnect leaves dated evidence; the session item is already withdrawn');
  assert.deepEqual(evidence.endSessionEvidence('x'),{revoked:0,kept:0,more:false},'other connectors are untouched');
  console.log('Private research turns are retained only under saved connector evidence, inherit its policy, and are withdrawn and restored with it.');
}finally{memory.close();fs.rmSync(root,{recursive:true,force:true});}
