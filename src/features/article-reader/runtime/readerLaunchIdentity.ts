import type {NewsReference,ResolvedNewsReference} from '../../../shared/newsHandoff';
import type {ResearchCitation} from '../../../shared/externalResearch';
import {researchOutputUrl} from '../../../shared/researchOutputUrl';
import {normalizeCanonicalNewsUrl} from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';

type Data=Record<string,unknown>;
const record=(value:unknown):Data=>value&&typeof value==='object'&&!Array.isArray(value)?value as Data:{};
export const readerIdentityId=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9._:-]{1,180}$/.test(value);
const present=(value:unknown)=>value!==undefined&&value!==null;
export function exactReaderReference(value:unknown):NewsReference|null{
 const ref=record(value);
 return readerIdentityId(ref.articleId)&&readerIdentityId(ref.revisionId)?{articleId:ref.articleId,revisionId:ref.revisionId}:null;
}
export const sameReaderReference=(a:NewsReference,b:NewsReference)=>a.articleId===b.articleId&&a.revisionId===b.revisionId;
export function readerAddress(value:unknown):string|null{
 return researchOutputUrl(value);
}
export function readerAddressKey(value:unknown):string|null{
 const url=readerAddress(value);
 return url?normalizeCanonicalNewsUrl(url):null;
}
export function sameReaderAddress(a:unknown,b:unknown):boolean{
 const left=readerAddressKey(a),right=readerAddressKey(b);
 return !!left&&left===right;
}
export interface RetainedReaderLocator {
 recordId:string;sourceId?:string;sourceHash?:string;recordRevision?:number;
}
export type ReaderLaunchMode=
 |{kind:'public';url:string}
 |{kind:'exact';reference:NewsReference;url?:string;objectId?:string;sourceId?:string;readOnly:boolean}
 |{kind:'retained';locator:RetainedReaderLocator;url?:string}
 |{kind:'retained-source';sourceId:string;url?:string}
 |{kind:'unbound';url:string;articleId?:string}
 |{kind:'saved-analysis';id:string;sourceId:string;analysisVersion:string;url?:string}
 |{kind:'private'|'invalid'};

function locator(value:unknown):RetainedReaderLocator|null{
 const v=record(value);
 if(!readerIdentityId(v.recordId)||present(v.sourceId)&&!readerIdentityId(v.sourceId)||
    present(v.sourceHash)&&(typeof v.sourceHash!=='string'||!/^[a-f0-9]{16,64}$/.test(v.sourceHash))||
    present(v.recordRevision)&&(!Number.isSafeInteger(v.recordRevision)||Number(v.recordRevision)<0))return null;
 return {recordId:v.recordId,...(typeof v.sourceId==='string'?{sourceId:v.sourceId}:{}),
    ...(typeof v.sourceHash==='string'?{sourceHash:v.sourceHash}:{}),...(typeof v.recordRevision==='number'?{recordRevision:v.recordRevision}:{})};
}
const retainedKeys=['canonicalArticleId','canonicalRevisionId','canonicalObservationId','canonicalProjectionId','canonicalStoryId',
 'canonicalObjectId','worldMemoryObjectId','worldMemorySourceId','mapMemorySourceId','memorySourceId','newsReference','handoffReference',
 'savedReaderRecord','retainedReaderRecord','legacyNewsArticleId'] as const;
function protectedInput(data:Data){
 const metadata=record(data.metadata);
 return data.sourceType==='email'||data.sourceType==='twitter'||data.sourceType==='gmail'||data.sourceType==='x'||
   data.privateTurn===true||metadata.privateTurn===true||present(data.policyEnvelope)||present(data.memoryPolicy)||
   present(metadata.policyEnvelope)||present(data.connectorEvidence)||present(data.gmailIdentity)||
   present(data.sensitivity)&&data.sensitivity!=='public';
}
export function readerLaunchMode(input:unknown):ReaderLaunchMode {
 const data=record(input);
 if(protectedInput(data))return {kind:'private'};
 // The explicit article address is a locator, not authority. Conflicting
 // link/url/href cannot carry a question for some other publisher page.
 const addresses=[data.link,data.url,data.href].filter(value=>present(value)&&value!=='');
 const url=addresses[0]===undefined?undefined:readerAddress(addresses[0])??undefined;
 if(addresses.length&&(!url||addresses.some(value=>!sameReaderAddress(value,url))))return {kind:'invalid'};
 if(present(data.savedReaderRecord)){const saved=record(data.savedReaderRecord);return readerIdentityId(saved.id)&&readerIdentityId(saved.sourceId)&&readerIdentityId(saved.analysisVersion)?{kind:'saved-analysis',url,id:String(saved.id),sourceId:String(saved.sourceId),analysisVersion:String(saved.analysisVersion)}:{kind:'invalid'};}
 const references:NewsReference[]=[];
 if(present(data.canonicalArticleId)||present(data.canonicalRevisionId)){
  const ref=exactReaderReference({articleId:data.canonicalArticleId,revisionId:data.canonicalRevisionId});
  if(!ref)return {kind:'invalid'};references.push(ref);
 }
 for(const name of ['newsReference','handoffReference'] as const)if(present(data[name])){
  const ref=exactReaderReference(data[name]);if(!ref)return {kind:'invalid'};references.push(ref);
 }
 if(references.some(ref=>!sameReaderReference(ref,references[0])))return {kind:'invalid'};
 const objectIds=[data.canonicalObjectId,data.worldMemoryObjectId].filter(present);
 const sourceIds=[data.worldMemorySourceId,data.mapMemorySourceId,data.memorySourceId].filter(present);
 if(objectIds.some(id=>!readerIdentityId(id)||id!==objectIds[0])||sourceIds.some(id=>!readerIdentityId(id)||id!==sourceIds[0]))return {kind:'invalid'};
 const objectId=objectIds[0] as string|undefined,sourceId=sourceIds[0] as string|undefined;
 if(present(data.retainedReaderRecord)){
  const retained=locator(data.retainedReaderRecord);
  if(!retained||objectId&&objectId!==retained.recordId||sourceId&&sourceId!==retained.sourceId)return {kind:'invalid'};
  return {kind:'retained',locator:retained,url};
 }
 if(references.length){
  if(data.readerAccess==='unbound-public/v1')return {kind:'invalid'};
  return {kind:'exact',reference:references[0],url,objectId,sourceId,readOnly:data.readerAccess==='retained-display/v1'};
 }
 if(objectId)return {kind:'retained',locator:{recordId:objectId,...(sourceId?{sourceId}:{})},url};
 if(sourceId)return {kind:'retained-source',sourceId,url};
 if(typeof data.id==='string'&&/^wmobj_[a-f0-9]{24}$/.test(data.id))return {kind:'retained',locator:{recordId:data.id},url};
 // A partial receipt may not turn into a public excerpt. The legacy public
 // citation/history path is display-only even when a current article is found.
 if(data.readerAccess==='unbound-public/v1'&&url&&!sourceId){
  const articleId=readerIdentityId(data.legacyNewsArticleId)?data.legacyNewsArticleId:undefined;
  return {kind:'unbound',url,articleId};
 }
 if(typeof data.id==='string'&&/^news_article_[a-f0-9]{24}$/.test(data.id)&&url)return {kind:'unbound',url,articleId:data.id};
 if(typeof data.id==='string'&&/^wm_/.test(data.id))return {kind:'invalid'};
 if(retainedKeys.some(key=>present(data[key]))||data.snippetOrigin==='unified-memory'||data.retention==='canonical-news'||
   data.readerAccess!==undefined&&data.readerAccess!=='public-incoming/v1')return {kind:'invalid'};
 if(!url)return {kind:'invalid'};
 if(data.sourceType!=null&&!['article','news','rss','alco','sports'].includes(String(data.sourceType)))
  return {kind:'unbound',url};
 return {kind:'public',url};
}
/** Check the server's selected article rather than assuming the response's
 * reference, current object or URL happened to match our requested edition. */
export function checkedReaderArticle(mode:Extract<ReaderLaunchMode,{kind:'exact'}>,item:ResolvedNewsReference|undefined){
 const ref=exactReaderReference(item?.reference),article=item?.article;
 const returned=exactReaderReference({articleId:article?.canonicalArticleId,revisionId:article?.canonicalRevisionId});
 if(!ref||!returned||!sameReaderReference(ref,mode.reference)||!sameReaderReference(returned,mode.reference)||!article||
   (mode.objectId&&item?.objectId!==mode.objectId)||
   (mode.url&&!sameReaderAddress(article.link||article.url,mode.url))||
   !readerAddress(article.link||article.url)||
   (article.link&&article.url&&!sameReaderAddress(article.link,article.url))||
   (item?.readerSource&&(!readerIdentityId(item.readerSource.id)||mode.sourceId&&mode.sourceId!==item.readerSource.id||
      item.readerSource.expiresAt!=null&&!(Date.parse(item.readerSource.expiresAt)>Date.now())))||
   (mode.sourceId&&!item?.parentPin?.sources.some(source=>source.sourceId===mode.sourceId)))return null;
 return article;
}
/** Binding from the already-checked Reader host. Legacy/retained previews do
 * not get a model source proof even if the launcher happened to supply a URL. */
export function readerOwnerBinding(data:unknown,url:unknown):import('../../../shared/newsHandoff').ReaderOwnerBinding|undefined {
 const mode=readerLaunchMode(data),address=readerAddress(url);
 if(mode.kind!=='exact'||mode.readOnly||!address||!mode.url||!sameReaderAddress(mode.url,address))return undefined;
 return {reference:mode.reference,url:address,...(mode.objectId?{objectId:mode.objectId}:{}),...(mode.sourceId?{sourceId:mode.sourceId}:{})};
}
export function readerLaunchKey(data:unknown):string {
 const mode=readerLaunchMode(data);
 return JSON.stringify(mode);
}
/** Only the approved UI navigation state survives replacing caller fields
 * with a server-authorized article. A stale preParsed/snippet/body cannot win. */
export function checkedReaderLaunch(input:unknown,item:ResolvedNewsReference){
 const mode=readerLaunchMode(input);
 if(mode.kind!=='exact')return null;
 const article=checkedReaderArticle(mode,item);
 if(!article)return null;
 const data=record(input);
 return {...article,...(item.objectId?{canonicalObjectId:item.objectId}:{}),
   handoffReference:item.reference,...(mode.sourceId?{worldMemorySourceId:mode.sourceId}:{}),...(mode.readOnly?{readerAccess:'retained-display/v1'}:{}),
   ...(typeof data.readingList==='number'?{readingList:data.readingList}:{}),
   ...(data.returnTo?{returnTo:data.returnTo}:{}),
   ...(data.evidenceNavigation?{evidenceNavigation:data.evidenceNavigation}:{}),
   ...(typeof data.focusSentence==='string'?{focusSentence:data.focusSentence.slice(0,8000)}:{}),
   ...(typeof data.focusFigure==='string'?{focusFigure:data.focusFigure.slice(0,80)}:{}),
   ...(typeof record(data.focusPassage).text==='string'?{focusPassage:{text:String(record(data.focusPassage).text).slice(0,8000)}}:{})};
}
export function readerCitationLaunch(citation:ResearchCitation,context:Data={}):Data|null{
 if(citation.provider!=='news')return null;
 const url=readerAddress(citation.url),reference=exactReaderReference(citation.newsReference);
 if(citation.newsReference&&!reference)return null;
 if(!url&&!reference)return null;
 return {...context,title:citation.title,source:citation.author||'News',pubDate:citation.date,
   ...(url?{link:url,url}:{}),
   ...(reference?{newsReference:reference}:{readerAccess:'unbound-public/v1',...(readerIdentityId(citation.remoteId)?{legacyNewsArticleId:citation.remoteId}:{})})};
}
