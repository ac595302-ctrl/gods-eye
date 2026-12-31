import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
/** Prints (JSON) the place records and place views the World Map place card reads, built on an isolated temporary store
 * by the real writers: GeoNames rows (real IDs and codes) through the registry seed, made-up airport, power plant,
 * conflict and population rows through the per-place figure writer, and the Wikidata picture pass with a stubbed
 * Wikidata answer (the file names are the real ones Wikidata lists). No network, no model. */
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-place-card-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../../../src/platform/memory/server/intelRuntimeStore');
const {parseGeoNames,seedGeoNamesHierarchyInSlices}=await import('../../../src/platform/memory/server/hierarchy/geonamesSeed');
const {canonicalObjectId}=await import('../../../src/platform/memory/server/identity/canonicalObjectId');
const {admitGeoNamesCity}=await import('../../../src/features/world-map/server/datasets/geonamesIntake');
const {airportRule,conflictEventRule,createPlaceResolver,populationRule,powerPlantRule,retainPointDataset}=await import('../../../src/features/world-map/server/datasets/placeFigures');
const {worldDataset}=await import('../../../src/features/world-map/server/datasets/catalog');
const {WikidataPlacePictures}=await import('../../../src/features/world-map/server/datasets/wikidataPlaces');
const {PlaceImageCache}=await import('../../../src/features/world-map/server/datasets/placeImageCache');
const {readWorldPlace}=await import('../../../src/features/world-map/server/worldPlaceRoutes');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite')) as any;
try{
 const source=store.ingestWorldMemoryPacket({id:'wm_geonames_fixture',title:'GeoNames extract',sourceApp:'world-map',sourceKind:'dataset_import',scopeKey:'geonames',text:'GeoNames fixture extract',sensitivity:'public'},{materializeCanonical:false}).source.id;
 const countryInfo='US\tUSA\t840\tUS\tUnited States\tWashington\t9629091\t327167434\tNA\t.us\tUSD\tDollar\t1\t\t\ten-US\t6252001\t\t';
 const city=(id:string,name:string,a2:string,lat:string,lng:string,pop:number,code:string)=>[id,name,name,'',lat,lng,'P',code,'US','','TX',a2,'','',String(pop),'','0','America/Chicago','2026-10-01'].join('\t');
 const parsed=parseGeoNames({countryInfo,admin1Codes:'US.TX\tTexas\tTexas\t4736286',admin2Codes:'US.TX.201\tHarris County\tHarris County\t4697116\nUS.TX.453\tTravis County\tTravis County\t4736529',
  cities:[city('4699066','Houston','201','29.76328','-95.36327',2314157,'PPLA2'),city('4671654','Austin','453','30.26715','-97.74306',961855,'PPLA'),city('4692883','Galena Park','201','29.73356','-95.23021',10661,'PPL')].join('\n')});
 await seedGeoNamesHierarchyInSlices(store,parsed,{sourceId:source,revision:'2026-11-27',pause:async()=>{},admitCity:admitGeoNamesCity});
 const id=(geonameId:string)=>canonicalObjectId(`registry:geonames:${geonameId}`);
 const usa=canonicalObjectId('registry:iso3166_1_alpha3:USA'),texas=id('4736286'),harris=id('4697116'),houston=id('4699066');
 // Made-up figures for Texas and the United States, placed by the publisher's region code.
 const at='2026-11-27T12:00:00.000Z';
 const manifest=(datasetId:string)=>({contract:'world-dataset-files/v1' as const,datasetId,revision:'2026-11-27-aaaaaaaaaaaa',fetchedAt:at,publishedAt:null,files:[{name:'f',url:'https://example.test/f',bytes:1,sha256:'0'.repeat(64),lastModified:null,etag:null}]});
 const square=new Float64Array([-106,25,-93,25,-93,37,-106,37,-106,25]);
 const outline=(over:any)=>({id:'x',level:'region',name:'x',countryIso3:'USA',iso3166_2:null,geonamesId:null,wikidata:null,type:null,label:null,areaKm2:null,bbox:[-106,25,-93,37],rings:[square],...over});
 const resolver=createPlaceResolver(store,[outline({id:'ne-admin0:USA',level:'country',name:'United States of America',bbox:[-125,24,-66,50],rings:[new Float64Array([-125,24,-66,24,-66,50,-125,50,-125,24])]})],
  [outline({id:'ne-admin1:USA-3536',name:'Texas',iso3166_2:'US-TX',geonamesId:'4736286'})],countryInfo);
 const rows=(n:number,kind:(i:number)=>number,size:(i:number)=>number,year:(i:number)=>number)=>Array.from({length:n},(_,i)=>[kind(i),size(i),year(i)] as [number,number,number]);
 const layer=(id:string,datasetId:string,kinds:string[],data:Array<[number,number,number]>)=>({id,datasetId,revision:'r',count:data.length,unplaced:0,lng:new Float32Array(data.map(()=>-97)),lat:new Float32Array(data.map(()=>31)),
  kind:new Uint8Array(data.map(row=>row[0])),kinds,size:new Float32Array(data.map(row=>row[1])),sizeUnit:'',year:new Int16Array(data.map(row=>row[2])),ids:data.map((_,i)=>id+i),labels:data.map((_,i)=>id+i),
  country:data.map(()=>'US'),region:data.map(()=>'US-TX'),detail:{}});
 const keep=(spec:string,rule:any,l:any)=>retainPointDataset(store,{spec:worldDataset(spec)!,manifest:manifest(spec),rule,resolver,layer:l},async()=>{});
 await keep('ourairports',airportRule(),layer('airports','ourairports',['large_airport','medium_airport','small_airport','heliport'],rows(40,i=>i<3?0:i<9?1:i<30?2:3,()=>1,()=>0)));
 await keep('wri-power-plants',powerPlantRule(),layer('power-plants','wri-power-plants',['Gas','Wind','Coal','Solar','Nuclear','Oil'],rows(48,i=>i%6,i=>[620,180,900,90,1250,40][i%6],()=>2005)));
 await keep('ucdp-ged',conflictEventRule(2016,2025),layer('conflict-events','ucdp-ged',['state-based'],rows(30,()=>0,i=>(i*7)%11,i=>2016+(i%10))));
 await keep('kontur-population',populationRule('6'),{...layer('population','kontur-population',['hexagon'],rows(30,()=>0,()=>1_000_000,()=>0)),sizeUnit:'people'});
 // The picture pass, with Wikidata's answer stubbed (the real file names Wikidata lists for these items).
 const answers:Record<string,[string,Record<string,string>]>={'4699066':['Q16555',{P948:'Houston City Hall Park banner.jpg',P18:'Houston montage.jpg'}],'4736286':['Q1439',{P948:'Texas banner Gable of The Alamo.jpg'}],
  '6252001':['Q30',{P948:'Statue of Liberty light banner.jpg'}]};
 // Harris County is left out of the answer: the card's no-photo state.
 const points:Record<string,string>={'4736286':'Point(-99 31)','6252001':'Point(-98.5 39.8)','4699066':'Point(-95.38 29.76)'};
 const fetchUrl=async(_url:string,init:RequestInit)=>{
  const ids=[...String(new URLSearchParams(String(init.body)).get('query')).matchAll(/"(\d+)"/g)].map(match=>match[1]);
  const bindings=ids.filter(gn=>answers[gn]).map(gn=>{const [qid,files]=answers[gn];const row:any={gn:{value:gn},item:{value:`http://www.wikidata.org/entity/${qid}`},P625:{value:points[gn]}};
   for(const [property,file] of Object.entries(files))row[property]={value:`http://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}`};return row;});
  return new Response(JSON.stringify({results:{bindings}}),{headers:{'Content-Type':'application/json'}});
 };
 const images=new PlaceImageCache({directory:path.join(root,'pictures'),fetchUrl:async()=>new Response('',{status:503})});
 const pass=await new WikidataPlacePictures({store:()=>store,fetchUrl:fetchUrl as any,directory:root,images}).run(AbortSignal.timeout(20_000),async()=>{});
 // News tagged with the "United States" place topic, joined to the country by the reviewed table (refers_to).
 const {linkPlaceConcepts,PLACE_TOPIC_KEY}=await import('../../../src/features/world-map/server/datasets/placeConceptLinks');
 const feed=store.ingestWorldMemoryPacket({id:'wm_place_card_feed',title:'Feed fixture',sourceApp:'global-feed',sourceKind:'file_import',scopeKey:'feed',text:'Feed fixture',sensitivity:'public'},{materializeCanonical:false}).source.id;
 const topic=store.upsertWorldMemoryObject({canonicalKey:PLACE_TOPIC_KEY('united-states'),kind:'location',subtype:'article-place',displayLabel:'United States'},{sourceId:feed}).id;
 for(const [key,title] of [['a1','Fixture: federal budget talks resume'],['a2','Fixture: national weather service expands radar']]){
  const article=store.upsertWorldMemoryObject({canonicalKey:`fixture:${key}`,kind:'evidence',subtype:'news_article',displayLabel:title},{sourceId:feed}).id;
  store.upsertWorldMemoryRelation({sourceObjectId:article,targetObjectId:topic,relationType:'tagged_with',originSourceId:feed});
 }
 linkPlaceConcepts(store);
 const views=Object.fromEntries([['houston',houston],['texas',texas],['harris',harris],['usa',usa]].map(([name,objectId])=>[name,readWorldPlace(store,objectId)]));
 process.stdout.write(JSON.stringify({pass:{status:pass.status,counts:pass.counts},ids:{houston,texas,harris,usa},houstonObject:store.getWorldMemoryObject(houston),texasObject:store.getWorldMemoryObject(texas),views}));
}finally{store.close();await rm(root,{recursive:true,force:true});}
