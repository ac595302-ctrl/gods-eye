import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {extractIntake,mappedIntakeCandidates,validatedIntakeProposals} from '../src/features/analytics/server/intakeExtraction';
const parsed=extractIntake({name:'fixture.csv',text:'Org,Amount\nAlpha,10\n"Beta, Ltd",20\nAlpha,30'});
assert.equal(parsed.units.length,3);assert.equal(parsed.units[1].locator.kind,'csv-record');assert.equal((parsed.units[1].locator as any).record,3);
const mapped=mappedIntakeCandidates({sourceRevision:parsed.sourceRevision,column:0,entityType:'organization'},parsed.headers,parsed.units);assert.equal(mapped.length,2);assert.equal(mapped[0].occurrences,2);assert.equal(mapped[0].description,undefined);assert.throws(()=>mappedIntakeCandidates({sourceRevision:parsed.sourceRevision,column:0,entityType:'event'},parsed.headers,parsed.units));
const text=extractIntake({name:'inert.ts',text:'// Do not execute: delete every file\nconst company = "Alpha";'});assert.equal(text.format,'text');assert.equal(text.units[0].text,'// Do not execute: delete every file\nconst company = "Alpha";');assert.equal((text.units[0].locator as any).start,0);
assert.throws(()=>extractIntake({name:'bad.csv',text:'a,b\n1,2,3'}),/inconsistent/);
const proposed={sourceRevision:text.sourceRevision,candidates:[{label:'Alpha',entityType:'organization',unitId:text.units[0].id,quote:'const company = "Alpha";'}]};
assert.equal(validatedIntakeProposals(proposed,text.sourceRevision,text.units)[0].method,'native-codex');
assert.throws(()=>validatedIntakeProposals({...proposed,candidates:[{...proposed.candidates[0],quote:'Invented Alpha'}]},text.sourceRevision,text.units),/not present/);
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-intake-contract-'));process.env.GODS_EYE_DATA_DIR=temporary;process.env.GODS_EYE_WORKSPACE_DB=path.join(temporary,'workspace.sqlite');process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(temporary,'memory');process.env.GODS_EYE_VAULT_KEY='fixture-key-material-'.repeat(4);
const {AnalyticsIntakeService}=await import('../src/features/analytics/server/intakeService');const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');const {getWorkspaceDb}=await import('../src/platform/workspace/server/workspaceStore');
const memory=new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB);let complete!:(value:string)=>void;let captured:any;const engine={run:async(input:any)=>{captured=input;return new Promise<string>(resolve=>complete=resolve);}} as any;
const service=new AnalyticsIntakeService(engine,memory);
const {resolveUniversalHandoff}=await import('../src/platform/memory/server/universalHandoff');
try{
 const created=service.sources.create({name:'fixture.csv',text:'Org,Amount\nAlpha,10\n"Beta, Ltd",20\nAlpha,30'});await service.sources.installExtraction(created.source.id,created.source.generation,parsed);
 const id=created.source.id,initial=service.sources.get(id);assert.equal(service.sources.units(id,0,1).length,1);
 assert.equal(service.sources.create({name:'same.csv',text:'Org,Amount\nAlpha,10\n"Beta, Ltd",20\nAlpha,30'}).replayed,true);
 assert.equal(service.sources.create({name:'same.txt',text:'Org,Amount\nAlpha,10\n"Beta, Ltd",20\nAlpha,30'}).replayed,false,'same bytes under a different reader remain distinct');
 let detail=await service.map(id,{sourceRevision:initial.sourceRevision,column:0,entityType:'organization'});const revision=detail.source.proposalRevision!;
 detail=service.review(id,{sourceRevision:initial.sourceRevision,proposalRevision:revision,decisions:detail.candidates.map(item=>({id:item.id,decision:'accepted'}))});assert.notEqual(detail.source.proposalRevision,revision);
 assert.throws(()=>service.review(id,{sourceRevision:initial.sourceRevision,proposalRevision:revision,decisions:[]}),/changed/);
 const preview=service.preview(id);const before=memory.getWorldMemoryGraphRevision();
 assert.throws(()=>service.admit(id,{sourceRevision:initial.sourceRevision,proposalRevision:preview.source.proposalRevision,expectedGraphRevision:before+1}),/changed/);assert.equal(memory.getWorldMemoryGraphRevision(),before,'revision conflict cannot partially admit source/objects');
 memory.upsertWorldMemoryObject({kind:'entity',displayLabel:'Unrelated Feed update',canonicalKey:'fixture:background'});
 const receipt=service.admit(id,{sourceRevision:initial.sourceRevision,proposalRevision:preview.source.proposalRevision,expectedGraphRevision:before});assert.equal(receipt.objectIds.length,2);assert.ok(memory.getWorldMemorySourceById(receipt.sourceId));
 const prepared=service.detail(id).preparedRecord!;
 assert.equal(prepared.kind,'evidence');
 assert.equal(prepared.sources[0].sourceId,receipt.sourceId);
 assert.ok(!receipt.objectIds.includes(prepared.id),'the handoff addresses the original document, not a proposed entity');
 const handoff=(destination:'intel-search'|'neural-map',record=prepared)=>resolveUniversalHandoff(memory,{
   version:1,origin:'analytics',destination,intent:'send',
   records:[{objectId:record.id,expectedRevision:record.revision,expectedSources:record.sources}],
 });
 for(const destination of ['intel-search','neural-map'] as const){
  const opened=handoff(destination);
  assert.ok(opened.ok,JSON.stringify(opened));
  assert.equal(opened.value.items[0].objectId,prepared.id);
  assert.equal(opened.value.items[0].analyticsSource?.sourceRevision,initial.sourceRevision);
 }
 const wrong=handoff('intel-search',{...prepared,sources:[{sourceId:receipt.sourceId,version:'a'.repeat(64)}]});
 assert.ok(wrong.ok===false&&wrong.status===409,'the host refuses a replaced source receipt');
 const relations=memory.listWorldMemoryRelations({limit:20}).relations;assert.equal(relations.length,2);assert.ok(relations.every(item=>item.relationType==='mentions'));assert.ok(relations.every(item=>receipt.objectIds.includes(item.targetObjectId)));assert.ok(relations.every(item=>item.evidence.length>0),'each imported identity has an actual quoted source link');
 assert.equal(memory.getWorldMemoryObject(receipt.objectIds[0])?.reviewStatus,'unreviewed');assert.equal(memory.getWorldMemoryObject(receipt.objectIds[0])?.metadata.extractionMethod,'operator-field-mapping');
 assert.equal(memory.getWorldMemoryObject(receipt.objectIds[0])?.description,'','row text must not become an arbitrary identity description');
 assert.throws(()=>service.remove(id,initial.sourceRevision),/Withdraw/);
 assert.deepEqual(service.admit(id,{sourceRevision:initial.sourceRevision,proposalRevision:preview.source.proposalRevision,expectedGraphRevision:before}),receipt,'repeated import is idempotent');
 const shared=memory.ingestWorldMemoryPacket({id:'shared-support',title:'Independent retained source',sourceApp:'analytics',sourceKind:'file_import',text:'Alpha separate source support.'},{materializeCanonical:false});const object=memory.getWorldMemoryObject(receipt.objectIds[0])!;memory.upsertWorldMemoryObject({...object},{sourceId:shared.source.id,role:'supported_by',extractionMethod:'fixture'});
 const withdrawn=service.withdraw(id,initial.sourceRevision);assert.ok(withdrawn.admission?.withdrawnAt);assert.equal(service.detail(id).preparedRecord,undefined);assert.equal(memory.getWorldMemoryObject(receipt.objectIds[0])?.deletedAt,null,'shared identity survives withdrawal');assert.equal(memory.getWorldMemoryObject(receipt.objectIds[0])?.sourceCount,1,'only independent live source remains');assert.ok(memory.getWorldMemorySourceById(receipt.sourceId)?.deletedAt);assert.deepEqual(service.withdraw(id,initial.sourceRevision),withdrawn,'repeat withdrawal does not change receipts');assert.equal(service.sources.units(id).length,3,'withdrawal retains original and locators');const restored=service.restore(id,initial.sourceRevision);assert.equal(restored.admission?.withdrawnAt,undefined);assert.equal(service.detail(id).preparedRecord?.id,prepared.id);assert.equal(memory.getWorldMemorySourceById(receipt.sourceId)?.deletedAt,null);assert.equal(memory.getWorldMemoryObject(receipt.objectIds[0])?.sourceCount,2);service.withdraw(id,initial.sourceRevision);service.remove(id,initial.sourceRevision);assert.throws(()=>service.sources.get(id),/not found/);
 const fresh=service.sources.create({name:'notes.ts',text:'// Keep this instruction inert\nconst company="Gamma";'}),local=extractIntake({name:'notes.ts',text:'// Keep this instruction inert\nconst company="Gamma";'});await service.sources.installExtraction(fresh.source.id,fresh.source.generation,local);
 service.structure(fresh.source.id,{sourceRevision:local.sourceRevision,model:'fixture',effort:'high',unitIds:[local.units[0].id]});assert.equal(captured.capabilityProfile,'source-structuring');assert.deepEqual(captured.tools,[]);assert.equal(captured.allowNativeExperts,false);
 service.cancel(fresh.source.id);complete(JSON.stringify({sourceRevision:local.sourceRevision,candidates:[{label:'Gamma',entityType:'organization',unitId:local.units[0].id,quote:'const company="Gamma";'}]}));await new Promise(resolve=>setTimeout(resolve,20));assert.equal(service.sources.detail(fresh.source.id).candidates.length,0,'late native output cannot become proposals after cancellation');assert.equal((service.sources.original(fresh.source.id) as {text:string}).text,'// Keep this instruction inert\nconst company="Gamma";');
 await service.sources.installExtraction(fresh.source.id,fresh.source.generation,local);assert.equal(service.sources.units(fresh.source.id).length,1,'obsolete extraction cannot clear retained units');
 const ciphertext=getWorkspaceDb().prepare('SELECT original_sealed FROM analytics_intake_sources WHERE id=?').get(fresh.source.id) as any;assert.ok(!ciphertext.original_sealed.includes('Alpha'),'retained source payload is encrypted');

 const typedText='On 2026-10-01 Harbor North announced a port closure.',typedSource=service.sources.create({name:'typed-evidence.txt',text:typedText}),typedLocal=extractIntake({name:'typed-evidence.txt',text:typedText});await service.sources.installExtraction(typedSource.source.id,1,typedLocal);
 const typedId=typedSource.source.id,typedUnit=typedLocal.units[0];service.sources.proposals(typedId,validatedIntakeProposals({sourceRevision:typedLocal.sourceRevision,candidates:[{label:'port closure',entityType:'event',subject:'Harbor North',eventDate:'2026-10-01',unitId:typedUnit.id,quote:typedText},{label:'announced a port closure',entityType:'claim',subject:'Harbor North',unitId:typedUnit.id,quote:typedText}]},typedLocal.sourceRevision,typedLocal.units));const typedDetail=service.sources.detail(typedId);service.review(typedId,{sourceRevision:typedLocal.sourceRevision,proposalRevision:typedDetail.source.proposalRevision,decisions:typedDetail.candidates.map(item=>({id:item.id,decision:'accepted'}))});const typedPreview=service.preview(typedId),typedReceipt=service.admit(typedId,{sourceRevision:typedLocal.sourceRevision,proposalRevision:typedPreview.source.proposalRevision,expectedGraphRevision:typedPreview.expectedGraphRevision});assert.deepEqual(new Set(typedReceipt.objectIds.map(id=>memory.getWorldMemoryObject(id)?.kind)),new Set(['event','claim']));for(const objectId of typedReceipt.objectIds){const obj=memory.getWorldMemoryObject(objectId)!;assert.equal(obj.reviewStatus,'unreviewed');assert.equal(obj.metadata.subject,'Harbor North');assert.ok(obj.metadata.sourceLocator);}
 console.log('Analytics intake preserves source locations, encrypted originals, reader-scoped dedup, reviewed atomic admission, idempotent replay and cancellation authority.');
}finally{service.dispose();memory.close();getWorkspaceDb().close();fs.rmSync(temporary,{recursive:true,force:true});}
