import assert from 'node:assert/strict';import http from 'node:http';import express from 'express';
import {registerReaderMediaRoutes} from '../src/features/article-reader/server/mediaRoutes';
import {registerDocumentRoutes} from '../src/features/unified-files/server/documentRoutes';
import {registerScrapeRoute} from '../src/features/external-apps/server/scrapeRoute';
const app=express();app.use(express.json());const order:string[]=[];const requests:any[]=[];
const guard=(name:string):express.RequestHandler=>(req,res,next)=>{order.push(name);if(req.get('x-fixture')!=='approved'){res.status(403).end();return;}next();};
const read=guard('read'),limit=guard('limit');
const safe=async(url:string)=>{const parsed=new URL(url);if(parsed.protocol!=='https:'||parsed.hostname!=='public.test')throw Error('Fixture private URL refused');return parsed.href;};
const image=Buffer.from('original-image-fixture');
const transport=async(url:string,init:any,options:any)=>{requests.push({url,init,options});const type=url.endsWith('/json')?'application/json':url.endsWith('/not-image')?'text/plain':url.endsWith('/jpg')?'image/jpg; charset=binary':url.endsWith('/fakejpg')?'image/jpg+html':'image/png';return {response:new Response(type==='application/json'?'{"original":"preserved"}':type==='text/plain'?'not an image':image,{headers:{'Content-Type':type}}),finalUrl:url};};
const buffer=async(response:Response,maxBytes:number,signal?:AbortSignal)=>{signal?.throwIfAborted();const bytes=await response.arrayBuffer();assert.ok(bytes.byteLength<=maxBytes);return bytes;};
registerReaderMediaRoutes(app,{expensiveApiLimiter:limit,requireSensitiveRead:read,assertSafeExternalUrl:safe,safeExternalFetch:transport,readLimitedArrayBuffer:buffer});
registerDocumentRoutes(app,{aiApiLimiter:limit,requireSensitiveRead:read,getEnv:()=>''});
registerScrapeRoute(app,{expensiveApiLimiter:limit,requireSensitiveRead:read,assertSafeExternalUrl:safe,safeExternalFetch:transport,getEnv:()=>'',readLimitedArrayBuffer:buffer,readLimitedText:async response=>response.text(),readLimitedJson:async response=>response.json(),
 readerParseService:{parse:async()=>{throw Error('JSON does not invoke the article worker');}} as any,
 readerHelpers:{extractJinaReaderArticle:async()=>null,extractStructuredArticleFromHtml:()=>null,hasMeaningfulArticleText:()=>true}});
const server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+String((server.address() as any).port);
const request=(path:string,body:unknown=undefined,approved=true)=>fetch(origin+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(approved?{'x-fixture':'approved'}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(3000)});
try{
 assert.equal((await request('/api/news/reader-media?url=https%3A%2F%2Fpublic.test%2Fimage',undefined,false)).status,403);
 assert.equal((await request('/api/fetch-image',{url:'https://public.test/image'},false)).status,403);assert.equal(requests.length,0);
 const media=await request('/api/news/reader-media?url=https%3A%2F%2Fpublic.test%2Fimage&source=https%3A%2F%2Fpublic.test%2Fsource');
 assert.equal(media.status,200);assert.deepEqual(Buffer.from(await media.arrayBuffer()),image);assert.equal(media.headers.get('x-content-type-options'),'nosniff');assert.equal(media.headers.get('content-security-policy'),"default-src 'none'; sandbox");
 assert.equal(new Headers(requests[0].init.headers).get('referer'),'https://public.test/');assert.equal(new Headers(requests[0].init.headers).has('cookie'),false);
 const jpeg=await request('/api/news/reader-media?url=https%3A%2F%2Fpublic.test%2Fjpg');
 assert.equal(jpeg.status,200);assert.equal(jpeg.headers.get('content-type'),'image/jpeg');assert.deepEqual(Buffer.from(await jpeg.arrayBuffer()),image);
 assert.equal(jpeg.headers.get('x-content-type-options'),'nosniff');assert.equal(jpeg.headers.get('content-security-policy'),"default-src 'none'; sandbox");
 assert.equal((await request('/api/news/reader-media?url=https%3A%2F%2Fpublic.test%2Ffakejpg')).status,415,'only the exact JPEG alias is recognized');
 assert.equal((await request('/api/news/reader-media?url=https%3A%2F%2Fpublic.test%2Fnot-image')).status,415);
 assert.equal((await request('/api/news/reader-media?url=http%3A%2F%2F127.0.0.1%2Fprivate')).status,502);
 const photo=await (await request('/api/fetch-image',{url:'https://public.test/image'})).json();assert.equal(photo.base64,image.toString('base64'));assert.equal(photo.mimeType,'image/png');
 assert.equal((await request('/api/fetch-image',{})).status,400);
 assert.equal((await request('/api/fetch-image',{url:'https://public.test/not-image'})).status,415);
 assert.equal((await request('/api/models')).status,400,'absent key cannot instantiate/contact a provider');
 assert.equal((await request('/api/parse-document',{})).status,400);
 assert.equal((await request('/api/parse-document',{base64:'!!!!'})).status,400);
 const full='Complete original text 🔎';
 const extracted=await (await request('/api/parse-document',{base64:Buffer.from(full).toString('base64'),mimeType:'text/plain',fileName:'fixture.txt',extractOnly:true})).json();
 assert.equal(extracted.parser,'text-extraction-only');assert.equal(extracted.extractedChars,full.length);assert.ok(extracted.text.endsWith(full));assert.equal(extracted.degraded,false);
 const fallback=await (await request('/api/parse-document',{base64:Buffer.from('fixture').toString('base64'),mimeType:'image/png',fileName:'fixture.png'})).json();assert.equal(fallback.parser,'image-metadata-fallback');assert.equal(fallback.degraded,true);
 assert.equal((await request('/api/scrape',{})).status,400);
 const json=await (await request('/api/scrape',{url:'https://public.test/json'})).json();assert.equal(JSON.parse(json.text).original,'preserved');assert.equal(json.extractionMethod,'structured-json');
}finally{server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
console.log('Media/document/scrape extraction: guarded anonymous image bytes, MIME/URL refusal, bounded base64, complete extract-only text, honest missing-key fallback and JSON scraping passed without network/model calls.');
