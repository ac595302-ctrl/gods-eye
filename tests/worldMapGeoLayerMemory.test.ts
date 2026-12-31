import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {GEO_LAYER_PART_BYTES,GEO_RETAINED_KEY,acknowledgeGeoRecords,changedGeoRecords,geoLayerMemoryPackets,resetGeoLayerRetention,stageGeoLayerChanges} from '../src/features/world-map/runtime/geoLayerMemory';
import {stableHash} from '../src/utils/stableHash';

// F-008 (geo layers): World Map retained a "sample" of each layer with 8 fields
// per fire, never retained EONET events or earthquakes, and passed synthetic row
// titles as entities. Records are now retained complete, in size-bounded parts,
// once per new or changed record (also across a reload).
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-geo-layer-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const fire=(index:number)=>({id:'fire-'+index,latitude:-12.5+index/1000,longitude:131.2,lat:-12.5+index/1000,lng:131.2,brightness:330.1+index,frp:12.4,confidence:'n',satellite:'N',daynight:'D',acqDate:'2026-10-27',acqTime:'0412',instrument:'VIIRS',scan:0.39,track:0.36,version:'2.0NRT',note:'x'.repeat(120)});
const storage=new Map<string,string>(),local={getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>void storage.set(key,value)};
try{
  // Complete fields and every record across bounded parts.
  const fires=Array.from({length:1600},(_,index)=>fire(index));
  const packets=geoLayerMemoryPackets({id:'wm_world_map_firms_test',title:'NASA FIRMS · Active fire detection layer',datasetId:'world-map-nasa-firms-active-fire',records:fires,tags:['firms'],labels:['NASA FIRMS'],metadata:{layer:'firms'}});
  assert.ok(packets.length>1,'a large snapshot is split, not sampled');
  const recovered=packets.flatMap(packet=>JSON.parse(packet.text.slice(packet.text.indexOf('Records: ')+9)));
  assert.deepEqual(recovered,fires,'every record with every provider field (brightness, frp, satellite, scan…) is retained');
  for(const packet of packets){
    assert.ok(new TextEncoder().encode(packet.text).byteLength<GEO_LAYER_PART_BYTES+2048,'each part stays within the inline bound');
    assert.deepEqual(packet.entities,[],'synthetic row titles are not entities');
  }
  assert.equal(packets[0].id,'wm_world_map_firms_test_part1of'+packets.length);
  assert.deepEqual((packets.at(-1)!.metadata as any).recordRange[1],1599);

  // Each part is accepted by canonical ingest with its text intact.
  for(const packet of packets.slice(0,2)){
    const result=store.ingestWorldMemoryPacket(packet as any) as any;
    assert.ok(result.source?.id,'canonical ingest accepts the part');
  }

  // Only new or changed records are sent; identity survives a reload.
  resetGeoLayerRetention();
  const idOf=(record:Record<string,unknown>)=>String(record.id||'');
  const quakes=[{id:'us7000a',properties:{mag:4.1,place:'12 km N of Ridgecrest, CA',time:1793000000000,updated:1}},{id:'us7000b',properties:{mag:2.2,place:'Offshore',time:1793000100000,updated:1}}];
  assert.equal(changedGeoRecords('usgs',quakes,idOf,stableHash,local).length,2,'first sight: everything');
  assert.equal(changedGeoRecords('usgs',quakes,idOf,stableHash,local).length,2,'inspection alone must not mark records retained');
  acknowledgeGeoRecords('usgs',quakes,idOf,stableHash,local);
  assert.equal(changedGeoRecords('usgs',quakes,idOf,stableHash,local).length,0,'an unchanged refresh sends nothing');
  const revised=[{...quakes[0],properties:{...quakes[0].properties,mag:4.3,updated:2}},quakes[1]];
  assert.deepEqual(changedGeoRecords('usgs',revised,idOf,stableHash,local),[revised[0]],'a revised event is sent again');
  acknowledgeGeoRecords('usgs',revised,idOf,stableHash,local);
  assert.ok(storage.get(GEO_RETAINED_KEY),'the retained-set is persisted');
  resetGeoLayerRetention();
  assert.equal(changedGeoRecords('usgs',revised,idOf,stableHash,local).length,0,'after a reload, already-retained records are not re-sent as a new source');
  const anonymous=[{latitude:1,longitude:2,frp:3},{latitude:1,longitude:2,frp:4}];
  assert.equal(changedGeoRecords('firms-anon',anonymous,()=> '',stableHash,local).length,2,'records without an ID are kept by content, never skipped');

  // Durable acknowledgement, not selection/import/volatile session acceptance,
  // owns dedupe. Rejected or thrown staging remains eligible across restart.
  const snapshot={title:'Fires',datasetId:'firms',records:fires,tags:['firms'],labels:['NASA FIRMS'],metadata:{layer:'firms'}};
  resetGeoLayerRetention();storage.clear();
  await assert.rejects(stageGeoLayerChanges('firms',snapshot,idOf,stableHash,async()=>{throw Error('journal unavailable');},local),/journal unavailable/);
  resetGeoLayerRetention();
  assert.equal(changedGeoRecords('firms',fires,idOf,stableHash,local).length,1600,'a failed import/storage request must never suppress records after restart');
  const volatile=await stageGeoLayerChanges('firms',snapshot,idOf,stableHash,async()=>({status:'session-pending'}),local);
  assert.equal(volatile.staged,0,'volatile acceptance is not durable');
  let part=0;const rejectedRecords:Record<string,unknown>[]=[];
  const partial=await stageGeoLayerChanges('firms',snapshot,idOf,stableHash,async(packet)=>{
    const records=JSON.parse(packet.text.slice(packet.text.indexOf('Records: ')+9));
    if(part++===1){rejectedRecords.push(...records);return {status:'not-retained'};}
    return {status:'stored-pending'};
  },local);
  assert.ok(rejectedRecords.length>0);
  assert.equal(partial.staged+partial.rejected,1600);
  resetGeoLayerRetention();
  assert.deepEqual(changedGeoRecords('firms',fires,idOf,stableHash,local),rejectedRecords,'only durably staged parts survive as retained after restart');
  const retry=await stageGeoLayerChanges('firms',snapshot,idOf,stableHash,async()=>({status:'stored-pending'}),local);
  assert.equal(retry.staged,rejectedRecords.length,'refresh retries exactly the unretained records');
  assert.equal(changedGeoRecords('firms',fires,idOf,stableHash,local).length,0);

  // Full digests distinguish records/changes with the same short prefix.
  resetGeoLayerRetention();storage.clear();
  const samePrefix=(value:unknown)=>'12345678'+stableHash(value);
  acknowledgeGeoRecords('collision',[quakes[0]],idOf,samePrefix,local);
  assert.deepEqual(changedGeoRecords('collision',revised,idOf,samePrefix,local),revised);

  resetGeoLayerRetention();storage.clear();
  const changing=fire(0),before={...changing};
  await stageGeoLayerChanges('mutable',{...snapshot,records:[changing]},idOf,stableHash,async()=>{
    changing.frp=99;return {status:'stored-pending'};
  },local);
  assert.deepEqual(changedGeoRecords('mutable',[changing],idOf,stableHash,local),[changing],'a change made during staging has not been retained yet');
  assert.equal(changedGeoRecords('mutable',[before],idOf,stableHash,local).length,0,'acknowledgement describes the serialized revision only');
  console.log('World Map geo layers: complete records in bounded parts, accepted by canonical ingest, sent once per new/changed record, retained-set survives reload.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
