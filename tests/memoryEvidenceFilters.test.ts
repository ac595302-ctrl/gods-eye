import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {NeuralResearchSources} from '../src/features/ask-ai/server/research/neuralSources';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {createWorldMemoryGraphV2Page} from '../src/platform/memory/server/worldMemoryGraphV2';
import {memoryProvenanceSchema,normalizeMemoryProvenance} from '../src/shared/memoryProvenance';
import type {MemoryProvenanceFilter} from '../src/shared/memoryProvenance';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'evidence-filters-'));process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world');
const store=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
try{
 const packet=(id:string,text:string,publisher:string,topic:string,date?:string)=>{
  const source=store.ingestWorldMemoryPacket({id,title:id,sourceApp:'global-feed',sourceKind:'feed_item',text,tags:[topic],metadata:{publisher,...(date?{publishedAt:date}:{})}},{materializeCanonical:false}).source;
  const object=store.upsertWorldMemoryObject({canonicalKey:'fixture:'+id,kind:'evidence',displayLabel:id},{sourceId:source.id});return {source,object};
 };
 const a=packet('one','Elon Musk discusses Tesla earnings and operating margins.','Reuters','finance','2026-10-22T12:00:00Z');
 const b=packet('two','Elon Musk discusses Tesla cryptocurrency.','Reuters','finance','2026-10-22T15:00:00Z');
 const c=packet('three','Elon Musk discusses Tesla earnings.','BBC News','finance','2026-10-21T12:00:00Z');
 const d=packet('four','Elon Musk discusses a football event.','Reuters','sports','2026-10-22T12:00:00Z');
 packet('undated','Elon Musk discusses Tesla earnings.','Reuters','finance');
 const filter:MemoryProvenanceFilter={app:'global-feed',containsAll:['Elon Musk','Tesla'],excludes:['cryptocurrency'],publishers:['Reuters'],topics:['finance'],publishedFrom:'2026-10-22',publishedTo:'2026-10-22'};
 const list=(provenance:MemoryProvenanceFilter)=>store.listWorldMemoryObjects({provenance,limit:100,includeTotal:false}).objects.map(o=>o.id).sort();
 assert.deepEqual(list(filter),[a.object.id]);
 assert.deepEqual(normalizeMemoryProvenance({apps:[]}),{apps:[]},'explicit empty origins survive normalization');
 assert.deepEqual(list({...filter,apps:[]}),[],'empty apps cannot widen an app-specific scope');
 assert.deepEqual(list({apps:['analytics']}),[]);
 assert(list({apps:['global-feed']}).includes(a.object.id));
 assert.deepEqual(createWorldMemoryGraphV2Page(store,{provenance:{apps:[]},limit:100}).seedNodes,[],'empty scope reaches the graph owner');
 assert.deepEqual(new NeuralResearchSources(store).search(undefined,0,{provenance:{apps:[]}}).objects,[],'empty scope reaches research');

 assert.deepEqual(list({...filter,publishers:['BBC News','Reuters'],publishedFrom:'2026-10-21'}),[a.object.id,c.object.id].sort(),'OR within publishers; AND between sections');
 assert.deepEqual(list({...filter,topics:['finance','sports'],containsAll:['Elon Musk']}),[a.object.id,d.object.id].sort(),'OR within topics');
 assert.deepEqual(list({...filter,containsAll:['%']}),[],'wildcards are literal');
 assert.deepEqual(list({...filter,sourceId:b.source.id}),[],'an explicit source cannot escape negative text criteria');
 assert.equal(memoryProvenanceSchema.safeParse({publishedFrom:'2026-02-30'}).success,false);
 assert.equal(memoryProvenanceSchema.safeParse({containsAll:Array(9).fill('term')}).success,false);
 assert.equal(normalizeMemoryProvenance({containsAll:[]}),undefined);
 // A shared entity cannot smuggle a foreign-source relationship into the scope.
 store.upsertWorldMemoryObject({...a.object},{sourceId:b.source.id});
 const foreign=store.upsertWorldMemoryRelation({sourceObjectId:a.object.id,targetObjectId:c.object.id,relationType:'foreign',originSourceId:b.source.id});
 const graph=createWorldMemoryGraphV2Page(store,{provenance:filter,limit:1});
 assert(graph.seedNodes.some(n=>n.id===a.object.id));assert(!graph.edges.some(e=>e.id===foreign.id));
 // Real News packets store canonical revision bodies outside source metadata.
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'filter-fixture',url:'https://example.com/filter-revision',title:'Synthetic earnings bulletin',summary:'Elon Musk discusses Tesla operating margins.',publisher:'Reuters',topic:'FINANCE',publishedAt:'2026-10-22T09:00:00Z'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic filter qualification.'});store.promoteCanonicalNewsProjection(observed.projection.id,{});
 const news=store.listWorldMemoryObjects({provenance:{...filter,topics:undefined},limit:100,includeTotal:false});assert(news.objects.some(o=>o.displayLabel==='Synthetic earnings bulletin'),'canonical revision text is searchable through its exact source receipt');
 const research=new NeuralResearchSources(store);
 assert.equal(research.read(b.object.id,{provenance:filter}),null,'research read cannot bypass a negative keyword');
 assert(research.read(a.object.id,{provenance:filter}));
 for(let index=0;index<13;index++)packet('page-'+index,'Elon Musk discusses Tesla earnings.','Reuters','finance','2026-10-22T12:00:00Z');
 const first=research.search(undefined,0,{provenance:filter});assert(first.nextCursor);
 const next=research.search(undefined,0,{provenance:filter},first.nextCursor!);
 assert.equal(new Set([...first.objects,...next.objects].map(object=>object.id)).size,14,'source predicates survive bounded research continuation');
 assert.throws(()=>research.search(undefined,0,{provenance:{...filter,publishers:['BBC News']}},first.nextCursor!),/another query or scope/);
 console.log('Stacked source text, publisher, topic, date, literal search, graph and canonical News filters passed.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
