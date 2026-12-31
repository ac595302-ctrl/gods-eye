import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import { JSDOM } from 'jsdom';
import { prunePublisherDocument, prunePublisherHtml } from '../src/features/article-reader/server/publisherVisibility';
import { extractReadableArticle } from '../src/features/article-reader/server/parse/readability';

const url='https://publisher.test/report';
const visible='Public reporting describes the market event with dated, attributable observations and evidence. '.repeat(20);
const secret='RESTRICTED BODY must stay excluded. '.repeat(30);
const metadata={'@type':'NewsArticle',url,headline:'Market report',isAccessibleForFree:false,hasPart:{isAccessibleForFree:false,cssSelector:'.restricted'}};
const html='<html><head><title>Market report</title><script type="application/ld+json">'+JSON.stringify(metadata)+'</script></head><body><article><h1>Market report</h1><p>'+visible+'</p><div hidden>'+secret+'</div><div aria-hidden="true">'+secret+'</div><p style="display: none !important">'+secret+'</p><div class="restricted">'+secret+'</div></article></body></html>';
const dom=new JSDOM(html,{url});
try{prunePublisherDocument(dom.window.document,url);assert.doesNotMatch(dom.window.document.body.textContent||'',/RESTRICTED BODY/);assert.match(dom.window.document.body.textContent||'',/Public reporting/);}finally{dom.window.close();}
const $=cheerio.load(html);prunePublisherHtml($,url);assert.doesNotMatch($('body').text(),/RESTRICTED BODY/);assert.match($('body').text(),/Public reporting/);
const article=extractReadableArticle(html,url);assert.ok(article);assert.match(article.textContent||'',/Public reporting/);assert.doesNotMatch(article.textContent||'',/RESTRICTED BODY/);
const unrelated=cheerio.load(html.replace('"url":"'+url+'"','"url":"https://publisher.test/other"'));prunePublisherHtml(unrelated,url);assert.ok(unrelated('.restricted').length,'another article cannot declare restrictions for this page');
console.log('Visible article text survives both parser owners; hidden and primary restricted regions stay excluded.');
