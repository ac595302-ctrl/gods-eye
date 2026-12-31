import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
/** Prints (JSON) made-up World Bank answers and the World Map place view the real server read builds from them, using
 * an isolated temporary store. The browser spec serves both to the page; nothing here calls a provider or a model. */
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-place-body-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../../../src/platform/memory/server/intelRuntimeStore');
const {COUNTRY_INDICATORS}=await import('../../../src/features/world-map/runtime/countryIndicators');
const {retainWorldBankRevision,countryRecordKey,memoryObjectIdForKey}=await import('../../../src/features/world-map/server/worldBankMemory');
const {readWorldPlace}=await import('../../../src/features/world-map/server/worldPlaceRoutes');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
try{
 const country=(id:string,name:string,lat:string,lng:string,region:[string,string],income:[string,string])=>({id,iso2Code:id.slice(0,2),name,capitalCity:name+' City',latitude:lat,longitude:lng,region:{id:region[0],value:region[1]},incomeLevel:{id:income[0],value:income[1]}});
 const places=JSON.stringify([{page:1,pages:1},[
  country('ALP','Alpha','48.2','16.3',['TRA','Test Region A'],['HIC','High income']),
  country('BET','Beta, Republic of','-1.3','36.8',['TRA','Test Region A'],['LMC','Lower middle income']),
  country('GAM','Gamma','35.7','139.7',['TRB','Test Region B'],['HIC','High income']),
  country('DEL','Delta','','',['TRB','Test Region B'],['UMC','Upper middle income']),
  {id:'ZZZ',name:'All of Test',latitude:'',longitude:'',region:{id:'NA',value:'Aggregates'},incomeLevel:{id:'NA',value:'Aggregates'}},
 ]]);
 const values=(revision:string,rows:Array<[string,number|null,string]>)=>JSON.stringify([{page:1,pages:1,lastupdated:revision},rows.map(([code,value,date])=>({countryiso3code:code,value,date}))]);
 const life=values('2026-11-11',[['ALP',81.5,'2024'],['BET',70,'2022'],['GAM',null,'2024'],['DEL',64.25,'2023']]);
 const at='2026-11-20T10:00:00.000Z';
 await retainWorldBankRevision(store,{indicator:COUNTRY_INDICATORS.find(i=>i.code==='SP.DYN.LE00.IN')!,valuesText:life,placesText:places,retrievedAt:at});
 await retainWorldBankRevision(store,{indicator:COUNTRY_INDICATORS.find(i=>i.code==='SP.POP.TOTL')!,valuesText:values('2026-11-11',[['ALP',8_900_000,'2024'],['BET',51_000_000,'2023']]),placesText:places,retrievedAt:at});
 const alpha=memoryObjectIdForKey(countryRecordKey('ALP'));
 const beta=memoryObjectIdForKey(countryRecordKey('BET'));
 const neighborSource=store.ingestWorldMemoryPacket({id:'wm_fixture_neighbors',title:'Synthetic neighboring-country registry',sourceApp:'world-map',sourceKind:'dataset_import',scopeKey:'fixture-neighbors',text:'Alpha and Beta are listed as neighbors.',sensitivity:'public'},{materializeCanonical:false}).source.id;
 store.upsertWorldMemoryRelation({sourceObjectId:alpha,targetObjectId:beta,relationType:'borders',direction:'symmetric',originSourceId:neighborSource,epistemicStatus:'observed',evidence:[{text:'Alpha and Beta are listed as neighbors.'}],metadata:{basis:'fixture',revision:'fixture-1',listedAt:at}});
 for(const [key,label] of [['test:alpha-north','Alpha North'],['test:alpha-south','Alpha South']]){
  const region=store.upsertWorldMemoryObject({canonicalKey:key,kind:'location',subtype:'region',displayLabel:label,sensitivity:'public',metadata:{level:'region'}} as any);
  store.linkWorldMemoryHierarchy({childId:region.id,parentId:alpha,scheme:'admin',basis:'operator',level:'region'});
 }
 // Calculated figures from two made-up point datasets (airports by the publisher's country code; conflict events by
 // position inside a made-up outline of Alpha), through the same per-place writer as the app.
 const {airportRule,conflictEventRule,createPlaceResolver,retainPointDataset}=await import('../../../src/features/world-map/server/datasets/placeFigures');
 const {worldDataset}=await import('../../../src/features/world-map/server/datasets/catalog');
 const square=new Float64Array([10,40,20,40,20,50,10,50,10,40]);
 const outline={id:'ne-admin0:ALP',level:'country' as const,name:'Alpha',countryIso3:'ALP',iso3166_2:null,geonamesId:null,wikidata:null,type:null,label:null,areaKm2:null,bbox:[10,40,20,50] as [number,number,number,number],rings:[square]};
 const resolver=createPlaceResolver(store,[outline],[],'AL\tALP\t000\tAL\tAlpha\t\t1\t1\tEU\t\t\t\t\t\t\t\t9900001');
 const layer=(id:any,datasetId:string,kinds:string[],rows:Array<[number,number,number]>,extra:any={})=>({id,datasetId,revision:'r',count:rows.length,unplaced:0,lng:new Float32Array(rows.map(()=>15)),lat:new Float32Array(rows.map(()=>45)),
  kind:new Uint8Array(rows.map(row=>row[0])),kinds,size:new Float32Array(rows.map(row=>row[1])),sizeUnit:'',year:new Int16Array(rows.map(row=>row[2])),ids:rows.map((_,i)=>id+i),labels:rows.map((_,i)=>id+i),
  country:rows.map(()=>extra.country||''),region:rows.map(()=>null),detail:{}});
 const manifest=(datasetId:string)=>({contract:'world-dataset-files/v1' as const,datasetId,revision:'2026-11-27-aaaaaaaaaaaa',fetchedAt:at,publishedAt:null,files:[{name:'f',url:'https://example.test/f',bytes:1,sha256:'0'.repeat(64),lastModified:null,etag:null}]});
 const noPause=async()=>{};
 await retainPointDataset(store,{spec:worldDataset('ourairports')!,manifest:manifest('ourairports'),rule:airportRule(),resolver,
  layer:layer('airports','ourairports',['large_airport','medium_airport','small_airport'],[[0,4,0],[1,3,0],[1,3,0],[2,2,0],[2,2,0],[2,2,0]],{country:'AL'}) as any},noPause);
 await retainPointDataset(store,{spec:worldDataset('ucdp-ged')!,manifest:manifest('ucdp-ged'),rule:conflictEventRule(2024,2025),resolver,
  layer:layer('conflict-events','ucdp-ged',['state-based'],[[0,12,2025],[0,3,2025],[0,7,2024]]) as any},noPause);
 process.stdout.write(JSON.stringify({places,life,place:readWorldPlace(store,alpha)}));
}finally{store.close();await rm(root,{recursive:true,force:true});}
