import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import Database from 'better-sqlite3';
import {deskReferenceSchema} from '../src/shared/graphReference';
import {checkSavedDeskBody,createDeskWitnessReader,currentDeskOwner} from '../src/platform/memory/server/deskOwnerWitness';
import {deskDigest} from '../src/platform/memory/server/sources/deskFilingFacts';
import {prepareDeskPermits,saveDeskPermit,acknowledgeDeskBody,documentSource} from '../src/platform/memory/server/deskPermit';
import type {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';

const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const report=deskReferenceSchema.parse({version:2,kind:'report',documentId:randomUUID(),elementId:randomUUID(),
  permit:randomUUID(),until:Date.now()+60000,sealed:'x'.repeat(64)});
const sheet=deskReferenceSchema.parse({...report,kind:'sheet',permit:randomUUID(),elementId:randomUUID()});
const marker='\x60\x60\x60godseye-graph-ref-v1\n'+report.elementId+'\n\x60\x60\x60';
const doc={schema:'gods-eye.report-studio.v1',version:1,id:report.documentId,title:'Fixture',question:'',
  answer:marker,citations:[],createdAt:1,updatedAt:2,graphReferences:[report]};
const packet={feature:'files',type:'file',id:'report-studio-'+doc.id,scope:'report-studio-report:'+doc.id,
  content:{type:'report-studio-report',data:doc}};
assert.ok(checkSavedDeskBody(report,packet).has(deskDigest(report)));
for(const change of [{id:randomUUID()},{answer:''},{answer:marker+'\n\n'+marker},
    {graphReferences:[{...report,sealed:'y'.repeat(64)}]},{graphReferences:[{...report,permit:randomUUID()}]}]){
  assert.throws(()=>checkSavedDeskBody(report,{...packet,content:{...packet.content,data:{...doc,...change}}}));
}

const tab={id:sheet.elementId,name:'Fixture',cells:{},graphReference:sheet};
const workbook=(sheets:object[],id=sheet.documentId)=>{
  const bytes=Buffer.from(JSON.stringify({schema:'gods-eye.sheet.v1',doc:{id,sheets}}));
  const body={encoding:'gzip+json',bytes:bytes.length,sha256:sha(bytes),originalId:'fixture'};
  const data={id:sheet.documentId,schema:'gods-eye.sheet.v1',deskPermits:[sheet.permit],graphProtected:true,
    originalId:body.originalId,body};
  const header={feature:'files',type:'file',id:'report-studio-sheet-'+sheet.documentId,scope:'report-studio-sheet:'+sheet.documentId,
    content:{type:'report-studio-sheet',data}};
  return {header,bytes:gzipSync(bytes)};
};
const good=workbook([tab]);
assert.ok(checkSavedDeskBody(sheet,good.header,good.bytes).has(deskDigest(sheet)));
for(const bad of [workbook([]),workbook([tab,tab]),workbook([{...tab,id:randomUUID()}]),workbook([tab],randomUUID()),
    workbook([{...tab,cells:{A1:{v:1}}}]),workbook([{...tab,graphReference:{...sheet,until:sheet.until-1}}])]){
  assert.throws(()=>checkSavedDeskBody(sheet,bad.header,bad.bytes));
  assert.throws(()=>checkSavedDeskBody(sheet,good.header,bad.bytes));
}
assert.throws(()=>checkSavedDeskBody(sheet,good.header,Buffer.from('broken')));
assert.throws(()=>checkSavedDeskBody(sheet,{...good.header,scope:packet.scope},good.bytes));
assert.throws(()=>checkSavedDeskBody(sheet,good.header,gzipSync(Buffer.alloc(16384))));

// A newly committed source header cannot authorize different original bytes.
// Only an injected in-memory byte opener. No vault, network or workspace reads.
const db=new Database(':memory:');
try{
  db.exec('CREATE TABLE intel_world_memory_sources(id PRIMARY KEY,content_hash,deleted_at,quarantine_status,source_app,source_kind,scope_key,sensitivity,project_id,dataset_id,metadata_json);'+
    'CREATE TABLE intel_world_memory_source_lifecycle(source_id PRIMARY KEY,state,generation,content_revision,policy_revision);'+
    'CREATE TABLE intel_world_memory_objects(canonical_key PRIMARY KEY,deleted_at,quarantine_status,review_status,subtype,metadata_json,id,revision);'+
    'CREATE TABLE intel_world_memory_object_sources(object_id,source_id);CREATE TABLE intel_world_memory_payloads(source_id,namespace,sha256,byte_size);'+
    'CREATE TABLE workspace_originals(id PRIMARY KEY,sha256,bytes,metadata,sealed);CREATE TABLE workspace_original_bytes(id,ciphertext,iv,tag);');
  prepareDeskPermits(db);saveDeskPermit(db,sheet,Date.now());
  const owner=documentSource(sheet);
  const metadata={worldMemoryDelivery:{generation:0,policyRevision:'p'},policyEnvelope:{approvedBy:'server_policy_v1',
    retention:'indefinite',modelProcessing:'prohibited',exportPolicy:'prohibited',allowedApplications:['files','report-studio']},
    deskPermits:[sheet.permit]};
  db.prepare("INSERT INTO intel_world_memory_sources VALUES(?,'v',NULL,'clear','files','app_data',?,'internal',NULL,NULL,?)")
    .run(owner,good.header.scope,JSON.stringify(metadata));
  db.prepare("INSERT INTO intel_world_memory_source_lifecycle VALUES(?,'live',0,'v','p')").run(owner);
  db.prepare("INSERT INTO intel_world_memory_objects VALUES(?,NULL,'clear','unreviewed','workbook',?,'o',1)")
    .run('source-record:'+owner,JSON.stringify({librarySourceRevision:'v'}));
  db.prepare("INSERT INTO intel_world_memory_object_sources VALUES('o',?)").run(owner);
  db.prepare("INSERT INTO intel_world_memory_payloads VALUES(?,'saved-file-v',?,?)")
    .run(owner,deskDigest(good.header),Buffer.byteLength(JSON.stringify(good.header)));
  const original={id:'fixture',sha256:sha(good.bytes),bytes:good.bytes.length};
  db.prepare("INSERT INTO workspace_originals VALUES(?,?,?,?,'binary/v1')").run(original.id,original.sha256,original.bytes,JSON.stringify(original));
  db.prepare("INSERT INTO workspace_original_bytes VALUES(?,?,?,?)").run(original.id,good.bytes,Buffer.alloc(12),Buffer.alloc(16));
  const data={...good.header.content.data,deskAnchors:[{permit:sheet.permit,witness:deskDigest(sheet)}]};
  acknowledgeDeskBody(db,owner,'v',{...good.header,content:{...good.header.content,data}});
  const store={readStructuredMemoryPayload:()=>good.header,withWorldMemoryReadSnapshot:(run:()=>unknown)=>run()} as unknown as IntelRuntimeStore;
  const stamp=currentDeskOwner(db,sheet).stamp;
  const read=createDeskWitnessReader(db,store,(row,context)=>{
    assert.equal(context,'fixture:original');return row.ciphertext;
  });
  assert.equal(read({ref:sheet,stamp}),stamp);
  assert.throws(()=>read({ref:sheet,stamp:'a'.repeat(64)}));
  assert.throws(()=>createDeskWitnessReader(db,store,()=>Buffer.alloc(original.bytes))({ref:sheet,stamp}));
  // Multipart reports must match both the compact saved pointer and complete
  // reconstructed payload. Superseded body contents cannot authorize a marker.
  saveDeskPermit(db,report,Date.now());
  const reportId=documentSource(report),digest=deskDigest(packet),namespace='large-'+digest.slice(0,32);
  const size=Buffer.byteLength(JSON.stringify(packet));
  const stub={...packet,content:{...packet.content,data:{largePayload:{namespace,sha256:digest,bytes:size}}}};
  db.prepare("INSERT INTO intel_world_memory_sources VALUES(?,'v',NULL,'clear','files','app_data',?,'internal',NULL,NULL,?)")
    .run(reportId,packet.scope,JSON.stringify({...metadata,deskPermits:[report.permit]}));
  db.prepare("INSERT INTO intel_world_memory_source_lifecycle VALUES(?,'live',0,'v','p')").run(reportId);
  db.prepare("INSERT INTO intel_world_memory_objects VALUES(?,NULL,'clear','unreviewed','report',?,'r',1)")
    .run('source-record:'+reportId,JSON.stringify({librarySourceRevision:'v'}));
  db.prepare("INSERT INTO intel_world_memory_object_sources VALUES('r',?)").run(reportId);
  db.prepare("INSERT INTO intel_world_memory_payloads VALUES(?,'saved-file-v',?,?)")
    .run(reportId,deskDigest(stub),Buffer.byteLength(JSON.stringify(stub)));
  acknowledgeDeskBody(db,reportId,'v',packet);
  const reportStamp=currentDeskOwner(db,report).stamp;
  const checkReport=(complete:unknown)=>{
    const simulated={withWorldMemoryReadSnapshot:(run:()=>unknown)=>run(),
      readStructuredMemoryPayload:(_:string,key:string)=>key===namespace?
        {schema:'gods-eye.memory-payload-parts/v1',bytes:size,sha256:digest,parts:1}:stub,
      readLargeMemoryPayload:()=>complete} as unknown as IntelRuntimeStore;
    return createDeskWitnessReader(db,simulated,()=>{throw Error('Should not read a sheet');})({ref:report,stamp:reportStamp});
  };
  assert.throws(()=>checkReport(packet));
  db.prepare("INSERT INTO intel_world_memory_payloads VALUES(?,?,?,100)").run(reportId,namespace+'-p0','part');
  assert.equal(checkReport(packet),reportStamp);
  assert.throws(()=>checkReport({...packet,content:{...packet.content,data:{...doc,answer:'Different receipt'}}}));
  db.prepare("UPDATE workspace_originals SET metadata=json_object('trashedAt','now')").run();
  assert.throws(()=>read({ref:sheet,stamp}));
}finally{db.close();}
