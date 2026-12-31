import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {originalDownloadCheck} from '../src/platform/workspace/server/originalDownload';
import {buildingRequest,buildingAccess} from '../src/platform/workspace/server/buildingAccess';
import {resolveWorldMemoryPolicyEnvelope,worldMemoryPolicyRevision} from '../src/features/unified-memory/runtime/worldMemoryEngine';

const db=new Database(':memory:');
db.exec(`CREATE TABLE intel_world_memory_objects(id,metadata_json,canonical_key,revision,subtype,review_status,deleted_at,quarantine_status,sensitivity,project_id,dataset_id);
  CREATE TABLE intel_world_memory_sources(id,metadata_json,source_app,source_kind,scope_key,sensitivity,quarantine_status,deleted_at,content_hash,project_id,dataset_id);
  CREATE TABLE intel_world_memory_source_lifecycle(source_id,generation,state,content_revision,policy_revision);
  CREATE TABLE workspace_originals(id,sha256,bytes,metadata,sealed);`);
const id='81a199b4-5af6-4c87-91c2-d762480d8f30', sourceId='wm_original:'+id, version='a'.repeat(16);
const file={id,sha256:'b'.repeat(64),bytes:128,name:'city.geojson',createdAt:'2026-01-01T00:00:00Z'};
const scopeKey='retained-original:'+id, object={originSourceId:sourceId,librarySourceRevision:version,originalId:id};
const now=Date.parse('2026-01-02T00:00:00Z');
db.prepare("INSERT INTO intel_world_memory_objects VALUES ('ref',?,?,7,'saved_file','verified',NULL,'clear','internal',NULL,NULL)")
  .run(JSON.stringify(object),'source-record:'+sourceId);
db.prepare("INSERT INTO workspace_originals VALUES (?,?,?,?,'binary/v1')").run(id,file.sha256,file.bytes,JSON.stringify(file));
function setup(apps?:string[]){
  const input={sourceApp:'files',scopeKey,createdAt:file.createdAt,sensitivity:'internal' as const,
    policy:{retention:'30_days' as const,modelProcessing:'prohibited' as const,exportPolicy:'prohibited' as const,allowedApplications:apps}};
  const policyRevision=worldMemoryPolicyRevision(input);
  const source={originalId:id,sha256:file.sha256,bytes:file.bytes,policyEnvelope:resolveWorldMemoryPolicyEnvelope(input),
    worldMemoryDelivery:{producerId:'research-source-retain',generation:2,policyRevision,contentRevision:version}};
  db.exec('DELETE FROM intel_world_memory_sources; DELETE FROM intel_world_memory_source_lifecycle');
  db.prepare("INSERT INTO intel_world_memory_sources VALUES (?,?,'files','app_data',?,'internal','clear',NULL,?,NULL,NULL)")
    .run(sourceId,JSON.stringify(source),scopeKey,version);
  db.prepare("INSERT INTO intel_world_memory_source_lifecycle VALUES (?,2,'live',?,?)").run(sourceId,version,policyRevision);
  return buildingRequest.parse({host:'world-map',confirmed:true,action:'content',pin:{
    objectId:'ref',revision:7,sourceId,version,generation:2,policyRevision,originalId:id,
    sha256:file.sha256,bytes:file.bytes,name:file.name,createdAt:file.createdAt}});
}
const store={parentRecordPolicies:()=>[{objectId:'ref',revision:7,live:true as const,sensitivity:'internal' as const,
  sources:[{sourceId,version,generation:2,policyRevision:null,sensitivity:'internal',policy:{}}]}]};
const check=(request:ReturnType<typeof setup>)=>buildingAccess(db,store,request,now);
const own=setup();
assert.equal(check(own),null);
assert.equal(check({...own,host:'files'}),180000);
assert.equal(check(setup(['world-map'])),null);
const request=setup(['files','world-map']);
assert.equal(check(request),180000);
assert.equal(buildingAccess(db,store,request,now+32*86400000),null);
assert.equal(buildingRequest.safeParse({...request,confirmed:false}).success,false);
for(const delta of [{generation:1},{version:'c'.repeat(16)},{revision:6},{sha256:'d'.repeat(64)},{bytes:120},{policyRevision:'expired'}]){
  assert.equal(check({...request,pin:{...request.pin,...delta}}),null);
}
for(const mutation of [
  "UPDATE intel_world_memory_objects SET project_id='other'",
  "UPDATE intel_world_memory_sources SET dataset_id='other'",
  "UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.approvedAt','2038-01-01T00:00:00Z')",
  "UPDATE workspace_originals SET metadata=json_set(metadata,'$.buildingView','files')",
  "UPDATE workspace_originals SET metadata=json_set(metadata,'$.trashedAt','now')",
  "UPDATE intel_world_memory_source_lifecycle SET state='withdrawn'",
  "UPDATE intel_world_memory_objects SET review_status='rejected'",
  "UPDATE intel_world_memory_objects SET review_status='merged'",
  "UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.worldMemoryDelivery.producerId','other')",
  "UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.allowedApplications[1]','other')",
  "UPDATE intel_world_memory_sources SET deleted_at='now'",
  "UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.parentRecords',json('[]'))",
]){
  db.exec('BEGIN;'+mutation);
  assert.equal(check(request),null);
  db.exec('ROLLBACK');
}
// Check the interval between retention and the Files registration pass.
db.exec('DELETE FROM intel_world_memory_sources; DELETE FROM intel_world_memory_source_lifecycle; CREATE TABLE intel_world_memory_tombstones(former_source_id);');
const original={...file,mimeType:'application/geo+json'};
assert.doesNotThrow(originalDownloadCheck(db,original));
for(const buildingView of ['files','world-map'] as const){
  const held={...original,buildingView};
  db.prepare('UPDATE workspace_originals SET metadata=?').run(JSON.stringify(held));
  assert.throws(()=>originalDownloadCheck(db,held)(),/unavailable/);
}
db.close();
console.log('World Map local original access passed');
