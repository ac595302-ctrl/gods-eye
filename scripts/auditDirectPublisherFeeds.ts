import fs from 'node:fs/promises';import path from 'node:path';
import {UNIFIED_NEWS_SOURCES,fetchUnifiedRssFeed} from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import {safeExternalFetch} from '../src/features/global-feed/server/ingestion/network/feedExternalFetch';
import {readLimitedNewsText,discardNewsResponse} from '../src/features/global-feed/server/ingestion/network/newsResponseBody';
import {classifyArticleAccess} from '../src/features/global-feed/server/ingestion/sources/newsSourceContractAudit';
const ids=process.argv.find(arg=>arg.startsWith('--ids='))?.slice(6).split(','),out=process.argv.find(arg=>arg.startsWith('--out='))?.slice(6);
if(!out)throw Error('Supply an explicit --out= path; this audit never reads a desktop profile.');
const sources=UNIFIED_NEWS_SOURCES.filter(source=>!ids||ids.includes(source.id)),results:any[]=[];let cursor=0;
await Promise.all(Array.from({length:6},async()=>{while(cursor<sources.length){const source=sources[cursor++],start=performance.now();const row:any={id:source.id,name:source.name,url:source.url,transport:source.transport||'rss',checkedAt:new Date().toISOString()};
 try{const articles=await fetchUnifiedRssFeed(source);Object.assign(row,{articles:articles.length,feedImages:articles.filter(article=>article.image).length,feedMs:Math.round(performance.now()-start)});const article=articles[0];
  if(article&&ids){row.articleUrl=article.link;const time=performance.now(),{response,finalUrl}=await safeExternalFetch(article.link,{headers:{'User-Agent':'GodsEyeFeedAudit/1.0 (+public publisher preview)','Accept':'text/html'}},{timeoutMs:4500,maxRedirects:3});row.articleStatus=response.status;row.articleMs=Math.round(performance.now()-time);row.finalArticleUrl=finalUrl;
   const html=response.ok?await readLimitedNewsText(response,650000,4500):'';discardNewsResponse(response);row.articleAccess=classifyArticleAccess(response.status,html);
   const image=article.image;if(image){const started=performance.now(),{response}=await safeExternalFetch(image,{headers:{Range:'bytes=0-2047','User-Agent':'GodsEyeFeedAudit/1.0'}},{timeoutMs:4500,maxRedirects:3});row.imageStatus=response.status;row.imageContentType=response.headers.get('content-type');row.imageMs=Math.round(performance.now()-started);row.imageAvailable=response.ok&&row.imageContentType?.startsWith('image/');discardNewsResponse(response);}
  }
 }catch(error){row.failure=String((error as Error).message).slice(0,200);}results.push(row);await fs.mkdir(path.dirname(path.resolve(out)),{recursive:true});await fs.writeFile(out,JSON.stringify({kind:'Live public publisher feed audit; no profile/model/API-key requests',results},null,2));console.log(source.id,row.articles??row.failure);
}}));
