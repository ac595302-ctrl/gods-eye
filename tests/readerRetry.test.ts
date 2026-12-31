import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import * as cheerio from 'cheerio';
import { registerReaderRoutes } from '../src/features/article-reader/server/legacyRoutes';
import { ReaderParseService } from '../src/features/article-reader/server/ReaderParseService';
import { clearReaderFetchCachesForTests } from '../src/features/article-reader/server/fetchCache';
import { clearReaderPrefetchStateForTests, getReaderBundle, peekReaderBundle } from '../src/utils/readerPrefetch';

// Actual client cache -> registered bundle/parse/frame -> synthetic publisher.
// A retry must bypass both completed client and fetched-HTML caches, share work,
// and keep the existing preview usable until fresh extraction has completed.
const url='https://publisher.test/retry';
const paragraphs=Array.from({length:6},(_,i)=>`Observation ${i+1} contains independently sourced reporting, a dated public record and its limitations. The final account separates the observed event from the reporter's interpretation and preserves enough context for review.`);
const html=`<html><head><title>Public retry fixture</title></head><body><article><h1>Public retry fixture</h1>${paragraphs.map(p=>'<p>'+p+'</p>').join('')}</article></body></html>`;
const parser=new ReaderParseService();
let available=false,reads=0,bundles=0,release:(()=>void)|undefined;
const originalFetch=globalThis.fetch;
const app=express();app.use(express.json());
app.use((req,_res,next)=>{if(req.path==='/api/news/reader-bundle')bundles++;next();});
const server=http.createServer(app);
await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
const safe=async(raw:string)=>{assert.equal(raw,url);return raw;};
const transport=async(raw:string)=>{
 await safe(raw);reads++;
 if(available)await new Promise<void>(resolve=>{release=resolve;});
 return {response:new Response(available?html:'<html><head><title>Public retry fixture</title></head><body>Temporarily unavailable.</body></html>'),finalUrl:url};
};
registerReaderRoutes(app,{
 readerApiLimiter:(_req,_res,next)=>next(),requireSensitiveRead:(_req,_res,next)=>next(),serverPort:(server.address() as {port:number}).port,getEnv:()=>'',readerParseService:parser,
 escapeArticleHtml:value=>String(value||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'),
 textFromHtml:value=>cheerio.load(String(value||''))('body').text().replace(/\s+/g,' ').trim(),
 assertSafeExternalUrl:safe,safeExternalFetch:transport,readerSafeExternalFetch:transport,readLimitedText:async response=>response.text(),readLimitedJson:async response=>response.json(),
 isGoogleNewsArticleUrl:()=>false,resolveGoogleNewsArticleUrl:async raw=>raw,resolveSportsLeague:()=>null,
 resolveReaderFetchUrl:async raw=>({safeUrl:await safe(raw),inputUrl:raw,resolvedVia:'direct',unresolvedGoogleNews:false}),
});
globalThis.fetch=((input,init)=>originalFetch(typeof input==='string'&&input.startsWith('/api/')?origin+input:input,init)) as typeof fetch;
clearReaderFetchCachesForTests();clearReaderPrefetchStateForTests();
try{
 const article={url,title:'Public retry fixture',contentSnippet:'Retained feed preview.',source:'Fixture News'};
 const preview=await getReaderBundle(article);
 assert.equal(preview?.blocked,true);assert.equal(reads,1);
 assert.equal(await getReaderBundle(article),preview,'ordinary reopen reuses the bounded cache');
 available=true;
 const retry=getReaderBundle(article,undefined,{refresh:true});
 const sharedRetry=getReaderBundle(article,undefined,{refresh:true});
 const until=Date.now()+3000;
 while(!release&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,5));
 assert.ok(release,'explicit retry must fetch fresh publisher HTML instead of returning either cached preview');
 assert.equal(peekReaderBundle(article),preview,'the retained preview remains available during retry');
 release();
 const recovered=await retry;
 assert.equal(await sharedRetry,recovered,'duplicate retry consumers share one request');
 assert.equal(recovered?.blocked,false);
 const parsed=recovered?.parsed as {content:string};const frame=recovered?.frame as {text:string};
 for(const paragraph of paragraphs){assert.ok(parsed.content.includes(paragraph));assert.ok(frame.text.includes(paragraph));}
 assert.equal(reads,2,'fresh parse and Iframe share one new publisher read');
 assert.equal(bundles,2,'two retries do not start competing bundle requests');
 assert.equal(await getReaderBundle(article),recovered,'the recovered bundle replaces the completed preview');
 globalThis.fetch=((input,init)=>typeof input==='string'&&input.startsWith('/api/')?Promise.resolve(new Response('{}',{status:503})):originalFetch(input,init)) as typeof fetch;
 assert.equal(await getReaderBundle(article,undefined,{refresh:true}),null,'an unavailable refresh is an explicit failed result');
 assert.equal(peekReaderBundle(article),recovered,'an offline refresh cannot erase the last complete bundle');
}finally{
 release?.();globalThis.fetch=originalFetch;parser.close();clearReaderPrefetchStateForTests();clearReaderFetchCachesForTests();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
}
console.log('Reader retry bypasses both completed caches, shares its source read and preserves the previous preview until recovery.');
