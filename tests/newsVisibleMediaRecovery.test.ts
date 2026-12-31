import assert from 'node:assert/strict';
import express from 'express';
import {registerNewsRoutes} from '../src/features/global-feed/server/newsRoutes';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
const index=new FeedResearchSourceIndex(':memory:');index.register([{id:'cnbc-preview',title:'A public market story',source:'CNBC',link:'https://www.cnbc.com/2026/10/20/market-story.html',image:'',contentSnippet:'A retained publisher excerpt.'}]);
const calls:string[]=[];const app=express();app.use(express.json());
const pass=(_req:any,_res:any,next:any)=>next();
registerNewsRoutes(app,{newsApiLimiter:pass,searchApiLimiter:pass,requireSensitiveRead:pass,feedResearchSources:index,recoverNewsArticleImage:async url=>{calls.push(url);return 'https://image.cnbcfm.com/api/v1/image/story.jpg';}} as any);
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));const port=(server.address() as any).port;
async function request(ids:string[],larger?:boolean){return fetch(`http://127.0.0.1:${port}/api/news/feed/articles/media`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids,...(larger?{larger}:{})})});}
try{
 const response=await request(['cnbc-preview','cnbc-preview','https://private.example/internal']);assert.equal(response.status,200);const body=await response.json();assert.equal(body.images[0].image,'https://image.cnbcfm.com/api/v1/image/story.jpg');assert.equal(body.images[1].image,'');assert.equal((await index.get('cnbc-preview'))?.image,body.images[0].image,'Recovered media remains available to the Reader and research source index');assert.deepEqual(calls,['https://www.cnbc.com/2026/10/20/market-story.html']);
 assert.equal((await request(Array.from({length:9},(_,i)=>String(i)))).status,400);assert.equal(calls.length,1);
 // A large place asks for the page's own photo: it is answered, and the record keeps the photo it came with (22 Dec 2026).
 index.register([{id:'thumb',title:'A story with a thumbnail',source:'CNBC',link:'https://www.cnbc.com/2026/10/21/thumb.html',image:'https://image.cnbcfm.com/small.jpg?w=140',contentSnippet:'A retained publisher excerpt.'}] as any);
 assert.equal((await (await request(['thumb'])).json()).images[0].image,'https://image.cnbcfm.com/small.jpg?w=140');assert.equal(calls.length,1,'A photo that is there needs no request.');
 const pinned=async(id:string,revision:string,larger=false)=>fetch(`http://127.0.0.1:${port}/api/news/feed/articles/media`,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:['thumb'],revisions:[{id,revision}],...(larger?{larger}:{})})});
 assert.equal((await pinned('other','a')).status,400);
 assert.deepEqual((await (await pinned('thumb','unrelated')).json()).images,[{id:'thumb',image:''}]);
 assert.equal(calls.length,1,'No publisher traffic for a missing or different revision');
 assert.equal((await (await request(['thumb'],true)).json()).images[0].image,'https://image.cnbcfm.com/api/v1/image/story.jpg');assert.equal(calls.length,2);assert.equal((await index.get('thumb'))?.image,'https://image.cnbcfm.com/small.jpg?w=140');
 const thumb=(await index.get('thumb'))!;
 let current='r1',read=0;
 index.get=async()=>({...thumb,canonicalArticleId:'thumb',canonicalRevisionId:++read>2?'r2':current});
 const answer=await (await pinned('thumb','r1')).json();
 assert.deepEqual(answer.images,[{id:'thumb',image:thumb.image,revision:'r1'}]);
 const obsolete=await (await pinned('thumb','r1',true)).json();
 assert.deepEqual(obsolete.images,[{id:'thumb',image:''}],'A revision retired during a publisher fetch cannot supply an old card');
}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));index.close();}
console.log('Visible-card media recovery accepts bounded known IDs only and preserves source identity.');
