import assert from 'node:assert/strict';
import {stagingBatchResult} from '../src/platform/memory/server/storage/stagingBatchPayloads';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type {ReaderSummary,ReaderSummaryInput} from '../src/features/article-reader/server/readerSummary';
import type {ResearchService} from '../src/features/ask-ai/server/research/researchService';

// F-095: a Reader-first admission and a later Feed observation of the same publication
// are separate revisions (strong revision identity is unchanged). They must extend one
// Memory record, with the Reader analysis on it; a genuine edit must not inherit it.
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-article-record-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{ReaderAnalysisStore},{BackgroundReaderAnalysis},{normalizeKnowledgeExtractionPacket},{analysisCoversRevision}]=await Promise.all([
 import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/article-reader/server/analysisStore'),import('../src/features/article-reader/server/backgroundAnalysis'),
 import('../src/features/article-reader/runtime/readerKnowledgePacket'),import('../src/features/article-reader/server/canonicalAnalysis')]);
const memory=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const cache=new ReaderAnalysisStore(path.join(root,'cache.sqlite'));
const runtime=new BackgroundReaderAnalysis({memory,cache,service:{isBusy:false} as ResearchService,publisherText:async()=>{throw Error('Unexpected publisher request');}});
const db=(memory as unknown as {db:import('better-sqlite3').Database}).db;
const body='The harbor council reopened the eastern pier after an inspection. '+'The retained report documents repaired beams and an inspection schedule. '.repeat(14).trim();
const url='https://example.test/harbor';
const input:ReaderSummaryInput={model:'synthetic-reader-client',effort:'client',title:'Harbor pier reopened',url,publisher:'Fixture News',publishedAt:'2026-10-27T15:00:00.000Z',content:body};
const admit=(provider:string,summary:string,content:string,title=input.title)=>{
 const result=memory.ingestCanonicalNewsObservation({provider,producerId:'record-'+provider,url,title,summary,content,publisher:input.publisher,publishedAt:input.publishedAt,topic:'WORLD'});
 memory.reviewCanonicalNewsProjection(result.projection.id,{decision:'approve',reason:'Synthetic receipts.'});
 memory.promoteCanonicalNewsProjection(result.projection.id,{reason:'Synthetic receipts.'});
 return result;
};
const articleRecords=(articleId:string)=>db.prepare(`SELECT id FROM intel_world_memory_objects WHERE kind='evidence' AND deleted_at IS NULL AND json_extract(metadata_json,'$.canonicalArticleId')=?`).all(articleId) as {id:string}[];
const analysis=(content:string)=>({analysisDepth:'full',strategicImpact:['Synthetic impact.'],chronology:[],entityRadar:[],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Unassessed',secondaryRisks:[],mitigation:'Review'},
 knowledge:normalizeKnowledgeExtractionPacket({synopsis:'Analysis of the publisher text.',entities:[],events:[],connections:[],evidence:[]},{kind:'article',title:input.title,content,url}),
 execution:{route:'reader-client:synthetic',effort:'client',createdAt:new Date().toISOString(),inputCharacters:content.length,outputCharacters:10,elapsedMs:0}}) as unknown as ReaderSummary;
try{
 assert.equal(analysisCoversRevision(body,'The retained report documents   repaired beams'),true,'whitespace differences do not matter');
 assert.equal(analysisCoversRevision(body,'A paragraph the analysis never read.'),false);
 assert.equal(analysisCoversRevision(body,''),false,'an empty receipt proves nothing');
 assert.equal(analysisCoversRevision(body,'The retained report documents repaired beams…'),true,'a truncated teaser is read without its ellipsis');

 // Reader first: host as provider, body slice as snippet, full body.
 const reader=admit('example.test',body.slice(0,1200),body);
 const source=memory.readerAnalysisSources({projectionId:reader.projection.id})[0];
 assert.ok(source);
 memory.retainReaderAnalysis(source,input,analysis(body));

 // Feed later: its own provider and RSS teaser, which is a passage of the body.
 const teaser='The harbor council reopened the eastern pier after an inspection.';
 // The Feed path stores its teaser as the summary and no body (canonicalNewsBridge).
 const feed=admit('Qualification News',teaser,undefined as unknown as string);
 assert.notEqual(feed.revision.id,reader.revision.id,'the Feed receipt stays its own revision');
 assert.equal(feed.article.id,reader.article.id);
 const records=articleRecords(reader.article.id);
 assert.deepEqual(records.map(row=>row.id),[source.articleObjectId],'both revisions extend the one Memory record');
 const record=memory.getWorldMemoryObject(source.articleObjectId)!;
 assert.equal(record.metadata.canonicalRevisionId,feed.revision.id,'the head names the newest revision');
 assert.equal(record.metadata.upstreamId,'canonical-news-article:'+reader.article.id);
 assert.equal(record.description,teaser,'the description follows the head revision');

 assert.equal(runtime.readRevision(feed.revision.id,url)?.knowledge.synopsis,'Analysis of the publisher text.','the Feed brief reads the analysis on the one record');
 assert.equal(runtime.lookup({...input,model:'gpt-6-luna',effort:'medium'},true)?.knowledge.synopsis,'Analysis of the publisher text.','Reader opening finds it, no model call');
 assert.equal(runtime.lookup({...input,model:'gpt-6-luna',effort:'medium',content:body+' A new paragraph.'},true),null,'different text never inherits it');
 const detail=memory.readMemoryRecord({id:source.articleObjectId})!;
 assert.equal(detail.analysis?.knowledge.synopsis,'Analysis of the publisher text.','the complete record shows the analysis');
 assert.equal(detail.sources.length,2,'the record lists both receipts as its history');
 assert.equal(detail.selectedSourceRecord?.metadata.canonicalRevisionId,feed.revision.id,'the head receipt is selected by default');
 const catalog=memory.listWorldMemoryObjects({kinds:['evidence'],limit:20,includeRelations:false,policyProfile:'operator-catalog'}).objects.filter(row=>row.metadata.canonicalArticleId===reader.article.id);
 assert.equal(catalog.length,1,'the Library shows one record');

 // An older receipt approved now but promoted after a newer one (below).
 const late=memory.ingestCanonicalNewsObservation({provider:'Slow Feed',producerId:'record-slow',url,title:input.title,summary:'Slow teaser.',content:'Slow teaser text.',publisher:input.publisher,publishedAt:input.publishedAt,topic:'WORLD'});
 memory.reviewCanonicalNewsProjection(late.projection.id,{decision:'approve',reason:'Synthetic receipts.'});

 // A genuine edit adds text: still one record, head advances, analysis is not inherited.
 const edited=admit('Qualification News','Corrected: the pier reopens Monday.','Corrected: the pier reopens Monday after a second inspection.');
 assert.equal(articleRecords(reader.article.id).length,1);
 assert.equal(memory.getWorldMemoryObject(source.articleObjectId)!.metadata.canonicalRevisionId,edited.revision.id);
 assert.equal(runtime.readRevision(edited.revision.id,url),null,'an edited publication does not inherit the older analysis');

 // An older revision promoted late adds history but never moves the head back.
 assert.ok(late.revision.revisionNumber<edited.revision.revisionNumber);
 memory.promoteCanonicalNewsProjection(late.projection.id,{reason:'Late promotion.'});
 const afterLate=memory.getWorldMemoryObject(source.articleObjectId)!;
 assert.equal(afterLate.metadata.canonicalRevisionId,edited.revision.id,'a late older revision keeps the head');
 assert.equal(afterLate.description,'Corrected: the pier reopens Monday.','and keeps the head description');
 assert.equal(articleRecords(reader.article.id).length,1);

 // Withdrawal holds: a new receipt does not revive a deleted record.
 memory.deleteWorldMemoryObject(source.articleObjectId,{reason:'operator_archived'});
 let blocked:ReturnType<typeof memory.ingestCanonicalNewsObservation>|undefined;
 assert.throws(()=>{blocked=memory.ingestCanonicalNewsObservation({provider:'Another Feed',producerId:'record-another',url,title:input.title,summary:'Another teaser.',content:'Another teaser with new text.',publisher:input.publisher,publishedAt:input.publishedAt,topic:'WORLD'});
  memory.reviewCanonicalNewsProjection(blocked.projection.id,{decision:'approve',reason:'Synthetic receipts.'});memory.promoteCanonicalNewsProjection(blocked.projection.id,{reason:'Synthetic receipts.'});},/withdrawn/);
 assert.equal(articleRecords(reader.article.id).length,0,'the withdrawn record stays withdrawn');
 const withheld=memory.getCanonicalNewsProjectionDetail(blocked!.projection.id)!;
 assert.equal(withheld.item.projection.reviewStatus,'rejected','the receipt leaves the automatic retry set');
 assert.ok(memory.getWorldMemorySourceById(withheld.item.projection.worldMemorySourceId!)?.deletedAt,'and its text is not retrievable from Memory either');

 // Backfill of the legacy shape: one record per promoted revision.
 // Before F-095 a record's key and ID came from its revision; rewrite to that shape,
 // including the promotion receipts that name the record.
 const legacy=(objectId:string,revisionId:string)=>{
  const key='upstream:evidence:canonical-news-revision:'+revisionId,id='wmobj_legacy_'+revisionId.slice(-16);
  db.pragma('foreign_keys = OFF');
  db.prepare(`UPDATE intel_world_memory_objects SET id=?,canonical_key=?,metadata_json=json_remove(json_set(metadata_json,'$.upstreamId',?,'$.canonicalRevisionId',?),'$.canonicalRevisionNumber') WHERE id=?`)
   .run(id,key,'canonical-news-revision:'+revisionId,revisionId,objectId);
  db.prepare('UPDATE intel_world_memory_promotion_decisions SET canonical_target_id=? WHERE canonical_target_id=?').run(id,objectId);
  // Receipts may be stored in the GZ1 codec: rewrite through the reader, back as the legacy plain shape.
  for(const batch of db.prepare('SELECT id,result_json,result_z FROM intel_world_memory_staging_batches').all() as any[]){
   const text=stagingBatchResult(db,batch);
   if(text?.includes(objectId))db.prepare('UPDATE intel_world_memory_staging_batches SET result_json=?,result_z=NULL WHERE id=?').run(text.split(objectId).join(id),batch.id);
  }
  db.prepare('UPDATE intel_world_memory_relations SET source_object_id=? WHERE source_object_id=?').run(id,objectId);
  db.prepare('UPDATE intel_world_memory_relations SET target_object_id=? WHERE target_object_id=?').run(id,objectId);
  db.prepare('UPDATE intel_world_memory_object_sources SET object_id=? WHERE object_id=?').run(id,objectId);
  db.pragma('foreign_keys = ON');
  assert.deepEqual(db.pragma('foreign_key_check'),[],'the simulated legacy shape is consistent');
  return id;
 };
 const otherUrl='https://example.test/legacy';
 const legacyAdmit=(provider:string,summary:string,content:string)=>{
  const result=memory.ingestCanonicalNewsObservation({provider,producerId:'legacy-'+provider,url:otherUrl,title:'Legacy bridge story',summary,content,publisher:'Fixture News',publishedAt:input.publishedAt,topic:'WORLD'});
  memory.reviewCanonicalNewsProjection(result.projection.id,{decision:'approve',reason:'Synthetic legacy.'});
  memory.promoteCanonicalNewsProjection(result.projection.id,{reason:'Synthetic legacy.'});
  const id=memory.readerAnalysisSources({projectionId:result.projection.id})[0]?.articleObjectId;
  return {result,id:id!};
 };
 const legacyBody='The bridge authority approved repairs to the north span. '+'Engineers documented the cracked bearings in the retained report. '.repeat(12).trim();
 const first=legacyAdmit('example.test',legacyBody.slice(0,1200),legacyBody);
 first.id=legacy(first.id,first.result.revision.id);
 const firstSource=memory.readerAnalysisSources({projectionId:first.result.projection.id})[0];
 memory.retainReaderAnalysis(firstSource,{...input,url:otherUrl,title:'Legacy bridge story',content:legacyBody},analysis(legacyBody));
 const second=legacyAdmit('Qualification News','The bridge authority approved repairs to the north span.','The bridge authority approved repairs to the north span.');
 assert.notEqual(second.id,first.id);
 second.id=legacy(second.id,second.result.revision.id);
 assert.equal(articleRecords(first.result.article.id).length,2,'the legacy shape has two records');
 assert.equal(memory.listWorldMemoryObjects({kinds:['evidence'],limit:50,includeRelations:false,policyProfile:'operator-catalog'}).objects.filter(row=>row.metadata.canonicalArticleId===first.result.article.id).length,1,'the catalog already hides the superseded legacy record');

 const dry=memory.consolidateCanonicalNewsArticleRecords({dryRun:true});
 assert.equal(dry.consolidated,1);assert.equal(dry.mergedRecords,1);
 assert.equal(articleRecords(first.result.article.id).length,2,'a dry run writes nothing');
 const run=memory.consolidateCanonicalNewsArticleRecords({});
 const report=run.articleReports.find(row=>row.articleId===first.result.article.id)!;
 assert.equal(report.primaryObjectId,second.id,'the head record keeps its ID');
 assert.deepEqual(articleRecords(first.result.article.id).map(row=>row.id),[second.id],'one record remains');
 assert.equal(memory.getWorldMemoryObject(first.id)?.id,second.id,'the merged ID redirects, so citations still resolve');
 const merged=memory.getWorldMemoryObject(second.id)!;
 assert.equal(merged.metadata.upstreamId,'canonical-news-article:'+first.result.article.id);
 assert.equal(memory.readMemoryRecord({id:second.id})!.analysis?.knowledge.synopsis,'Analysis of the publisher text.','the analysis of the merged record is on the one record');
 assert.equal(memory.readMemoryRecord({id:second.id})!.sources.length,2,'the merged record lists every version as history');
 assert.equal(runtime.readRevision(second.result.revision.id,otherUrl)?.knowledge.synopsis,'Analysis of the publisher text.');
 assert.equal(memory.consolidateCanonicalNewsArticleRecords({}).articles,0,'a second run finds nothing to do');
 memory.reverseWorldMemoryMerge(report.merged[0].mergeId!,{reason:'Drill: reversal stays available.'});
 assert.equal(memory.getWorldMemoryObject(first.id)?.id,first.id,'the audited merge can be reversed');
 assert.equal(articleRecords(first.result.article.id).length,2);
 const again=memory.consolidateCanonicalNewsArticleRecords({}).articleReports.find(row=>row.articleId===first.result.article.id)!;
 assert.equal(again.merged.length,1,'a reversed record can be consolidated again');
 const third=legacyAdmit('Third Feed','The bridge authority approved repairs.','The bridge authority approved repairs.');
 assert.equal(third.id,second.id,'new receipts extend the consolidated record');
 assert.throws(()=>memory.reverseWorldMemoryMerge(again.merged[0].mergeId!,{reason:'Drill.'}),/reviewed split/,'after later evidence, undo needs a reviewed split instead of overwriting it');

 // A live blog with many versions consolidates fully: provenance stays bounded (it
 // used to re-embed every earlier entry and exceed the 4 MiB journal) and the record
 // keeps the head summary instead of every version's summary.
 const blogUrl='https://example.test/live-blog';const versions:string[]=[];
 for(let index=1;index<=30;index++){
  const result=memory.ingestCanonicalNewsObservation({provider:'Live Desk',producerId:'live-'+index,url:blogUrl,title:'Harbor live updates',summary:'Update '+index+': '+'the harbor council reported progress on the pier. '.repeat(20),content:'Update '+index+' body. '+'Detailed live coverage of the pier repairs. '.repeat(60),publisher:'Fixture News',publishedAt:input.publishedAt,topic:'WORLD'});
  memory.reviewCanonicalNewsProjection(result.projection.id,{decision:'approve',reason:'Synthetic live blog.'});
  memory.promoteCanonicalNewsProjection(result.projection.id,{reason:'Synthetic live blog.'});
  const id=memory.readerAnalysisSources({projectionId:result.projection.id})[0]?.articleObjectId;
  if(id)versions.push(legacy(id,result.revision.id));
 }
 const blogArticle=(db.prepare("SELECT article_id FROM intel_news_observations WHERE normalized_url LIKE '%live-blog%' LIMIT 1").get() as {article_id:string}).article_id;
 assert.ok(articleRecords(blogArticle).length>=2,'the legacy live blog has several records');
 const blog=memory.consolidateCanonicalNewsArticleRecords({}).articleReports.find(row=>row.articleId===blogArticle)!;
 assert.equal(blog.skipped,undefined,'every version merges within the journal bound');
 assert.equal(articleRecords(blogArticle).length,1);
 const blogRecord=db.prepare('SELECT description,length(metadata_json) metadataBytes FROM intel_world_memory_objects WHERE id=?').get(blog.primaryObjectId) as {description:string;metadataBytes:number};
 assert.ok(blogRecord.description.startsWith('Update 30:'),'the record keeps its head summary');
 assert.ok(!blogRecord.description.includes('Update 29:'),'older summaries are not concatenated into it');
 assert.ok(blogRecord.metadataBytes<200_000,'merged provenance stays bounded: '+blogRecord.metadataBytes);
 assert.equal(memory.readMemoryRecord({id:blog.primaryObjectId!})!.sources.length,10,'the live blog lists its versions as history (first page of 10)');
 assert.equal(memory.readMemoryRecord({id:blog.primaryObjectId!})!.sourceHasMore,true);
 console.log('One Memory record per publication: receipts extend it, edits do not inherit analysis, withdrawal holds, and legacy duplicates merge with redirects.');
}finally{memory.close();await rm(root,{recursive:true,force:true});}
