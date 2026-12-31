import {WindowCache} from '../platform/windowCache';
import type {ReaderSourceReceipt} from './readerSource';

/** The requests and text rules of a kept Reader source, without its schemas: the Article Reader opens with this file and
 * loads no validation library (19 Dec 2026). The server checks every request with the schemas in readerSource.ts. */
export const normalizePassageText=(text:string)=>text.replace(/\s+/gu,' ').trim();

/** Window event after a Reader source was kept by an action other than Save article (detail: {reference, receipt}). */
export const READER_SOURCE_KEPT='reader-source:kept';
/** Receipts from this session, so a story that remounts (next/previous, own window) still shows as saved. */
const kept=new WindowCache<ReaderSourceReceipt>('article-sources',400,2**20);
export const readerSourceKey=(reference:{articleId:string;revisionId:string})=>reference.articleId+':'+reference.revisionId;
export const keptReaderSource=(key:string)=>kept.get(key)||null;
export const rememberReaderSource=(key:string,receipt:ReaderSourceReceipt)=>{kept.set(key,receipt);};
/** Whether Memory already holds this article's source, for an article that opens after a restart. Saves nothing. */
export async function lookUpReaderSource(reference:{articleId:string;revisionId:string},signal?:AbortSignal):Promise<ReaderSourceReceipt|null>{
 const response=await fetch('/api/news/canonical/reader-source?check=1',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(reference),signal});
 const result=response.ok?await response.json():null;if(!result?.objectId)return null;
 rememberReaderSource(readerSourceKey(reference),result);return result;
}
export async function retainReaderSource(reference:{articleId:string;revisionId:string},signal?:AbortSignal):Promise<ReaderSourceReceipt>{
 const response=await fetch('/api/news/canonical/reader-source',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(reference),signal});
 const result=await response.json();if(!response.ok)throw Error(result.error||'The article source was not saved.');
 rememberReaderSource(readerSourceKey(reference),result);return result;
}
