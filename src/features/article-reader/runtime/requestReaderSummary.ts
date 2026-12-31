import {notifyReaderSourceKept} from '../../unified-memory/runtime/worldMemoryInvalidation';
import { readCanonicalNewsAutomaticProjectionPreference } from '../../global-feed/runtime/canonical-news/canonicalNewsAutomaticProjectionPreference';
import type { ReaderAnalysisPreferences } from '../../../shared/readerAnalysis';
import type { ReaderOwnerBinding } from '../../../shared/newsHandoff';
import { newsReference } from '../../../shared/newsReferences';
import {readerAddress,sameReaderAddress} from './readerLaunchIdentity';
import { READER_SOURCE_KEPT, retainReaderSource } from '../../../shared/readerSourceClient';

export interface SavedReaderRecord {
  id: string;
  sourceId: string;
  analysisVersion: string;
}

export async function readSavedReaderRecord(ref:SavedReaderRecord,signal:AbortSignal,expectedUrl?:unknown){
  const url=readerAddress(expectedUrl);
  if(expectedUrl&&!url)return null;
  const query=new URLSearchParams({id:ref.id,sourceId:ref.sourceId,analysisVersion:ref.analysisVersion,...(url?{url}:{})});
  const response=await fetch('/api/connectors/research/reader-analysis/saved?'+query,{
    credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(10_000)]),
  });
  if([403,404,409,410].includes(response.status))return null;
  if(!response.ok)throw Error('Saved analysis could not be checked.');
  const value=await response.json();
  if(value?.id!==ref.id||value.sourceId!==ref.sourceId||value.analysisVersion!==ref.analysisVersion||
     typeof value.text!=='string'||!value.text||value.text.length>10000||!value.analysis||
     typeof value.title!=='string'||typeof value.publisher!=='string'||!readerAddress(value.url)||
     url&&!sameReaderAddress(value.url,url))return null;
  // Saved results came through a distinct endpoint. Reject an incomplete
  // packet before rendering its entity, event, and classifier sections.
  const {knowledge,strategicImpact,entityRadar,chronology,threatMatrix}=value.analysis;
  if(!knowledge||typeof knowledge.synopsis!=='string'||typeof threatMatrix?.riskLevel!=='string'||
    ![strategicImpact,entityRadar,chronology,threatMatrix.secondaryRisks,knowledge.entities,knowledge.events,
      knowledge.connections,knowledge.causalLinks,knowledge.classifiers].every(Array.isArray))return null;
  const expiresAt=value.expiresAt as unknown;
  if(expiresAt!=null&&(typeof expiresAt!=='string'||!(Date.parse(expiresAt)>Date.now())))return null;
  return {expiresAt:typeof expiresAt==='string'?expiresAt:null,text:value.text,analysis:value.analysis,title:value.title,publisher:value.publisher,url:value.url};
}
export async function requestReaderSummary(selection:ReaderAnalysisPreferences,source:{title:string;url:string;publisher:string;publishedAt?:string;content:string;readerOwner?:ReaderOwnerBinding},signal:AbortSignal,refresh=false) {
  const response=await fetch('/api/connectors/research/reader-summary',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},signal,body:JSON.stringify({model:selection.model,effort:selection.effort,...source,content:source.content.slice(0,10000),...(refresh?{refresh:true}:{}),memoryDelivery:readCanonicalNewsAutomaticProjectionPreference()})});
  const text=await response.text();
  if(text.length>90000)throw Error('Article summary exceeded its response limit.');
  let value;try{value=JSON.parse(text);}catch{throw Error('Article summary returned an unreadable response.');}
  if(!response.ok)throw Error(value.error || 'Article summary is unavailable.');
  return value;
}
/** Cache read only: never starts a model or a publisher fetch. Resolves null when no
 * saved analysis exists; throws when it could not be checked, so callers can say so. */
export async function cachedReaderSummary(selection:ReaderAnalysisPreferences,source:{title:string;url:string;publisher:string;publishedAt?:string;content:string;readerOwner?:ReaderOwnerBinding},signal:AbortSignal) {
  const response=await fetch('/api/connectors/research/reader-analysis/cache',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},signal:AbortSignal.any([signal,AbortSignal.timeout(180000)]),body:JSON.stringify({model:selection.model,effort:selection.effort,...source,content:source.content.slice(0,10000)})});
  if(!response.ok)throw Error('Saved analysis is unavailable.');
  const text=await response.text();if(text.length>90000)throw Error('Saved analysis exceeded its response limit.');
  return JSON.parse(text).analysis || null;
}
/** Attach an analysis from another Reader provider to the canonical article. The
 * server re-verifies quotes. A page that is not a canonical article is kept by the server as one text record; when
 * the server keeps nothing, the analysis stays on screen and says it was not saved (no client-side copy). */
export const READER_ANALYSIS_NOT_SAVED='This analysis is shown here but was not saved to Unified Memory. Analyze again to retry.';
export async function retainClientReaderAnalysis<T extends {memoryRetention?:unknown;entityProjection?:unknown;entityProjectionError?:string}>(route:string,source:{title:string;url:string;publisher:string;publishedAt?:string;content:string;readerOwner?:ReaderOwnerBinding},analysis:T,signal:AbortSignal):Promise<T> {
  try{
    const response=await fetch('/api/connectors/research/reader-analysis/retain',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),body:JSON.stringify({source:{model:route.slice(0,200)||'reader',effort:'client',...source,content:source.content.slice(0,10000)},analysis,memoryDelivery:readCanonicalNewsAutomaticProjectionPreference()})});
    const value=await response.json().catch(()=>null);
    if(source.readerOwner&&response.status===409)throw Object.assign(Error(value?.error||'The selected article or its permissions changed.'),{readerOwnerChanged:true});
    if(!response.ok||!value)return {...analysis,entityProjectionError:value?.error?`${value.error} ${READER_ANALYSIS_NOT_SAVED}`:READER_ANALYSIS_NOT_SAVED};
    if(value.status==='retained')return {...analysis,memoryRetention:value.memoryRetention,entityProjection:value.entityProjection};
    const kept=value.memoryRetention?.status==='retained';
    return {...analysis,...(value.memoryRetention?{memoryRetention:value.memoryRetention}:{}),entityProjectionError:!kept?READER_ANALYSIS_NOT_SAVED
      :value.status==='delivery-paused'?'Automatic Memory delivery is paused in Global Feed, so this analysis was saved as text only.':'This page could not be admitted as a canonical article, so its analysis was saved as text only.'};
  }catch(error){if(signal.aborted||(error as {readerOwnerChanged?:boolean})?.readerOwnerChanged)throw error;return {...analysis,entityProjectionError:READER_ANALYSIS_NOT_SAVED};}
}
/** After Analyze on a canonical article, the publisher text and media it was analyzed from are kept with the article
 * (the shared reader-source owner: one payload under the article's own source, replayed when already kept). This reads
 * the publisher page on the server (normally from its short page cache), never a model. Never runs on opening. Emails,
 * posts and pages with no canonical record keep nothing here; a failure leaves Save article to the operator. */
export async function keepAnalyzedSource(article:{sourceType?:unknown;canonicalArticleId?:string;canonicalRevisionId?:string},signal?:AbortSignal,retain:typeof retainReaderSource=retainReaderSource){
  if(article.sourceType==='email'||article.sourceType==='twitter')return null;
  const reference=newsReference(article);
  if(!reference)return null;
  try{
    const receipt=await retain(reference,signal);
    if(typeof window!=='undefined'){window.dispatchEvent(new CustomEvent(READER_SOURCE_KEPT,{detail:{reference,receipt}}));notifyReaderSourceKept(receipt.sourceId);}
    return receipt;
  }catch{return null;}
}
