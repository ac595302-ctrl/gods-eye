import type {Express,RequestHandler} from 'express';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import {newsReferenceSchema,type NewsReference} from '../../../shared/newsHandoff';
import {createHttpRequestLifetime} from '../../../server/httpRequestLifetime';
import type {ParsedArticle} from '../contracts/readerArticle';

/** Explicit free retention. Parsing uses the existing Reader, with server-owned
 * URL/identity and current access checks before and after asynchronous capture. */
export function registerReaderSourceSnapshotRoute(app:Express,deps:{mutate:RequestHandler;memory:IntelRuntimeStore;capture(reference:{url:string;title:string;publisher:string},signal:AbortSignal):Promise<ParsedArticle>}){
 const active=new Map<string,Promise<unknown>>();
 app.post('/api/news/canonical/reader-source',deps.mutate,async(req,res)=>{
  const lifetime=createHttpRequestLifetime(req,res);
  try{
   const reference:NewsReference=newsReferenceSchema.parse(req.body),current=deps.memory.resolveCanonicalFeedReferences([{id:reference.articleId,url:''}])[0];
   if(current?.status!=='available'||!current.objectId)return void res.status(404).json({error:'This article is not available in Unified Memory.'});
   if(current.revisionId!==reference.revisionId)return void res.status(409).json({error:'The article has a newer revision. Reopen it before saving.'});
   const saved=deps.memory.readReaderSourceSnapshot(reference);
   if(saved){res.setHeader('Cache-Control','no-store');return void res.json({...saved,characters:saved.payload.text.length,payload:undefined,replayed:true});}
   // The Reader asks this when an article opens; nothing is fetched or saved.
   if(req.query.check==='1'){res.setHeader('Cache-Control','no-store');return void res.json({saved:false});}
   const key=reference.articleId+':'+reference.revisionId;
   if(active.has(key))return void res.status(409).json({error:'This article is already being saved. Wait a moment and try again.'});
   if(active.size>=3)return void res.status(429).json({error:'Three publisher sources are being saved. Wait for one to finish.'});
   const work=(async()=>{const parsed=await deps.capture({url:current.url,title:current.title,publisher:current.publisher},lifetime.signal);lifetime.signal.throwIfAborted();return deps.memory.retainReaderSourceSnapshot(reference,parsed);})();
   active.set(key,work);
   try{const receipt=await work;if(!lifetime.signal.aborted){res.setHeader('Cache-Control','no-store');res.json(receipt);}}finally{if(active.get(key)===work)active.delete(key);}
  }catch(error:any){if(!lifetime.signal.aborted)res.status(error?.name==='ZodError'?400:error?.statusCode||500).json({error:error?.message||'The source was not saved.'});}
  finally{lifetime.dispose();}
 });
}
