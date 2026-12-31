import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { UNIFIED_NEWS_SOURCES, fetchUnifiedRssFeed } from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import { safeExternalFetch } from '../src/platform/network/server/safeExternalFetch';
import { readLimitedNewsText } from '../src/features/global-feed/server/ingestion/network/newsResponseBody';
import { classifyArticleAccess } from '../src/features/global-feed/server/ingestion/sources/newsSourceContractAudit';
import { ReaderParseService } from '../src/features/article-reader/server/ReaderParseService';
import { createExternalTransportDeadline } from '../src/platform/network/server/externalTransportDeadline';

// Public registry only. No API keys, browser cookies, Jina rescue, private account
// data, app database writes or script execution. Core-parser coverage is distinct
// from the reader-bundle's additional provider/Google-resolution paths.
const flag = (name: string, fallback='') => process.argv.find(value=>value.startsWith(`--${name}=`))?.slice(name.length+3)||fallback;
const output=path.resolve(flag('output','/tmp/gods-eye-publisher-qualification.ndjson'));
const selectedId=flag('source'), limit=Number(flag('limit','0')), concurrency=Number(flag('concurrency','3'));
if(!Number.isInteger(concurrency)||concurrency<1||concurrency>4||!Number.isInteger(limit)||limit<0)throw Error('Invalid bounded qualification options.');
if(!selectedId&&!limit&&!process.argv.includes('--all'))throw Error('Choose --all, --source=ID or --limit=N explicitly.');
const all=selectedId?UNIFIED_NEWS_SOURCES.filter(source=>source.id===selectedId):UNIFIED_NEWS_SOURCES;
if(!all.length)throw Error('Unknown source ID.');
const sources=limit?all.slice(0,limit):all;
await mkdir(path.dirname(output),{recursive:true});
let previous: any[]=[];
if(process.argv.includes('--resume')){try{previous=(await readFile(output,'utf8')).split('\n').filter(Boolean).map(line=>JSON.parse(line));}catch(error:any){if(error.code!=='ENOENT')throw error;}}
else await writeFile(output,'');
const completed=new Set(previous.map(result=>result.sourceId));
const parser=new ReaderParseService();let cursor=0,count=previous.length;
const controllers=new Set<AbortController>();let stopping=false;
const stop=()=>{stopping=true;controllers.forEach(controller=>controller.abort());};process.once('SIGINT',stop);process.once('SIGTERM',stop);
async function qualify(source:typeof UNIFIED_NEWS_SOURCES[number]){
 const controller=new AbortController();controllers.add(controller);
 const deadline=createExternalTransportDeadline(35000,[controller.signal]);
 const started=Date.now();const record:any={schemaVersion:1,sourceId:source.id,name:source.name,feedUrl:source.url,transport:new URL(source.url).hostname==='news.google.com'?'google-wrapper':source.id==='espn-top'?'espn':'direct-rss',observedAt:new Date().toISOString(),feedAvailable:false,articleAccess:'not-probed',coreExtraction:'not-probed',imagesInCore:0,thumbnailDeclared:false};
 try{
  const articles=await deadline.run(()=>fetchUnifiedRssFeed(source,deadline.signal));
  record.feedAvailable=articles.length>0;record.feedItems=articles.length;
  const article=articles.find(item=>/^https?:\/\//.test(item.link));
  if(!article){record.coreExtraction='no-article';return record;}
  record.articleUrl=article.link;record.thumbnailDeclared=Boolean(article.image);
  const {response,finalUrl}=await safeExternalFetch(article.link,{method:'GET',credentials:'omit',headers:{'User-Agent':'GodsEyeArticleReader/1.0',Accept:'text/html,application/xhtml+xml'}},{signal:deadline.signal,timeoutMs:Math.min(12000,deadline.remainingMs()),maxRedirects:4,retries:0});
  record.articleStatus=response.status;record.finalUrl=finalUrl;
  if(new URL(finalUrl).hostname==='news.google.com'){void response.body?.cancel().catch(()=>{});record.articleAccess='unresolved-google-wrapper';record.coreExtraction='requires-reader-resolver';return record;}
  const html=await readLimitedNewsText(response,1500000,Math.min(10000,deadline.remainingMs()),deadline.signal);
  record.responseBytesObserved=Buffer.byteLength(html);record.articleAccess=classifyArticleAccess(response.status,html);
  if(!response.ok||['metered-or-paywalled','login-required','bot-challenged'].includes(record.articleAccess)){record.coreExtraction='access-restricted';return record;}
  const extracted=await parser.parse(html,finalUrl,deadline.signal);
  if(!extracted){record.coreExtraction='no-readable-body';return record;}
  record.title=extracted.title;record.extractedCharacters=extracted.length;record.paragraphs=(extracted.content?.match(/<p\b/g)||[]).length;
  record.imagesInCore=(extracted.content?.match(/<img\b/g)||[]).length;
  record.coreExtraction=extracted.length>=320?'readable-core':'short-core';
  record.completeness='not-independently-certified';
 }catch(error){record.coreExtraction=record.feedAvailable?'article-or-parser-failure':'feed-failure';record.failure=error instanceof Error?error.message.slice(0,300):'Qualification failed';}
 finally{record.elapsedMs=Date.now()-started;deadline.cancel(Error('Qualification finished.'));deadline.dispose();controllers.delete(controller);}
 return record;
}
try{
 await Promise.all(Array.from({length:concurrency},async()=>{
  while(cursor<sources.length&&!stopping){const source=sources[cursor++];if(completed.has(source.id))continue;const result=await qualify(source);await appendFile(output,JSON.stringify(result)+'\n');count++;console.log(JSON.stringify({completed:count,total:sources.length,sourceId:source.id,feed:result.feedAvailable,extraction:result.coreExtraction,images:result.imagesInCore}));}
 }));
 console.log(JSON.stringify({output,total:sources.length,completed:count,stopped:stopping,qualification:'Public source feed + one article per registry ID; core extraction, not a completeness or rendered-reader certification.'}));
}finally{parser.close();process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
