import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {createCanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';
import {sourceCaptureSummary} from '../src/shared/memoryRecordContracts';

// F-083: client captures that are not app_data records (World Map layers and
// sweeps, notifications, mission runs, Neural Map import receipts, Flash Wire
// events) were retained as sources with no canonical record. The catalog,
// Library, Neural Map and the embedding index could not reach them; only the
// legacy 384-d recall could. Each projected kind now gets one source-backed
// record; kinds with another canonical owner, and sensitive/restricted
// captures, are left alone.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-source-capture-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')) as any;
const capture=(packet:Record<string,unknown>)=>store.retainSourceCapture(createWorldMemoryIngressEnvelope(packet as any));
const recordsFor=(sourceId:string)=>store.db.prepare('SELECT o.id,o.kind,o.subtype,o.display_label,o.description,o.deleted_at FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id WHERE os.source_id=?').all(sourceId) as any[];
const find=(query:string)=>store.listWorldMemoryObjects({query,wordSearch:true,limit:20,policyProfile:'operator-catalog'}).objects.map((object:any)=>object.displayLabel);
const records=JSON.stringify(Array.from({length:3},(_,index)=>({latitude:-12.5+index,longitude:131.2,frp:12.4+index,satellite:'N'})));
const geo=(frp=12.4)=>({id:'wm_world_map_firms_probe',title:'NASA FIRMS · Active fire detection layer',sourceApp:'world-map',sourceKind:'geo_location',scopeKey:'world-map-live-layers',sensitivity:'public',
  text:['NASA FIRMS · Active fire detection layer','Records in this snapshot: 3','Layer metadata: {"layer":"firms"}','Records: '+records.replace('12.4',String(frp))].join('\n'),tags:['firms'],labels:['NASA FIRMS'],entities:[]});
try{
  // A layer snapshot becomes one readable source-backed record, reachable by the catalog.
  const first=capture(geo());
  const sourceId=first.result.source.id;
  const projected=recordsFor(sourceId);
  assert.equal(projected.length,1,'exactly one canonical record, no inferred people/events');
  assert.equal(projected[0].kind,'evidence');
  assert.equal(projected[0].subtype,'geo_layer_snapshot');
  assert.equal(projected[0].description,'NASA FIRMS · Active fire detection layer\nRecords in this snapshot: 3','the description is the prose header, not the JSON payload');
  assert.ok(find('FIRMS').includes('NASA FIRMS · Active fire detection layer'),'the catalog finds the capture');
  const text=store.db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index').all(sourceId).map((row:any)=>store.decryptWorldMemoryText(row)).join('');
  assert.ok(text.includes('"frp":14.4'),'the complete payload stays in the retained source');

  // Replays and revisions keep the same canonical ID.
  capture(geo());
  capture(geo(19.9));
  const revised=recordsFor(sourceId);
  assert.equal(revised.length,1,'a replay or revision does not add a second record');
  assert.equal(revised[0].id,projected[0].id);

  // The embedding index now has a canonical binding for the source, so it can be indexed.
  const port=createCanonicalMemoryPort({db:store.db,readRecord:()=>null,readOriginal:()=>{throw Error('none');}});
  assert.deepEqual(port.eligibleSources(50).find(source=>source.sourceId===sourceId)?.objectIds,[projected[0].id]);

  // Kinds owned elsewhere, and non-public/internal captures, are not projected.
  const article=capture({id:'wm_feed_probe',title:'Port reopens',sourceApp:'global-feed',sourceKind:'feed_item',sensitivity:'public',text:'Port reopens after dredging.',tags:[],labels:[],entities:[]});
  const market=capture({id:'wm_market_probe',title:'Quote ACME',sourceApp:'stock-desk',sourceKind:'market_context',sensitivity:'internal',text:'ACME 12.30 USD',tags:[],labels:[],entities:[]});
  const email=capture({id:'wm_wire_email_probe',title:'Wire · inbox item',sourceApp:'flash-wire',sourceKind:'flash_wire',sensitivity:'sensitive',text:'Private inbox wire item.',tags:[],labels:[],entities:[]});
  const biometric=capture({id:'wm_biometric_probe',title:'Biometric Scan · subject',sourceApp:'biometric',sourceKind:'session_event',sensitivity:'restricted',text:'{"subject":"subject"}',tags:[],labels:[],entities:[]});
  for(const result of [article,market,email,biometric])assert.deepEqual(recordsFor(result.result.source.id),[],result.result.source.id+' keeps its existing owner/grant boundary');

  // Mission runs are automation output; a World Map sweep is an activity receipt with its declared summary.
  const mission=capture({id:'wm_mission_probe',title:'Mission completed · harbor watch',sourceApp:'mission-control',sourceKind:'session_event',sensitivity:'internal',text:'{"runId":"r1","status":"completed"}',tags:[],labels:[],entities:[]});
  assert.equal(recordsFor(mission.result.source.id)[0].subtype,'automation_artifact');
  const sweep=capture({id:'wm_regional_news_probe',title:'Regional News · Sahel',sourceApp:'world-map',sourceKind:'session_event',sensitivity:'internal',text:'{"articles":[{"id":"a1"}]}',metadata:{summary:'12 articles retrieved for Sahel from 4 selected sources.'},tags:[],labels:[],entities:[]});
  assert.equal(recordsFor(sweep.result.source.id)[0].description,'12 articles retrieved for Sahel from 4 selected sources.');

  const dossier=capture({id:'wm_dossier_probe',title:'Dossier · Harbor Master',sourceApp:'dossier',sourceKind:'intel_run',sensitivity:'internal',text:'{"profile":{"name":"Harbor Master"},"timeline":[]}',tags:[],labels:[],entities:[]});
  assert.equal(recordsFor(dossier.result.source.id)[0].subtype,'report','a bridge-sent dossier is a report record, not a person');

  // Backfill: captures retained before this fix (no projection) are linked by the Library reconcile pass.
  const legacy=store.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope({id:'wm_notification_probe',title:'Alert · Harbor closure',sourceApp:'notifications',sourceKind:'session_event',sensitivity:'internal',text:'{"title":"Harbor closure"}',tags:[],labels:[],entities:[]} as any),{clientSubmission:true});
  const legacyId=legacy.result.source.id;
  assert.deepEqual(recordsFor(legacyId),[],'pre-fix captures were source-only');
  const pass=store.reconcileLibrarySources();
  assert.deepEqual(pass.failedCaptures,[]);
  assert.equal(recordsFor(legacyId).length,1,'the backfill links the earlier capture');
  assert.equal(store.reconcileLibrarySources().objects.length,0,'a second pass finds nothing left to project');

  // A source with inferred canonical objects (V1 materialization) does not also get a generic record.
  const materialized=store.ingestWorldMemoryPacket({id:'wm_v1_probe',title:'Imported map',sourceApp:'osint-mapping-layer',sourceKind:'dataset_import',sensitivity:'internal',text:'Rotterdam port pins',tags:[],labels:[],entities:['Rotterdam']});
  const before=recordsFor(materialized.source.id).length;
  store.reconcileLibrarySources();
  assert.equal(recordsFor(materialized.source.id).length,before,'another owner already projected this source');

  // Withdrawal wins, and an operator-deleted record is not recreated.
  store.deleteWorldMemorySource(sourceId,{reason:'probe withdrawal'});
  assert.ok(!find('FIRMS').includes('NASA FIRMS · Active fire detection layer'),'a withdrawn capture leaves the catalog');
  store.deleteWorldMemoryObject(recordsFor(mission.result.source.id)[0].id,{reason:'operator removed'});
  store.reconcileLibrarySources();
  capture({id:'wm_mission_probe',title:'Mission completed · harbor watch',sourceApp:'mission-control',sourceKind:'session_event',sensitivity:'internal',text:'{"runId":"r1","status":"completed"}',tags:[],labels:[],entities:[]});
  assert.equal(recordsFor(mission.result.source.id).filter(row=>!row.deleted_at).length,0,'an operator deletion is respected on replay and backfill');

  assert.equal(sourceCaptureSummary('Title\nCount: 3\nPayload: [1,2]\nlater'),'Title\nCount: 3');
  console.log('Source-only captures: one canonical record per projected kind, idempotent, backfilled, indexable; owners, grants, withdrawal and deletions respected.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
