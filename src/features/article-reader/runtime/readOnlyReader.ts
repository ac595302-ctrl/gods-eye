import type {MemoryRecord} from '../../../platform/memory/server/recordDetail';
import type {WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';
import {sourcePolicyExpiry} from '../../../platform/memory/adapter/sourcePolicy';
import {resolveNewsReferences} from '../../../shared/newsReferences';
import {getReaderBundle} from '../../../utils/readerPrefetch';
import {isPublisherChromeText} from '../contracts/readerTextQuality';
import {checkedReaderArticle,exactReaderReference,readerAddress,readerIdentityId,sameReaderAddress,type ReaderLaunchMode} from './readerLaunchIdentity';

export type ReaderReadOnlyView={title:string;publisher:string;url?:string;paragraphs:string[];label:string;objectId?:string;partial?:boolean;expiresAt?:string|null;sourceId?:string};
type ReadOnlyMode=Extract<ReaderLaunchMode,{kind:'retained'|'retained-source'|'unbound'|'exact'}>;
const text=(value:unknown)=>typeof value==='string'?value:'';
const failure=()=>Error('This retained source is unavailable or no longer matches its selected edition. Review the record in Unified Files.');

export function retainedReaderView(record:MemoryRecord,mode:Extract<ReaderLaunchMode,{kind:'retained'}>):ReaderReadOnlyView{
 const expected=mode.locator,object=record?.object,source=record?.selectedSourceRecord;
 if(!object||object.id!==expected.recordId||object.deletedAt||object.quarantineStatus!=='clear'||object.reviewStatus==='rejected'||
   !source||record.selectedSource!==source.id||source.deletedAt||source.quarantineStatus!=='clear'||source.sensitivity!=='public'||
   !['public','internal'].includes(object.sensitivity)||source.metadata.privateTurn||object.metadata.privateTurn||source.metadata.deskScope||source.metadata.deskPermits||object.metadata.deskScope||object.metadata.deskPermits||
   expected.sourceId&&expected.sourceId!==source.id||expected.sourceHash&&expected.sourceHash!==source.contentHash||
   expected.recordRevision!==undefined&&expected.recordRevision!==object.revision)throw failure();
 // If a specific source wasn't selected, only the record's sole source or
 // the server-confirmed current article head can stand for this display.
 if(!expected.sourceId&&(record.sourceHasMore||record.sources?.length!==1)&&
   !(object.metadata.canonicalRevisionId&&object.metadata.canonicalRevisionId===source.metadata.canonicalRevisionId&&
     object.metadata.canonicalArticleId===source.metadata.canonicalArticleId))throw failure();
 const policy=source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
 if(!policy||policy.version!==1||policy.approvedBy!=='server_policy_v1'||policy.sensitivity!=='public'||
   !Number.isFinite(Date.parse(policy.approvedAt))||!Array.isArray(policy.allowedApplications)||!policy.allowedApplications.length||
   !(policy.allowedApplications.includes('article-reader')||source.sourceApp==='global-feed'&&policy.allowedApplications.includes('global-feed'))||
   !['30_days','1_year','indefinite'].includes(policy.retention)||policy.expiresAt!=null&&!Number.isFinite(Date.parse(policy.expiresAt)))throw failure();
 const expiry=sourcePolicyExpiry(policy);if(expiry&&Date.parse(expiry)<=Date.now())throw failure();
 const rawParents=[source.metadata.parentRecords,source.metadata.parentRecordIds,source.metadata.parentRecordPins,object.metadata.parentRecords,object.metadata.parentRecordIds,object.metadata.parentRecordPins];
 if(rawParents.some(value=>value!==undefined&&value!==null&&(!Array.isArray(value)||value.length)))throw failure();
 const retained=record.readerSource;
 const reference=exactReaderReference({articleId:source.metadata.canonicalArticleId,revisionId:source.metadata.canonicalRevisionId});
 if(retained&&(!reference||retained.articleId!==reference.articleId||retained.revisionId!==reference.revisionId||
   retained.schema!=='gods-eye.reader-source/v1'))throw failure();
 const addresses=[retained?.sourceUrl,source.metadata.sourceUrl,source.metadata.publicSourceUrl,source.metadata.normalizedUrl,source.metadata.url].map(readerAddress).filter((v):v is string=>!!v);
 const url=mode.url?addresses.find(address=>sameReaderAddress(address,mode.url)):addresses[0];
 if(!url||mode.url&&!sameReaderAddress(url,mode.url))throw failure();
 // Text is released only from the selected source, never the potentially
 // blended description of an object supported by multiple sources.
 const paragraphs=retained?.text?[retained.text]:Array.isArray(record.chunks)?record.chunks.filter(chunk=>chunk.sourceId===source.id).map(chunk=>text(chunk.text)).filter(Boolean):[];
 if(!paragraphs.length)throw failure();
 return {title:retained?.title||source.title,publisher:retained?.publisher||text(source.metadata.publisherDisplayName).trim()||text(source.metadata.publisher)||'Retained source',
   url,paragraphs,label:retained?'Saved publisher text · exact retained edition':'Retained source passages',objectId:object.id,
   sourceId:source.id,expiresAt:expiry,partial:!retained||record.chunkHasMore};
}
export interface ReadOnlyReaderDeps{
 fetch:typeof fetch;resolve:typeof resolveNewsReferences;bundle:typeof getReaderBundle;
}
const defaults:ReadOnlyReaderDeps={fetch:(input,options)=>fetch(input,options),resolve:resolveNewsReferences,bundle:getReaderBundle};

async function json(url:string,init:RequestInit,deps:ReadOnlyReaderDeps){
 const response=await deps.fetch(url,{...init,credentials:'same-origin',cache:'no-store',redirect:'error'});
 if(!response.ok)throw failure();
 return response.json();
}
export async function readOnlyReader(mode:ReadOnlyMode,signal:AbortSignal,deps:ReadOnlyReaderDeps=defaults,focusSentence?:string):Promise<ReaderReadOnlyView>{
 signal.throwIfAborted();
 if(mode.kind==='retained-source'){
  // A repair row may have only its source ID. Resolve that exact membership
  // on the existing catalog and require one eligible publication, never a
  // name match, arbitrary first neighbor or URL lookup.
  const search=new URLSearchParams({provenance:JSON.stringify({sourceId:mode.sourceId}),collection:'sources',kinds:'evidence',limit:'20',includeTotal:'0',policyProfile:'operator-catalog'});
  const page=await json('/api/world-memory/objects?'+search,{signal},deps);
  const articles=Array.isArray(page?.objects)?page.objects.filter((item:any)=>item?.kind==='evidence'&&item.subtype==='news_article'&&readerIdentityId(item.id)):[];
  if(page?.hasMore||articles.length!==1)throw failure();
  return readOnlyReader({kind:'retained',url:mode.url,locator:{recordId:articles[0].id,sourceId:mode.sourceId}},signal,deps);
 }
 if(mode.kind==='retained'){
  const query=mode.locator.sourceId?'?'+new URLSearchParams({sourceId:mode.locator.sourceId}):'';
  const record=await json('/api/world-memory/records/'+encodeURIComponent(mode.locator.recordId)+query,{signal},deps);
  signal.throwIfAborted();
  return retainedReaderView(record,mode);
 }
 let current:Extract<ReaderLaunchMode,{kind:'exact'}>|null=mode.kind==='exact'?mode:null;
 if(mode.kind==='unbound'&&mode.articleId){
  // An older citation/history entry can locate an exact article ID, but it
  // cannot claim the current edition was the cited edition. No URL search.
  const response=await json('/api/news/canonical/references/status',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({articleIds:[mode.articleId]}),signal},deps);
  const item=response?.items?.length===1?response.items[0]:null;
  if(!item||item.articleId!==mode.articleId)throw failure();
  if(item.status==='withdrawn')throw failure();
  if(item.status==='available'){
   if(!readerIdentityId(item.revisionId))throw failure();
   current={kind:'exact',reference:{articleId:mode.articleId,revisionId:item.revisionId},url:mode.url,readOnly:true};
  }else if(item.status!=='unknown')throw failure();
 }
 if(current){
  const [checked]=await deps.resolve([current.reference],'article-reader',signal,undefined,current.sourceId?true:undefined);
  signal.throwIfAborted();
  const article=checkedReaderArticle(current,checked);
  if(!article)throw failure();
  const address=readerAddress(article.link||article.url)||undefined;
  const paragraphs=article.contentSnippet?[article.contentSnippet]:[];
  // A cited passage may be outside the Feed's synopsis. Ask the existing
  // citation verifier for precisely that edition again; only returned source
  // text can appear in the read-only Reader.
  if(mode.kind==='exact'&&address&&typeof focusSentence==='string'&&focusSentence.trim().length>=12&&focusSentence.length<=1200){
   try{
    const result=await json('/api/citations/check',{method:'POST',headers:{'Content-Type':'application/json'},signal,
      body:JSON.stringify({links:false,citations:[{key:'reader-focus',provider:'news',url:address,newsReference:mode.reference,quotes:[focusSentence]}]})},deps);
    const row=result?.checks?.length===1?result.checks[0]:null;
    if(row?.key==='reader-focus'&&row.newsReference?.articleId===mode.reference.articleId&&row.newsReference.revisionId===mode.reference.revisionId&&
       row.quote?.verdict==='exact'&&typeof row.quote.context==='string'&&row.quote.context.length<=1200&&
       !paragraphs.some(text=>text.includes(row.quote.context)))paragraphs.push(row.quote.context);
   }catch(error){if(signal.aborted)throw error;}
  }
  return {title:article.title,publisher:article.source,url:address,
    paragraphs,partial:true,objectId:checked.objectId,sourceId:checked.readerSource?.id,expiresAt:checked.readerSource?.expiresAt,
    label:mode.kind==='unbound'?'Current retained reporting · original citation edition was not recorded':'Saved news edition'};
 }
 if(mode.kind!=='unbound')throw failure();
 // A requested public publisher page is still readable, but it is an
 // independent current reading, never a bound excerpt for model context.
 const bundle=await deps.bundle({url:mode.url},signal,{refresh:true,reportUnavailable:true});
 signal.throwIfAborted();
 const parsed=bundle?.parsed as {title?:unknown;siteName?:unknown;sourceUrl?:unknown;content?:unknown;diagnostics?:{publisherUnavailable?:boolean;accessRestricted?:boolean}}|undefined;
 if(!parsed||bundle?.serviceUnavailable||!text(parsed.content)||isPublisherChromeText(text(parsed.content)))throw Error('The public publisher page could not be read. You can open it directly.');
 const url=readerAddress(parsed.sourceUrl)||mode.url;
 return {title:text(parsed.title)||'Publisher page',publisher:text(parsed.siteName)||'Publisher',url,paragraphs:[text(parsed.content)],
   partial:!!bundle?.blocked||!!parsed.diagnostics?.accessRestricted||!!parsed.diagnostics?.publisherUnavailable,
   label:'Current publisher page · original citation edition was not recorded'};
}
