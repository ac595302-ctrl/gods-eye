import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {geoLayerMemoryPackets} from '../src/features/world-map/runtime/geoLayerMemory';
import {geoSnapshotRow,mapLayerView} from '../src/shared/geoLayerSnapshotView';
import {joinWorldMemoryChunks,worldMemoryChunkText} from '../src/features/unified-memory/runtime/worldMemoryEngine';

// Owner, 25 Nov 2026: map-layer snapshot records showed raw JSON as their main content in Unified Files. The record
// read now returns the snapshot's records as readable rows, built only from each provider record's own fields.
// SYNTHETIC records in the providers' shapes; a disposable store.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-geo-snapshot-view-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')) as any;
try{
  // A live layer split into many overlapping spans still reads back as every record, in order.
  const events=Array.from({length:60},(_,index)=>({id:'EONET_'+(9000+index),title:`Wildfire ${index} · Synthetic Ridge, Testland`,description:null,url:'https://eonet.example/events/'+index,status:'open',
    categoryId:'wildfires',categoryTitle:'Wildfires',sourceIds:['IRWIN'],sources:[{id:'IRWIN',url:'https://irwin.example/'+index}],latestDate:'2026-11-24T06:00:00Z',
    latestMagnitude:{value:1200+index,unit:'acres'},lat:10.25+index/100,lng:-76.3,geometryType:'Point',geometry:[{date:'2026-11-24T06:00:00Z',type:'Point',coordinates:[-76.3,10.25+index/100]}],raw:{note:'x'.repeat(200)}}));
  const [packet]=geoLayerMemoryPackets({id:'wm_world_map_eonet_view_probe',title:'NASA EONET · Open natural events',datasetId:'world-map-nasa-eonet-open-events',records:events,tags:['eonet'],labels:['NASA EONET'],
    metadata:{provider:'NASA EONET',layer:'threats',coverage:'open events, provider request limit 100',capturedAt:'2026-11-25T10:46:01.792Z'}});
  assert.ok(worldMemoryChunkText(packet.text!).length>5,'the probe spans several overlapping chunks');
  const captured=store.retainSourceCapture(createWorldMemoryIngressEnvelope(packet as any));
  const objectId=store.db.prepare('SELECT object_id FROM intel_world_memory_object_sources WHERE source_id=?').get(captured.result.source.id).object_id;
  const detail=store.readMemoryRecord({id:objectId});
  const view=detail.geoSnapshot;
  assert.ok(view,'the record read carries a readable snapshot');
  assert.equal(view.source,'live-layer');
  assert.equal(view.provider,'NASA EONET');
  assert.equal(view.total,60);
  assert.equal(view.rows.length,60,'every record, none sampled');
  assert.deepEqual(view.rows[3],{id:'EONET_9003',title:'Wildfire 3 · Synthetic Ridge, Testland',kind:'Wildfires',time:'2026-11-24T06:00:00Z',lat:10.28,lng:-76.3,url:'https://eonet.example/events/3',detail:'open · 1203 acres'});

  // The join inverts the chunker exactly, even over long repeated text; spans it did not make do not join.
  assert.equal(joinWorldMemoryChunks(worldMemoryChunkText(packet.text!)),packet.text);
  const prose=Array.from({length:40},(_,index)=>`Paragraph ${index}. `+'Same words again. '.repeat(30)).join('\n\n');
  assert.equal(joinWorldMemoryChunks(worldMemoryChunkText(prose)),prose.trim(),'the chunker trims the ends of the whole text');
  assert.equal(joinWorldMemoryChunks(['{"a":1}','{"b":2}']),null,'spans with no overlap do not join');

  // Other providers: only their own fields.
  assert.deepEqual(geoSnapshotRow('usgs',{id:'us7000a',properties:{mag:4.1,place:'12 km N of Ridgecrest, CA',time:Date.UTC(2026,10,24,3,15),url:'https://usgs.example/us7000a'},geometry:{coordinates:[-117.6,35.7,8.2]}},0),
    {id:'us7000a',title:'12 km N of Ridgecrest, CA',kind:'Magnitude 4.1',time:'2026-11-24T03:15:00.000Z',lng:-117.6,lat:35.7,url:'https://usgs.example/us7000a',detail:'8.2 km deep'});
  assert.deepEqual(geoSnapshotRow('firms',{latitude:-12.5,longitude:131.2,frp:12.4,confidence:'n',satellite:'N',acqDate:'2026-10-27',acqTime:'0412',instrument:'VIIRS'},0),
    {id:'1',title:'Fire detection',kind:'VIIRS · N',time:'2026-10-27 04:12 UTC',lat:-12.5,lng:131.2,detail:'12.4 MW radiative power · confidence n'});
  assert.equal(geoSnapshotRow('feodo',{id:'feodo:203.0.113.9:443',source:'feodo',value:'203.0.113.9:443',labels:['QakBot'],firstSeen:'2026-11-20',country:'NL',status:'online'},0).place,'NL','a C2 server has its country, never a guessed point');

  // A Neural Map layer: its placed records keep their canonical IDs (the view opens them).
  const layer=mapLayerView({content:{title:'Map layer: Research map',data:{schema:'gods-eye.memory-map-layer.v1',id:'layer-neural-x',name:'Research map',createdAt:'2026-11-25T12:00:00Z',from:{feature:'neural-map',scope:'Current view'},color:'#5aa9e6',
    placements:[{id:'wmobj_a',label:'Port of Example',type:'Place',lat:1,lng:2,basis:'recorded coordinate'},{id:'wmobj_b',label:'Example Ministry',type:'Organization',lat:3,lng:4,basis:'article place: Example City',approximate:true}],relations:[],records:9,unplaced:7}}});
  assert.equal(layer?.rows[1].id,'wmobj_b');
  assert.equal(layer?.rows[1].detail,'approximate place');
  assert.equal(layer?.unplaced,7);
  assert.equal(mapLayerView({content:{data:{schema:'other'}}}),null,'an unknown payload is not guessed at');
  console.log('Map-layer snapshot records read as readable rows from each provider record; the exact data stays in the record.');
}finally{
  store.close?.();
  fs.rmSync(root,{recursive:true,force:true});
}
