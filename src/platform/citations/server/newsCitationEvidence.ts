import type {IntelRuntimeStore} from '../../memory/server/intelRuntimeStore';
import type {WorldMemoryReadService} from '../../memory/server/worldMemoryReadService';
import type {NewsReference} from '../../../shared/newsHandoff';
import {readerOwnerCheck,liveReaderNewsSource,sameOwnerUrl,liveReaderObject} from '../../../features/article-reader/server/readerOwner';

const MAX_SOURCE_TEXT=180_000;
export type NewsCitationEvidence={segments:string[];complete:boolean;held?:{since:string;text:boolean};assertCurrent:()=>unknown};

/** The read worker can return a selected record, never a capability. The live
 * writer verifies the same article/source both before and after the point read.
 * No generic object description or another source's analysis can supply a quote. */
export async function readNewsCitationEvidence(memory:IntelRuntimeStore,reads:Pick<WorldMemoryReadService,'record'>,reference:NewsReference,url:string,signal?:AbortSignal):Promise<NewsCitationEvidence|null>{
 try{
  const assertCurrent=readerOwnerCheck(memory,{reference,url},'display'),initial=assertCurrent();
  if(!initial.source||!initial.object){
   const excerpt=String(initial.current.summary||'');
   return {segments:excerpt?[excerpt]:[],complete:false,assertCurrent};
  }
  const detail=await reads.record({id:initial.object.id,sourceId:initial.source.id},signal);
  signal?.throwIfAborted();
  const current=assertCurrent(),selected=detail?.selectedSourceRecord;
  if(!detail||detail.object.id!==current.object?.id||!liveReaderObject(detail.object)||detail.selectedSource!==current.source?.id||
     !selected||selected.id!==current.source?.id||selected.contentHash!==current.source?.contentHash||
     !liveReaderNewsSource(selected,reference,'display'))return null;
  const kept=detail.readerSource,full=kept?.schema==='gods-eye.reader-source/v1'&&kept.articleId===reference.articleId&&
    kept.revisionId===reference.revisionId&&sameOwnerUrl(kept.sourceUrl,url)&&typeof kept.text==='string'&&kept.text.trim().length>0;
  const retained=full?kept!.text:'';
  const held={since:detail.object.createdAt,text:Boolean(retained||detail.readerBody?.revisionId===reference.revisionId&&detail.readerBody.text)};
  // A source may be truncated, or a saved analysis may have received only its
  // analysis cap. Positive word matches are usable; absence in a partial copy
  // cannot be represented as absence from the publication.
  if(retained)return {segments:[retained.slice(0,MAX_SOURCE_TEXT)],complete:retained.length<=MAX_SOURCE_TEXT,held,assertCurrent};
  const segments=[...(detail.readerBody?.revisionId===reference.revisionId?[detail.readerBody.text]:[]),
    ...(detail.chunks||[]).filter(chunk=>chunk.sourceId===selected.id).map(chunk=>chunk.text||'')]
    .filter(text=>typeof text==='string'&&text.trim()).slice(0,11).map(text=>text.slice(0,18000));
  return {segments,complete:false,held,assertCurrent};
 }catch(error){if(signal?.aborted)throw error;return null;}
}
