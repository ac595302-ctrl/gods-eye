import assert from 'node:assert/strict';
import {buildMemoryMapLayer,decodeMemoryMapLayer,MEMORY_MAP_LAYER_FEATURE} from '../src/shared/memoryMapLayer';
import {mapLayerFromGraph} from '../src/features/neural-map/ui/sendMapLayer';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';

// Neural Map → World Map layers: only source-recorded coordinates are placed, ambiguous ones are not,
// relations only join placed records, canonical IDs are kept, and the layer reads back from Memory.
const nodes=[
 {id:'wmobj_berlin',label:'Berlin summit',type:'event',metadata:{location:{lat:52.52,lng:13.405}}},
 {id:'wmobj_paris',label:'Paris office',type:'organization',metadata:{coordinates:[2.35,48.85]}},
 {id:'wmobj_person',label:'Olaf',type:'person',metadata:{}},
 {id:'wmobj_ambiguous',label:'Two places',type:'event',metadata:{pins:[{lat:1,lng:1},{lat:2,lng:2}]}},
];
const layer=buildMemoryMapLayer({name:'Energy deal',scope:'test',nodes,links:[{source:'wmobj_berlin',target:'wmobj_paris',label:'involves'},{source:'wmobj_berlin',target:'wmobj_person'}],now:new Date('2026-11-09T12:00:00Z'),id:'layer-test'});
assert.deepEqual(layer.placements.map(item=>[item.id,item.lat,item.lng]),[['wmobj_berlin',52.52,13.405],['wmobj_paris',48.85,2.35]]);
assert.equal(layer.records,4);assert.equal(layer.unplaced,2,'no location and an ambiguous one are both left unplaced');
assert.deepEqual(layer.relations,[{source:'wmobj_berlin',target:'wmobj_paris',label:'involves'}]);
// Read-back decodes the retained payload shapes Memory returns, and rejects anything else.
for(const payload of [{content:{data:layer}},{data:{content:{data:layer}}},{data:layer},layer])assert.equal(decodeMemoryMapLayer(payload)?.id,'layer-test');
assert.equal(decodeMemoryMapLayer({data:{...layer,placements:[{...layer.placements[0],lat:200}]}}),null);
// The Neural Map adapter uses canonical object IDs and skips decorative nodes.
const fromGraph=mapLayerFromGraph({name:'View',scope:'s',nodes:[{id:'n1',entity:{displayLabel:'Berlin summit',kind:'event',subtype:'event',metadata:{worldMemoryNodeId:'wmobj_berlin',location:{lat:52.52,lng:13.405}}}},{id:'deco',isDecorative:true,entity:{metadata:{lat:1,lng:1}}}],links:[]});
assert.deepEqual(fromGraph.placements.map(item=>[item.id,item.type]),[['wmobj_berlin','event']]);assert.equal(fromGraph.records,1);
// It is retained through the shared adapter as a map layer record.
const plan=planAppMemoryWrite(MEMORY_MAP_LAYER_FEATURE,{id:layer.id,type:'geo_layer_snapshot',scope:`${MEMORY_MAP_LAYER_FEATURE}:${layer.id}`,timestamp:1,content:{title:'Map layer: Energy deal',data:layer},memoryContract:{record:'geo_layer_snapshot',labels:['Map layer'],parentRecordIds:['wmobj_berlin']}});
assert.equal(plan.mode,'retained');
console.log('Memory map layers: recorded coordinates only, ambiguous left out, relations between placed records, canonical IDs, Memory read-back');
// F-193: news records are placed from their retained article place; region-level places are
// approximate, places that need review say so, and the summary counts each group.
const {recordPlaceFrom}=await import('../src/shared/memoryRecordPlaces');
const {ARTICLE_PLACE_SCHEMA,ARTICLE_PLACE_RESOLVER_VERSION}=await import('../src/features/world-map/runtime/geographic-data/articlePlace');
const {mapLayerSummary,readRecordPlaces}=await import('../src/features/neural-map/ui/sendMapLayer');
const articlePlace=(status:string,precision:string,label:string,lat:number,lng:number)=>({schemaVersion:ARTICLE_PLACE_SCHEMA,resolverVersion:ARTICLE_PLACE_RESOLVER_VERSION,inputDigest:'d',basis:'source_supported_place_mention',eventLocation:false,status,place:{label,lat,lng,region:'europe',precision,confidence:0.8,method:'deterministic',evidence:['x'],spans:[]}});
assert.deepEqual(recordPlaceFrom({id:'a'},articlePlace('resolved','city','Berlin',52.52,13.4)),{id:'a',label:'Berlin',lat:52.52,lng:13.4,precision:'city',needsReview:false});
assert.equal(recordPlaceFrom({id:'a'},{...articlePlace('resolved','city','Berlin',52.52,13.4),resolverVersion:'old'}),null,'an older resolver result is not trusted');
assert.equal(recordPlaceFrom({id:'a'},{schemaVersion:ARTICLE_PLACE_SCHEMA,resolverVersion:ARTICLE_PLACE_RESOLVER_VERSION,inputDigest:'d',basis:'source_supported_place_mention',eventLocation:false,status:'unresolved'}),null);
const places=new Map([['news-1',{label:'Berlin',lat:52.52,lng:13.4,precision:'city' as const,needsReview:false}],['news-2',{label:'Europe',lat:50,lng:10,precision:'region' as const,needsReview:false}],['news-3',{label:'Gaza',lat:31.5,lng:34.45,precision:'city' as const,needsReview:true}]]);
const news=buildMemoryMapLayer({name:'News',scope:'t',nodes:[{id:'news-1',label:'A',type:'source',metadata:{}},{id:'news-2',label:'B',type:'source',metadata:{}},{id:'news-3',label:'C',type:'source',metadata:{}},{id:'news-4',label:'D',type:'source',metadata:{}}],links:[],places,id:'layer-news',now:new Date('2026-11-11T00:00:00Z')});
assert.deepEqual(news.placements.map(item=>[item.id,item.approximate??false,item.needsReview??false]),[['news-1',false,false],['news-2',true,false],['news-3',false,true]]);
assert.match(news.placements[0].basis,/^Place mentioned in the article: Berlin \(city\)/);
assert.equal(mapLayerSummary(news),'3 of 4 records placed (1 only at region level); 1 place still needs review; 1 has no location.');
assert.match(mapLayerSummary(buildMemoryMapLayer({name:'x',scope:'t',nodes:[{id:'p',label:'P',type:'person',metadata:{}}],links:[]})),/^None of the 1 records/);
assert.equal(decodeMemoryMapLayer({data:news})?.placements.length,3,'new fields are readable');
assert.equal(decodeMemoryMapLayer({data:layer})?.id,'layer-test','older layers without the new fields still read');
// Places are read in bounded pages of at most 500 IDs.
const calls:number[]=[];
const fetcher=(async(_url:string,init:any)=>{const ids=JSON.parse(init.body).objectIds as string[];calls.push(ids.length);return new Response(JSON.stringify({places:ids.slice(0,1).map(id=>({id,label:'L',lat:1,lng:2,precision:'city',needsReview:false}))}),{status:200});}) as any;
const read=await readRecordPlaces(Array.from({length:1200},(_,index)=>'id-'+index),undefined,fetcher);
assert.deepEqual(calls,[500,500,200]);assert.equal(read.size,3);
console.log('F-193: article places placed with precision and review state; summary counts; bounded place reads');

// Above the layer bound, the rest is reported as not checked, never as "no location".
const many=Array.from({length:5003},(_,index)=>({id:'n'+index,label:'N',type:'source',metadata:index<3?{location:{lat:1,lng:index+1}}:{}}));
const capped=buildMemoryMapLayer({name:'Big',scope:'t',nodes:many,links:[],id:'layer-big',now:new Date('2026-11-11T00:00:00Z')});
assert.equal(capped.records,5003);assert.equal(capped.notChecked,3);assert.equal(capped.unplaced,4997);assert.equal(capped.placements.length,3);
assert.match(mapLayerSummary(capped),/3 not checked \(a layer holds up to 5,000 records/);
console.log('Layer bound: records beyond 5,000 reported as not checked');

const {workspaceLayerId}=await import('../src/features/neural-map/ui/sendMapLayer');
assert.equal(workspaceLayerId('ws 1/a'),'layer-neural-ws-1-a');
const again=mapLayerFromGraph({name:'View',scope:'s',nodes:[],links:[],id:workspaceLayerId('ws1')});
assert.equal(again.id,'layer-neural-ws1','re-sending a map revises its one layer');
console.log('One layer per map: stable layer ID from the workspace');
