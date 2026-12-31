import assert from 'node:assert/strict';
import {acknowledgeDeskBody} from '../src/platform/memory/server/deskPermit';
import Database from 'better-sqlite3';
import {randomUUID,randomBytes} from 'node:crypto';
import {deskDocumentAuthority} from '../src/platform/memory/server/deskDocumentAuthority';
import {deskReferenceSchema,ordinaryGraphReferenceSchema} from '../src/shared/graphReference';
import {deskDisplayAudience,deskPreviewSchema} from '../src/shared/deskDocument';
import {canonicalObjectId} from '../src/platform/memory/server/identity/canonicalObjectId';
import {deskDigest} from '../src/platform/memory/server/sources/deskFilingFacts';
import {resolveWorldMemoryPolicyEnvelope,worldMemoryPolicyRevision} from '../src/features/unified-memory/runtime/worldMemoryEngine';
import type {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';

async function run(){
  const db=new Database(':memory:');
  db.exec(`
    CREATE TABLE intel_world_memory_sources(id PRIMARY KEY,content_hash,deleted_at,quarantine_status,source_app,source_kind,scope_key,sensitivity,project_id,dataset_id,metadata_json);
    CREATE TABLE intel_world_memory_source_lifecycle(source_id PRIMARY KEY,state,generation,content_revision,policy_revision);
    CREATE TABLE intel_world_memory_objects(canonical_key PRIMARY KEY,deleted_at,quarantine_status,review_status,subtype,metadata_json,id,revision);
    CREATE TABLE intel_world_memory_object_sources(object_id,source_id);
    CREATE TABLE intel_world_memory_payloads(source_id,namespace,sha256,byte_size);
    CREATE TABLE workspace_originals(id,sha256,metadata);
  `);
  const cik='0000000001',accession='0000000001-26-000001',id='sec-xbrl:'+cik+':'+accession;
  const canonicalKey='sec-financials:'+cik,objectId=canonicalObjectId(canonicalKey),version='a'.repeat(16);
  const fact={view:'annual',metric:'income',label:'Income',statement:'income',unit:'USD',start:'2025-01-01',
    end:'2025-12-31',value:109.1234,accession,form:'10-K',filed:'2026-01-13'};
  const body={profile:'sec-filed-facts-v1',cik,newest:accession,facts:[fact]};
  const packet={sourceApp:'stock-desk',scopeKey:'stock-desk',sensitivity:'public' as const,
    policy:{allowedApplications:['stock-desk',deskDisplayAudience],retention:'indefinite' as const,modelProcessing:'allowed' as const,
      exportPolicy:'allowed' as const,piiClassification:'none' as const}};
  const policyRevision=worldMemoryPolicyRevision(packet);
  const pin={objectId,revision:3,sourceId:id,generation:0,contentRevision:version,policyRevision,factsHash:deskDigest(body)};
  const source={id,scopeKey:'stock-desk',sourceKind:'market_context',originClass:'raw_observation',sourceApp:'stock-desk',sensitivity:'public',
    metadata:{basis:'sec_xbrl_facts',cik,newestAccession:accession,deskFacts:body,deskFactsHash:pin.factsHash,
      worldMemoryDelivery:{producerId:'stock-filings-intake',contentRevision:version,generation:0,policyRevision},
      policyEnvelope:resolveWorldMemoryPolicyEnvelope(packet)}};
  const object={id:objectId,canonicalKey,revision:3,subtype:'sec_financials',kind:'evidence',sensitivity:'public',
    quarantineStatus:'clear',reviewStatus:'verified',metadata:{originSourceId:id,newestAccession:accession}};
  const store={getWorldMemorySourceById:()=>source,getWorldMemoryObjectIdentity:()=>object,
    withWorldMemoryReadSnapshot:(fn:()=>unknown)=>fn()} as unknown as IntelRuntimeStore;
  db.prepare("INSERT INTO intel_world_memory_sources VALUES(?,?,NULL,'clear','stock-desk','market_context','stock-desk','public',NULL,NULL,'{}')").run(id,version);
  db.prepare("INSERT INTO intel_world_memory_source_lifecycle VALUES(?,'live',0,?,?)").run(id,version,policyRevision);
  db.prepare('INSERT INTO intel_world_memory_object_sources VALUES(?,?)').run(objectId,id);
  // Isolated fake vault. No real secret, device profile or provider reads.
  const slots=new Map<string,{data:Buffer;context:string}>();
  const execute=deskDocumentAuthority(db,store,{deskOwnerWitness:async job=>job.stamp,sportsGraphSelection:async()=>{throw Error('wrong owner');}},{
    seal(data,context){const key=randomBytes(40);slots.set(key.toString('hex'),{data,context});return key;},
    open(key,context){const slot=slots.get(key.toString('hex'));assert.equal(slot?.context,context);return slot!.data;},
  });
  const send=(body:unknown)=>execute(body,new AbortController().signal);
  const selection={profile:body.profile,pin,view:fact.view,metric:fact.metric,end:fact.end};
  const request={action:'desk-preview',kind:'report',selection};
  const binding={kind:'report',documentId:randomUUID(),elementId:randomUUID()};
  const result=await send(request);
  if(!('nonce' in result))throw Error();
  const seal={action:'desk-seal',binding,confirm:true,digest:result.digest,nonce:result.nonce};
  const saved=await send(seal);
  if(!('reference' in saved))throw Error();
  await assert.rejects(send(seal));
  const reference=deskReferenceSchema.parse(saved.reference);
  assert.equal(ordinaryGraphReferenceSchema.safeParse(reference).success,false);
  assert.ok(!JSON.stringify(reference).includes(accession));
  const open={action:'desk-open',binding,reference};
  await assert.rejects(send(open)); // No owner acknowledgment yet.
  const owner='wm_app_data_files_report-studio-'+binding.documentId;
  const metadata={worldMemoryDelivery:{generation:0,policyRevision:'p'},policyEnvelope:{approvedBy:'server_policy_v1',
    retention:'indefinite',modelProcessing:'prohibited',exportPolicy:'prohibited',allowedApplications:['files','report-studio']},deskPermits:[reference.permit]};
  db.prepare("INSERT INTO intel_world_memory_sources VALUES(?,'doc',NULL,'clear','files','app_data',?,'internal',NULL,NULL,?)")
    .run(owner,'report-studio-report:'+binding.documentId,JSON.stringify(metadata));
  db.prepare("INSERT INTO intel_world_memory_source_lifecycle VALUES(?,'live',0,'doc','p')").run(owner);
  db.prepare("INSERT INTO intel_world_memory_objects VALUES(?,NULL,'clear','unreviewed','report',?,'owner',1)")
    .run('source-record:'+owner,JSON.stringify({librarySourceRevision:'doc'}));
  await assert.rejects(send(open)); // A permit in the owner metadata does not prove its body.
  db.prepare("INSERT INTO intel_world_memory_payloads VALUES(?,'saved-file-doc',?,100)").run(owner,'a'.repeat(64));
  db.prepare("INSERT INTO intel_world_memory_object_sources VALUES('owner',?)").run(owner);
  const data={id:binding.documentId,answer:'missing marker',graphReferences:[reference]};
  const payload={feature:'files',id:'report-studio-'+binding.documentId,content:{data}};
  acknowledgeDeskBody(db,owner,'doc',payload);
  await assert.rejects(send(open));
  data.answer='\x60\x60\x60godseye-graph-ref-v1\n'+binding.elementId+'\n\x60\x60\x60';
  acknowledgeDeskBody(db,owner,'other',payload);
  await assert.rejects(send(open));
  acknowledgeDeskBody(db,owner,'doc',payload);
  const view=deskPreviewSchema.parse(await send(open)).view;
  assert.ok(view.profile==='sec-filed-facts-v1'&&view.fact.value===fact.value);
  await assert.rejects(send({...open,binding:{...binding,kind:'sheet'}}));
  await assert.rejects(send({...open,reference:{...reference,until:reference.until+1}}));
  await assert.rejects(send({...request,selection:{...selection,privatePositions:[]}}));
  object.revision++;
  await assert.rejects(send(open));
  object.revision--;
  source.metadata.policyEnvelope.allowedApplications=['stock-desk'];
  await assert.rejects(send(open));
  source.metadata.policyEnvelope.allowedApplications.push(deskDisplayAudience);
  db.prepare("UPDATE intel_world_memory_source_lifecycle SET generation=1 WHERE source_id=?").run(id);
  await assert.rejects(send(open));
  db.prepare("UPDATE intel_world_memory_source_lifecycle SET generation=0 WHERE source_id=?").run(id);
  const update=db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?');
  update.run(JSON.stringify({...metadata,deskPermits:[]}),owner);
  update.run(JSON.stringify(metadata),owner);
  await assert.rejects(send(open)); // Undo may bring back the marker, never its authority.
  db.close();
}
void run().then(()=>console.log('Desk document authority passed'));
