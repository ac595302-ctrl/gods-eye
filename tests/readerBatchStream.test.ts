import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {ResearchEngine,ResearchEngineRun} from '../src/shared/externalResearch';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-batch-stream-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{ReaderAnalysisStore},{BackgroundReaderAnalysis},{ResearchService},{ResearchMemoryRetention}]=await Promise.all([import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/article-reader/server/analysisStore'),import('../src/features/article-reader/server/backgroundAnalysis'),import('../src/features/ask-ai/server/research/researchService'),import('../src/features/ask-ai/server/research/researchMemory')]);
const memory=new IntelRuntimeStore(path.join(root,'memory.sqlite'));const cache=new ReaderAnalysisStore(path.join(root,'queue.sqlite'));
let calls=0;let release:()=>void=()=>{};let dispatched:()=>void=()=>{};const dispatch=new Promise<void>(resolve=>{dispatched=resolve;});
const engine={id:'codex',dispose:async()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna',efforts:['low','medium']}]}),run:async(input:ResearchEngineRun)=>{
 calls++;const {articles}=JSON.parse(input.prompt);assert.equal(articles.length,8,'one call serves eight articles');dispatched();await new Promise<void>(resolve=>{release=resolve;});input.onTokenUsage?.({inputTokens:800,cachedInputTokens:80,outputTokens:400,reasoningOutputTokens:0});
 return JSON.stringify({articles:articles.map((article:{id:string;body:string},index:number)=>({id:article.id,knowledge:index===7?{synopsis:''}:{synopsis:'A reported meeting in Chicago.',entities:[{localRef:'city',name:'Chicago',type:'location',evidenceRefs:['place']}],evidence:[{localRef:'place',quote:'The council met in Chicago.',sourceField:'body',supports:['city']}]}}))});
}}as unknown as ResearchEngine;
const service=new ResearchService({engines:[engine],memoryRetention:new ResearchMemoryRetention(memory),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'',invoke:async()=>{throw Error('No tools');}});
const body='The council met in Chicago. '+'The public report describes the meeting agenda and the published minutes. '.repeat(20);
const runtime=new BackgroundReaderAnalysis({service,memory,cache,resourceAvailable:async()=>true,publisherText:async()=>body});service.registerBackgroundSourceWork(runtime);
try{
 for(let index=0;index<8;index++){
  const item=memory.ingestCanonicalNewsObservation({provider:'rss',producerId:'batch-fixture',url:'https://example.com/batch/'+index,title:'Meeting '+index,summary:body,publisher:index%2?'Small Publisher':'Large Publisher',topic:'WORLD'});memory.reviewCanonicalNewsProjection(item.projection.id,{decision:'approve',reason:'Batch test.'});memory.promoteCanonicalNewsProjection(item.projection.id,{reason:'Batch test.'});
 }
 await runtime.configure({...cache.settings(),enabled:true,batchSize:8,dailyArticles:8,dailyCalls:10,windowCalls:10});
 const candidates=memory.readerAnalysisCandidates(cache.settings());assert.equal(candidates.length,8);assert.notEqual(candidates[0].publisher,candidates[1].publisher,'balanced ordering alternates publisher ranks');
 const running=runtime.tick();await dispatch;
 const waitingSource=memory.readerAnalysisSources({revisionId:candidates[0].revisionId})[0];
 const input={model:'gpt-6-luna',effort:'low',title:waitingSource.title,publisher:waitingSource.publisher,url:waitingSource.url,publishedAt:waitingSource.publishedAt,content:body};
 const reader=runtime.prepared(input,new AbortController().signal);release();await running;assert.equal((await reader)?.analysisDepth,'extraction');assert.equal(calls,1);
 const status=runtime.status();assert.equal(status.counts.completed,7);assert.equal(status.counts.failed,1);assert.equal(status.today.articles,8);assert.equal(status.today.calls,1);assert.equal(status.today.inputTokens,800,'batch usage counted once');assert.equal(status.today.measuredBatches,1);
 const sql=new Database(memory.path,{readonly:true});try{assert.equal((sql.prepare('SELECT count(*) n FROM intel_reader_article_analysis').get()as{n:number}).n,7);assert.equal((sql.prepare('SELECT count(*) n FROM intel_world_memory_sources').get()as{n:number}).n,8,'analysis does not create additional publication/source copies');}finally{sql.close();}
 const retained=memory.readReaderAnalysis({revisionId:waitingSource.revisionId});assert.ok(retained);
 const places=memory.listWorldMemoryObjects({query:'Chicago',limit:20,policyProfile:'investigative'}).objects.filter(object=>object.subtype==='location');assert.equal(places.length,7,'unreviewed identities remain source-scoped');assert.ok(places.every(object=>(object.metadata.geography as {eventLocation?:boolean})?.eventLocation===false));
 const {exportMemoryArchive,restoreMemoryArchive}=await import('../src/platform/memory/server/memoryArchive');const backup=path.join(root,'backup');await mkdir(backup);const key=memory.worldMemoryRecallReaderContext().key!;const phrase='Synthetic batch recovery only';await exportMemoryArchive({databasePath:memory.path,directory:backup,passphrase:phrase,memoryKey:key.toString('base64')});const recovered=await restoreMemoryArchive({archive:path.join(backup,'memory.gememory'),directory:path.join(root,'recovered'),passphrase:phrase});
 const previousWorld=process.env.GODS_EYE_WORLD_MEMORY_DIR;process.env.GODS_EYE_WORLD_MEMORY_DIR=recovered.worldMemoryRoot;const restored=new IntelRuntimeStore(recovered.databasePath);try{assert.deepEqual(restored.readReaderAnalysis({revisionId:waitingSource.revisionId}),retained,'restored analysis decrypts and revalidates original identity/evidence');assert.equal(restored.readMemoryRecord({id:waitingSource.articleObjectId})?.readerBody?.text,retained.input.content,'article details reuse the retained publisher input');}finally{restored.close();process.env.GODS_EYE_WORLD_MEMORY_DIR=previousWorld;}
 const queue=new Database(path.join(root,'queue.sqlite'));queue.exec('DELETE FROM cache');queue.close();assert.equal(runtime.readRevision(waitingSource.revisionId,waitingSource.url)?.knowledge.synopsis,retained.result.knowledge.synopsis,'cache eviction cannot lose the paid result');
 await runtime.tick();assert.equal(calls,1,'article reservation ceiling applies even to partial output');
 await runtime.configure({...cache.settings(),publishers:['Missing Publisher']});assert.equal(memory.readerAnalysisCandidates(cache.settings()).length,0);
 console.log('Batch stream: eight articles/one call, publisher fairness, shared Reader wait, partial preservation, exact usage, canonical IDs/source reuse, cached geography, durable cache eviction and selection passed.');
}finally{await service.dispose();memory.close();await rm(root,{recursive:true,force:true});}
