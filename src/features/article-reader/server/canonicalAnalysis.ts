import type Database from 'better-sqlite3';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import {readerAnalysisHash,readerAnalysisKey,type AnalysisCacheEntry} from './analysisStore';
import {readerAnalysisSources,type ReaderAnalysisSource} from './analysisSources';
import type {ReaderSummary,ReaderSummaryInput} from './readerSummary';

export const CANONICAL_READER_POLICY='canonical-reader-analysis/v3';
export function canonicalAnalysisIdentity(source:ReaderAnalysisSource,input:ReaderSummaryInput,result:ReaderSummary){
 const {memoryRetention,entityProjection,entityProjectionError,cache,execution,...content}=result;
 return 'reader_version_'+readerAnalysisHash([CANONICAL_READER_POLICY,source.revisionId,readerAnalysisKey(input,result.analysisDepth),content]).slice(0,40);
}
/** Paid output is a versioned enrichment of the existing publication. Keeping
 * versions in the canonical database does not manufacture another graph node. */
export function retainCanonicalReaderAnalysis(db:Database.Database,memory:IntelRuntimeStore,source:ReaderAnalysisSource,input:ReaderSummaryInput,result:ReaderSummary,
 encrypt:(text:string)=>{contentText:string|null;contentCiphertext:string|null;contentIv:string|null;contentTag:string|null;encryptionState:string}) {
 const receipt=db.transaction(()=>{
  const current=readerAnalysisSources(db,memory,{projectionId:source.projectionId})[0];
  if(!current||current.revisionId!==source.revisionId||current.sourceId!==source.sourceId||current.articleObjectId!==source.articleObjectId)throw Error('Source changed before analysis retention.');
  const versionId=canonicalAnalysisIdentity(source,input,result),key=readerAnalysisKey(input,result.analysisDepth),depth=result.analysisDepth||'full';
  const old=db.prepare('SELECT version_id FROM intel_reader_article_analysis WHERE version_id=?').get(versionId);
  const receipt={status:'retained' as const,objectId:source.articleObjectId,analysisVersionId:versionId,sourceCount:1,reusedCount:old?1:0};
  const payload=JSON.stringify({input,result:{...result,memoryRetention:receipt},projectionId:source.projectionId,revisionId:source.revisionId} satisfies AnalysisCacheEntry),bytes=Buffer.byteLength(payload);
  if(bytes>180000)throw Error('Analysis retention exceeds its per-record limit.');
  const usage=db.prepare(`SELECT (SELECT coalesce(sum(byte_size),0) FROM intel_reader_article_analysis WHERE version_id!=?)+(SELECT coalesce(sum(byte_size),0) FROM intel_reader_analysis_versions) bytes`).get(versionId)as{bytes:number};
  if(usage.bytes+bytes>256*1024*1024)throw Error('Retained analysis storage is full. Export and review retained records; no paid result was evicted.');
  const body=encrypt(payload),at=new Date().toISOString();
  db.prepare(`INSERT INTO intel_reader_article_analysis(version_id,article_object_id,source_id,revision_id,cache_key,depth,byte_size,content_text,content_ciphertext,content_iv,content_tag,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(version_id) DO UPDATE SET content_text=excluded.content_text,content_ciphertext=excluded.content_ciphertext,content_iv=excluded.content_iv,content_tag=excluded.content_tag,byte_size=excluded.byte_size`).run(versionId,source.articleObjectId,source.sourceId,source.revisionId,key,depth,bytes,body.contentText,body.contentCiphertext,body.contentIv,body.contentTag,at);
  if(!old){
   const article=memory.getWorldMemoryObject(source.articleObjectId)!;
   // A compact locator is safe to project; complete paid output stays encrypted.
   memory.upsertWorldMemoryObject({...article,metadata:{...article.metadata,readerEnrichment:{policy:CANONICAL_READER_POLICY,versionId,revisionId:source.revisionId,depth,model:input.model,effort:input.effort,updatedAt:at}}});
  }
  return receipt;
 })();
 // A result is retained only after the transaction commits. A rolled-back
 // write must leave the caller's pending paid result without a success receipt.
 result.memoryRetention=receipt;
 return receipt;
}
/** F-095: an analysis of one revision serves the article's current revision only
 * when both belong to the article's one record and the analyzed text contains every
 * word of the current receipt (for example a Feed snippet of the body the Reader
 * analyzed). A genuine edit adds text, so it never inherits an older analysis. A
 * teaser's trailing ellipsis is truncation, not text. */
export function analysisCoversRevision(analyzed:string,current:string){
 const normalize=(text:string)=>text.replace(/\s+/g,' ').trim();
 const body=normalize(analyzed),receipt=normalize(current).replace(/\s*(?:…|\.{3})$/,'');
 return Boolean(receipt)&&body.includes(receipt);
}
/** A receipt's text is its body, or its summary when the receipt carried no body (Feed). */
function receiptText(db:Database.Database,revisionId:string){
 const row=db.prepare("SELECT coalesce(nullif(trim(content),''),summary,'') text FROM intel_news_article_revisions WHERE id=?").get(revisionId)as{text:string}|undefined;
 return row?.text||'';
}
function currentArticleSource(db:Database.Database,memory:IntelRuntimeStore,revisionId:string){
 const row=db.prepare('SELECT a.current_revision_id id FROM intel_news_article_revisions r JOIN intel_news_articles a ON a.id=r.article_id WHERE r.id=?').get(revisionId)as{id?:string}|undefined;
 return row?.id?readerAnalysisSources(db,memory,{revisionId:row.id})[0]:undefined;
}
export function readCanonicalReaderAnalysis(db:Database.Database,memory:IntelRuntimeStore,query:{revisionId?:string;key?:string;objectId?:string;sourceId?:string;versionId?:string;exactRevision?:boolean},decrypt:(row:unknown)=>string):AnalysisCacheEntry|null {
 if(!query.revisionId&&!query.key&&!query.objectId&&!query.versionId)return null;
 // An article record also owns the analyses of legacy per-revision records merged into it.
 const members=query.objectId?(db.prepare(`WITH RECURSIVE m(id) AS (SELECT ? UNION SELECT r.source_object_id FROM intel_world_memory_object_redirects r JOIN m ON r.target_object_id=m.id) SELECT id FROM m LIMIT 64`).all(query.objectId)as{id:string}[]).map(row=>row.id):[];
 // Older analysis nodes remain recoverable, but ordinary discovery hides their
 // duplicate presentation. Revalidate the article and source on every read.
 const candidates:Array<{row:any;legacy:boolean;object:NonNullable<ReturnType<IntelRuntimeStore['getWorldMemoryObject']>>;head:boolean}>=[];
 for(const legacy of [false,true]){
  const table=legacy?'intel_reader_analysis_versions':'intel_reader_article_analysis';
  const target=legacy?'a.object_id':'a.article_object_id';
  const clauses=['s.deleted_at IS NULL',"s.quarantine_status='clear'"],args:string[]=[];
  if(query.revisionId){clauses.push('a.revision_id=?');args.push(query.revisionId);}
  if(query.sourceId){clauses.push('a.source_id=?');args.push(query.sourceId);}
  if(query.versionId){clauses.push(legacy?'a.object_id=?':'a.version_id=?');args.push(query.versionId);}
  if(query.key){clauses.push('a.cache_key=?');args.push(query.key);}
  if(members.length){clauses.push(`${target} IN (${members.map(()=>'?').join(',')})`);args.push(...members);}
  const rows=db.prepare(`SELECT a.* FROM ${table} a JOIN intel_world_memory_sources s ON s.id=a.source_id WHERE ${clauses.join(' AND ')} ORDER BY CASE a.depth WHEN 'full' THEN 0 ELSE 1 END,a.created_at DESC,${legacy?'a.object_id':'a.version_id'} DESC LIMIT 20`).all(...args)as any[];
  for(const row of rows){
   // Resolves a merged legacy record to the article's one record.
   const object=memory.getWorldMemoryObject(legacy?row.object_id:row.article_object_id);
   if(!object||object.reviewStatus==='rejected'||object.quarantineStatus!=='clear'||(legacy&&object.id!==row.object_id))continue;
   candidates.push({row,legacy,object,head:!legacy&&(object.metadata.readerEnrichment as {versionId?:string}|undefined)?.versionId===row.version_id});
  }
 }
 candidates.sort((a,b)=>(a.row.depth==='full'?0:1)-(b.row.depth==='full'?0:1)||Number(b.head)-Number(a.head)||String(b.row.created_at).localeCompare(String(a.row.created_at)));
 for(const {row,legacy,object}of candidates){
  let current=readerAnalysisSources(db,memory,{revisionId:row.revision_id})[0];
  const sameRevision=Boolean(current);
  if(current){if(current.sourceId!==row.source_id||(!legacy&&current.articleObjectId!==object.id))continue;}
  else if(!legacy&&!query.exactRevision){current=currentArticleSource(db,memory,row.revision_id);if(!current||current.articleObjectId!==object.id)continue;}
  else continue;
  const entry=JSON.parse(decrypt(row))as AnalysisCacheEntry;
  if(readerAnalysisKey(entry.input,entry.result.analysisDepth)!==row.cache_key)continue;
  if(query.exactRevision&&(entry.revisionId!==row.revision_id||entry.projectionId!==current.projectionId))continue;
  if(!sameRevision&&!analysisCoversRevision(entry.input.content,receiptText(db,current.revisionId)))continue;
  entry.result.memoryRetention={...entry.result.memoryRetention!,status:'retained',objectId:current.articleObjectId,analysisVersionId:legacy?row.object_id:row.version_id,sourceCount:1,reusedCount:1};
  // The analyzed revision stays named; servedFor records the current revision it covers.
  if(!sameRevision)entry.servedFor={projectionId:current.projectionId,revisionId:current.revisionId};
  return entry;
 }
 return null;
}
