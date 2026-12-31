import { readFile, appendFile, writeFile } from 'node:fs/promises';
import { safeExternalFetch } from '../src/platform/network/server/safeExternalFetch';
import { readLimitedNewsText } from '../src/features/global-feed/server/ingestion/network/newsResponseBody';
import { extractReadableArticle } from '../src/features/article-reader/server/parse/readability';
import { extractReadableArticleBefore } from '../tests/fixtures/readerReadabilityBefore20261006';
const option=(name:string,fallback:string)=>process.argv.find(value=>value.startsWith(`--${name}=`))?.slice(name.length+3)||fallback;
const input=option('input','/tmp/gods-eye-all-publishers-baseline.ndjson'),output=option('output','/tmp/gods-eye-publisher-media-comparison.ndjson');
const records=(await readFile(input,'utf8')).trim().split('\n').map(line=>JSON.parse(line)).filter(row=>row.coreExtraction==='readable-core'&&!row.imagesInCore);
await writeFile(output,'');let cursor=0;
await Promise.all(Array.from({length:2},async()=>{
 while(cursor<records.length){const row=records[cursor++],controller=new AbortController(),timer=setTimeout(()=>controller.abort(),18000);
  let result:any={sourceId:row.sourceId,url:row.finalUrl||row.articleUrl,baselineCommit:'4d5b237e',observedAt:new Date().toISOString()};
  try{const {response,finalUrl}=await safeExternalFetch(result.url,{headers:{Accept:'text/html','User-Agent':'GodsEyeArticleReader/1.0'}},{signal:controller.signal,timeoutMs:12000,maxRedirects:4,retries:0});
   if(!response.ok){void response.body?.cancel();throw Error(`HTTP ${response.status}`);}
   const html=await readLimitedNewsText(response,1500000,6000,controller.signal);
   const before=extractReadableArticleBefore(html,finalUrl),after=extractReadableArticle(html,finalUrl);
   const images=(value:any)=>(value?.content?.match(/<img\b/g)||[]).length;
   const body=(value:any)=>(value?.textContent||'').replace(/\s+/g,' ').trim();
   result={...result,beforeImages:images(before),afterImages:images(after),beforeCharacters:before?.length||0,afterCharacters:after?.length||0,existingTextPreserved:body(after).includes(body(before)),titlePreserved:before?.title===after?.title};
  }catch(error){result.failure=error instanceof Error?error.message:'Comparison failed';}
  finally{clearTimeout(timer);controller.abort();}
  await appendFile(output,JSON.stringify(result)+'\n');console.log(JSON.stringify(result));
 }
}));
console.log(JSON.stringify({output,eligibleSources:records.length,method:'Both parsers run against the same fetched public HTML; this controls live-source variation but does not certify whole publisher fidelity.'}));
