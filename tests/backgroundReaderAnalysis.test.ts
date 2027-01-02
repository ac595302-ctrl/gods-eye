import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { ResearchEngine, ResearchEngineRun } from '../src/shared/externalResearch';
const root=await mkdtemp(path.join(os.tmpdir(),'gods-eye-background-reader-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const [{IntelRuntimeStore},{ResearchService},{ResearchMemoryRetention},{ReaderAnalysisStore,readerAnalysisKey},{BackgroundReaderAnalysis},{sourceJobQuotaAvailable},{FeedRetention}]=await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/ask-ai/server/research/researchService'),import('../src/features/ask-ai/server/research/researchMemory'),import('../src/features/article-reader/server/analysisStore'),import('../src/features/article-reader/server/backgroundAnalysis'),import('../src/features/ask-ai/server/research/sourceJobQuota'),import('../src/platform/memory/server/storage/feedRetention')]);
const memory=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
// Exercise real database pressure accounting with a deterministic free-space reading.
// This source-to-response fixture must also run on hosts below the production disk reserve.
const retention = new FeedRetention((memory as any).db, memory, () => 30e9);
memory.feedRetention.pressure = retention.pressure.bind(retention);
const text='Mira Solano chairs the Harbor Council. The council reopened the eastern pier on October 1, 2026. '+ 'The public inspection report describes repaired beams and a phased reopening. '.repeat(12);
let calls=0,fetches=0,held=false,cancelled=false,quota:boolean|undefined;let release:(()=>void)|undefined;
const engine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna',efforts:['low','medium']}]}),dispose:async()=>{},run:async(input:ResearchEngineRun)=>{
  calls++;quota=input.minimumRemainingPercent===5;
  if(held)await new Promise<void>((resolve,reject)=>{release=resolve;input.signal.addEventListener('abort',()=>{cancelled=true;reject(Error('cancelled'));},{once:true});});
  const full={strategicImpact:['Reopening could shorten deliveries; inference.'],entityRadar:[{name:'Mira Solano',type:'person',description:'Reported chair.'}],chronology:[],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Not assessed.',secondaryRisks:[],mitigation:'Verify the report.'},knowledge:{synopsis:'The council reopened the pier.',entities:[{localRef:'council',name:'Harbor Council',type:'organization',role:'Port authority',evidenceRefs:['e1']},{localRef:'mira',name:'Mira Solano',type:'person',role:'Harbor Council chair',identifiers:[{scheme:'wikidata',value:'Q999999998'}],evidenceRefs:['e1'],confidence:.99},{localRef:'invented',name:'Fictional Stranger',type:'person',evidenceRefs:['e1']}],events:[{localRef:'opening',label:'Eastern pier reopening',description:'The council reopened the eastern pier.',time:'October 1, 2026',status:'reported',participantRefs:[{entityRef:'mira',role:'chair'}],evidenceRefs:['e2']}],connections:[{localRef:'chairs',sourceRef:'mira',targetRef:'council',predicate:'chairs',direction:'directed',context:'The source identifies the council chair.',evidenceRefs:['e1']}],evidence:[{localRef:'e2',quote:'The council reopened the eastern pier on October 1, 2026.',sourceField:'body',supports:['opening']},{localRef:'e1',quote:'Mira Solano chairs the Harbor Council.',sourceField:'body',supports:['mira']}]}};
  const prompt=JSON.parse(input.prompt);return JSON.stringify(prompt.articles?{articles:prompt.articles.map((row:{id:string})=>({id:row.id,knowledge:full.knowledge}))}:full);
}} as unknown as ResearchEngine;
const service=new ResearchService({engines:[engine],memoryRetention:new ResearchMemoryRetention(memory),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'',invoke:async()=>{throw Error('No tools');}});
let cache=new ReaderAnalysisStore(path.join(root,'analysis.sqlite'));
let runtime=new BackgroundReaderAnalysis({service,memory,cache,publisherText:async()=>{fetches++;return text;},resourceAvailable:async()=>true});
service.registerBackgroundSourceWork(runtime);
let n=0;
function publication() {
  const observed=memory.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-background-reader',url:`https://example.com/background/${++n}`,title:'Harbor council update '+n,summary:'Public pier update.',publisher:'Fixture News',topic:'WORLD'});
  memory.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic background qualification.'});
  memory.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Test source to Reader to Memory.'});
  return observed;
}
try {
  const first=publication();
  await runtime.tick();assert.equal(calls,0);assert.equal(fetches,0,'disabled means no publisher fetches either');
  assert.equal(runtime.status().settings.enabled,false);
  cache.configure({...cache.settings(),windowCalls:1});
  assert.equal(cache.allowance({resetAt:100,usedPercent:20},true),true);
  assert.equal(cache.allowance({resetAt:100,usedPercent:20},true),false,'one inference reservation per five-hour window');
  assert.equal(cache.allowance({resetAt:100,usedPercent:21.99}),true);
  assert.equal(cache.allowance({resetAt:100,usedPercent:22}),false,'two reported points close the budget');
  assert.equal(cache.allowance({resetAt:101,usedPercent:0},true),true,'a real new reset window gets a new reservation');
  assert.equal(memory.readerAnalysisSources({projectionId:first.projection.id}).length,1,'uses admitted public source and actual policy');
  await runtime.configure({enabled:true,model:'gpt-6-luna',effort:'low',dailyCalls:1});
  await runtime.tick();assert.equal(calls,1);assert.equal(fetches,1);assert.equal(quota,true);assert.equal(runtime.status().counts.completed,1);
  assert.equal(runtime.status().today.calls,1);
  const result=runtime.readRevision(first.revision.id,'https://example.com/background/1');assert.ok(result);assert.equal(result.cache.hit,true);assert.equal(result.entityProjection.entities,2);
  assert.equal(result.entityProjection.events,1);assert.equal(result.entityProjection.connections,1);
  {
    // F-048: projected records link to each other, not only to the article.
    const objects=memory.listWorldMemoryObjects({limit:200,policyProfile:'operator-catalog'}).objects;
    const mira=objects.find(row=>row.displayLabel==='Mira Solano'),council=objects.find(row=>row.displayLabel==='Harbor Council'),opening=objects.find(row=>row.kind==='event'&&row.displayLabel==='Eastern pier reopening');
    assert.ok(mira&&council&&opening,'entities and event are canonical records');
    const relations=memory.listWorldMemoryRelations({limit:500} as any) as any;
    const rows:any[]=Array.isArray(relations)?relations:relations.relations||[];
    const between=(from:string,to:string)=>rows.filter(row=>(row.sourceObjectId||row.sourceId)===from&&(row.targetObjectId||row.targetId)===to);
    assert.ok(between(mira!.id,opening!.id).some(row=>row.relationType==='participates_in'),'participant links to its reported event');
    assert.ok(between(mira!.id,council!.id).length===1,'a reported connection becomes a direct, evidence-backed link between the two entities');
  }
  const durable=memory.readReaderAnalysis({revisionId:first.revision.id});assert.ok(durable);assert.equal(durable.result.analysisDepth,'extraction');
  const detail=memory.readMemoryRecord({id:durable.result.memoryRetention!.objectId!});assert.ok(detail);assert.equal(detail.analysis?.knowledge.synopsis,result.knowledge.synopsis);assert.equal(detail.sources.length,1);assert.equal(detail.sources[0].source.id,memory.readerAnalysisSources({revisionId:first.revision.id})[0].sourceId);assert.equal(detail.object.id,memory.readerAnalysisSources({revisionId:first.revision.id})[0].articleObjectId,'analysis enriches its original publication');assert.ok(durable.result.memoryRetention!.analysisVersionId);assert.ok(detail.chunks.length,'full source spans are inspectable');
  const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');const reads=new WorldMemoryReadService(memory);try{const fromWorker=await reads.record({id:detail.object.id});assert.equal(fromWorker?.object.id,detail.object.id);assert.equal(fromWorker?.analysis?.knowledge.synopsis,result.knowledge.synopsis);}finally{reads.close();}
  const beforeRetain=memory.listWorldMemoryObjects({limit:100,policyProfile:'operator-catalog'}).objects;
  assert.equal(beforeRetain.filter(row=>row.subtype==='research_analysis'&&String(row.metadata.policy).startsWith('canonical-reader')).length,0,'paid extraction adds no duplicate article/analysis graph node');
  const replaySource=memory.readerAnalysisSources({revisionId:first.revision.id})[0];
  const replay=memory.retainReaderAnalysis(replaySource,durable.input,durable.result);
  assert.equal(replay.objectId,replaySource.articleObjectId);assert.equal(replay.analysisVersionId,durable.result.memoryRetention!.analysisVersionId);assert.equal(replay.reusedCount,1);
  assert.equal(memory.listWorldMemoryObjects({limit:100,policyProfile:'operator-catalog'}).objects.length,beforeRetain.length);
  const events=memory.listWorldMemoryObjects({query:'Eastern pier reopening',limit:20,policyProfile:'investigative'}).objects.filter(item=>item.kind==='event');assert.equal(events.length,1);assert.equal(events[0].epistemicClass,'model_inference');
  const claims=memory.listWorldMemoryObjects({query:'Mira Solano chairs Harbor Council',limit:20,policyProfile:'investigative'}).objects.filter(item=>item.subtype==='reader_relation_claim');assert.equal(claims.length,1);
  const people=memory.listWorldMemoryObjects({query:'Mira Solano',limit:20,policyProfile:'investigative'}).objects.filter(item=>item.kind==='entity');
  assert.equal(people.length,1);assert.equal(people[0].subtype,'person');assert.equal(people[0].epistemicClass,'model_inference');assert.equal(people[0].identifiers.wikidata,undefined,'model-invented anchor is not accepted');
  assert.equal(memory.listWorldMemoryObjects({query:'Fictional Stranger',limit:20,policyProfile:'investigative'}).objects.filter(item=>item.kind==='entity').length,0,'name absent from located source evidence is not projected as an entity');
  const input={model:'gpt-6-luna',effort:'low',title:first.revision.title,url:'https://example.com/background/1',publisher:'Fixture News',publishedAt:first.revision.publishedAt||undefined,content:text};
  assert.equal(runtime.lookup(input,true)?.cache.hit,true,JSON.stringify({input,cached:cache.byRevision(first.revision.id)?.input}));assert.equal(readerAnalysisKey(input),readerAnalysisKey({...input,content:text.replaceAll(' ','  ')}));
  assert.equal((await runtime.prepared(input,new AbortController().signal))?.analysisDepth,'extraction');assert.equal(calls,1,'opening Reader reuses extraction without a deeper paid call');
  const second=publication();await runtime.tick();assert.equal(calls,1);assert.equal(runtime.status().state,'budget');
  memory.approveWorldMemoryEntityAlias(people[0].id,'Mira Solano');
  const secondSource=memory.readerAnalysisSources({projectionId:second.projection.id})[0];
  const reused=memory.projectReaderEntities(secondSource,input,result);
  assert.equal(reused.reused,1,'uses the existing reviewed alias owner for cross-publication identity');
  assert.equal(memory.listWorldMemoryObjects({query:'Mira Solano',limit:20,policyProfile:'investigative'}).objects.filter(item=>item.kind==='entity').length,1);
  const {normalizeKnowledgeExtractionPacket}=await import('../src/features/article-reader/runtime/readerKnowledgePacket');
  const ambiguousText='Alex Smith is a baker. Another Alex Smith is a teacher.';
  const sameNames=normalizeKnowledgeExtractionPacket({entities:[{localRef:'baker',name:'Alex Smith',type:'person',role:'baker',evidenceRefs:['b']},{localRef:'teacher',name:'Alex Smith',type:'person',role:'teacher',evidenceRefs:['t']}],evidence:[{localRef:'b',quote:'Alex Smith is a baker.',sourceField:'body',supports:['baker']},{localRef:'t',quote:'Another Alex Smith is a teacher.',sourceField:'body',supports:['teacher']}]},{kind:'article',title:'Namesakes',content:ambiguousText,url:input.url});
  assert.equal(sameNames.entities.length,2);assert.notEqual(sameNames.entities[0].id,sameNames.entities[1].id,'same written name is not a merge proof');
  assert.equal(sourceJobQuotaAvailable({rateLimits:{primary:{usedPercent:94},secondary:{usedPercent:20}}},5),true);
  assert.equal(sourceJobQuotaAvailable({rateLimits:{primary:{usedPercent:95},secondary:{usedPercent:20}}},5),false);
  assert.equal(sourceJobQuotaAvailable({rateLimits:{primary:{usedPercent:0}}},5),false,'missing quota fails closed');
  memory.reviewCanonicalNewsProjection(first.projection.id,{decision:'revoke',reason:'Withdraw test article.'});
  assert.equal(runtime.readRevision(first.revision.id,'https://example.com/background/1'),null);assert.equal(runtime.lookup(input),null,'cache cannot bypass withdrawn source');
  await runtime.dispose();
  cache=new ReaderAnalysisStore(path.join(root,'analysis.sqlite'));
  runtime=new BackgroundReaderAnalysis({service,memory,cache,publisherText:async()=>text,resourceAvailable:async()=>true});service.registerBackgroundSourceWork(runtime);
  assert.equal(runtime.status().today.calls,1,'restart preserves call reservations');
  assert.equal(runtime.status().counts.completed,1,'restart preserves completed jobs');
  const bytes=await readFile(path.join(root,'analysis.sqlite'));assert.equal(bytes.includes(Buffer.from('Mira Solano chairs')),false,'cached publisher bodies and summaries are encrypted');
  await runtime.configure({enabled:true,model:'gpt-6-luna',effort:'low',dailyCalls:4});
  held=true;const overlapTask=runtime.tick();
  const until=Date.now()+3000;while(calls<2&&Date.now()<until)await new Promise(r=>setTimeout(r,10));assert.equal(calls,2);
  const secondInput={...input,title:second.revision.title,url:'https://example.com/background/2'};
  const detachedOwner=new AbortController();const detached=runtime.prepared(secondInput,detachedOwner.signal);detachedOwner.abort();await assert.rejects(detached);
  assert.equal(cancelled,false,'closing Reader only cancels its wait');
  const prepared=runtime.prepared(secondInput,new AbortController().signal);
  const foreground=runtime.analyze(secondInput,new AbortController().signal);
  release!();held=false;await overlapTask;
  assert.equal((await prepared)?.cache.hit,true);assert.equal((await foreground).cache.hit,true);assert.equal(calls,2,'opening and analyzing matching in-flight work share one model call');
  await runtime.dispose();cache=new ReaderAnalysisStore(path.join(root,'analysis.sqlite'));
  runtime=new BackgroundReaderAnalysis({service,memory,cache,publisherText:async()=>text,resourceAvailable:async()=>true});service.registerBackgroundSourceWork(runtime);
  publication();held=true;const task=runtime.tick();
  const cancelUntil=Date.now()+3000;while(calls<3&&Date.now()<cancelUntil)await new Promise(r=>setTimeout(r,10));assert.equal(calls,3);
  await runtime.configure({enabled:false,model:'gpt-6-luna',effort:'low',dailyCalls:4});await task;
  assert.equal(cancelled,true);assert.equal(runtime.status().counts.interrupted,1);assert.equal(runtime.status().today.calls,3,'cancelled dispatch still costs a reservation');
  held=false;await runtime.tick();assert.equal(calls,3);
  const fourth=publication(),fourthInput={...input,title:fourth.revision.title,url:'https://example.com/background/4'};
  const retain=memory.retainReaderAnalysis;
  memory.retainReaderAnalysis=()=>{throw Error('Synthetic local Memory capacity refusal.');};
  const completed=await runtime.analyze(fourthInput,new AbortController().signal);
  assert.equal(calls,4);assert.match(completed.entityProjectionError||'',/retained locally/);
  assert.ok(cache.get(readerAnalysisKey(fourthInput)),'manual paid output survives canonical retention failure');
  memory.retainReaderAnalysis=retain;
  await runtime.retry();assert.equal(calls,4,'retrying failed retention performs no new inference');
  assert.ok(memory.readReaderAnalysis({revisionId:fourth.revision.id}));
  // F-048: an opened article that is not yet canonical.
  const paused=await runtime.analyze({...input,title:'Harbor council opened page',url:'https://example.com/opened/paused'},new AbortController().signal,false,false);
  assert.match(paused.entityProjectionError||'',/Automatic Memory delivery is paused/,'paused delivery is reported honestly');
  assert.equal(paused.entityProjection,undefined,'paused delivery projects no entities');
  const openedInput={...input,title:'Harbor council opened page',url:'https://example.com/opened/delivered'};
  const delivered=await runtime.analyze(openedInput,new AbortController().signal,false,true);
  assert.equal(delivered.entityProjectionError,undefined,'delivery on: no text-only fallback');
  assert.ok((delivered.entityProjection?.entities||0)>=2,'opened article analysis projects its entities into Memory');
  const openedSource=memory.readerAnalysisSources({url:'https://example.com/opened/delivered'})[0];
  assert.ok(openedSource,'the opened article became a canonical, projected article');
  assert.ok(memory.readReaderAnalysis({revisionId:openedSource.revisionId}),'analysis is attached to the canonical article revision');
  const callsBeforeAttach=calls;
  const attached=await runtime.analyze({...input,title:'Harbor council opened page',url:'https://example.com/opened/paused'},new AbortController().signal,false,true);
  assert.equal(calls,callsBeforeAttach,'attaching an earlier text-only analysis makes no model call');
  assert.ok((attached.entityProjection?.entities||0)>=2,'turning delivery on attaches the earlier analysis on the next Analyze');
  // Non-Codex Reader providers: same canonical path, quotes re-verified server-side, no model call.
  const {memoryRetention:_r,entityProjection:_p,cache:_c,...clientAnalysis}=delivered as any;
  const clientSource={...input,model:'gemini-reader',effort:'client',title:'Client provider page',url:'https://example.com/opened/client'};
  const callsBeforeClient=calls;
  const retainedClient=runtime.retainClientAnalysis(clientSource,clientAnalysis,true);
  assert.equal(calls,callsBeforeClient,'retaining a client analysis makes no model call');
  assert.equal(retainedClient.status,'retained');assert.ok(((retainedClient as any).entityProjection?.entities||0)>=2,'client analysis projects source-supported entities');
  const clientArticle=memory.readerAnalysisSources({url:clientSource.url})[0];
  const trusted=memory.readReaderAnalysis({revisionId:clientArticle.revisionId})!.result;
  assert.notEqual(trusted.knowledge.source.id,clientAnalysis.knowledge.source.id,'source identity is recomputed for this URL');
  assert.equal(trusted.knowledge.provenance.modelRoute,'reader-client:gemini-reader');
  const tampered=structuredClone(clientAnalysis);
  tampered.knowledge.source={id:'forged-source',contentHash:'forged-hash'};
  tampered.knowledge.evidence=tampered.knowledge.evidence.map((item:any)=>({...item,verified:false,start:999999,end:-1}));
  const checkedInput={...clientSource,title:'Recomputed source',url:'https://example.com/opened/recomputed'};
  const checked=runtime.retainClientAnalysis(checkedInput,tampered,true);
  assert.ok(((checked as any).entityProjection?.entities||0)>=2,'client flags cannot suppress valid literal evidence');
  const checkedArticle=memory.readerAnalysisSources({url:checkedInput.url})[0];
  const checkedPacket=memory.readReaderAnalysis({revisionId:checkedArticle.revisionId})!.result.knowledge;
  assert.notEqual(checkedPacket.source.contentHash,'forged-hash');
  for(const item of checkedPacket.evidence.filter((row:any)=>row.verified)){
    const original=item.sourceField==='title'?checkedInput.title:checkedInput.content;
    assert.equal(original.slice(item.start,item.end).toLowerCase(),item.quote.toLowerCase(),'retained offsets point to the literal source');
  }
  assert.doesNotThrow(()=>runtime.retainClientAnalysis({...clientSource,url:'https://example.com/opened/malformed'},{...clientAnalysis,knowledge:{...clientAnalysis.knowledge,entities:[null,{},3],evidence:[null,{},4],events:[null],connections:[null]}},true),'malformed nested items are bounded and discarded instead of crashing');
  const forged={...clientAnalysis,knowledge:{...clientAnalysis.knowledge,evidence:clientAnalysis.knowledge.evidence.map((item:any)=>({...item,quote:'Fabricated sentence absent from the publisher text.'}))}};
  const forgedResult=runtime.retainClientAnalysis({...clientSource,title:'Forged quote page',url:'https://example.com/opened/forged'},forged,true);
  assert.equal((forgedResult as any).entityProjection?.entities||0,0,'quotes absent from the publisher text cannot project entities');
  const pausedClient=runtime.retainClientAnalysis({...clientSource,url:'https://example.com/opened/client-paused'},clientAnalysis,false) as any;
  assert.equal(pausedClient.status,'delivery-paused');
  // 18 Dec 2026: a page that is not a canonical article keeps its analysis as one text record on the server, as the
  // Codex path does, instead of nothing here and a parallel client 'wm_reader_' source.
  assert.equal(pausedClient.memoryRetention?.status,'retained',JSON.stringify(pausedClient.memoryRetention));
  const textOnly=memory.readMemoryRecord({id:pausedClient.memoryRetention.objectId})!;
  assert.ok(textOnly,'the text-only analysis is a canonical record');
  assert.match(textOnly.object.description||'',/Article analysis · Client provider page/);
  assert.deepEqual([...new Set(textOnly.sources.map((row:any)=>row.source.sourceApp))],['research'],'kept by the research owner, not a Reader-owned source:'+JSON.stringify(textOnly.sources.map((row:any)=>[row.source.id,row.source.sourceApp])));
  assert.equal(memory.listWorldMemoryObjects({query:'client-paused',limit:50,policyProfile:'operator-catalog'} as any).objects.filter((row:any)=>row.kind==='article').length,0,'paused delivery admits no article');
  const again=runtime.lookup({...clientSource,url:'https://example.com/opened/client-paused'}) as any;
  assert.equal(again?.memoryRetention?.objectId,pausedClient.memoryRetention.objectId,'the Reader finds the kept analysis again for the same selection (no model call)');
  assert.equal(again?.entityProjectionError,undefined,'the cached copy is not marked projection-pending, so it cannot fill the pending capacity');
  assert.throws(()=>runtime.retainClientAnalysis(clientSource,{strategicImpact:['x']},true),/not a complete Reader analysis/);
} finally { await service.dispose(); memory.close(); await rm(root,{recursive:true,force:true}); }
console.log('Background Reader: source→model→cached Reader→generic person projection, budget, restart, encryption, withdrawal and cancellation passed.');
