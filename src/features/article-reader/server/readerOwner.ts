import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import {liveReaderNewsSource,liveReaderObject} from '../../../platform/memory/adapter/readerNewsAccess';
export {liveReaderNewsSource,liveReaderObject} from '../../../platform/memory/adapter/readerNewsAccess';
import type {ReaderOwnerBinding} from '../../../shared/newsHandoff';
import {normalizeCanonicalNewsUrl} from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';

const identity=z.string().regex(/^[A-Za-z0-9._:-]{1,180}$/);
const referenceSchema=z.object({articleId:identity,revisionId:identity}).strict();
export const readerOwnerSchema=z.object({reference:referenceSchema,url:z.string().url().max(4000).refine(url=>/^https?:\/\//i.test(url)),objectId:identity.optional(),sourceId:identity.optional()}).strict();

export class ReaderOwnerChanged extends Error {
  readonly status=409;
  readonly statusCode=409;
  constructor(){super('The selected article or its permissions changed. Reopen the source before continuing.');this.name='ReaderOwnerChanged';}
}

export function sameOwnerUrl(left:unknown,right:unknown) {
  const a=normalizeCanonicalNewsUrl(left),b=normalizeCanonicalNewsUrl(right);
  return Boolean(a&&b&&/^https?:\/\//i.test(a)&&a===b);
}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** Read the actual current article, source and access before contacting a model
 * or releasing exact evidence. No URL lookup can replace a nominated edition.
 * An unprojected current public article is a legitimate fresh reading, but has
 * no retained source/policy to copy into a different application. */
export function currentReaderOwner(memory:IntelRuntimeStore,input:unknown,purpose:'display'|'model'){
  const parsed=readerOwnerSchema.safeParse(input);
  if(!parsed.success)throw new ReaderOwnerChanged();
  const binding:ReaderOwnerBinding=parsed.data;
  const reference=binding.reference;
  const current=memory.resolveCanonicalFeedReferences([{id:reference.articleId,url:'',includeMemorySource:true}])[0];
  if(current?.status!=='available'||current.articleId!==reference.articleId||current.revisionId!==reference.revisionId||
     !sameOwnerUrl(current.url,binding.url)||binding.objectId&&binding.objectId!==current.objectId||
     binding.sourceId&&binding.sourceId!==current.worldMemorySourceId)throw new ReaderOwnerChanged();
  const object=current.objectId?memory.getWorldMemoryObject(current.objectId):null;
  if(current.objectId&&!liveReaderObject(object))throw new ReaderOwnerChanged();
  const source=current.worldMemorySourceId?memory.getWorldMemorySourceById(current.worldMemorySourceId):null;
  if(current.worldMemorySourceId&&(!current.projectedSourceApproved||!object||!source||!liveReaderNewsSource(source,reference,purpose)||
     source.metadata.canonicalProjectionId!==current.projectionId||!sameOwnerUrl(source.metadata.normalizedUrl,current.url)))throw new ReaderOwnerChanged();
  const analysisSource=source&&purpose==='model'?memory.readerAnalysisSources({revisionId:reference.revisionId,url:normalizeCanonicalNewsUrl(current.url)!})[0]:undefined;
  if(source&&purpose==='model'&&(!analysisSource||analysisSource.sourceId!==source.id||analysisSource.articleObjectId!==object?.id))throw new ReaderOwnerChanged();
  const witness=digest([reference,current.url,current.objectId||null,source?.id||null,source?.contentHash||null,
    source?.metadata.policyEnvelope||null,source?.metadata.canonicalProjectionId||null,object?.sensitivity||null]);
  return {binding,current,source,object,analysisSource,witness};
}
export function readerOwnerCheck(memory:IntelRuntimeStore,input:unknown,purpose:'display'|'model'){
  const initial=currentReaderOwner(memory,input,purpose);
  return ()=>{
    const live=currentReaderOwner(memory,initial.binding,purpose);
    if(live.witness!==initial.witness)throw new ReaderOwnerChanged();
    return live;
  };
}
