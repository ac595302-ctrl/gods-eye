import {createHash} from 'node:crypto';
import type Database from 'better-sqlite3';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import type {NewsReference} from '../../../shared/newsHandoff';
import {normalizePassageText,type ReaderSourceReceipt,type RetainedReaderSource} from '../../../shared/readerSource';
import {currentReaderOwner,ReaderOwnerChanged} from './readerOwner';
import type {ParsedArticle} from '../contracts/readerArticle';

function sourceBinding(_db:Database.Database,memory:IntelRuntimeStore,reference:NewsReference){
 const current=memory.resolveCanonicalFeedReferences([{id:reference.articleId,url:'',includeMemorySource:true}])[0];
 if(current?.status!=='available'||!current.objectId)throw Object.assign(Error('This article is not available in Unified Memory.'),{statusCode:404});
 if(current.revisionId!==reference.revisionId)throw new ReaderOwnerChanged();
 const owner=currentReaderOwner(memory,{reference,url:current.url,objectId:current.objectId},'display');
 if(!owner.source)throw Object.assign(Error('This source was withdrawn or its permissions changed.'),{statusCode:404});
 return {...current,sourceId:owner.source.id};
}

/** Called only with the server Reader's verified extraction, never a posted body.
 * Payloads inherit the existing revision's source ownership and encryption. */
export function retainReaderSourceSnapshot(db:Database.Database,memory:IntelRuntimeStore,reference:NewsReference,parsed:ParsedArticle):ReaderSourceReceipt{
 return db.transaction(()=>{
  const binding=sourceBinding(db,memory,reference);
  if(!parsed.content?.trim()||/fallback|unresolved|blocked|app-shell|client-/i.test(parsed.extractionMethod||''))throw Object.assign(Error('Only the publisher preview is available. The full source was not saved; try again when Reader can recover it.'),{statusCode:422});
  const payload:RetainedReaderSource={schema:'gods-eye.reader-source/v1',articleId:reference.articleId,revisionId:reference.revisionId,sourceUrl:parsed.sourceUrl||binding.url,title:parsed.title||binding.title,publisher:parsed.siteName||binding.publisher,text:normalizePassageText(parsed.content),htmlContent:parsed.htmlContent||'',extractionMethod:parsed.extractionMethod||'reader-parser',...(parsed.media?{media:parsed.media}:{}),...(parsed.publisherCanonicalUrl?{publisherCanonicalUrl:parsed.publisherCanonicalUrl}:{})};
  const digest=createHash('sha256').update(JSON.stringify(payload)).digest('hex'),namespace='large-reader-source-'+digest.slice(0,48);
  const retained=memory.retainLargeMemoryPayload(binding.sourceId,namespace,payload);
  // Index revision follows this source enrichment; article identity and feed revision stay intact.
  if(!retained.replayed)db.prepare("UPDATE intel_world_memory_sources SET updated_at=?,metadata_json=json_set(metadata_json,'$.readerSourceNamespace',?) WHERE id=?").run(new Date().toISOString(),namespace,binding.sourceId);
  return {objectId:binding.objectId!,sourceId:binding.sourceId,namespace,sha256:digest,replayed:retained.replayed,characters:payload.text.length};
 })();
}

export function readReaderSourceSnapshot(db:Database.Database,memory:IntelRuntimeStore,reference:NewsReference,namespace?:string){
 const binding=sourceBinding(db,memory,reference);
 const source=memory.getWorldMemorySourceById(binding.sourceId),key=namespace||source?.metadata.readerSourceNamespace;
 if(typeof key!=='string'||!/^large-reader-source-[a-f0-9]{48}$/.test(key))return null;
 const payload=memory.readLargeMemoryPayload(binding.sourceId,key)as RetainedReaderSource|null;
 if(payload?.schema!=='gods-eye.reader-source/v1'||payload.articleId!==reference.articleId||payload.revisionId!==reference.revisionId)return null;
 return {payload,namespace:key,sourceId:binding.sourceId,objectId:binding.objectId!,sha256:createHash('sha256').update(JSON.stringify(payload)).digest('hex')};
}
