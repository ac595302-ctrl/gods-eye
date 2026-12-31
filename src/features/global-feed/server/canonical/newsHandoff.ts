import type {Express,RequestHandler} from 'express';
import type {IntelRuntimeStore} from '../../../../platform/memory/server/intelRuntimeStore';
import type {WorldMemoryReadService} from '../../../../platform/memory/server/worldMemoryReadService';
import {createHttpRequestLifetime} from '../../../../server/httpRequestLifetime';
import {newsHandoffSchema,type ResolvedNewsReference} from '../../../../shared/newsHandoff';
import {normalizePassageText,type RetainedNewsPassage} from '../../../../shared/readerSource';
import {registerUniversalHandoffRoutes} from '../../../../platform/memory/server/universalHandoff';
import {canonicalParentPinSchema} from '../../../../shared/canonicalParentPins';
import {liveReaderNewsSource,liveReaderObject} from '../../../../platform/memory/adapter/readerNewsAccess';
import {sourcePolicyExpiry} from '../../../../platform/memory/adapter/sourcePolicy';
import type {WorldMemoryPolicyEnvelope} from '../../../../types/worldMemory';
import {readHandoffNamed} from './newsHandoffNamed';
import {z} from 'zod';

const savedStatusSchema=z.object({articleIds:z.array(z.string().min(1).max(180)).min(1).max(200)}).strict();

/** Resolve current public records through the canonical read owner. The client
 * supplies identity only; it cannot nominate a body, sensitivity or grants. */
export function registerNewsHandoffRoute(app:Express,read:RequestHandler,store:IntelRuntimeStore,memoryReads:WorldMemoryReadService){
 registerUniversalHandoffRoutes(app,read,store,memoryReads);
 // Global Feed's Saved list (18 Dec 2026): whether each saved article is still kept, and its current revision and
 // picture, so an article withdrawn from Memory is shown as unavailable rather than dropped. Article IDs in, status out;
 // one read on the read worker, no provider call and no article text.
 app.post('/api/news/canonical/references/status',read,async(req,res)=>{
  const lifetime=createHttpRequestLifetime(req,res);
  try{
   const input=savedStatusSchema.safeParse(req.body);
   if(!input.success)return void res.status(400).json({error:'Choose 1–200 saved article IDs.'});
   const ids=[...new Set(input.data.articleIds)];
   const resolved=await memoryReads.feedReferences(ids.map(id=>({id,url:''})),lifetime.signal);
   if(lifetime.signal.aborted)return;
   res.setHeader('Cache-Control','no-store');
   res.json({items:ids.map((articleId,index)=>{
    const value=resolved[index];
    return value?.status==='available'?{articleId,status:'available',revisionId:value.revisionId,...(value.image?{image:value.image}:{})}:{articleId,status:value?.status==='withdrawn'?'withdrawn':'unknown'};
   })});
  }catch(error){if(!lifetime.signal.aborted)res.status(500).json({error:error instanceof Error?error.message:'Saved articles could not be checked.'});}
  finally{lifetime.dispose();}
 });
 app.post('/api/news/canonical/handoff',read,async(req,res)=>{
  const lifetime=createHttpRequestLifetime(req,res);
  try{
   const input=newsHandoffSchema.safeParse(req.body);
   if(!input.success)return void res.status(400).json({error:'Choose 1–60 distinct retained articles with their revisions.'});
   const resolved=await memoryReads.feedReferences(input.data.records.map(record=>({id:record.articleId,url:''})),lifetime.signal);
   if(lifetime.signal.aborted)return;
   if(resolved.length!==input.data.records.length)throw Error('The selection could not be checked completely.');
   // A worker result is a locator, not authorization after a queued read.
   // Recheck these bounded point references before issuing any destination.
   const reader=input.data.origin==='article-reader';
   const current=store.resolveCanonicalFeedReferences(input.data.records.map(record=>({id:record.articleId,url:'',includeMemorySource:reader})));
   if(current.some(value=>value.status!=='available'))return void res.status(404).json({error:'A selected article was withdrawn or is unavailable. Refresh the selection.'});
   // A newer revision is never substituted here. Each changed article is named with its current revision, so the
   // person can review that version and choose it (the client sends it back as a new selection, checked again).
   const updated=current.flatMap((value,index)=>value.status!=='available'||value.revisionId===input.data.records[index].revisionId?[]:[{articleId:value.articleId,revisionId:value.revisionId,title:value.title}]);
   if(updated.length)return void res.status(409).json({error:updated.length===1?'An article changed after you selected it.':`${updated.length} articles changed after you selected them.`,updated});
   const items:ResolvedNewsReference[]=[];
   for(const [index,value]of current.entries()){
    const reference=input.data.records[index];
    if(value.status!=='available')return void res.status(404).json({error:'A selected article was withdrawn or is unavailable. Refresh the selection.'});
    if(value.revisionId!==reference.revisionId)return void res.status(409).json({error:'A selected article has a newer revision. Refresh the selection before sending.'});
    const object=value.objectId?store.getWorldMemoryObject(value.objectId):null;
    if(value.objectId&&(!object||object.deletedAt||!['public','internal'].includes(object.sensitivity)||object.quarantineStatus!=='clear'||object.reviewStatus==='rejected'))return void res.status(404).json({error:'The canonical record is no longer available to this handoff.'});
    // A visible Feed item alone cannot authorize reopening its saved source.
    // Apply the same live grant used by Reader summary and citation checks.
    let readerSource:ResolvedNewsReference['readerSource'];
    if(reader && value.worldMemorySourceId){
     const source=store.getWorldMemorySourceById(value.worldMemorySourceId);
     if(!source||!value.projectedSourceApproved||!liveReaderObject(object)||
        source.metadata.canonicalProjectionId!==value.projectionId||!liveReaderNewsSource(source,reference,'display')){
       return void res.status(404).json({error:'The saved article is unavailable to Reader. Check its access in Unified Files.'});
     }
     readerSource={id:source.id,expiresAt:sourcePolicyExpiry(source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope)};
    }
    const parent=input.data.pinMemoryInputs&&object?store.parentRecordPolicies([object.id])[0]:null;
    const pin=parent?.live?canonicalParentPinSchema.safeParse({
     objectId:parent.objectId,revision:parent.revision,sources:parent.sources.map(({sourceId,version})=>({sourceId,version})),
    }):null;
    if(input.data.pinMemoryInputs&&(!pin?.success||!parent?.live||parent.sources.some(source=>source.sensitivity!=='public'))){
     return void res.status(409).json({error:'A selected article lacks current public Memory evidence. Refresh the selection before saving.'});
    }
    let passage:RetainedNewsPassage|undefined;
    const request=input.data.passage;
    if(request?.articleId===reference.articleId){
     const saved=store.readReaderSourceSnapshot(reference),quote=normalizePassageText(request.text);
     if(!saved)return void res.status(422).json({error:'Save the publisher source in Reader before sending a passage. The article itself can still be sent.'});
     const start=saved.payload.text.indexOf(quote);
     if(start<0)return void res.status(422).json({error:'The passage does not match the saved publisher text. Reopen the source and select it again.'});
     passage={...reference,text:quote,sourceId:saved.sourceId,namespace:saved.namespace,start,end:start+quote.length};
    }
    items.push({reference,...(readerSource?{readerSource}:{}),...(object?{objectId:object.id}:{}),...(passage?{passage}:{}),...(pin?.success?{parentPin:pin.data}:{}),article:{id:value.articleId,title:value.title,source:value.publisher,link:value.url,url:value.url,pubDate:value.date,contentSnippet:value.summary,image:value.image,...value.presentation,canonicalArticleId:value.articleId,canonicalRevisionId:value.revisionId}});
   }
   // What Memory links each article to travels with it, so a draft starts from the recorded people, places and topics.
   const named=readHandoffNamed(store,items.flatMap(item=>item.objectId?[item.objectId]:[]));
   for(const item of items){const list=item.objectId?named.get(item.objectId):undefined;if(list?.length)item.named=list;}
   // The stored story each article belongs to travels too, with its other current reports (not the selected ones).
   const stories=store.readCanonicalNewsStories(items.map(item=>({articleId:item.reference.articleId,revisionId:item.reference.revisionId,title:item.article.title,coverageClusterId:item.article.coverageClusterId||null})));
   for(const item of items){const story=stories.get(item.reference.articleId);if(story)item.story=story;}
   res.setHeader('Cache-Control','no-store');res.json({items});
  }catch(error){if(!lifetime.signal.aborted)res.status(500).json({error:error instanceof Error?error.message:'Reporting could not be resolved.'});}
  finally{lifetime.dispose();}
 });
}
