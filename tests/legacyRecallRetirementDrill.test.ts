import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {unifiedMemorySearch} from '../src/platform/memory/server/search/unifiedMemorySearch';

// F-002 retirement drill. Before F-083, source-only captures were reachable
// only through the 384-d recall that is now retired. A backup of such a
// profile, restored into an isolated directory and upgraded, must make every
// projectable capture reachable through canonical search with its original
// intact, report what remains source-only with an explicit disposition, and
// leave the backup itself byte-identical.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-recall-retirement-'));
const original=path.join(root,'original'),restored=path.join(root,'restored');
const open=async(dir:string)=>{
  process.env.GODS_EYE_DATA_DIR=dir;process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(dir,'memory');
  const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
  return new IntelRuntimeStore(path.join(dir,'workspace.sqlite')) as any;
};
const digest=(dir:string)=>{
  const hash=crypto.createHash('sha256');
  const walk=(at:string)=>{for(const name of fs.readdirSync(at).sort()){const file=path.join(at,name);if(fs.statSync(file).isDirectory())walk(file);else hash.update(name).update(fs.readFileSync(file));}};
  walk(dir);return hash.digest('hex');
};
const legacyCapture=(store:any,packet:Record<string,unknown>)=>store.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope(packet as any),{clientSubmission:true}).result.source.id as string;
try{
  fs.mkdirSync(original);
  const before=await open(original);
  const ids={
    geo:legacyCapture(before,{id:'wm_world_map_usgs_drill',title:'USGS earthquakes · Ridgecrest swarm',sourceApp:'world-map',sourceKind:'geo_location',scopeKey:'world-map-live-layers',sensitivity:'public',text:'USGS earthquakes · Ridgecrest swarm\nRecords in this snapshot: 2\nRecords: [{"id":"us7000a","mag":4.1,"place":"12 km N of Ridgecrest, CA"},{"id":"us7000b","mag":2.2}]',tags:[],labels:[],entities:[]}),
    alert:legacyCapture(before,{id:'wm_notification_drill',title:'Alert · Harbor berth closed',sourceApp:'notifications',sourceKind:'session_event',sensitivity:'internal',text:'{"title":"Harbor berth closed","message":"Berth 4 closed for dredging"}',tags:[],labels:[],entities:[]}),
    email:legacyCapture(before,{id:'wm_flash_wire_email_drill',title:'Wire · inbox item',sourceApp:'flash-wire',sourceKind:'flash_wire',sensitivity:'sensitive',text:'Private inbox wire item about the berth.',tags:[],labels:[],entities:[]}),
    article:legacyCapture(before,{id:'wm_feed_drill',title:'Port reopens',sourceApp:'global-feed',sourceKind:'feed_item',sensitivity:'public',text:'Port reopens after dredging.',tags:[],labels:[],entities:[]}),
  };
  const coverageBefore=before.sourceOnlyCoverage();
  assert.equal(coverageBefore.total,4,'the pre-fix profile has four source-only captures');
  before.close();
  const backupDigest=digest(original);

  // Restore: a closed copy of the database and its key directory.
  fs.cpSync(original,restored,{recursive:true});
  const store=await open(restored);
  let pass:any,pages=0;
  do{pass=store.reconcileLibrarySources();pages++;}while(pass.hasMore&&pages<20);
  assert.deepEqual(pass.failedCaptures,[]);
  const remaining=Object.fromEntries(pass.sourceOnly.groups.map((group:any)=>[group.kind+'/'+group.sensitivity,group.disposition]));
  assert.deepEqual(remaining,{'flash_wire/sensitive':'awaiting-grant-lineage','feed_item/public':'other-owner'},'what stays source-only is named, never silently dropped');
  assert.equal(pass.sourceOnly.total,2);

  // Canonical search (the replacement for recall) reaches the upgraded captures.
  const search=(query:string)=>unifiedMemorySearch({catalog:async query=>store.listWorldMemoryObjects(query),resolveRedirects:ids=>new Map(ids.map(id=>[id,id]))},{query,mode:'keyword',policyProfile:'investigative'});
  const quake=(await search('Ridgecrest')).hits.find(hit=>hit.object.metadata.originSourceId===ids.geo);
  assert.ok(quake,'the restored geo capture is found by canonical search');
  assert.match(JSON.stringify(store.readMemoryRecord({id:quake.object.id,sourceId:ids.geo})),/12 km N of Ridgecrest/,'its complete original decrypts with the restored key');
  assert.ok((await search('Harbor berth')).hits.some(hit=>hit.object.metadata.originSourceId===ids.alert));
  assert.equal((await search('inbox item')).hits.some(hit=>hit.object.metadata.originSourceId===ids.email),false,'sensitive captures are not widened by the upgrade');
  store.close();
  assert.equal(digest(original),backupDigest,'the backup is unchanged by restore and upgrade');
  console.log('Recall retirement drill: restored pre-fix profile upgrades to canonical reach; remaining source-only captures named; backup unchanged.');
}finally{fs.rmSync(root,{recursive:true,force:true});delete process.env.GODS_EYE_DATA_DIR;delete process.env.GODS_EYE_WORLD_MEMORY_DIR;}
