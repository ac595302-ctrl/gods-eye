import type { Express, RequestHandler } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { createExternalTransportDeadline } from '../../../platform/network/server/externalTransportDeadline';
import { coalesceReaderBundle, normalizeReaderCacheKey } from './fetchCache';
import { withReaderWorkSignal } from './requestScope';
import { publisherRefused } from './publisherAnswer';

export function registerReaderBundleRoute(app:Express,deps:{
 guards:RequestHandler[];origin:string;headers():Record<string,string>;
 frame(input:{parsedArticle:any;url:string;source?:string}):any;
 decorate(payload:any,options:any):any;fetch?:typeof fetch;timeoutMs?:number;
}){
 const fetcher=deps.fetch||fetch;
 app.post('/api/news/reader-bundle',...deps.guards,async(req,res)=>{
  const lifetime=createHttpRequestLifetime(req,res);
  try{
   const body=req.body||{},inputUrl=typeof body.url==='string'?body.url.trim():'';
   if(!inputUrl)return res.status(400).json({error:'URL is required'});
   const cacheKey=normalizeReaderCacheKey(body.url,body.sourceUrl,req.headers['accept-language']);
   if(!cacheKey)return res.status(400).json({error:'Invalid reader URL'});
   // A shown page can contain session-specific text. Never coalesce two such pages,
   // even when their lengths match. Ordinary requests share work only for the
   // same preview and identity, so one caller's fallback cannot leak to another.
   const shown=Boolean(body.page);
   const identity=createHash('sha256').update(JSON.stringify([body.fallbackTitle,body.fallbackContent,body.fallbackOrigin,body.source,body.sourceType,body.category,body.leagueId,body.apiUrl])).digest('hex');
   const workKey=JSON.stringify([cacheKey,shown?randomUUID():identity,body.refresh===true]);
   const bundle=await coalesceReaderBundle(workKey,signal=>withReaderWorkSignal(signal,async()=>{
    const deadline=createExternalTransportDeadline(deps.timeoutMs||45000,[signal]);
    try{
     const headers=deps.headers();
     const post=async(route:string)=>{
      // Parse already refreshed the publisher bytes. Its source-frame fallback may reuse those fresh bytes once.
      const requestBody=route.endsWith('/source-frame')&&body.refresh===true?{...body,refresh:false}:body;
      const response=await deadline.run(()=>fetcher(deps.origin+route,{method:'POST',headers,body:JSON.stringify(requestBody),signal:deadline.signal}),late=>{void late.body?.cancel().catch(()=>{});});
      const value=await deadline.run(()=>response.json().catch(()=>({})));
      if(!response.ok)throw Object.assign(Error(value?.error||(route.endsWith('/parse')?'Reader parse failed':'Reader source frame failed')),{statusCode:response.status});
      return value;
     };
     let parsed=await post('/api/news/parse');deadline.throwIfAborted();
     const preview=/fallback|unresolved|blocked|client-fallback|app-shell/i.test(String(parsed?.extractionMethod||''));
     let frame;
     // After a refusal the page is not asked for a second time: the preview with its reason is the answer.
     if(preview&&!shown&&!parsed?.diagnostics?.accessRestricted&&!parsed?.diagnostics?.publisherUnavailable&&!/google-news-unresolved/i.test(String(parsed?.extractionMethod||''))&&!publisherRefused(parsed?.diagnostics?.publisherStatus)){
      try{frame=await post('/api/news/source-frame');}
      catch(error){deadline.throwIfAborted();frame=deps.frame({parsedArticle:parsed,url:parsed?.sourceUrl||inputUrl,source:body.source});}
     }else frame=parsed?.htmlContent||parsed?.content?deps.frame({parsedArticle:parsed,url:parsed?.sourceUrl||inputUrl,source:body.source}):await post('/api/news/source-frame');
     deadline.throwIfAborted();
     // A sanitized whole page or paragraph scrape is not verified article recovery.
     const method=String(frame?.extractionMethod||'');
     const verified=frame?.articleVerified===true||/^(?:npr-(?:official-)?text|jina-reader-rescue|json-ld-article-body)/i.test(method);
     const recovered=preview&&verified&&frame?.iframeAvailable!==false&&Boolean(frame?.text)&&!/fallback|unresolved|blocked|app-shell/i.test(method);
     if(recovered)parsed={...parsed,title:frame.title||parsed.title,content:frame.text,htmlContent:frame.articleHtml||frame.html,sourceUrl:frame.url||parsed.sourceUrl,byline:frame.byline||parsed.byline,siteName:frame.siteName||parsed.siteName,length:String(frame.text).length,excerpt:String(frame.text).slice(0,320),extractionMethod:`recovered-${method}`,diagnostics:{...parsed.diagnostics,fallback:false,recovered:true,extractionMethod:`recovered-${method}`,resolvedUrl:frame.url||parsed.sourceUrl,length:String(frame.text).length}};
     const text=String(recovered?frame.text:parsed?.content||parsed?.text||frame?.text||''),wordCount=text.trim().split(/\s+/).filter(Boolean).length;
     const blocked=preview&&!recovered;
     return deps.decorate({parsed,frame,resolvedUrl:parsed?.sourceUrl||frame?.url||body.url,wordCount,blocked},{preferredView:parsed?.preferredView||'parsed',iframeAvailable:Boolean(frame?.html),sourceType:body.sourceType,diagnostics:{route:'/api/news/reader-bundle',inputUrl:body.url,resolvedUrl:parsed?.sourceUrl||frame?.url,wordCount,blocked}});
    }finally{deadline.cancel(Error('Reader bundle finished.'));deadline.dispose();}
   }),lifetime.signal);
   if(!lifetime.signal.aborted&&!res.destroyed)res.json(bundle);
  }catch(error:any){if(!lifetime.signal.aborted&&!res.destroyed)res.status(error?.statusCode||(error?.code==='EXTERNAL_TIMEOUT'?504:500)).json({error:error?.message||'Failed to build reader bundle'});}
  finally{lifetime.dispose();}
 });
}
