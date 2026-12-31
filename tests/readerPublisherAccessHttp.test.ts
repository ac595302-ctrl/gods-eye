import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import * as cheerio from 'cheerio';
import { registerReaderRoutes } from '../src/features/article-reader/server/legacyRoutes';
import { ReaderParseService } from '../src/features/article-reader/server/ReaderParseService';
import { clearReaderFetchCachesForTests } from '../src/features/article-reader/server/fetchCache';

// Every transport is synthetic. The key value only detects an attempted rescue;
// no publisher, account, third party, or operator profile is contacted.
const url = 'https://publisher.test/market-report', title = 'A market report about changing conditions';
const description = 'The publisher describes the public details of its market report for readers.';
const secret = 'UNAVAILABLE SUBSCRIBER BODY must never become article text. '.repeat(50);
const metadata = {'@type':'NewsArticle',url,headline:title,isAccessibleForFree:false};
const closed = `<html><head><title>${title}</title><meta property="og:description" content="${description}"><link rel="amphtml" href="https://publisher.test/amp"><script type="application/ld+json">${JSON.stringify(metadata)}</script></head><body><article><h1>${title}</h1><p>${secret}</p></article></body></html>`;
const publicText = 'Public reporting on the market gives a dated observation and clear context for the reader. '.repeat(20);
const open = `<html><head><title>${title}</title></head><body><article><h1>${title}</h1><p>${publicText}</p></article></body></html>`;
let response = () => new Response(closed), requests: string[] = [], ampPage = '';
const app = express(); app.use(express.json({limit:'4mb'}));
const server = http.createServer(app);
await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
const parser = new ReaderParseService();
const safe = async (raw: string) => { assert.ok(raw.startsWith('https://publisher.test/')); return raw; };
const transport = async (raw: string) => {
  requests.push(raw);
  if (raw === 'https://publisher.test/amp' && ampPage) return {response:new Response(ampPage),finalUrl:raw};
  if (raw !== url) throw Error('Unexpected alternative request');
  return {response:response(),finalUrl:url};
};
registerReaderRoutes(app, {
  readerApiLimiter:(_req,_res,next)=>next(), requireSensitiveRead:(_req,_res,next)=>next(), serverPort:(server.address() as {port:number}).port,
  getEnv:(...names:string[])=>names.includes('JINA_API_KEY')?'synthetic-key':'', readerParseService:parser,
  escapeArticleHtml:value=>String(value||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'),
  textFromHtml:value=>cheerio.load(String(value||''))('body').text().replace(/\s+/g,' ').trim(),
  assertSafeExternalUrl:safe as never, safeExternalFetch:transport as never, readerSafeExternalFetch:transport as never,
  readLimitedText:async result=>result.text(), readLimitedJson:async result=>result.json(),
  isGoogleNewsArticleUrl:()=>false, resolveGoogleNewsArticleUrl:async raw=>raw, resolveSportsLeague:()=>null,
  resolveReaderFetchUrl:async raw=>({safeUrl:raw,inputUrl:raw,resolvedVia:'direct',unresolvedGoogleNews:false}),
});
const originalFetch = globalThis.fetch;
globalThis.fetch = ((input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!raw.startsWith(origin + '/')) throw Error('External network forbidden in fixture');
  return originalFetch(input, init);
}) as typeof fetch;
const ask = async (path:string, extra:Record<string,unknown>={}) => (await originalFetch(origin+path, {
  method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({url,fallbackTitle:title,fallbackContent:'A short feed preview.',source:'Fixture Publisher',...extra}),
})).json() as Promise<any>;
try {
  clearReaderFetchCachesForTests(); requests=[];
  const bundle = await ask('/api/news/reader-bundle');
  assert.equal(bundle.blocked,true);
  assert.equal(bundle.parsed.content,description);
  assert.equal(bundle.parsed.diagnostics.previewOrigin,'publisher-description');
  assert.equal(bundle.parsed.sourceUrl,url);
  assert.equal(bundle.frame.text,description);
  assert.doesNotMatch(JSON.stringify(bundle),/UNAVAILABLE SUBSCRIBER BODY/);
  assert.deepEqual(requests,[url],'no AMP, source-frame re-fetch, or third-party request after a gate');

  const directFrame = await ask('/api/news/source-frame');
  assert.equal(directFrame.text,description);
  assert.doesNotMatch(JSON.stringify(directFrame),/UNAVAILABLE SUBSCRIBER BODY/);
  assert.deepEqual(requests,[url,url],'restricted markup is not retained in the HTML cache');

  clearReaderFetchCachesForTests(); requests=[];
  response = () => new Response('denied',{status:403});
  for (const path of ['/api/news/parse','/api/news/source-frame']) {
    const denied = await ask(path);
    assert.match(denied.extractionMethod,/fallback/);
    assert.doesNotMatch(JSON.stringify(denied),/UNAVAILABLE SUBSCRIBER BODY/);
  }
  assert.deepEqual(requests,[url,url],'a refusal is not sent to another reader');

  clearReaderFetchCachesForTests(); requests=[]; response=()=>new Response(open);
  const before = await ask('/api/news/reader-bundle');
  assert.equal(before.blocked,false); assert.ok(before.parsed.content.includes(publicText.trim()));
  response=()=>new Response(closed);
  const after = await ask('/api/news/reader-bundle',{refresh:true});
  assert.equal(after.blocked,true); assert.equal(after.parsed.content,description);
  assert.doesNotMatch(JSON.stringify(after),/UNAVAILABLE SUBSCRIBER BODY/);
  assert.deepEqual(requests,[url,url],'refresh replaces the prior public HTML before gate evaluation');

  clearReaderFetchCachesForTests(); requests=[]; response=()=>{throw Error('Synthetic connection failure');};
  const failed = await ask('/api/news/reader-bundle');
  assert.equal(failed.blocked,true);
  assert.equal(failed.parsed.diagnostics.publisherUnavailable,true);
  assert.deepEqual(requests,[url],'connection failure does not try another reader or repeat the publisher request');

  const thin = `<html><head><title>${title}</title><link rel="amphtml" href="https://publisher.test/amp"></head><body><article><h1>${title}</h1><p>Brief public preview.</p></article></body></html>`;
  clearReaderFetchCachesForTests(); requests=[]; response=()=>new Response(thin);
  const unknown = await ask('/api/news/reader-bundle');
  assert.equal(unknown.blocked,true);
  assert.deepEqual(requests,[url],'an undeclared access state cannot authorize an alternate reader');

  clearReaderFetchCachesForTests(); requests=[];
  const explicitlyFree={'@type':'NewsArticle',url,headline:title,isAccessibleForFree:true};
  response=()=>new Response(thin.replace('</head>',`<script type="application/ld+json">${JSON.stringify(explicitlyFree)}</script></head>`));
  ampPage=`<html><head><title>${title}</title><script type="application/ld+json">${JSON.stringify({...explicitlyFree,url:'https://publisher.test/amp',articleBody:publicText})}</script></head><body><h1>${title}</h1></body></html>`;
  const free = await ask('/api/news/reader-bundle');
  assert.equal(free.blocked,false); assert.ok(free.parsed.content.includes(publicText.trim()));
  assert.deepEqual(requests,[url,'https://publisher.test/amp'],'publisher-declared free content retains its official alternate path');
  ampPage='';

  clearReaderFetchCachesForTests(); requests=[];
  const size=Math.max(open.length,closed.length)+32;
  const pad=(value:string)=>value+'<!--'+'.'.repeat(size-value.length-7)+'-->';
  const [visiblePage, gatedPage] = await Promise.all([
    ask('/api/news/reader-bundle',{page:{url,html:pad(open)}}),
    ask('/api/news/reader-bundle',{page:{url,html:pad(closed)}}),
  ]);
  assert.equal(visiblePage.blocked,false);
  assert.ok(visiblePage.parsed.content.includes(publicText.trim()));
  assert.equal(gatedPage.blocked,true);
  assert.equal(gatedPage.parsed.content,'A short feed preview.');
  assert.doesNotMatch(JSON.stringify(gatedPage),/UNAVAILABLE SUBSCRIBER BODY/);
  assert.deepEqual(requests,[],'different same-length shown pages are isolated without another publisher fetch');
} finally {
  globalThis.fetch=originalFetch; parser.close(); clearReaderFetchCachesForTests(); server.closeAllConnections();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
}
console.log('Reader access: source/frame/bundle preserve public previews and stop on subscriber gates and refusals.');
