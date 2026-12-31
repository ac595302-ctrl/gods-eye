import assert from 'node:assert/strict';
import {acknowledgeDeskBody} from '../src/platform/memory/server/deskPermit';
import Database from 'better-sqlite3';
import {randomUUID,randomBytes} from 'node:crypto';
import {deskDigest} from '../src/platform/memory/server/sources/deskFilingFacts';
import {deskDocumentAuthority} from '../src/platform/memory/server/deskDocumentAuthority';
import {canonicalObjectId} from '../src/platform/memory/server/identity/canonicalObjectId';
import {resolveSportsGraphSelection} from '../src/platform/memory/server/sportsGraphRead';
import {sportsDigest} from '../src/platform/memory/server/sources/sportsSections';
import {deskDisplayAudience} from '../src/shared/deskDocument';
import {resolveWorldMemoryPolicyEnvelope,worldMemoryPolicyRevision} from '../src/features/unified-memory/runtime/worldMemoryEngine';
import type {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';

async function fixture(){
  const db=new Database(':memory:');
  db.exec(`
    CREATE TABLE intel_world_memory_sources(id PRIMARY KEY,content_hash,deleted_at,quarantine_status,source_app,source_kind,scope_key,sensitivity,project_id,dataset_id,metadata_json);
    CREATE TABLE intel_world_memory_source_lifecycle(source_id PRIMARY KEY,state,generation,content_revision,policy_revision);
    CREATE TABLE intel_world_memory_objects(canonical_key PRIMARY KEY,deleted_at,quarantine_status,review_status,subtype,metadata_json,id,revision);
    CREATE TABLE intel_world_memory_object_sources(object_id,source_id);
    CREATE TABLE intel_world_memory_payloads(source_id,namespace,sha256,byte_size);
    CREATE TABLE workspace_originals(id,sha256,metadata);
  `);
  const key='sports-match:espn:football/nfl:5',objectId=canonicalObjectId(key),revision=1,checkedAt='2026-01-01T00:00:00Z';
  const packet={sourceApp:'global-feed',scopeKey:'sports-desk',sensitivity:'public' as const,
    policy:{retention:'indefinite' as const,piiClassification:'possible' as const,exportPolicy:'allowed' as const,
      modelProcessing:'allowed' as const,allowedApplications:['global-feed','files','neural-map',deskDisplayAudience]}};
  const policyRevision=worldMemoryPolicyRevision(packet);
  const saved=['listing','event'].map((slot,i)=>{
    const sourceId='sports-desk:v2:fixture:'+slot,contentRevision=String(i+2).repeat(16),hash=String(i+3).repeat(64);
    const proof={objectId,revision,slot,sourceId,generation:0,contentRevision,policyRevision,checkedAt,hash};
    const observation={id:'5',status:'Final',away:{name:'Away',score:'7'},home:{name:'Home',score:'0'},unrelated:'DO NOT DISCLOSE'};
    const payload={schema:'sports-v2',key,slot,hash,checkedAt,requestedAt:checkedAt,provider:'ESPN',endpoint:'football/nfl',observation};
    const section={key,slot,name:'Synthetic game',checkedAt,requestedAt:checkedAt,payloadHash:sportsDigest(payload)};
    const source={id:sourceId,sourceApp:'global-feed',scopeKey:'sports-desk',sourceKind:'feed_item',sensitivity:'public',
      quarantineStatus:'clear',originClass:'raw_observation',contentHash:contentRevision,
      metadata:{basis:'sports_provider_listing',worldMemoryDelivery:{producerId:'sports-desk-intake',contentRevision,policyRevision,generation:0},
        policyEnvelope:resolveWorldMemoryPolicyEnvelope(packet)}};
    db.prepare("INSERT INTO intel_world_memory_sources VALUES(?,?,NULL,'clear','global-feed','feed_item','sports-desk','public',NULL,NULL,'{}')")
      .run(sourceId,contentRevision);
    db.prepare("INSERT INTO intel_world_memory_source_lifecycle VALUES(?,'live',0,?,?)").run(sourceId,contentRevision,policyRevision);
    db.prepare("INSERT INTO intel_world_memory_object_sources VALUES(?,?)").run(objectId,sourceId);
    return {proof,source,payload,section,participants:[]};
  });
  const root={id:objectId,revision,canonicalKey:key,sensitivity:'public',quarantineStatus:'clear',reviewStatus:'verified',
    metadata:{sportsSections:Object.fromEntries(saved.map(item=>[item.proof.slot,item.proof]))}};
  const get=(id:string)=>saved.find(item=>item.proof.sourceId===id);
  const store={getWorldMemoryObjectIdentity:()=>root,getWorldMemorySourceById:(id:string)=>get(id)?.source,
    readStructuredMemoryPayload:(id:string)=>get(id)?.payload,sportsSection:(_:string,slot:string)=>saved.find(item=>item.proof.slot===slot),
    withWorldMemoryReadSnapshot:(fn:()=>unknown)=>fn()} as unknown as IntelRuntimeStore;
  const receipt={kind:'sports-section',version:2,origin:'global-feed',destination:'neural-map',key,objectId,revision,sections:saved.map(s=>s.proof)};
  const preview={action:'desk-preview',kind:'sheet',selection:{profile:'sports-panels-v1',receipt}};
  const slots=new Map<string,{data:Buffer;context:string}>();
  let beforeReturn:(()=>Promise<void>)|undefined;
  const execute=deskDocumentAuthority(db,store,{deskOwnerWitness:async job=>job.stamp,sportsGraphSelection:async selection=>{
    const value=resolveSportsGraphSelection(store,selection);
    await beforeReturn?.();
    return value;
  }},{
    seal(data,context){const key=randomBytes(40);slots.set(key.toString('hex'),{data,context});return key;},
    open(key,context){const slot=slots.get(key.toString('hex'));assert.equal(slot?.context,context);return slot!.data;},
  });
  const send=(body:unknown)=>execute(body,new AbortController().signal);
  const reviewed=await send(preview);
  if(!('nonce' in reviewed))throw Error();
  assert.match(JSON.stringify(reviewed.view),/"value":"0"/);
  assert.doesNotMatch(JSON.stringify(reviewed),/DO NOT DISCLOSE/);
  const binding={kind:'sheet',documentId:randomUUID(),elementId:randomUUID()};
  const seal={action:'desk-seal',binding,nonce:reviewed.nonce,digest:reviewed.digest,confirm:true};
  const sealed=await send(seal);
  if(!('reference' in sealed))throw Error();
  const reference=sealed.reference,owner='wm_app_data_files_report-studio-sheet-'+binding.documentId;
  const metadata={worldMemoryDelivery:{generation:0,policyRevision:'p'},policyEnvelope:{approvedBy:'server_policy_v1',
    retention:'indefinite',modelProcessing:'prohibited',exportPolicy:'prohibited',allowedApplications:['files','report-studio']},deskPermits:[reference.permit]};
  db.prepare("INSERT INTO intel_world_memory_sources VALUES(?,'doc',NULL,'clear','files','app_data',?,'internal',NULL,NULL,?)")
    .run(owner,'report-studio-sheet:'+binding.documentId,JSON.stringify(metadata));
  db.prepare("INSERT INTO intel_world_memory_source_lifecycle VALUES(?,'live',0,'doc','p')").run(owner);
  db.prepare("INSERT INTO intel_world_memory_objects VALUES(?,NULL,'clear','unreviewed','workbook',?,'owner',1)")
    .run('source-record:'+owner,JSON.stringify({librarySourceRevision:'doc'}));
  const open={action:'desk-open',reference,binding};
  await assert.rejects(send(open)); // A permit in the owner metadata does not prove its body.
  db.prepare("INSERT INTO intel_world_memory_payloads VALUES(?,'saved-file-doc',?,100)").run(owner,'a'.repeat(64));
  db.prepare("INSERT INTO intel_world_memory_object_sources VALUES('owner',?)").run(owner);
  const data={id:binding.documentId,graphProtected:true,body:{originalId:'book'},
    deskAnchors:[{permit:reference.permit,witness:deskDigest(reference)}]};
  const payload={feature:'files',id:'report-studio-sheet-'+binding.documentId,content:{data}};
  acknowledgeDeskBody(db,owner,'doc',payload);
  await assert.rejects(send(open)); // missing original
  db.prepare("INSERT INTO workspace_originals VALUES('book','book-hash','{}')").run();
  acknowledgeDeskBody(db,owner,'doc',payload);
  db.prepare("UPDATE workspace_originals SET metadata=json_object('trashedAt','today')").run();
  await assert.rejects(send(open));
  db.prepare("UPDATE workspace_originals SET metadata='{}'").run();
  assert.deepEqual((await send(open) as {view:unknown}).view,reviewed.view);
  await assert.rejects(send({...open,action:'desk-revoke',reference:{...reference,until:reference.until+1}}));
  assert.deepEqual((await send(open) as {view:unknown}).view,reviewed.view);
  beforeReturn=async()=>{db.prepare("UPDATE intel_world_memory_objects SET revision=revision+1 WHERE id='owner'").run();};
  await assert.rejects(send(open)); // Same marker, different owner revision while the source reader was active.
  beforeReturn=async()=>{root.revision++;};
  await assert.rejects(send(open));
  root.revision--;
  beforeReturn=async()=>{await send({...open,action:'desk-revoke'});};
  await assert.rejects(send(open));
  beforeReturn=undefined;
  await assert.rejects(send(open));
  assert.deepEqual(await send({...open,action:'desk-revoke'}),{revoked:true});
  saved[0].source.metadata.policyEnvelope.allowedApplications=['global-feed','files','neural-map'];
  await assert.rejects(send(preview));
  db.close();
}
void fixture().then(()=>console.log('Sports document owner and worker races passed'));
