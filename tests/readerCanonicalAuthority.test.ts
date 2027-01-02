import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type {ReaderSummary,ReaderSummaryInput} from '../src/features/article-reader/server/readerSummary';
import type {ResearchService} from '../src/features/ask-ai/server/research/researchService';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-reader-authority-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{ReaderAnalysisStore,readerAnalysisKey},{BackgroundReaderAnalysis},{normalizeKnowledgeExtractionPacket}]=await Promise.all([
 import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/article-reader/server/analysisStore'),import('../src/features/article-reader/server/backgroundAnalysis'),import('../src/features/article-reader/runtime/readerKnowledgePacket')]);
const memory=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const cache=new ReaderAnalysisStore(path.join(root,'cache.sqlite'));
// This qualification has no provider/engine. All reads and recovery must be local.
const runtime=new BackgroundReaderAnalysis({memory,cache,service:{isBusy:false} as ResearchService,publisherText:async()=>{throw Error('Unexpected publisher request');}});
const input:ReaderSummaryInput={model:'gpt-6-luna',effort:'low',title:'Harbor pier reopened',url:'https://example.test/reader-authority',publisher:'Fixture News',content:'The harbor council reopened the eastern pier after an inspection. The source reports repaired beams and a phased reopening. Public notices retain the inspection date and responsible council office for verification.'};
const publication=memory.ingestCanonicalNewsObservation({provider:'rss',producerId:'authority-fixture',url:input.url,title:input.title,summary:input.content,publisher:input.publisher,topic:'WORLD'});
memory.reviewCanonicalNewsProjection(publication.projection.id,{decision:'approve',reason:'Synthetic authority qualification.'});
memory.promoteCanonicalNewsProjection(publication.projection.id,{reason:'Synthetic authority qualification.'});
const source=memory.readerAnalysisSources({projectionId:publication.projection.id})[0];assert.ok(source);
assert.deepEqual(memory.readerAnalysisSources({revisionId:source.revisionId}), [source], 'the exact revision has the same authority as the projection');
assert.deepEqual(memory.readerAnalysisSources({url:input.url}), [source], 'the exact URL has the same authority as the projection');
assert.deepEqual(memory.readerAnalysisSources({projectionId:source.projectionId,revisionId:'missing'}), [], 'combined exact constraints must still match');
const summary=(synopsis:string):ReaderSummary=>({analysisDepth:'full',strategicImpact:[],chronology:[],entityRadar:[],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Unassessed',secondaryRisks:[],mitigation:'Review the source'},
 knowledge:normalizeKnowledgeExtractionPacket({synopsis,entities:[],events:[],connections:[],evidence:[]},{kind:'article',title:input.title,content:input.content,url:input.url}),
 execution:{route:'synthetic-no-model',effort:'low',createdAt:new Date().toISOString(),inputCharacters:input.content.length,outputCharacters:synopsis.length,elapsedMs:0}} as ReaderSummary);
try{
 const current=summary('Current canonical finding.');memory.retainReaderAnalysis(source,input,current);
 const {ReaderOwnerChanged,readerOwnerCheck}=await import('../src/features/article-reader/server/readerOwner');
 const binding={reference:{articleId:publication.article.id,revisionId:source.revisionId},url:input.url,objectId:source.articleObjectId,sourceId:source.sourceId};
 const exactInput={...input,readerOwner:binding};
 assert.equal(runtime.lookup(exactInput)?.knowledge.synopsis,'Current canonical finding.','exact selected revision may reuse its own legacy cache key');
 const wrong={...exactInput,readerOwner:{...binding,url:input.url+'?edition=incorrect'}};
 assert.equal(runtime.lookup(wrong),null);
 await assert.rejects(runtime.analyze(wrong,new AbortController().signal),ReaderOwnerChanged,'refuse before reserving or calling a model');
 const version=current.memoryRetention!.analysisVersionId!;
 assert.equal(runtime.readSavedAnalysis({id:source.articleObjectId,sourceId:source.sourceId,analysisVersion:version,url:input.url})?.analysis.knowledge.synopsis,'Current canonical finding.');
 assert.equal(runtime.readSavedAnalysis({id:source.articleObjectId,sourceId:source.sourceId,analysisVersion:'other-version',url:input.url}),null);
 const recheck=readerOwnerCheck(memory,binding,'model');
 assert.equal(recheck().source?.id,source.sourceId);
 const stale=summary('Outdated expendable cache finding.');stale.memoryRetention=current.memoryRetention;
 cache.put(readerAnalysisKey(input),{input,result:stale,projectionId:source.projectionId,revisionId:source.revisionId});
 assert.equal(runtime.lookup(input)?.knowledge.synopsis,'Current canonical finding.','canonical output must win over a conflicting same-key cache');
 assert.equal(runtime.readRevision(source.revisionId,input.url)?.knowledge.synopsis,'Current canonical finding.');
 const db=(memory as any).db;
 db.exec("CREATE TRIGGER synthetic_analysis_failure BEFORE INSERT ON intel_reader_article_analysis BEGIN SELECT RAISE(ABORT,'synthetic retention failure'); END");
 const refused=summary('A refused new result.');
 assert.throws(()=>memory.retainReaderAnalysis(source,input,refused),/synthetic retention failure/);
 assert.equal(refused.memoryRetention,undefined,'a rolled-back transaction cannot publish a retained receipt');
 const pendingInput={...input,content:input.content+' Additional publisher source detail.'};
 cache.put(readerAnalysisKey(pendingInput),{input:pendingInput,result:summary('Pending paid result.'),projectionId:source.projectionId,revisionId:source.revisionId});
 const pending=runtime.lookup(pendingInput);
 assert.equal(pending?.memoryRetention,undefined);assert.match(pending?.entityProjectionError||'',/retained locally/);
 assert.ok(cache.pendingProjection().some(item=>item.key===readerAnalysisKey(pendingInput)),'failed recovery remains in the explicit local retry queue');
 db.exec('DROP TRIGGER synthetic_analysis_failure');
 assert.equal(memory.readReaderAnalysis({key:readerAnalysisKey(input)})?.result.knowledge.synopsis,'Current canonical finding.','the prior committed result remains intact');
 await runtime.retry();
 assert.equal(runtime.lookup(pendingInput)?.memoryRetention?.status,'retained','local retry commits the pending bytes without a model or publisher request');
 // Recovery of a pre-canonical completed cache is local, source-linked and reversible.
 const legacyInput={...input,effort:'medium'};
 const legacy=summary('Legacy cache recovered into its existing publication.');
 cache.put(readerAnalysisKey(legacyInput),{input:legacyInput,result:legacy,projectionId:source.projectionId,revisionId:source.revisionId});
 assert.equal(runtime.lookup(legacyInput)?.knowledge.synopsis,legacy.knowledge.synopsis);
 assert.equal(memory.readReaderAnalysis({key:readerAnalysisKey(legacyInput)})?.result.knowledge.synopsis,legacy.knowledge.synopsis,'completed legacy cache is canonical before being served');
 const before=memory.listWorldMemoryObjects({limit:100,policyProfile:'operator-catalog'}).objects.length;
 runtime.lookup(legacyInput);assert.equal(memory.listWorldMemoryObjects({limit:100,policyProfile:'operator-catalog'}).objects.length,before,'recovery creates no additional publication/analysis node');
 memory.reviewCanonicalNewsProjection(publication.projection.id,{decision:'revoke',reason:'Synthetic withdrawal.'});
 assert.equal(runtime.lookup(input),null);assert.equal(runtime.lookup(legacyInput),null);assert.equal(runtime.readRevision(source.revisionId,input.url),null,'the cache cannot bypass canonical withdrawal');
 assert.equal(runtime.lookup(exactInput),null);assert.throws(recheck,ReaderOwnerChanged);
 // Earlier foreground Reader runs retained this format before a News projection
 // existed. Recover against the live receipt, with no expendable-cache entry.
 const {ResearchMemoryRetention}=await import('../src/features/ask-ai/server/research/researchMemory');
 const old = {...input, url:'https://example.test/old-reader', title:'Earlier harbor report'};
 const output = summary('Saved historical findings.');
 output.strategicImpact = ['Inference about the harbor.'];
 output.execution = {...output.execution, route:'codex:'+old.model, effort:old.effort};
 const keeper = new ResearchMemoryRetention(memory);
 const saved = keeper.retainCompleted({
   surface:'article-reader', engine:'codex', model:old.model, effort:old.effort,
   question:'Article analysis · '+old.title, answer:JSON.stringify(output),
   evidence:[{citation:{id:'article',provider:'news',remoteId:old.url,title:old.title,url:old.url,author:old.publisher},excerpt:old.content,coverage:'reader_supplied_publisher_text'}],
 });
 assert.equal(saved.status,'retained');
 const receipt = memory.listWorldMemoryObjects({query:old.title,limit:10,policyProfile:'operator-catalog'}).objects.find(row=>row.subtype==='research_source_receipt')!;
 const detail = memory.readMemoryRecord({id:receipt.id})!;
 assert.equal(detail.readerBody?.text, old.content);
 assert.equal(detail.analysis?.execution.route, 'codex:'+old.model);
 assert.equal(detail.analysis?.memoryRetention?.objectId, saved.objectId);
 assert.equal(detail.analysis?.knowledge.synopsis, output.knowledge.synopsis);
 assert.equal(runtime.readSavedAnalysis({id:receipt.id,sourceId:detail.selectedSource!,analysisVersion:saved.objectId!,url:old.url})?.analysis.knowledge.synopsis,output.knowledge.synopsis);
 assert.equal(memory.readMemoryRecord({id:receipt.id,sourceId:'wrong-source'})?.analysis,null);
 memory.deleteWorldMemorySource(detail.selectedSource!,{reason:'fixture source withdrawn'});
 assert.equal(memory.readMemoryRecord({id:receipt.id})?.analysis ?? null,null);
 console.log('Reader authority: canonical wins, failed writes publish no receipt, legacy cache recovers locally without duplicate nodes, withdrawal holds.');
}finally{await runtime.dispose();memory.close();await rm(root,{recursive:true,force:true});}
