import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
// 18 Dec 2026 (owner: "a lot of things still don't get saved to unified memory ... actually save end-to-end"): Reader
// research is tied to the article. A question goes to Intel Search with the canonical article selected (not a
// 3,000-character excerpt), an analysis from another provider is kept by the server (no parallel client source), and
// Analyze keeps the publisher source of a canonical article. No model, publisher or provider calls here.
const root=await mkdtemp(path.join(os.tmpdir(),'gods-eye-reader-article-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const [{IntelRuntimeStore},{resolveUniversalHandoff},{ResearchMemoryRetention},{canonicalArticleLaunch,publicReaderExcerpt},{intelHandoff},summary]=await Promise.all([
 import('../src/platform/memory/server/intelRuntimeStore'),import('../src/platform/memory/server/universalHandoff'),
 import('../src/features/ask-ai/server/research/researchMemory'),import('../src/features/article-reader/runtime/readerArticleLaunch'),
 import('../src/features/intel-search/ui/intelHandoff'),import('../src/features/article-reader/runtime/requestReaderSummary')]);
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
try{
 const observed=store.ingestCanonicalNewsObservation({provider:'qualification',producerId:'fixture',url:'https://example.test/harbor',title:'Harbor repair',summary:'A short feed preview.',publisher:'Fixture',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve'});store.promoteCanonicalNewsProjection(observed.projection.id);
 const article={title:'Harbor repair',link:'https://example.test/harbor',canonicalArticleId:observed.article.id,canonicalRevisionId:observed.revision.id};
 const objectId=(store.resolveCanonicalFeedReferences([{id:observed.article.id,url:''}])[0] as {objectId?:string}).objectId!;
 assert.ok(objectId,'fixture article has a canonical record');
 let resolves=0,requests:any[]=[];
 const [parent]=store.parentRecordPolicies([objectId]);
 if(!parent.live)throw Error('missing fixture source');
 const parentPin={objectId,revision:parent.revision,sources:parent.sources.map(({sourceId,version})=>({sourceId,version}))};
 const resolve=(async(records:any[],_origin:any,_signal:any,_passage:any,pin:any)=>{assert.equal(pin,true);resolves++;assert.deepEqual(records,[{articleId:observed.article.id,revisionId:observed.revision.id}]);return [{reference:records[0],objectId,article,parentPin}];}) as any;
 // The universal handoff route, answered by the real resolver over the fixture store.
 const request=(async(url:string,init:RequestInit)=>{
  requests.push({url,body:JSON.parse(String(init.body))});
  const result=resolveUniversalHandoff(store,JSON.parse(String(init.body)));
  return {ok:result.ok,status:result.ok?200:(result as any).status,json:async()=>result.ok?result.value:{error:(result as any).error}} as Response;
 }) as typeof fetch;

 // 1. A question about a canonical article: Intel Search gets the article itself as its selection.
 const launch=await canonicalArticleLaunch(article,undefined,{resolve,request});
 assert.ok(launch,'a canonical article launches through the shared handoff');
 assert.equal(launch!.type,'intel-search');
 assert.deepEqual(requests.map(row=>row.url),['/api/world-memory/handoff']);
 assert.deepEqual(requests[0].body,{version:1,origin:'article-reader',intent:'send',destination:'intel-search',records:[{objectId,expectedRevision:parentPin.revision,expectedSources:parentPin.sources}]});
 const prefill=intelHandoff({...launch!.data,question:'What changed?'})!;
 assert.equal(prefill.question,'What changed?','the operator’s question, not the handoff’s generic one');
 assert.deepEqual(prefill.memorySelection?.map(item=>item.objectId),[objectId],'Intel Search reads the canonical article (memorySelection)');
 assert.equal(prefill.memorySelection?.[0].expectedRevision,store.getWorldMemoryObject(objectId)!.revision,'pinned to the current revision');
 assert.equal('file' in prefill,false,'no excerpt file is attached in place of the record');
 assert.equal(new ResearchMemoryRetention(store).matchesSelection(prefill.memorySelection!,'intel-search'),true,
  'the research run accepts this selection, so its answer is kept with the article as parent');

 // A record ID never substitutes a different current edition for the displayed one.
 assert.ok(!publicReaderExcerpt(article));
 assert.ok(!publicReaderExcerpt({canonicalRevisionId:'orphan',link:'https://example.test/a'}));
 assert.ok(!publicReaderExcerpt({sourceType:'twitter',link:'https://example.test/a'}));
 assert.ok(publicReaderExcerpt({title:'Other',link:'https://example.test/other'}));
 const changed=async()=>[{objectId,article,reference:{},parentPin:{...parentPin,revision:parentPin.revision+1}}];
 assert.equal(await canonicalArticleLaunch({...article,canonicalObjectId:objectId},undefined,{resolve:changed as any,request}),null);
 resolves=0;requests=[];
 assert.ok(await canonicalArticleLaunch({...article,canonicalObjectId:objectId},undefined,{resolve,request}));
 assert.equal(resolves,1);assert.equal(requests.length,1);

 // 3. Nothing canonical to select: the caller sends the excerpt as before. No request is made for private sources.
 resolves=0;requests=[];
 assert.equal(await canonicalArticleLaunch({...article,sourceType:'email',canonicalObjectId:objectId},undefined,{resolve,request}),null,'an email never goes as a record from here');
 assert.equal(await canonicalArticleLaunch({...article,sourceType:'twitter'},undefined,{resolve,request}),null);
 assert.equal(await canonicalArticleLaunch({title:'Page never admitted',link:'https://example.test/other'},undefined,{resolve,request}),null);
 assert.equal(resolves+requests.length,0,'no reads for sources that have no canonical record');
 assert.equal(await canonicalArticleLaunch(article,undefined,{resolve:(async()=>{throw Error('withdrawn');}) as any,request}),null,'refused canonical reference');
 assert.equal(await canonicalArticleLaunch({...article,canonicalObjectId:'wmo_missing'},undefined,{resolve,request}),null,'refused canonical record');
 const stopped=new AbortController();stopped.abort();
 await assert.rejects(canonicalArticleLaunch(article,stopped.signal,{resolve:(async()=>{throw new DOMException('Aborted','AbortError');}) as any,request}),'a cancelled launch stays cancelled');

 // 4. Analyze keeps the publisher source of a canonical article, and only of one.
 const kept:any[]=[];const retain=(async(reference:any)=>{kept.push(reference);return {objectId,sourceId:'s',sha256:'0'.repeat(64),replayed:false};}) as any;
 assert.ok(await summary.keepAnalyzedSource(article,undefined,retain));
 assert.deepEqual(kept,[{articleId:observed.article.id,revisionId:observed.revision.id}]);
 assert.equal(await summary.keepAnalyzedSource({...article,sourceType:'email'},undefined,retain),null);
 assert.equal(await summary.keepAnalyzedSource({sourceType:'article'},undefined,retain),null,'a page never admitted');
 assert.equal(kept.length,1,'emails and pages without a canonical record keep nothing here');
 assert.equal(await summary.keepAnalyzedSource(article,undefined,(async()=>{throw Error('409');}) as any),null,'a failed keep leaves the analysis alone');

 // 5. Another provider's analysis: what the server kept is reported, and nothing kept is never called saved.
 const source={title:'Harbor repair',url:'https://example.test/harbor',publisher:'Fixture',content:'x'.repeat(500)};
 const answer=(body:unknown,status=200)=>(globalThis.fetch=(async()=>({ok:status<400,status,json:async()=>body})) as any);
 const original=globalThis.fetch;
 try{
  answer({status:'not-canonical',memoryRetention:{status:'retained',objectId:'wmo_text',sourceCount:1,reusedCount:0}});
  const textOnly=await summary.retainClientReaderAnalysis('reader',source,{knowledge:{}} as any,new AbortController().signal);
  assert.equal((textOnly as any).memoryRetention.status,'retained');assert.match(textOnly.entityProjectionError||'',/saved as text only/);
  answer({status:'delivery-paused'});
  const none=await summary.retainClientReaderAnalysis('reader',source,{} as any,new AbortController().signal);
  assert.equal(none.entityProjectionError,summary.READER_ANALYSIS_NOT_SAVED,'an older server that kept nothing is not reported as saved');
  answer({error:'The analysis is not a complete Reader analysis.'},400);
  assert.match((await summary.retainClientReaderAnalysis('reader',source,{} as any,new AbortController().signal)).entityProjectionError||'',/not a complete Reader analysis\. This analysis is shown here but was not saved/);
  globalThis.fetch=(async()=>{throw Error('offline');}) as any;
  assert.equal((await summary.retainClientReaderAnalysis('reader',source,{} as any,new AbortController().signal)).entityProjectionError,summary.READER_ANALYSIS_NOT_SAVED);
 }finally{globalThis.fetch=original;}
 console.log('Reader article memory: questions select the canonical article, analyses are kept by the server only, Analyze keeps the canonical source, fallbacks are honest.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
process.exit(0);
