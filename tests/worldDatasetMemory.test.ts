import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {COUNTRY_INDICATORS,WORLD_BANK_COUNTRIES_URL,worldBankIndicatorUrl} from '../src/features/world-map/runtime/countryIndicators';
import {countryRecordKey,createWorldBankRetention,datasetRevisionKey,memoryObjectIdForKey,retainWorldBankRevision,worldBankGroupingKey} from '../src/features/world-map/server/worldBankMemory';
import {readWorldPlace} from '../src/features/world-map/server/worldPlaceRoutes';
import {datasetLicenceTerms} from '../src/features/world-map/contracts/datasetLicences';

/** World Bank revisions into Unified Memory: one record per revision, figures on the country they describe, groupings
 * through the hierarchy contract. Made-up countries in an isolated temporary store; no provider or model calls. */
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-world-dataset-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const population=COUNTRY_INDICATORS.find(item=>item.code==='SP.POP.TOTL')!;
const lifeExpectancy=COUNTRY_INDICATORS.find(item=>item.code==='SP.DYN.LE00.IN')!;
type Country={id:string;name:string;iso2:string;region:[string,string];income:[string,string];lat?:string;lng?:string};
const places=(countries:Country[])=>JSON.stringify([{page:1,pages:1},[
 ...countries.map(c=>({id:c.id,iso2Code:c.iso2,name:c.name,capitalCity:c.name+' City',latitude:c.lat??'10.5',longitude:c.lng??'20.25',region:{id:c.region[0],value:c.region[1]},incomeLevel:{id:c.income[0],value:c.income[1]}})),
 {id:'ZZZ',iso2Code:'ZZ',name:'All of Test',latitude:'',longitude:'',region:{id:'NA',value:'Aggregates'},incomeLevel:{id:'NA',value:'Aggregates'}},
]]);
const values=(revision:string,rows:Array<[string,number|null,string]>)=>JSON.stringify([{page:1,pages:1,lastupdated:revision},rows.map(([code,value,date])=>({countryiso3code:code,value,date}))]);
const ALP:Country={id:'ALP',name:'Alpha',iso2:'AP',region:['TRA','Test Region A'],income:['HIC','High income']};
const BET:Country={id:'BET',name:'Beta, Republic of',iso2:'BT',region:['TRA','Test Region A'],income:['LMC','Lower middle income']};
const GAM:Country={id:'GAM',name:'Gamma',iso2:'GM',region:['TRB','Test Region B'],income:['INX','Not classified']};
const DEL:Country={id:'DEL',name:'Delta',iso2:'DL',region:['TRB','Test Region B'],income:['HIC','High income'],lat:'',lng:''};
const XKX:Country={id:'XKX',name:'Kosovo',iso2:'XK',region:['TRB','Test Region B'],income:['UMC','Upper middle income']};
const firstPlaces=places([ALP,BET,GAM,DEL,XKX]);
const popValues=(revision:string)=>values(revision,[['ALP',8_900_000,'2024'],['BET',51_000_000,'2023'],['GAM',null,'2024'],['DEL',410_000,'2024'],['XKX',1_700_000,'2024'],['ZZZ',62_010_000,'2024']]);
try{
 // A country record another producer already owns (for example a registry import) is referenced, never rewritten.
 const delta=store.upsertWorldMemoryObject({canonicalKey:countryRecordKey('DEL'),kind:'location',subtype:'country',displayLabel:'Delta (registry import)',sensitivity:'public',
  identifiers:{iso3166_1_alpha3:'DEL'},metadata:{registry:'test-registry',level:'country'}} as any);
 assert.equal(delta.id,memoryObjectIdForKey(countryRecordKey('DEL')),'the record ID is derived from its key the way the store derives it');
 const deltaRevision=store.getWorldMemoryObject(delta.id)!.revision;

 const first=await retainWorldBankRevision(store,{indicator:population,valuesText:popValues('2026-11-11'),placesText:firstPlaces,retrievedAt:'2026-11-27T10:00:00.000Z'});
 assert.equal(first.status,'kept');if(first.status!=='kept')throw Error('not kept');
 // F-280: a country's record view does not show the whole indicator table as its own text; the dataset record does.
 const alphaRecordView=store.readMemoryRecord({id:memoryObjectIdForKey(countryRecordKey('ALP'))}) as any,datasetView=store.readMemoryRecord({id:first.datasetObjectId}) as any;
 assert.equal(alphaRecordView.sharedTable,true,'a registry country shares the table source');assert.equal(alphaRecordView.chunks.length,0,'and its view shows none of the table text');
 assert.ok(alphaRecordView.relations.some((relation:any)=>relation.relationType==='describes'),'its own figure is a describes link, listed under Connections');
 assert.equal(datasetView.sharedTable,false);assert.ok(datasetView.chunks.length>0,'the dataset revision record still shows its table');
 assert.equal(first.countries,5,'the aggregate row is not a country');assert.equal(first.described,4);assert.equal(first.withoutValue,1);
 assert.equal(first.groupings.refused,0);assert.equal(first.groupings.unresolved,0);

 // One record for the revision, with licence, coverage and the hash of both answers as received.
 const dataset=store.getWorldMemoryObject(first.datasetObjectId)! as any;
 assert.equal(dataset.kind,'dataset');assert.equal(dataset.subtype,'dataset_revision');
 assert.equal(first.datasetObjectId,memoryObjectIdForKey(datasetRevisionKey('worldbank:SP.POP.TOTL','2026-11-11')));
 assert.equal(dataset.metadata.licenceTerms.id,'CC-BY-4.0');assert.equal(dataset.metadata.licenceTerms.shareAlike,false);
 assert.deepEqual(dataset.metadata.coverage,{places:5,withValue:4,withoutValue:1,withoutLocation:1});
 assert.equal(dataset.metadata.original.sha256,createHash('sha256').update(popValues('2026-11-11')+'\n'+firstPlaces).digest('hex'));
 assert.equal(dataset.metadata.measure.aggregation,'additive');

 // Countries are their own records with registry identifiers; Kosovo keeps the World Bank code, not a guessed ISO code.
 const alphaId=memoryObjectIdForKey(countryRecordKey('ALP')),alpha=store.getWorldMemoryObject(alphaId)!;
 assert.equal(alpha.kind,'location');assert.equal(alpha.subtype,'country');assert.equal(alpha.displayLabel,'Alpha');
 assert.equal(alpha.identifiers.iso3166_1_alpha3,'ALP');assert.equal(alpha.identifiers.iso3166_1,'AP');assert.equal(alpha.metadata.level,'country');
 assert.deepEqual((alpha.metadata.worldBank as any).capital,{name:'Alpha City',lat:10.5,lng:20.25});
 // Kosovo's XKX is a user-assigned code the registries share: one shared key, never presented as an ISO code.
 const kosovo=store.getWorldMemoryObject(memoryObjectIdForKey('registry:country_user_assigned:XKX'))!;
 assert.equal(kosovo.identifiers.worldbank,'XKX');assert.equal(kosovo.identifiers.country_user_assigned,'XKX');assert.equal(kosovo.identifiers.iso3166_1_alpha3,undefined);assert.equal(kosovo.identifiers.iso3166_1,undefined);
 const deltaAfter=store.getWorldMemoryObject(delta.id)!;
 // Another registry admitted Delta first: one record, its label kept, this registry's code, name and block added.
 assert.equal(deltaAfter.displayLabel,'Delta (registry import)');assert.equal(deltaAfter.metadata.registry,'test-registry');assert.ok(deltaAfter.revision>deltaRevision);
 assert.equal(deltaAfter.identifiers.worldbank,'DEL');assert.equal(deltaAfter.identifiers.iso3166_1_alpha3,'DEL');assert.ok(deltaAfter.aliases.includes('Delta'));
 assert.equal((deltaAfter.metadata.worldBank as any).name,'Delta');

 // A figure attaches to the country it describes, with value, unit, period and how it may be combined.
 const alphaView=readWorldPlace(store,alphaId)!;
 assert.deepEqual(alphaView.figures.map(f=>[f.measure,f.value,f.unit,f.period,f.revision,f.aggregation]),[['SP.POP.TOTL',8_900_000,'people','2024','2026-11-11','additive']]);
 assert.equal(readWorldPlace(store,delta.id)!.figures[0]?.value,410_000,'the figure reaches the existing record');
 assert.deepEqual(readWorldPlace(store,memoryObjectIdForKey(countryRecordKey('GAM')))!.figures,[],'no value means no figure; nothing is filled in');

 // Groupings: members of a region and an income group, never summed; "Not classified" is not a grouping.
 const regionA=memoryObjectIdForKey(worldBankGroupingKey('TRA'));
 assert.deepEqual(alphaView.parents.map(p=>[p.label,p.scheme]).sort(),[['High income (World Bank income group)','grouping'],['Test Region A (World Bank region)','grouping']]);
 assert.deepEqual(readWorldPlace(store,memoryObjectIdForKey(countryRecordKey('GAM')))!.parents.map(p=>p.label),['Test Region B (World Bank region)']);
 assert.deepEqual(readWorldPlace(store,regionA)!.children.items.map(c=>c.label).sort(),['Alpha','Beta, Republic of']);

 // The same revision read again updates the same record; nothing is duplicated.
 const again=await retainWorldBankRevision(store,{indicator:population,valuesText:popValues('2026-11-11'),placesText:firstPlaces,retrievedAt:'2026-11-27T11:00:00.000Z'});
 assert.equal(again.status==='kept'&&again.datasetObjectId,first.datasetObjectId);assert.equal(again.status==='kept'&&again.replayed,true,'unchanged answers are not written again');
 assert.equal(readWorldPlace(store,alphaId)!.figures.length,1);assert.equal(readWorldPlace(store,regionA)!.children.items.length,2);

 // A new publisher revision is a new record; the old figure stays as history, newest first.
 const movedBeta={...BET,income:['UMC','Upper middle income'] as [string,string]};
 const secondPlaces=places([ALP,movedBeta,GAM,DEL,XKX]);
 const second=await retainWorldBankRevision(store,{indicator:population,valuesText:values('2026-11-19',[['ALP',9_000_000,'2025'],['BET',51_500_000,'2024']]),placesText:secondPlaces,retrievedAt:'2026-11-20T09:00:00.000Z'});
 assert.equal(second.status,'kept');if(second.status!=='kept')throw Error('not kept');
 assert.notEqual(second.datasetObjectId,first.datasetObjectId);
 assert.deepEqual(readWorldPlace(store,alphaId)!.figures.map(f=>[f.revision,f.value]),[['2026-11-19',9_000_000],['2026-11-11',8_900_000]]);

 // A changed membership closes the old link on the day it was seen and opens a new one; it never edits the old link.
 assert.equal(second.groupings.closed,1);
 const betaId=memoryObjectIdForKey(countryRecordKey('BET'));
 assert.deepEqual(readWorldPlace(store,betaId)!.parents.map(p=>p.label).sort(),['Test Region A (World Bank region)','Upper middle income (World Bank income group)']);
 const history=store.readWorldMemoryHierarchyLinks(betaId,{direction:'parents',includeHistory:true,limit:20}).links;
 const closed=history.find(link=>link.parentLabel==='Lower middle income (World Bank income group)')!,opened=history.find(link=>link.parentLabel==='Upper middle income (World Bank income group)')!;
 assert.equal(closed.validTo,'2026-11-20');assert.equal(closed.current,false);assert.equal(opened.validFrom,'2026-11-20');assert.equal(opened.current,true);
 assert.equal(store.readWorldMemoryHierarchyLinks(betaId,{direction:'parents',asOf:'2026-11-15',limit:20}).links.some(link=>link.parentLabel.startsWith('Lower middle')),true,'as of 15 November Beta was still in its old group');

 // Another measure is another dataset record on the same country records.
 const life=await retainWorldBankRevision(store,{indicator:lifeExpectancy,valuesText:values('2026-11-11',[['ALP',81.5,'2024']]),placesText:secondPlaces,retrievedAt:'2026-11-20T09:05:00.000Z'});
 assert.equal(life.status,'kept');
 assert.deepEqual(readWorldPlace(store,alphaId)!.figures.map(f=>f.label),['Life expectancy at birth','Population','Population']);

 // Sub-regions: a figure for a region of Alpha stays on the region; Alpha's view counts it under "with what is in it".
 const north=store.upsertWorldMemoryObject({canonicalKey:'test:alpha-north',kind:'location',subtype:'region',displayLabel:'Alpha North',sensitivity:'public',metadata:{level:'region'}} as any);
 store.linkWorldMemoryHierarchy({childId:north.id,parentId:alphaId,scheme:'admin',basis:'operator',level:'region'});
 const regional=store.commitWorldMemoryPromotionBatch({producerId:'world-dataset-project',idempotencyKey:'test-regional-figure',originSourceId:life.status==='kept'?life.sourceId:'',
  objects:[{clientRef:'dataset',object:{canonicalKey:'world-dataset:test:regional:2027',kind:'dataset',subtype:'dataset_revision',displayLabel:'Regional population · test',sensitivity:'public'}}],
  relations:[{clientRef:'r',sourceRef:'dataset',targetRef:north.id,relation:{relationType:'describes',metadata:{observation:{measure:'POP',label:'Regional population',value:2_000_000,unit:'people',period:'2025',revision:'2027'}}}}]},{clientSubmission:false});
 assert.ok(regional.objects[0]?.object.id);
 const alphaNow=readWorldPlace(store,alphaId)!;
 assert.equal(alphaNow.figures.some(f=>f.label==='Regional population'),false,'a region\'s figure is never shown as the country\'s');
 assert.deepEqual(readWorldPlace(store,north.id)!.figures.map(f=>f.value),[2_000_000]);
 assert.equal(alphaNow.withDescendants.records,4,'three country records plus the regional one describe Alpha or what is in it');
 assert.equal(alphaNow.withDescendants.places,1);
 assert.deepEqual(alphaNow.children.items.map(c=>[c.label,c.scheme]),[['Alpha North','admin']]);

 // Withdrawing a revision's source removes its figures; the older revision's figure remains.
 store.deleteWorldMemorySource(second.sourceId,{reason:'test withdrawal'});
 assert.deepEqual(readWorldPlace(store,alphaId)!.figures.filter(f=>f.label==='Population').map(f=>f.revision),['2026-11-11']);
 // A revision record the operator deleted is not brought back by reading it again.
 store.deleteWorldMemoryObject(first.datasetObjectId,{reason:'operator deleted'});
 assert.equal((await retainWorldBankRevision(store,{indicator:population,valuesText:popValues('2026-11-11'),placesText:firstPlaces,retrievedAt:'2026-11-28T10:00:00.000Z'})).status,'withdrawn');

 // From the feed cache: kept once, after the answer, from the answers already held; nothing is fetched here.
 const held=new Map([[WORLD_BANK_COUNTRIES_URL,{status:200,contentType:'application/json',body:secondPlaces,fetchedAt:Date.parse('2027-02-01T00:00:00Z')}],
  [worldBankIndicatorUrl('SP.DYN.LE00.IN'),{status:200,contentType:'application/json',body:values('2027-02-01',[['ALP',81.7,'2025']]),fetchedAt:Date.parse('2027-02-01T00:00:00Z')}]]);
 const logs:string[]=[];
 const notify=createWorldBankRetention(()=>store,{peek:url=>held.get(url)||null},message=>logs.push(message));
 notify('https://api.adsb.lol/v2/mil');notify(WORLD_BANK_COUNTRIES_URL);notify(worldBankIndicatorUrl('SP.DYN.LE00.IN'));
 for(let i=0;i<200&&!logs.length;i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(logs.length,1,'one retention for one new revision');assert.match(logs[0],/SP\.DYN\.LE00\.IN kept in Unified Memory: 1 countries described/);
 notify(WORLD_BANK_COUNTRIES_URL);await new Promise(resolve=>setTimeout(resolve,100));
 assert.equal(logs.length,1,'the same answers are not kept twice');
 assert.equal(readWorldPlace(store,alphaId)!.figures.find(f=>f.label==='Life expectancy at birth')?.revision,'2027-02-01');

 // Licence terms travel with each record; an unknown licence is treated as restrictive.
 assert.equal(datasetLicenceTerms('ODbL').shareAlike,true);assert.equal(datasetLicenceTerms('CC BY 4.0').id,'CC-BY-4.0');
 assert.equal(datasetLicenceTerms('Some custom terms').unknown,true);assert.equal(datasetLicenceTerms('Some custom terms').nonCommercial,true);
 console.log('World Bank revisions: one record per revision, figures on the places they describe, groupings with history, withdrawal and no rewrite of other records passed. No provider or model calls.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
