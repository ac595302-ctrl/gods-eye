import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import * as cheerio from 'cheerio';
import {registerReaderRoutes} from '../src/features/article-reader/server/legacyRoutes';
import {ReaderParseService} from '../src/features/article-reader/server/ReaderParseService';
import {readerPage} from '../src/features/article-reader/server/readerPage';
import {isOtherPageText} from '../src/features/article-reader/contracts/readerTextQuality';
import {clearReaderFetchCachesForTests} from '../src/features/article-reader/server/fetchCache';

/** A publisher that answers only a browser: the page that the reader's window shows goes through the same reading. */
const url='https://www.publisher.test/news/harbour',title='Harbour dredging starts in spring',summary='The harbour authority approved the dredging contract on Monday.';
const story=Array.from({length:9},(_,i)=>`The harbour authority described step ${i+1} of the dredging contract, with its dates, its cost and the two villages that asked for a later start of the work.`);
const pageOf=(body:string,head='')=>`<!doctype html><html><head><title>${title}</title>${head}</head><body><article><h1>${title}</h1>${body}</article></body></html>`;
const closed=`<script type="application/ld+json">${JSON.stringify({'@type':'NewsArticle',headline:title,url,isAccessibleForFree:false})}</script>`;
const rules=`<div class="reader-legal"><p>We are committed to a lively but civil forum for discussion. Please keep comments relevant and respectful. Comments may take up to an hour to appear on the site. You will receive an email if there is a reply to your comment, an update to a thread you follow or if a user you follow comments. Visit our community guidelines for more information.</p></div>`;
let answer=()=>new Response('no',{status:403}),reads=0;
const app=express();app.use(express.json({limit:'12mb'}));const server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=(server.address() as {port:number}).port,transport=async()=>{reads++;return {response:answer(),finalUrl:url};},parser=new ReaderParseService();
registerReaderRoutes(app,{
 readerApiLimiter:(_req,_res,next)=>next(),requireSensitiveRead:(_req,_res,next)=>next(),serverPort:port,getEnv:()=>'',readerParseService:parser,
 escapeArticleHtml:value=>String(value||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'),
 textFromHtml:value=>cheerio.load(String(value||''))('body').text().replace(/\s+/g,' ').trim(),
 assertSafeExternalUrl:async(raw:string)=>raw,safeExternalFetch:transport,readerSafeExternalFetch:transport,readLimitedText:async response=>response.text(),readLimitedJson:async response=>response.json(),
 isGoogleNewsArticleUrl:()=>false,resolveGoogleNewsArticleUrl:async raw=>raw,resolveSportsLeague:()=>null,
 resolveReaderFetchUrl:async raw=>({safeUrl:raw,inputUrl:raw,resolvedVia:'direct',unresolvedGoogleNews:false}),
});
const ask=async(extra:Record<string,unknown>={})=>{clearReaderFetchCachesForTests();reads=0;const response=await fetch(`http://127.0.0.1:${port}/api/news/reader-bundle`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url,fallbackTitle:title,fallbackContent:summary,source:'Publisher',...extra})});return response.json() as Promise<any>;};
try{
 const refused=await ask();assert.equal(refused.blocked,true);assert.match(refused.parsed.htmlContent,/only in a browser/);
 const full=await ask({page:{url,html:pageOf(story.map(p=>`<p>${p}</p>`).join('<p>Article continues below this ad</p>'))}});
 assert.equal(full.blocked,false);assert.equal(reads,0,'the publisher is not asked again');for(const p of story)assert.ok(full.parsed.content.includes(p));assert.doesNotMatch(full.parsed.content,/continues below/);
 assert.ok(full.frame?.html,'the Page view has it too');
 // A subscribers' article stays on the publisher's page, whatever the page shows.
 const member=await ask({page:{url,html:pageOf(story.map(p=>`<p>${p}</p>`).join(''),closed)}});
 assert.equal(member.blocked,true);assert.match(member.parsed.htmlContent,/for its subscribers/);assert.ok(!JSON.stringify(member).includes(story[3]!));
 // The rules for comments are not the story.
 const other=await ask({page:{url,html:pageOf(rules)}});assert.equal(other.blocked,true);assert.doesNotMatch(other.parsed.content,/civil forum/);
 answer=()=>new Response(pageOf(rules),{status:200});const direct=await ask();assert.equal(direct.blocked,true);assert.doesNotMatch(direct.parsed.content,/civil forum/);
 // A page of another site never stands for this article.
 answer=()=>new Response('no',{status:403});const foreign=await ask({page:{url:'https://elsewhere.test/x',html:pageOf(story.map(p=>`<p>${p}</p>`).join(''))}});assert.equal(foreign.blocked,true);assert.ok(reads>0);
}finally{server.close();await (parser as unknown as {close?():Promise<void>}).close?.();}
assert.equal(readerPage({html:'x'.repeat(300),url:'https://m.publisher.co.uk/a'},'https://www.publisher.co.uk/b')?.url,'https://m.publisher.co.uk/a');
for(const bad of [null,{},{html:'short',url},{html:'x'.repeat(300),url:'file:///x'},{html:'x'.repeat(300),url:'https://other.co.uk/'}])assert.equal(readerPage(bad,'https://www.publisher.co.uk/b'),null);

// Wrong text: a program, a copyright line, a biography. Real short stories stay, in any script.
assert.equal(isOtherPageText('{"ENV":"abc","BASE":"x"}',[]),true);
assert.equal(isOtherPageText('Copying, distribution, or any other form of use of materials is possible with written consent.',['Prezident Toshkentda investitsiya dasturini tasdiqladi']),true);
assert.equal(isOtherPageText('O Governo decidiu conceder tolerância de ponto para os dias 24 e 31.',['Governo dá tolerância de ponto nos dias 24 e 31']),false);
assert.equal(isOtherPageText('北京市政府周三宣布新的地铁线路将于明年开通。',['北京新地铁线路明年开通','北京市政府宣布']),false);
assert.equal(isOtherPageText('A short note.',['Live']),false,'a headline that says too little judges nothing');
console.log('reader shown page: ok');
