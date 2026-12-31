import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {createFixtureEmbeddingProvider} from '../src/platform/memory/server/embedding/embeddingProvider';
import {EmbeddingIndexStore} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {EmbeddingIndexer} from '../src/platform/memory/server/embedding/embeddingIndexer';
import {sha256} from '../src/platform/memory/server/embedding/embeddingSpace';
import type {CanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';
import {parseUnifiedMemorySearchInput,unifiedMemorySearch,type UnifiedMemorySearchDeps} from '../src/platform/memory/server/search/unifiedMemorySearch';
import type {WorldMemoryObject} from '../src/types/worldMemory';

// Canonical fixture: three records; obj-old-tanker was merged into obj-tanker after indexing;
// obj-private is indexed but excluded by the caller's read policy.
const object=(id:string,displayLabel:string,description:string,kind:WorldMemoryObject['kind']='evidence'):WorldMemoryObject=>({id,canonicalKey:'k:'+id,kind,subtype:'article',displayLabel,normalizedLabel:displayLabel.toLowerCase(),description,aliases:[],identifiers:{},metadata:{},epistemicClass:'observation',quarantineStatus:'clear',sensitivity:'internal',confidence:0.5,confidenceMode:'shadow',calibratedProbability:false,reviewStatus:'unreviewed',sourceCount:1,createdAt:'2026-10-27T00:00:00Z',updatedAt:'2026-10-27T00:00:00Z',revision:1});
const objects=new Map([
 ['obj-tanker',object('obj-tanker','Tanker seized in the Strait of Hormuz','Oil tanker seized; shipping insurers react.')],
 ['obj-chip',object('obj-chip','Chip export rules tighten','Semiconductor export controls on lithography.')],
 ['obj-private',object('obj-private','Private tanker note','Operator note about a tanker.')],
]);
const policyHidden=new Set(['obj-private']);
const catalogCalls:any[]=[];
const catalog:UnifiedMemorySearchDeps['catalog']=async(query:any)=>{
 catalogCalls.push(query);
 let rows=[...objects.values()].filter(row=>!policyHidden.has(row.id));
 if(query.objectIds)rows=rows.filter(row=>query.objectIds.includes(row.id));
 if(query.kinds)rows=rows.filter(row=>query.kinds.includes(row.kind));
 if(query.subtypes)rows=rows.filter(row=>query.subtypes.includes(row.subtype));
 if(query.query){const words=String(query.query).toLowerCase().split(/\s+/);rows=rows.filter(row=>words.some(word=>(row.displayLabel+' '+row.description).toLowerCase().includes(word)));}
 return {objects:rows.slice(0,query.limit||50),total:rows.length,hasMore:false,relations:[],graphRevision:7,policyProfile:query.policyProfile,policyFingerprint:'fixture'} as any;
};
const redirects=new Map([['obj-old-tanker','obj-tanker']]);
const resolveRedirects=(ids:string[])=>new Map(ids.flatMap(id=>redirects.has(id)?[[id,redirects.get(id)!] as [string,string]]:objects.has(id)?[[id,id] as [string,string]]:[]));

// Real fixture-provider index over an isolated database. The tanker passage is
// indexed under the pre-merge ID to prove redirects are followed at query time.
const provider=createFixtureEmbeddingProvider(256);
const sources=new Map([
 ['src-tanker',{title:'Tanker seized',objectIds:['obj-old-tanker'],text:'Iranian forces seized an oil tanker in the Strait of Hormuz, shipping insurers said.'}],
 ['src-tanker-2',{title:'Tanker follow-up',objectIds:['obj-private'],text:'Oil tanker seized near Hormuz; insurers raise shipping premiums.'}],
 ['src-chip',{title:'Chip rules',objectIds:['obj-chip'],text:'New semiconductor export controls restrict lithography equipment.'}],
]);
const port:CanonicalMemoryPort={
 eligibleSources:(limit,after='')=>[...sources].filter(([id])=>id>after).sort(([a],[b])=>a.localeCompare(b)).slice(0,limit).map(([sourceId,row])=>({sourceId,title:row.title,objectIds:row.objectIds,revision:sha256(JSON.stringify(row))})),
 sourceText:(sourceId)=>{const row=sources.get(sourceId)!;return {chunks:[{chunkId:sourceId+':c0',chunkIndex:0,text:row.text,title:row.title}],next:1,hasMore:false};},
 original:()=>null,
 activeSourceIds:(ids)=>new Set(ids.filter(id=>sources.has(id))),
 sourceVersions:(ids)=>new Map(ids.filter(id=>sources.has(id)).map(id=>[id,sha256(JSON.stringify(sources.get(id)))])),
};
const indexer=new EmbeddingIndexer(new EmbeddingIndexStore(new Database(':memory:'),provider.contract),provider,port);
indexer.setEnabled(true);
assert.equal((await indexer.run(10)).failed,0);
const deps:UnifiedMemorySearchDeps={catalog,semantic:indexer,resolveRedirects};

// The file-search endpoint accepts 4,000 characters. The shared owner must not
// silently discard a description's tail at 400 before semantic inference.
{
 const query=('Harbor observations. ').repeat(35)+'Distinctive final constraint: northern berth.';
 let keywordQuery='',meaningQuery='';
 const complete:UnifiedMemorySearchDeps={
  catalog:async input=>{keywordQuery=String(input.query||'');return {objects:[],relations:[],graphRevision:1} as any;},
  resolveRedirects:()=>new Map(),
  semantic:{enabled:true,similar:()=>[],search:async input=>{if(input.modality==='text')meaningQuery=input.text;return [];}},
 };
 const result=await unifiedMemorySearch(complete,{query});
 assert.equal(result.query,query);assert.equal(keywordQuery,query);assert.equal(meaningQuery,query);
 assert.equal(parseUnifiedMemorySearchInput({query}).query,query);
 await assert.rejects(unifiedMemorySearch(complete,{query:'x'.repeat(4001)}),/at most 4,000/);
 assert.throws(()=>parseUnifiedMemorySearchInput({query:'x'.repeat(4001)}),/at most 4,000/);
}

// 1. Both lanes, fused; merged ID resolves to its survivor; policy-hidden record never returned.
const both=await unifiedMemorySearch(deps,{query:'oil tanker seized Hormuz',limit:5});
assert.equal(both.lanes.keyword,'used');assert.equal(both.lanes.meaning,'used');
assert.equal(both.hits[0].object.id,'obj-tanker','survivor ranks first');
assert.deepEqual([...both.hits[0].lanes].sort(),['keyword','meaning'],'one record found by both lanes is one hit');
assert.ok(!both.hits.some(hit=>hit.object.id==='obj-old-tanker'),'merged-away ID never surfaces');
assert.ok(!both.hits.some(hit=>hit.object.id==='obj-private'),'meaning hits obey the caller read policy');
assert.ok(both.hits[0].matches?.[0]?.modality==='text','meaning passages carry their modality/locator');
assert.equal(new Set(both.hits.map(hit=>hit.object.id)).size,both.hits.length,'no duplicate records');

// 2. Scope is applied to meaning hits too (kinds filter excludes everything here).
const scoped=await unifiedMemorySearch(deps,{query:'oil tanker',kinds:['event'],limit:5});
assert.equal(scoped.hits.length,0,'scope filters both lanes');
assert.ok(catalogCalls.some(call=>call.objectIds&&call.kinds?.[0]==='event'),'meaning lane re-reads through the scoped catalog');

// 3. Similar records reuse stored vectors (no model call) and exclude the seed.
let modelCalls=0;
const countingIndexer=new EmbeddingIndexer((indexer as any).store,{...provider,embed:async(inputs,signal)=>{modelCalls+=inputs.length;return provider.embed(inputs,signal);}},port);
const similar=await unifiedMemorySearch({...deps,semantic:countingIndexer},{similarTo:'obj-chip',limit:5});
assert.equal(modelCalls,0,'similar-records lookup makes no model call');
assert.ok(!similar.hits.some(hit=>hit.object.id==='obj-chip'),'seed record excluded');
assert.equal(similar.lanes.keyword,'skipped');

// Seed policy is checked before reading its vectors, not just for returned hits.
let seedReads=0;
const seedProbe={enabled:true,search:async()=>[],similar:()=>{seedReads++;return [];}};
assert.deepEqual((await unifiedMemorySearch({...deps,semantic:seedProbe},{similarTo:'obj-private'})).hits,[]);
assert.equal(seedReads,0,'policy-hidden seed cannot be used as a semantic probe');
assert.deepEqual((await unifiedMemorySearch({...deps,semantic:seedProbe},{similarTo:'deleted-seed'})).hits,[]);
assert.equal(seedReads,0,'unknown seed does not reach stored vectors');
await unifiedMemorySearch({...deps,semantic:seedProbe},{similarTo:'obj-chip'});
assert.equal(seedReads,1,'an eligible seed still reaches the shared index');

// Both source withdrawal and a changed revision invalidate the seed immediately.
const chipSource=sources.get('src-chip')!;
chipSource.text='Changed article text awaiting reindex.';
assert.deepEqual(indexer.similar('obj-chip',{limit:5}),[],'a stale seed cannot drive recommendations');
assert.equal((await indexer.run(10)).failed,0);
sources.delete('src-chip');
assert.deepEqual(indexer.similar('obj-chip',{limit:5}),[],'a withdrawn source cannot drive recommendations');
sources.set('src-chip',chipSource);

// 4. Meaning lane off or failing never breaks keyword search.
indexer.setEnabled(false);
const off=await unifiedMemorySearch(deps,{query:'semiconductor export'});
assert.equal(off.lanes.meaning,'off');assert.equal(off.hits[0]?.object.id,'obj-chip');
indexer.setEnabled(true);
const failing=await unifiedMemorySearch({...deps,semantic:{enabled:true,search:async()=>{throw Error('model unavailable');},similar:()=>[]}},{query:'semiconductor export'});
assert.equal(failing.lanes.meaning,'failed');assert.match(failing.lanes.meaningError||'',/model unavailable/);
assert.equal(failing.hits[0]?.object.id,'obj-chip','keyword results still returned');
const keywordOnly=await unifiedMemorySearch(deps,{query:'semiconductor',mode:'keyword'});
assert.equal(keywordOnly.lanes.meaning,'skipped');

// 4a. F-061: exact record-type scope applies to both lanes before ranking.
assert.equal((await unifiedMemorySearch(deps,{query:'oil tanker',subtypes:['memo'],limit:5})).hits.length,0,'no memo records match');
assert.equal((await unifiedMemorySearch(deps,{query:'oil tanker',subtypes:['article'],limit:5})).hits[0]?.object.id,'obj-tanker');
assert.deepEqual(parseUnifiedMemorySearchInput({query:'x',subtypes:['memo','Bad Type!','report']}).subtypes,['memo','report']);

// 4b. Server-only media queries (Unified Files file search) use the same policy/redirect path.
{
 const media=await unifiedMemorySearch(deps,{media:{modality:'text',role:'query',text:'oil tanker seized Hormuz'},mode:'meaning',limit:5});
 assert.equal(media.lanes.keyword,'skipped','a media query has no keyword lane');
 assert.ok(media.hits.length&&!media.hits.some(hit=>hit.object.id==='obj-private'||hit.object.id==='obj-old-tanker'),'media hits obey read policy and identity redirects');
 assert.equal((parseUnifiedMemorySearchInput({query:'x',media:{modality:'text',text:'injected'}}) as any).media,undefined,'media is never accepted from request JSON');
}

// 5. Input validation and bounds.
assert.throws(()=>parseUnifiedMemorySearchInput({}),/Enter a search/);
const parsed=parseUnifiedMemorySearchInput({query:'x',kinds:['event','bogus'],modalities:'image,nope',mode:'weird',policyProfile:'nope',limit:999});
assert.deepEqual(parsed.kinds,['event']);assert.deepEqual(parsed.modalities,['image']);assert.equal(parsed.mode,'auto');assert.equal(parsed.policyProfile,undefined);
assert.equal((await unifiedMemorySearch(deps,{query:'tanker',limit:999})).hits.length<=50,true);

// 6. Agent memory_search meaning lane: scoped, excludes keyword hits, skipped for pinned scopes or when off.
{
 const {NeuralResearchSources}=await import('../src/features/ask-ai/server/research/neuralSources');
 const calls:any[]=[];
 const sources=new NeuralResearchSources({} as any,async(input)=>{calls.push(input);return unifiedMemorySearch(deps,input);});
 indexer.setEnabled(true);
 const matches=await sources.meaningMatches('oil tanker seized',{sourceIds:['src-a']},new Set(['obj-chip']));
 assert.ok(calls[0].mode==='meaning'&&calls[0].policyProfile==='investigative'&&calls[0].sourceIds[0]==='src-a','scope and policy pass through');
 assert.ok(!matches.some(object=>object.id==='obj-chip'),'keyword hits are not repeated');
 assert.deepEqual(await sources.meaningMatches('oil tanker',{objectIds:['obj-tanker']},new Set()),[],'record-pinned investigation scopes are not widened');
 indexer.setEnabled(false);
 assert.deepEqual(await sources.meaningMatches('oil tanker',{},new Set()),[],'meaning search off adds nothing');
 indexer.setEnabled(true);
}

console.log('Unified Memory search: keyword+meaning fusion, identity redirects, read policy and scope on both lanes, model-free similar records, off/failure fallback and input bounds passed.');

// Exact map scopes survive both ranking lanes and redirects. Empty scopes do no embedding work.
const oneRecord=await unifiedMemorySearch(deps,{query:'oil tanker chip',objectIds:['obj-old-tanker']});
assert.deepEqual(oneRecord.hits.map(hit=>hit.object.id),['obj-tanker']);
const beforeEmpty=catalogCalls.length;
const emptySources=parseUnifiedMemorySearchInput({query:'oil tanker',sourceIds:[]});
assert.deepEqual(emptySources.sourceIds,[]);
assert.deepEqual((await unifiedMemorySearch(deps,emptySources)).hits,[]);
assert.deepEqual((await unifiedMemorySearch(deps,{query:'oil tanker',objectIds:[]})).hits,[]);
assert.equal(catalogCalls.length,beforeEmpty,'empty exact scope short-circuits catalog and inference');
assert.deepEqual((await unifiedMemorySearch({...deps,semantic:{enabled:true,search:async()=>{throw Error('Empty origins must not infer');},similar:()=>[]}}, {query:'oil tanker',provenance:{apps:[]}})).hits,[]);
assert.deepEqual((await unifiedMemorySearch({...deps,semantic:seedProbe},{similarTo:'obj-chip',objectIds:['obj-tanker']})).hits,[],'a seed outside the exact boundary cannot probe vectors');

// F-058: a weaker match from the selected app must survive a dense group of
// closer hits owned by a similarly named app.
{
 const db = new Database(':memory:');
 try {
  db.exec("CREATE TABLE intel_world_memory_sources(id TEXT PRIMARY KEY, source_app TEXT, deleted_at TEXT, sensitivity TEXT NOT NULL DEFAULT 'public', metadata_json TEXT NOT NULL DEFAULT '{}')");
  const saveSource = db.prepare('INSERT INTO intel_world_memory_sources(id,source_app) VALUES(?,?)');
  const scopedStore = new EmbeddingIndexStore(db,provider.contract);
  const close = new Float32Array(provider.contract.dimensions);
  close[0] = 1;
  const weaker = new Float32Array(provider.contract.dimensions);
  weaker[0] = .8;
  weaker[1] = .6;
  const appObjects = new Map<string,{item:WorldMemoryObject;app:string}>();
  function addAppRecord(id:string,app:string,vector:Float32Array) {
   saveSource.run(id,app);
   appObjects.set(id,{item:object(id,'Harbor observations '+id,'Source observations about the harbor.'),app});
   scopedStore.upsert({sourceId:id,sourceRevision:'current',objectIds:[id],targetKind:'chunk',targetId:id,modality:'text',locator:{},contentSha256:id},vector);
   scopedStore.finishSource(id,'current','complete');
  }
  for(let i=0;i<32;i++)addAppRecord('lookalike-'+i,'analytics-import',close);
  addAppRecord('wanted','analytics',weaker);
  const scopedIndexer = new EmbeddingIndexer(scopedStore,{...provider,embed:async()=>[close]},{
   ...port,activeSourceIds:ids=>new Set(ids),sourceVersions:ids=>new Map(ids.map(id=>[id,'current'])),
  });
  scopedIndexer.setEnabled(true);
  const scopedDeps:UnifiedMemorySearchDeps = {
   semantic:scopedIndexer,
   resolveRedirects:ids=>new Map(ids.filter(id=>appObjects.has(id)).map(id=>[id,id])),
   catalog:async query=>{
    const ids=query.objectIds as string[]|undefined;
    const scope=query.provenance as {app?:string}|undefined;
    const rows=[...appObjects].filter(([id,row])=>(!ids||ids.includes(id))&&(!scope?.app||row.app===scope.app));
    return {objects:rows.map(([,row])=>row.item),relations:[],graphRevision:7} as any;
   },
  };
  const query = {query:'Harbor observations',mode:'meaning' as const,limit:1};
  assert.match((await unifiedMemorySearch(scopedDeps,query)).hits[0].object.id,/^lookalike-/);
  assert.deepEqual((await unifiedMemorySearch(scopedDeps,{...query,provenance:{app:'analytics'}})).hits.map(hit=>hit.object.id),['wanted']);
  assert.deepEqual((await unifiedMemorySearch(scopedDeps,{...query,sourceIds:['wanted']})).hits.map(hit=>hit.object.id),['wanted']);
  assert.equal(scopedStore.objectVectors('wanted',16,{provenance:{app:'analytics-import'}}).length,0);
  assert.equal(scopedStore.objectVectors('wanted',16,{provenance:{app:'analytics'}}).length,1);
  // Indexing locally can include these sources. The narrower cloud scope
  // must exclude them before ranking, even when an object read can succeed.
  // Private (sensitive) and local-only: the one local_only kind cloud models still may not read (owner, 3 Dec 2026).
  db.prepare("UPDATE intel_world_memory_sources SET metadata_json=?, sensitivity='sensitive' WHERE source_app='analytics-import'")
   .run(JSON.stringify({policyEnvelope:{modelProcessing:'local_only'}}));
  assert.match((await unifiedMemorySearch(scopedDeps,{...query,modelUse:'local'})).hits[0].object.id,/^lookalike-/);
  assert.deepEqual((await unifiedMemorySearch(scopedDeps,{...query,modelUse:'cloud'})).hits.map(hit=>hit.object.id),['wanted']);
  assert.equal(scopedStore.objectVectors('lookalike-0',16,{modelUse:'cloud'}).length,0);
 } finally {
  db.close();
 }
}
