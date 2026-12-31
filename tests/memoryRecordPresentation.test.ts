import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {memoryRecordFallbackLabel,memoryRecordType,memoryRecordShortLabel,MEMORY_RECORD_TYPES} from '../src/shared/memoryRecordPresentation';
import {memoryRecordLabel} from '../src/shared/memoryRecordLabel';
import {mapRecordsScene} from '../src/components/nodeEngine/translators/routeRequest';
import {neuralCaptionNodeIds} from '../src/features/neural-map/ui/neuralCaptionNodeIds';
assert.equal(memoryRecordFallbackLabel({kind:'entity',subtype:'ip-address'}),'IP address');
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-record-semantics-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {projectWorldMemoryNodes}=await import('../src/features/neural-map/runtime/canonicalGraphProjection');
const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')),reader=new WorldMemoryReadService(store);
try{
 const samples=[
  {id:'person',kind:'entity',subtype:'person',type:'person',collection:'people'},
  {id:'company',kind:'entity',subtype:'company',type:'organization',collection:'people'},
  {id:'topic',kind:'entity',subtype:'topic',type:'topic',collection:'topics'},
  {id:'tag',kind:'tag',type:'topic',collection:'topics'},
  {id:'place',kind:'location',subtype:'article-place',type:'place',collection:'places'},
  {id:'event',kind:'event',subtype:'article-event',type:'event',collection:'events'},
  {id:'source',kind:'evidence',type:'source',collection:'sources'},
  {id:'unknown',kind:'entity',subtype:'other',type:'other',collection:'all'},
  {id:'note',kind:'evidence',subtype:'note',type:'note',collection:'sources'},
  {id:'memo',kind:'evidence',subtype:'memo',type:'note',collection:'sources'},
  {id:'goal',kind:'task',subtype:'goal',type:'task',collection:'all'},
  {id:'report',kind:'evidence',subtype:'report',type:'report',collection:'sources'},
  {id:'analysis',kind:'claim',subtype:'research_analysis',type:'analysis',collection:'all'},
  {id:'calculation',kind:'evidence',subtype:'calculation_receipt',type:'analysis',collection:'sources'},
  {id:'instrument',kind:'entity',subtype:'market_instrument',type:'instrument',collection:'all'},
  // A saved sheet belongs with saved work; search history and a public dataset revision do not.
  {id:'workbook',kind:'dataset',subtype:'workbook',type:'other',collection:'sources'},
  {id:'searches',kind:'dataset',subtype:'search_history',type:'other',collection:'all'},
  {id:'public-table',kind:'dataset',subtype:'dataset_revision',type:'other',collection:'all'},
 ];
 for(const row of samples){store.upsertWorldMemoryObject({...row,displayLabel:'Sample '+row.id,sensitivity:'public'} as any);assert.equal(memoryRecordType(row),row.type);}
 for(const collection of ['people','topics','places','events','sources']){
  const expected=samples.filter(row=>row.collection===collection).map(row=>row.id).sort();
  const direct=store.listWorldMemoryObjects({collection:collection as any,limit:100,policyProfile:'operator-catalog'});
  assert.deepEqual(direct.objects.map(row=>row.id).sort(),expected);
  assert.deepEqual((await reader.catalog({collection:collection as any,limit:100,policyProfile:'operator-catalog'})).objects.map(row=>row.id).sort(),expected);
 }
 assert.throws(()=>store.listWorldMemoryObjects({collection:'missing' as any}),/Unknown Library collection/);
 assert.deepEqual(store.listWorldMemoryObjects({subtypes:['memo','report'],limit:100,policyProfile:'operator-catalog'} as any).objects.map(row=>row.id).sort(),['memo','report'],'exact record-type scope in the catalog SQL');
 for(const row of samples){
  const projected=projectWorldMemoryNodes([{id:row.id,nodeKey:'object:'+row.id,sourceId:'synthetic',kind:row.kind,weight:1,label:'Sample '+row.id,metadata:{objectType:row.subtype,canonicalObjectId:row.id}} as any]);
  if(projected.length){assert.equal(projected[0].color,MEMORY_RECORD_TYPES[row.type as keyof typeof MEMORY_RECORD_TYPES].color);const engine=mapRecordsScene(projected,[])!;assert.equal(engine.groups![0].color,projected[0].color);assert.equal(engine.groups![0].label,MEMORY_RECORD_TYPES[row.type as keyof typeof MEMORY_RECORD_TYPES].label);assert.equal(engine.nodes[0].ref.id,row.id);assert.equal(engine.nodes[0].ref.kind,'record');}
 }
 assert.equal(new Set(Object.values(MEMORY_RECORD_TYPES).map(row=>row.color)).size,Object.keys(MEMORY_RECORD_TYPES).length,'every record type has a distinct color');
 assert.equal(memoryRecordShortLabel({kind:'entity',displayLabel:'Canonical organization name',metadata:{shortLabel:'Retained short name'}}),'Retained short name');
 // Small maps (up to 140 nodes) name every node. A larger map ranks at most 4,000 candidates, and the label layer names
 // the first 140 of them that are in view (5999e9ab, owner 11 Dec 2026: a name under each node, legible), so a map
 // of 200 ranks every node and a map of 5,000 ranks 4,000.
 const nodes=Array.from({length:100},(_,index)=>({id:String(index),entity:{type:'person'}}));
 const captions=neuralCaptionNodeIds(nodes,[],['99']);assert.equal(captions.length,100);assert.equal(captions[0],'99');assert.equal(new Set(captions).size,100);
 const many=Array.from({length:200},(_,index)=>({id:String(index),entity:{type:'person'}}));
 const ranked=neuralCaptionNodeIds(many,[],['199']);assert.equal(ranked.length,200);assert.equal(ranked[0],'199');assert.equal(new Set(ranked).size,200);
 const huge=Array.from({length:5000},(_,index)=>({id:String(index),entity:{type:'person'}}));
 const capped=neuralCaptionNodeIds(huge,[],['4999']);assert.equal(capped.length,4000);assert.equal(capped[0],'4999');assert.equal(new Set(capped).size,4000);
 // One readable vocabulary across Library, inspector and Similar records: a goal is
 // never presented as a note or memo, and declared saved-work types keep their names.
 for(const [record,label] of [[{kind:'task',subtype:'goal'},'Goal'],[{kind:'evidence',subtype:'memo'},'Voice memo'],[{kind:'evidence',subtype:'note'},'Note'],
  [{kind:'evidence',subtype:'report'},'Report'],[{kind:'evidence',metadata:{canonicalRevisionId:'rev-1'}},'Article'],[{kind:'entity',subtype:'topic'},'Topic / hashtag'],[{kind:'entity',subtype:'person'},'Person']] as const)
  assert.equal(memoryRecordLabel(record as any),label);
 console.log('Canonical collection subtype separation, direct/read-worker parity, distinct colors and bounded caption prioritization passed.');
}finally{reader.close();store.close();await rm(root,{recursive:true,force:true});}

assert.equal(memoryRecordType({kind:'evidence',subtype:'node_construct'}),'source');
assert.equal(memoryRecordType({kind:'evidence',subtype:'calculation_receipt',metadata:{sourceApp:'node-scenes'}}),'source','legacy saved constructs keep a source colour without a data migration');
