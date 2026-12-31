import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import * as cheerio from 'cheerio';
import { registerReaderRoutes } from '../src/features/article-reader/server/legacyRoutes';
import { ReaderParseService } from '../src/features/article-reader/server/ReaderParseService';
import { clearReaderFetchCachesForTests } from '../src/features/article-reader/server/fetchCache';
import { extractReadableArticle } from '../src/features/article-reader/server/parse/readability';

// Observed Al Jazeera container shape, entirely synthetic text and transport.
// No publisher access, operator profile or model run is used by this test.
const url='https://www.aljazeera.com/economy/2026/10/21/source-fixture?traffic_source=rss';
const paragraphs=Array.from({length:6},(_,i)=>`Evidence paragraph ${i+1} reports an independently dated observation, identifies its source and explains the limits of the available account. The reporter preserves the distinction between measured events and an interpretation of them.`);
const metadata={'@type':'NewsArticle',mainEntityOfPage:url.split('?')[0],headline:'Public source fixture',author:{'@type':'Person',name:'Fixture Reporter'},image:[{'@type':'ImageObject',url:'https://www.aljazeera.com/fixture-photo.jpg'}]};
const html=`<html><head><title>Public source fixture</title><link rel="canonical" href="${url.split('?')[0]}"><meta property="og:site_name" content="Al Jazeera"><script type="application/ld+json">${JSON.stringify(metadata)}</script></head><body><main><h1>Public source fixture</h1><div class="wysiwyg wysiwyg--all-content"><p>${paragraphs[0]}</p><section class="more-on"><h2>Recommended Stories</h2><ul><li><a href="/unrelated">UNRELATED RECOMMENDATION</a></li></ul></section><h2>Source observations</h2>${paragraphs.slice(1).map(p=>'<p>'+p+'</p>').join('')}<div class="container--ads">Advertisement FIXTURE AD</div><p hidden>HIDDEN FIXTURE TEXT</p></div><aside><p>${'UNRELATED SIDEBAR STORY '.repeat(100)}</p></aside></main></body></html>`;
const publicArticle=extractReadableArticle(html,url);
assert.ok(publicArticle);assert.doesNotMatch(publicArticle.textContent||'',/UNRELATED RECOMMENDATION|FIXTURE AD|HIDDEN FIXTURE TEXT/);

const parser=new ReaderParseService(),originalParse=parser.parse.bind(parser);let failParser=false,reads=0;
parser.parse=(...args)=>failParser?Promise.reject(Error('Synthetic CPU parser unavailable')):originalParse(...args);
const app=express();app.use(express.json());const server=http.createServer(app);
await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=(server.address() as {port:number}).port;
const safe=async(raw:string)=>{assert.equal(raw,url,'only the exact public fixture URL can be fetched');return raw;};
const transport=async(raw:string)=>{await safe(raw);reads++;return {response:new Response(html,{headers:{'Content-Type':'text/html'}}),finalUrl:url};};
registerReaderRoutes(app,{
 readerApiLimiter:(_req,_res,next)=>next(),requireSensitiveRead:(_req,_res,next)=>next(),serverPort:port,getEnv:()=>'',readerParseService:parser,
 escapeArticleHtml:value=>String(value||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'),
 textFromHtml:value=>cheerio.load(String(value||''))('body').text().replace(/\s+/g,' ').trim(),
 assertSafeExternalUrl:safe,safeExternalFetch:transport,readerSafeExternalFetch:transport,readLimitedText:async response=>response.text(),readLimitedJson:async response=>response.json(),
 isGoogleNewsArticleUrl:()=>false,resolveGoogleNewsArticleUrl:async raw=>raw,resolveSportsLeague:()=>null,
 resolveReaderFetchUrl:async raw=>({safeUrl:await safe(raw),inputUrl:raw,resolvedVia:'direct',unresolvedGoogleNews:false}),
});
const post=async(route:string)=>{const response=await fetch(`http://127.0.0.1:${port}${route}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url,fallbackTitle:'Public source fixture',fallbackContent:'A short feed preview.',source:'Al Jazeera'}),signal:AbortSignal.timeout(8000)});assert.equal(response.status,200);return response.json();};
try{
 for(const unavailable of [false,true]){
  failParser=unavailable;reads=0;clearReaderFetchCachesForTests();
  const bundle=await post('/api/news/reader-bundle');
  assert.equal(bundle.blocked,false,'a CPU parser failure cannot turn a visible public article into a feed preview');
  for(const paragraph of paragraphs){assert.ok(bundle.parsed.content.includes(paragraph));assert.ok(bundle.frame.text.includes(paragraph));}
  assert.equal(bundle.parsed.byline,'Fixture Reporter');assert.doesNotMatch(bundle.parsed.extractionMethod,/fallback/);
  assert.doesNotMatch(JSON.stringify(bundle),/UNRELATED RECOMMENDATION|UNRELATED SIDEBAR STORY|FIXTURE AD|HIDDEN FIXTURE TEXT|Recommended Stories/);
  assert.match(bundle.parsed.htmlContent,/fixture-photo\.jpg/);assert.match(bundle.frame.html,/fixture-photo\.jpg/);
  assert.match(bundle.parsed.htmlContent,/Source observations/);
  const frame=await post('/api/news/source-frame');
  for(const paragraph of paragraphs)assert.ok(frame.text.includes(paragraph));
  assert.doesNotMatch(frame.text,/UNRELATED RECOMMENDATION|UNRELATED SIDEBAR STORY|FIXTURE AD/);
  assert.equal(reads,1,'both modes and worker recovery reuse one bounded publisher HTML fetch');
 }
}finally{parser.close();clearReaderFetchCachesForTests();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
console.log('Al Jazeera public text, attribution and media survive CPU parser failure; unrelated recommendations/ads stay outside Parsed and snapshot evidence.');
