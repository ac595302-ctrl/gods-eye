import assert from 'node:assert/strict';
import http from 'node:http';
import {writeFile} from 'node:fs/promises';
import express from 'express';
import * as cheerio from 'cheerio';
import {registerReaderRoutes} from '../src/features/article-reader/server/legacyRoutes';
import {ReaderParseService} from '../src/features/article-reader/server/ReaderParseService';
import {clearReaderFetchCachesForTests} from '../src/features/article-reader/server/fetchCache';

// Actual reader handlers + actual CPU parser worker. Only synthetic HTML and
// an ephemeral loopback listener; never fetch a publisher or inspect live data.
const app=express();app.use(express.json());const parser=new ReaderParseService();
let reads=0,cancelledBodies=0,denyPublisher=false;const order:string[]=[];
const limiter:express.RequestHandler=(_req,_res,next)=>{order.push('limit');next();};
const guard:express.RequestHandler=(req,res,next)=>{order.push('guard');if(req.get('x-fixture')!=='approved'&&req.get('x-internal-fixture')!=='approved'){res.status(403).json({error:'denied'});return;}next();};
const text='This is an original publisher paragraph with a complete source account and enough independent detail for reliable extraction. '.repeat(15);
const html='<html><head><title>Original fixture article</title></head><body><article><h1>Original fixture article</h1><p>'+text+'</p><figure><img src="https://publisher.test/hero.jpg" data-src="https://publisher.test/original.jpg" onerror="window.unsafeFixture=1"><figcaption>Original caption</figcaption></figure><p>'+text+'</p><script>window.unsafeFixture=1</script></article></body></html>';
let servedHtml=html;
const safe=async(url:string)=>{const parsed=new URL(url);if(parsed.protocol!=='https:'||!['publisher.test','www.npr.org','text.npr.org','datawrapper.dwcdn.net'].includes(parsed.hostname))throw Error('Fixture private/unknown destination refused');return parsed.href;};
const transport=async(url:string)=>{if(url==='https://text.npr.org/g-s1-148731')return {response:new Response('<h1 class="story-title">NPR official synthetic edition</h1><div class="paragraphs-container"><p>'+text+'</p></div>'),finalUrl:url};reads++;assert.equal(new URL(url).hostname,'publisher.test');return {response:denyPublisher?new Response(new ReadableStream({cancel(){cancelledBodies++;return new Promise(()=>{});}}),{status:403}):new Response(servedHtml,{headers:{'Content-Type':'text/html'}}),finalUrl:url};};
const server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=(server.address() as any).port,origin='http://127.0.0.1:'+port;
const originalFetch=globalThis.fetch;
// The bundle uses the real loopback internal route. Add fixture authority only
// to that exact origin; all non-loopback requests fail closed in this test.
globalThis.fetch=((input:any,init:any={})=>{
 const url=typeof input==='string'?input:input.url;
 if(!String(url).startsWith(origin+'/'))throw Error('External network forbidden in reader fixture');
 const headers=new Headers(init.headers);if(!headers.has('x-fixture'))headers.set('x-internal-fixture','approved');
 return originalFetch(input,{...init,headers});
}) as typeof fetch;
const helpers=registerReaderRoutes(app,{
 readerApiLimiter:limiter,requireSensitiveRead:guard,serverPort:port,getEnv:()=>'',readerParseService:parser,
 escapeArticleHtml:value=>String(value||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'),
 textFromHtml:value=>cheerio.load(String(value||''))('body').text().replace(/\s+/g,' ').trim(),
 assertSafeExternalUrl:safe,safeExternalFetch:transport,readerSafeExternalFetch:transport,
 readLimitedText:async response=>response.text(),readLimitedJson:async response=>response.json(),
 isGoogleNewsArticleUrl:url=>url.includes('news.google.com'),resolveGoogleNewsArticleUrl:async url=>url,
 resolveSportsLeague:()=>null,
 resolveReaderFetchUrl:async url=>url.includes('news.google.com')?{safeUrl:url,inputUrl:url,resolvedVia:'google-news-unresolved',unresolvedGoogleNews:true}:{safeUrl:await safe(url),inputUrl:url,resolvedVia:'direct',unresolvedGoogleNews:false},
});
const post=(path:string,body:unknown,approved=true)=>originalFetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',...(approved?{'x-fixture':'approved'}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
try {
 for(const content of ['هذه مقالة إخبارية توثق تفاصيل الحدث ومصادره. '.repeat(40),'這是一篇完整的新聞報導，包含事件的詳細內容與公開來源。'.repeat(40),'Это подробная новостная статья с проверяемыми источниками. '.repeat(40)])assert.equal(helpers.hasMeaningfulArticleText(content),true,'Unicode publisher text is not ASCII-gated');
 assert.equal(helpers.hasMeaningfulArticleText('!@#$%'.repeat(500)),false);
 assert.equal(helpers.hasMeaningfulArticleText('Access denied. '.repeat(100)),false);
 assert.equal(helpers.hasMeaningfulArticleText(('Got a confidential news tip? Sign up for free newsletters. Get more CNBC delivered to your inbox. All Rights Reserved. More info about our products and services. ').repeat(5)),false,'Footer paragraphs cannot qualify as an inspected article body');
 const metadataPage=(nodes:unknown)=>`<html><head><title>Original fixture article</title><script type="application/ld+json">${JSON.stringify(nodes)}</script></head><body><h1>Original fixture article</h1><p>Thin lead.</p></body></html>`;
 const primary={'@type':'NewsArticle',url:'https://publisher.test/story',headline:'Original fixture article',articleBody:text};
 const full=helpers.extractStructuredArticleFromHtml(metadataPage([primary,{...primary,url:'https://publisher.test/related',articleBody:'Unrelated story. '.repeat(500)}]),'https://publisher.test/story');
 assert.equal(full?.content,text.trim());
 for(const restricted of [false,'false'])assert.equal(helpers.extractStructuredArticleFromHtml(metadataPage({...primary,isAccessibleForFree:restricted}),'https://publisher.test/story'),null,'restricted metadata is not a fallback body');
 assert.equal(helpers.extractStructuredArticleFromHtml(metadataPage({...primary,url:'https://publisher.test/related'}),'https://publisher.test/story'),null,'related story metadata is not a primary fallback');
 for(const path of ['/api/news/parse','/api/news/source-frame','/api/news/reader-bundle'])assert.equal((await post(path,{url:'https://publisher.test/story'},false)).status,403);
 assert.equal(reads,0,'denied requests cannot reach parser/transport');
 for(const path of ['/api/news/parse','/api/news/source-frame','/api/news/reader-bundle'])assert.equal((await post(path,{})).status,400);
 order.length=0;
 const parsed=await (await post('/api/news/parse',{url:'https://publisher.test/story',source:'Fixture Publisher'})).json();
 assert.deepEqual(order,['limit','guard']);assert.equal(parsed.title,'Original fixture article');assert.ok(parsed.content.includes(text.trim()));
 assert.ok(parsed.htmlContent.includes('https://publisher.test/original.jpg'),'original lazy media retained');
 assert.ok(parsed.htmlContent.includes('Original caption'));assert.ok(!parsed.htmlContent.includes('window.unsafeFixture'),'untrusted source script/event removed');
 const frame=await (await post('/api/news/source-frame',{url:'https://publisher.test/story',source:'Fixture Publisher'})).json();
 assert.ok(frame.html.includes('Original caption'));assert.ok(frame.text.includes(text.trim()));assert.ok(!frame.html.includes('window.unsafeFixture'));
 const bundle=await (await post('/api/news/reader-bundle',{url:'https://publisher.test/story',source:'Fixture Publisher'})).json();
 assert.equal(bundle.parsed.title,parsed.title);assert.ok(bundle.frame.html.includes('Original caption'));assert.equal(bundle.blocked,false);
 const unresolved=await (await post('/api/news/parse',{url:'https://news.google.com/rss/articles/fixture',fallbackTitle:'Preview',fallbackContent:'Only the supplied public preview.'})).json();
 assert.equal(unresolved.extractionMethod,'google-news-unresolved-fallback');assert.equal(unresolved.iframeAvailable,false);
 assert.ok(unresolved.content.includes('Only the supplied public preview.'),'unresolved wrapper is labelled rather than passed off as a full article');
 const invalid=await post('/api/news/parse',{url:'http://127.0.0.1/private',fallbackTitle:'Denied source'});assert.equal(invalid.status,200);
 const fallback=await invalid.json();assert.match(fallback.extractionMethod,/fallback/,'existing fallback contract remains unchanged');
 assert.equal(reads,1,'parse/frame/bundle reuse one original HTML cache; private/Google requests never fetch');
 denyPublisher=true;clearReaderFetchCachesForTests();
 const deniedFrame=await(await post('/api/news/source-frame',{url:'https://publisher.test/denied',fallbackTitle:'Unavailable fixture article'})).json();assert.match(deniedFrame.extractionMethod,/fallback/);assert.equal(cancelledBodies,1,'denied source-frame cancels its body without awaiting a stuck cancel promise');
 await post('/api/news/parse',{url:'https://publisher.test/denied-parse',fallbackTitle:'Unavailable fixture article'});assert.equal(cancelledBodies,2,'both registered reader transports retire denied response bodies');
 const official=await(await post('/api/news/parse',{url:'https://www.npr.org/2026/10/19/g-s1-148731/story',source:'NPR'})).json();
 assert.equal(official.title,'NPR official synthetic edition');assert.equal(official.extractionMethod,'npr-official-text');assert.equal(official.sourceUrl,'https://www.npr.org/2026/10/19/g-s1-148731/story');assert.ok(official.content.includes(text.trim()));assert.ok(official.htmlContent.includes('<p>'));assert.equal(reads,3,'official edition does not request the heavy NPR page');

 // Public span/div body layouts must agree across Parsed and snapshot. Hidden
 // subscriber bodies and footer/menu text cannot become article evidence.
 denyPublisher=false;
 for(const scope of ['ArticleBody-articleBody','caas-body']){
  clearReaderFetchCachesForTests();
  servedHtml='<html><head><title>Public market report</title></head><body><h1>Public market report</h1><div class="'+scope+'"><span>'+text+'</span></div></body></html>';
  const visible=await(await post('/api/news/reader-bundle',{url:'https://publisher.test/visible-'+scope,fallbackTitle:'Public market report',source:'Fixture Publisher'})).json();
  assert.ok(visible.parsed.content.includes(text.trim()));assert.ok(visible.frame.text.includes(text.trim()));assert.equal(visible.blocked,false);
 }
 clearReaderFetchCachesForTests();
 const restrictedBody='Hidden subscriber paragraphs must never enter a source packet. '.repeat(40);
 const restrictedMeta={'@type':'NewsArticle',url:'https://publisher.test/restricted',headline:'Restricted market report',isAccessibleForFree:false,hasPart:{'@type':'WebPageElement',isAccessibleForFree:false,cssSelector:'.restricted-body'}};
 servedHtml='<html><head><title>Restricted market report</title><script type="application/ld+json">'+JSON.stringify(restrictedMeta)+'</script></head><body><nav>Unrelated market menu</nav><h1>Restricted market report</h1><div class="ArticleBody-articleBody"><span hidden aria-hidden="true">'+restrictedBody+'</span><span class="restricted-body">'+restrictedBody+'</span></div><footer>Got a confidential news tip? Sign up for free newsletters. All Rights Reserved.</footer></body></html>';
 const restricted=await(await post('/api/news/reader-bundle',{url:'https://publisher.test/restricted',fallbackTitle:'Restricted market report',fallbackContent:'Public feed preview.',source:'Fixture Publisher'})).json();
 assert.equal(restricted.blocked,true);assert.doesNotMatch(JSON.stringify(restricted),/Hidden subscriber paragraphs|Unrelated market menu|confidential news tip/);
 assert.equal(restricted.frame.text,'Public feed preview.');assert.match(restricted.frame.html,/color-scheme: dark/);assert.match(restricted.frame.html,/Public feed preview/);
 assert.match(restricted.frame.html,/keeps the full text of this article for its subscribers/,'the page itself says that its text is not free');
 clearReaderFetchCachesForTests();servedHtml=servedHtml.replaceAll('"isAccessibleForFree":false','"isAccessibleForFree":true').replace('https://publisher.test/restricted','https://publisher.test/short');
 const short=await(await post('/api/news/reader-bundle',{url:'https://publisher.test/short',fallbackTitle:'Restricted market report',fallbackContent:'Public feed preview.',source:'Fixture Publisher'})).json();
 assert.doesNotMatch(JSON.stringify(short),/subscribers. Open Source/,'a short page alone is never called a paywall');
 if(process.env.GODS_EYE_READER_SNAPSHOT_CAPTURE)await writeFile(process.env.GODS_EYE_READER_SNAPSHOT_CAPTURE,JSON.stringify(restricted));
 // A framed chart is not a video; the player frame beside it still is.
 servedHtml=html.replace('<figure>','<iframe src="https://datawrapper.dwcdn.net/embed/abc/1/"></iframe><iframe src="https://publisher.test/embed/player/1"></iframe><figure>');
 const charted=await(await post('/api/news/parse',{url:'https://publisher.test/chart-story',source:'Fixture Publisher'})).json();
 assert.deepEqual((charted.media?.videos||[]).map((video:any)=>video.url),['https://publisher.test/embed/player/1']);
}finally{
 globalThis.fetch=originalFetch;parser.close();clearReaderFetchCachesForTests();server.closeAllConnections();
 await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
}
console.log('Reader route extraction: guard order, real-worker fidelity, lazy media/captions, sanitization, frame/bundle parity, cached source reuse and honest fallback contracts passed.');
