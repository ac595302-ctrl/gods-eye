import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {extractIntake} from '../src/features/analytics/server/intakeExtraction';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-analytics-output-memory-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:dir,GODS_EYE_WORKSPACE_DB:path.join(dir,'workspace.sqlite'),GODS_EYE_VAULT_KEY:'isolated-analytics-output-memory-fixture'});
const {AnalyticsIntakeService}=await import('../src/features/analytics/server/intakeService');
const {derivedArtifactSourceId}=await import('../src/features/analytics/server/derivedArtifacts');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const memory=new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB),service=new AnalyticsIntakeService({} as any,memory);
// Analytics outputs are analysis artifacts. An output of a source the operator
// admitted to Memory joins canonical Memory with that source's policy and lineage;
// an output of an unadmitted source stays local; withdrawal/restore/removal follow.
const prepare=async(name:string)=>{
 const input={name,text:'Region,Amount\nNorth,10\nSouth,-4\nNorth,7'},made=service.sources.create(input),local=extractIntake(input),id=made.source.id;
 await service.sources.installExtraction(id,1,local);
 const calc=await service.calculate(id,{sourceRevision:local.sourceRevision,column:1,operation:'sum',scope:'all',excludeInvalid:true,groupBy:0},new AbortController().signal);
 return {id,calc,revision:local.sourceRevision};
};
const live=(sourceId:string)=>{const row=memory.getWorldMemorySourceById(sourceId);return Boolean(row&&!(row as any).deletedAt);};
try{
 // Unadmitted source: the output is retained locally only.
 const local=await prepare('local-only.csv');
 const localOutput=service.artifacts.capture(local.id,local.calc.id);
 assert.equal(memory.getWorldMemorySourceById(derivedArtifactSourceId(localOutput.context.artifactId)),null,'an unadmitted source never leaks its outputs into Memory');

 // Admitted source (canonical receipt with a local-only policy envelope).
 const admitted=await prepare('regional.csv');
 const receipt=memory.ingestWorldMemoryPacket({id:'wm_analytics_fixture_source',title:'regional.csv',sourceApp:'analytics',sourceKind:'dataset_import',text:'Region,Amount',sensitivity:'internal',
  metadata:{analyticsSourceId:admitted.id},policy:{retention:'indefinite',exportPolicy:'restricted',modelProcessing:'local_only',piiClassification:'possible'}} as any);
 service.sources.update(admitted.id,{status:'admitted',admission:{sourceId:receipt.source.id,objectIds:[],graphRevision:0,replayed:false}});
 const output=service.artifacts.capture(admitted.id,admitted.calc.id),chart=service.artifacts.capture(admitted.id,admitted.calc.id,true);
 const canonicalId=derivedArtifactSourceId(output.context.artifactId);
 const canonical=memory.getWorldMemorySourceById(canonicalId)!;
 assert.ok(canonical,'an admitted source’s output is a canonical record');
 assert.equal(canonical.metadata.recordType,'calculation_receipt');
 assert.equal(canonical.metadata.derivedFromSourceId,receipt.source.id,'lineage to the canonical source it was computed from');
 assert.equal(canonical.metadata.artifactRevision,output.context.artifactRevision);
 assert.equal((canonical.metadata.policyEnvelope as any)?.modelProcessing,'local_only','inherits the source policy; never widened');
 const chunks=(memory as any).db.prepare('SELECT COUNT(*) n FROM intel_world_memory_chunks WHERE source_id=?').get(canonicalId).n;
 assert.ok(chunks>0,'the complete artifact text is chunked for retrieval');
 assert.equal(canonical.contentHash,(memory as any).db.prepare('SELECT content_hash h FROM intel_world_memory_sources WHERE id=?').get(canonicalId).h);
 assert.ok(live(derivedArtifactSourceId(chart.context.artifactId)),'charts are retained too');
 assert.equal(service.artifacts.capture(admitted.id,admitted.calc.id).context.artifactId,output.context.artifactId,'a repeated capture is the same record, not a duplicate');

 // Withdrawing the source withdraws outputs computed from it; restore brings them back.
 service.withdraw(admitted.id,admitted.revision);
 assert.equal(live(canonicalId),false,'outputs of withdrawn data leave Memory');
 assert.ok(service.artifacts.get(output.context.artifactId),'the local immutable receipt is preserved');
 service.restore(admitted.id,admitted.revision);
 assert.ok(live(canonicalId),'restore returns them');

 // Removing an output withdraws its canonical record.
 service.artifacts.remove(chart.context.artifactId,chart.context.artifactRevision);
 assert.equal(live(derivedArtifactSourceId(chart.context.artifactId)),false);
 console.log('Analytics outputs: admitted-source outputs retained canonically with lineage and inherited policy; unadmitted stay local; withdraw/restore/remove follow.');
}finally{memory.close();fs.rmSync(dir,{recursive:true,force:true});}
