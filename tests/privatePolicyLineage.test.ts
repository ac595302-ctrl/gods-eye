import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {intersectSourcePolicies,sourcePolicyExpiry} from '../src/platform/memory/adapter/sourcePolicy';
import {resolveWorldMemoryPolicyEnvelope,worldMemoryPolicyRevision} from '../src/features/unified-memory/runtime/worldMemoryEngine';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {buildReaderWorldMemoryPacket,normalizeKnowledgeExtractionPacket} from '../src/features/article-reader/runtime/readerKnowledgePacket';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ge-private-lineage-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'source.sqlite')),restored=new IntelRuntimeStore(path.join(root,'restore.sqlite'));
try{
 const narrow={sensitivity:'sensitive' as const,retention:'session' as const,modelProcessing:'prohibited' as const,exportPolicy:'prohibited' as const,allowedApplications:['external-apps']};
 const meet=intersectSourcePolicies({retention:'indefinite',modelProcessing:'allowed',exportPolicy:'allowed',allowedApplications:['external-apps','neural-map']},narrow);
 assert.deepEqual(meet,narrow,'a copy cannot grant model, export, application or lifetime access');
 assert.throws(()=>intersectSourcePolicies({modelProcessing:'unknown'} as any),/Invalid inherited/);
 const app=planAppMemoryWrite('files',{id:'mail-note',timestamp:1,type:'note',content:{title:'Saved private note',data:{body:'PRIVATE BODY',policyEnvelope:narrow}}},{memory:{fields:['content.title'],policy:{modelProcessing:'allowed',retention:'indefinite'}}});
 assert.equal(app.mode,'retained');if(app.mode!=='retained')throw Error('missing packet');
 assert.equal(app.packet.sensitivity,'sensitive');assert.equal(app.packet.policy?.modelProcessing,'prohibited');assert.equal(app.packet.policy?.retention,'session');assert.deepEqual(app.packet.policy?.allowedApplications,['external-apps']);
 const knowledge=normalizeKnowledgeExtractionPacket({synopsis:'Private message result'},{kind:'article',title:'Private message',content:'PRIVATE BODY',modelRoute:'fixture'});
 for(const sourceType of ['email','twitter']){
  const packet=buildReaderWorldMemoryPacket({packet:knowledge,sourceApp:sourceType==='email'?'gmail-secure-reader':'secure-reader',metadata:{sourceType},policy:{retention:'session',modelProcessing:'allowed',exportPolicy:'allowed'}});
  assert.equal(packet.sensitivity,'sensitive');assert.equal(packet.policy?.retention,'session');assert.equal(packet.policy?.exportPolicy,'prohibited');assert.equal(packet.policy?.modelProcessing,'prohibited');
  store.ingestWorldMemoryPacket({...packet,id:'private-'+sourceType});
 }
 store.ingestWorldMemoryPacket({id:'permitted-copy',title:'Local-only evidence',sourceApp:'files',sourceKind:'app_data',sensitivity:'internal',text:'EXACT LOCAL BODY',policy:{retention:'30_days',modelProcessing:'prohibited',exportPolicy:'restricted',allowedApplications:['files']}});
 const copied=store.getWorldMemorySourceById('permitted-copy')!;
 store.ingestWorldMemoryPacket({id:'handoff-copy',title:'Copied without explicit policy',sourceApp:'another-feature',sourceKind:'app_data',text:'Local evidence',metadata:copied.metadata});
 const inherited=store.getWorldMemorySourceById('handoff-copy')!.metadata.policyEnvelope as any;
 assert.equal(inherited.modelProcessing,'prohibited');assert.equal(inherited.retention,'30_days');assert.deepEqual(inherited.allowedApplications,['files'],'a different surface is provenance, never a new grant');
 store.deleteWorldMemorySource('handoff-copy');
 const bundle=store.exportWorldMemoryBundle({includeText:true});
 assert.deepEqual(bundle.sources.map(source=>source.id),['permitted-copy'],'prohibited sources and their derived rows are absent from interchange exports');
 assert.ok(!JSON.stringify(bundle).includes('PRIVATE BODY'));
 restored.importWorldMemoryBundle(bundle);
 const policy=restored.getWorldMemorySourceById('permitted-copy')!.metadata.policyEnvelope as any;
 assert.equal(policy.modelProcessing,'prohibited','import cannot reset model consent');assert.equal(policy.retention,'30_days');assert.equal(policy.exportPolicy,'restricted');assert.deepEqual(policy.allowedApplications,['files']);
 // A copy keeps its parent's absolute expiry instead of restarting the retention clock.
 const day=86_400_000,parentApproved='2026-10-01T00:00:00.000Z',parentExpiry=new Date(Date.parse(parentApproved)+30*day).toISOString();
 assert.equal(sourcePolicyExpiry({retention:'30_days',approvedAt:parentApproved}),parentExpiry);
 assert.equal(intersectSourcePolicies({retention:'30_days',approvedAt:parentApproved},{expiresAt:'2027-01-01T00:00:00.000Z'}).expiresAt,parentExpiry,'the earliest absolute expiry wins');
 const parentEnvelope=resolveWorldMemoryPolicyEnvelope({sourceApp:'files',scopeKey:'x',sensitivity:'internal',policy:{retention:'30_days'},createdAt:parentApproved});
 assert.equal(parentEnvelope.expiresAt,parentExpiry,'a dated source records its absolute expiry');
 const copyCreated=new Date(Date.parse(parentApproved)+20*day).toISOString();
 const copy={sourceApp:'another-feature',scopeKey:'y',metadata:{policyEnvelope:parentEnvelope},createdAt:copyCreated};
 assert.equal(resolveWorldMemoryPolicyEnvelope(copy).expiresAt,parentExpiry,'a copy made 20 days later still expires with its parent');
 assert.equal(resolveWorldMemoryPolicyEnvelope({...copy,policy:{retention:'indefinite'}}).expiresAt,parentExpiry,'asking for a longer retention cannot extend it');
 const legacyParent={...parentEnvelope,expiresAt:undefined};
 assert.equal(resolveWorldMemoryPolicyEnvelope({...copy,metadata:{policyEnvelope:legacyParent}}).expiresAt,parentExpiry,'a parent stored before absolute expiry still bounds its copies via its approval time');
 assert.equal(worldMemoryPolicyRevision({sourceApp:'files',scopeKey:'x',policy:{retention:'30_days'},createdAt:parentApproved}),worldMemoryPolicyRevision({sourceApp:'files',scopeKey:'x',policy:{retention:'30_days'}}),'a replay without its original time is not a policy change');
 assert.notEqual(worldMemoryPolicyRevision(copy),worldMemoryPolicyRevision({...copy,metadata:{policyEnvelope:{...parentEnvelope,expiresAt:'2026-10-05T00:00:00.000Z'}}}),'an inherited expiry is part of the copy policy identity');
 store.ingestWorldMemoryPacket({id:'expired-copy',title:'Expired copy',sourceApp:'another-feature',sourceKind:'app_data',text:'EXPIRED COPY BODY',metadata:{policyEnvelope:{...parentEnvelope,expiresAt:'2020-01-01T00:00:00.000Z'}}});
 assert.equal((store.getWorldMemorySourceById('expired-copy')!.metadata.policyEnvelope as any).expiresAt,'2020-01-01T00:00:00.000Z');
 const db=(store as any).db;
 const {worldMemoryModelUseSql}=await import('../src/platform/memory/server/catalog/readCatalog');
 const expiredObjects=db.prepare(`SELECT count(*) n FROM intel_world_memory_objects o JOIN intel_world_memory_object_sources os ON os.object_id=o.id WHERE os.source_id='expired-copy'`).get().n;
 if(expiredObjects)assert.equal(db.prepare(`SELECT count(*) n FROM intel_world_memory_objects o JOIN intel_world_memory_object_sources os ON os.object_id=o.id WHERE os.source_id='expired-copy' AND ${worldMemoryModelUseSql('o','local')}`).get().n,0,'an expired source never enters model context');
 // A Flash Wire sieve artifact holding private messages carries their policy.
 const sievePolicy={sensitivity:'sensitive' as const,retention:'30_days' as const,modelProcessing:'prohibited' as const,exportPolicy:'prohibited' as const,allowedApplications:['flash-wire','automation','world-map'],piiClassification:'possible' as const};
 const sieve=planAppMemoryWrite('automation-artifacts',{id:'sieve-1',timestamp:1,type:'flash-wire-event-sieve',content:{selectedEvents:[{event:{id:'gmail-1',sourceType:'email',title:'Private message',summary:'PRIVATE MAIL BODY'}}],policyEnvelope:sievePolicy}});
 assert.equal(sieve.mode,'retained','automation artifacts are retained records');if(sieve.mode==='retained'){assert.equal(sieve.packet.sensitivity,'sensitive');assert.equal(sieve.packet.policy?.modelProcessing,'prohibited');assert.equal(sieve.packet.policy?.exportPolicy,'prohibited');assert.deepEqual(sieve.packet.policy?.allowedApplications,['flash-wire','automation','world-map']);}
 const legacySieve=planAppMemoryWrite('automation-artifacts',{id:'sieve-legacy',timestamp:1,type:'flash-wire-event-sieve',content:{selectedEvents:[{event:{id:'gmail-2',sourceType:'email',title:'Older private message',summary:'OLDER PRIVATE BODY'}}]}});
 assert.equal(legacySieve.mode,'retained');if(legacySieve.mode==='retained'){assert.equal(legacySieve.packet.sensitivity,'sensitive','an artifact nesting private events is private even without a declared policy');assert.equal(legacySieve.packet.policy?.modelProcessing,'prohibited');}
 const publicSieve=planAppMemoryWrite('automation-artifacts',{id:'sieve-public',timestamp:1,type:'flash-wire-event-sieve',content:{selectedEvents:[{event:{id:'wire-1',sourceType:'news',title:'Public wire'}}]}});
 if(publicSieve.mode==='retained')assert.notEqual(publicSieve.packet.sensitivity,'sensitive','public events stay public');
 // What a workflow saves of private messages, and where it may go: tests/flowMemoryLineage.test.ts, with the real services.
 console.log('Private source policies survive selection, Reader capture, copies (absolute expiry), private automation artifacts and export/import without widening.');
}finally{store.close();restored.close();fs.rmSync(root,{recursive:true,force:true});}
