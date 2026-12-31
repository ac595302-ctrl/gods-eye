import assert from 'node:assert/strict';
import fs from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {cableLengthKm,CABLE_DETAILS_FILE,CABLE_KEY,LANDING_KEY,readCableSet,retainCableRevision} from '../src/features/world-map/server/datasets/cableDataset';
import {PLATE_KEY,readPlateSet,retainPlateRevision} from '../src/features/world-map/server/datasets/plateDataset';
import {worldDataset} from '../src/features/world-map/server/datasets/catalog';
import {canonicalObjectId} from '../src/platform/memory/server/identity/canonicalObjectId';
import {datasetLicenceTerms} from '../src/features/world-map/contracts/datasetLicences';

/** Submarine cables and tectonic plates into Unified Memory (owner, 28 Nov 2026). Made-up cables, stations and plates
 * in an isolated temporary store; the per-cable detail reads go to a stand-in fetcher, so nothing leaves the machine. */
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-cables-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const pause=()=>Promise.resolve();
const write=(dir:string,name:string,value:unknown)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
try{
 assert.equal(cableLengthKm('45,000 km'),45000);assert.equal(cableLengthKm('n.a.'),null);assert.equal(cableLengthKm(null),null);
 const terms=datasetLicenceTerms(worldDataset('submarine-cables')!.licence);
 assert.equal(terms.nonCommercial,true,'commercial use of the cable data needs the publisher licence');assert.equal(terms.shareAlike,true);
 assert.equal(datasetLicenceTerms(worldDataset('tectonic-plates')!.licence).id,'ODC-By-1.0');

 // Cables: two features of one cable merge; a station's country comes from the cable detail that lists it.
 const cables=path.join(root,'cables');fs.mkdirSync(cables);
 write(cables,'cable-geo.json',{features:[
  {properties:{id:'fixture-trunk',name:'Fixture Trunk',color:'#3fa9f5'},geometry:{type:'MultiLineString',coordinates:[[[0,0],[5,1],[10,0]]]}},
  {properties:{id:'fixture-trunk',name:'Fixture Trunk',color:'#3fa9f5'},geometry:{type:'LineString',coordinates:[[5,1],[5,6]]}},
  {properties:{id:'fixture-spur',name:'Fixture Spur',color:'not-a-colour'},geometry:{type:'LineString',coordinates:[[10,0],[12,3]]}},
  {properties:{id:'../escape',name:'Bad id'},geometry:{type:'LineString',coordinates:[[0,0],[1,1]]}}]});
 write(cables,'landing-point-geo.json',{features:[
  {properties:{id:'alpha-port',name:'Alpha Port, Testland'},geometry:{type:'Point',coordinates:[0,0]}},
  {properties:{id:'beta-bay',name:'Beta Bay, Testland'},geometry:{type:'Point',coordinates:[10,0]}},
  {properties:{id:'gamma-cove',name:'Gamma Cove, Otherland'},geometry:{type:'Point',coordinates:[12,3]}}]});
 write(cables,'all.json',[{id:'fixture-trunk',name:'Fixture Trunk'},{id:'fixture-spur',name:'Fixture Spur'}]);
 const requested:string[]=[];
 const details:Record<string,unknown>={
  'fixture-trunk':{id:'fixture-trunk',name:'Fixture Trunk',length:'1,200 km',owners:'Alpha Telecom, Beta Networks',rfs:'2019 March',rfs_year:2019,is_planned:false,url:'https://example.test/trunk',
   landing_points:[{id:'alpha-port',name:'Alpha Port, Testland',country:'Testland'},{id:'beta-bay',name:'Beta Bay, Testland',country:'Testland'}]},
  'fixture-spur':{id:'fixture-spur',name:'Fixture Spur',length:'n.a.',owners:null,rfs:'2027',rfs_year:2027,is_planned:true,url:null,
   landing_points:[{id:'beta-bay',name:'Beta Bay, Testland',country:'Testland'},{id:'gamma-cove',name:'Gamma Cove, Otherland',country:'Otherland'}]}};
 const fetchUrl=async(url:string)=>{const id=decodeURIComponent(url.split('/').pop()!.replace(/\.json$/,''));requested.push(id);return new Response(JSON.stringify(details[id]),{status:200});};

 // Before the details are read the set still draws, with honest gaps.
 const bare=readCableSet(cables,'r1');
 assert.deepEqual(bare.cables.map(cable=>cable.id),['fixture-spur','fixture-trunk']);
 const trunk0=bare.cables.find(cable=>cable.id==='fixture-trunk')!;
 assert.equal(trunk0.parts.length,2,'both route features of one cable are kept');assert.equal(trunk0.owners,null);assert.equal(trunk0.lengthKm,null);
 assert.equal(bare.cables.find(cable=>cable.id==='fixture-spur')!.color,'#9fb6c8','an unusable colour falls back');
 assert.equal(bare.details.read,0);

 const manifest={contract:'world-dataset-files-v1',datasetId:'submarine-cables',revision:'2026-11-17-fixture',fetchedAt:'2026-11-28T10:00:00.000Z',publishedAt:'2026-11-17T00:00:00.000Z',
  files:[{name:'cable-geo.json',url:'https://example.test/cable-geo.json',bytes:1,sha256:'a'.repeat(64),lastModified:null,etag:null}]} as any;
 const spec=worldDataset('submarine-cables')!;
 const kept=await retainCableRevision(store as any,{spec,manifest,directory:cables,fetchUrl:fetchUrl as any},new AbortController().signal,pause);
 assert.equal(kept.status,'kept');
 assert.deepEqual(requested.sort(),['fixture-spur','fixture-trunk'],'each cable detail is read once');
 assert.ok(fs.existsSync(path.join(cables,CABLE_DETAILS_FILE)),'details are kept beside the revision');

 const trunk=store.getWorldMemoryObject(canonicalObjectId(CABLE_KEY('fixture-trunk')))! as any;
 assert.equal(trunk.kind,'entity');assert.equal(trunk.subtype,'submarine_cable');assert.equal(trunk.displayLabel,'Fixture Trunk');
 assert.equal(trunk.metadata.lengthKm,1200);assert.equal(trunk.metadata.readyForServiceYear,2019);assert.equal(trunk.metadata.ownersAsListed,'Alpha Telecom, Beta Networks');
 assert.match(trunk.description,/Owners as listed by the publisher/);
 const spur=store.getWorldMemoryObject(canonicalObjectId(CABLE_KEY('fixture-spur')))! as any;
 assert.equal(spur.metadata.planned,true);assert.ok(spur.metadata.lengthKm==null,'"n.a." stays missing');assert.equal(spur.metadata.lengthText,'n.a.');assert.match(spur.description,/Owners not listed/);
 const gamma=store.getWorldMemoryObject(canonicalObjectId(LANDING_KEY('gamma-cove')))! as any;
 assert.equal(gamma.kind,'location');assert.equal(gamma.subtype,'cable_landing_point');assert.equal(gamma.metadata.country,'Otherland');
 assert.equal(gamma.metadata.latitude,3);assert.equal(gamma.metadata.longitude,12);
 // No organisation record is made from an owner's name.
 assert.equal(store.listWorldMemoryObjects({query:'Alpha Telecom',limit:5} as any).objects.filter((object:any)=>object.subtype==='organization').length,0);
 const lands=(store as any).listWorldMemoryRelations({objectIds:[trunk.id],limit:20}).relations.filter((relation:any)=>relation.relationType==='lands_at');
 assert.equal(lands.length,2,'the trunk lands at both of its stations');

 // A second pass replays the kept revision without reading anything again.
 requested.length=0;
 const again=await retainCableRevision(store as any,{spec,manifest,directory:cables,fetchUrl:fetchUrl as any},new AbortController().signal,pause);
 assert.equal(again.status,'kept');assert.equal((again as any).replayed,true);assert.equal(requested.length,0);
 const set=readCableSet(cables,'r1');
 assert.equal(set.landings.find(landing=>landing.id==='beta-bay')!.cableIds.length,2,'the shared station lists both cables');
 assert.equal(set.cables.find(cable=>cable.id==='fixture-trunk')!.objectId,trunk.id,'the map layer carries the Memory record id');

 // A refusal stops the read and leaves the revision for the next pass.
 const refusing=path.join(root,'refusing');fs.mkdirSync(refusing);
 for(const name of ['cable-geo.json','landing-point-geo.json','all.json'])fs.copyFileSync(path.join(cables,name),path.join(refusing,name));
 const stopped=await retainCableRevision(store as any,{spec,manifest:{...manifest,revision:'2026-11-18-refused'},directory:refusing,fetchUrl:(async()=>new Response('',{status:429})) as any},new AbortController().signal,pause);
 assert.equal(stopped.status,'stopped');assert.match(String((stopped as any).reason),/refused/);

 // Plates: one record per plate, a borders link per plate pair, subduction marked.
 const plates=path.join(root,'plates');fs.mkdirSync(plates);
 write(plates,'PB2002_plates.json',{features:[{properties:{Code:'AA',PlateName:'Alphaland'},geometry:null},{properties:{Code:'BB',PlateName:'Betaland'},geometry:null},{properties:{Code:'AA',PlateName:'Alphaland'},geometry:null}]});
 write(plates,'PB2002_boundaries.json',{features:[
  {properties:{Name:'AA-BB',PlateA:'AA',PlateB:'BB',Type:''},geometry:{type:'LineString',coordinates:[[0,0],[1,1]]}},
  {properties:{Name:'AA\\BB',PlateA:'AA',PlateB:'BB',Type:'subduction'},geometry:{type:'LineString',coordinates:[[1,1],[2,2]]}}]});
 const plateSet=readPlateSet(plates,'p1');
 assert.equal(plateSet.plates.length,2);assert.equal(plateSet.boundaries.filter(line=>line.subduction).length,1);
 const plateKept=await retainPlateRevision(store as any,{spec:worldDataset('tectonic-plates')!,manifest:{...manifest,datasetId:'tectonic-plates',revision:'pb2002-fixture'},directory:plates},pause);
 assert.equal(plateKept.status,'kept');
 const alpha=store.getWorldMemoryObject(canonicalObjectId(PLATE_KEY('AA')))! as any;
 assert.equal(alpha.subtype,'tectonic_plate');assert.equal(alpha.displayLabel,'Alphaland Plate');
 const borders=(store as any).listWorldMemoryRelations({objectIds:[alpha.id],limit:10}).relations.filter((relation:any)=>relation.relationType==='borders');
 assert.equal(borders.length,1,'one link per plate pair');assert.equal(borders[0].metadata.subduction,true);assert.equal(borders[0].metadata.segments,2);
 console.log('worldCableDataset: ok');
}finally{store.close?.();await rm(root,{recursive:true,force:true});}
