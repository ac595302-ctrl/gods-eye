import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { registerReaderBundleRoute } from '../src/features/article-reader/server/bundleRoute';
import { clearReaderFetchCachesForTests, getReaderFetchCacheStatsForTests } from '../src/features/article-reader/server/fetchCache';
const app=express();app.use(express.json());
let calls=0,workSignal:AbortSignal|undefined,finish:(()=>void)|undefined;
registerReaderBundleRoute(app,{
 guards:[(req,res,next)=>req.get('x-fixture-operator')==='yes'?next():res.status(403).end()],origin:'http://127.0.0.1:9999',headers:()=>({'Content-Type':'application/json'}),
 frame:({parsedArticle})=>({html:parsedArticle.htmlContent,text:parsedArticle.content}),decorate:(payload,options)=>({...payload,...options}),
 fetch:(async(_url,init)=>{calls++;workSignal=init?.signal as AbortSignal;return new Promise<Response>((resolve,reject)=>{finish=()=>resolve(new Response(JSON.stringify({content:'Exact complete article text.',htmlContent:'<p>Exact complete article text.</p>',sourceUrl:'https://publisher.test/story',extractionMethod:'readability'})));workSignal!.addEventListener('abort',()=>reject(workSignal!.reason),{once:true});});}) as typeof fetch,
});
const server=app.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();assert.ok(address&&typeof address!=='string');
const url=`http://127.0.0.1:${address.port}/api/news/reader-bundle`,headers={'Content-Type':'application/json','x-fixture-operator':'yes'};
const send=(id:string,signal?:AbortSignal)=>fetch(url,{method:'POST',headers,body:JSON.stringify({url:`https://publisher.test/${id}`}),signal});
const wait=async(check:()=>boolean)=>{for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setTimeout(resolve,5));assert.ok(check());};
try{
 assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
 assert.equal((await fetch(url,{method:'POST',headers,body:'{}'})).status,400);
 const a=new AbortController(),b=new AbortController();const first=send('shared',a.signal),second=send('shared',b.signal);
 await wait(()=>calls===1&&Boolean(finish));await new Promise(resolve=>setTimeout(resolve,20));a.abort();await assert.rejects(first);assert.equal(workSignal!.aborted,false);finish!();
 const result=await (await second).json();assert.equal(result.parsed.content,'Exact complete article text.');assert.equal(result.frame.html,'<p>Exact complete article text.</p>');assert.equal(calls,1);
 const c=new AbortController();const cancelled=send('final',c.signal);await wait(()=>calls===2);c.abort();await assert.rejects(cancelled);await wait(()=>workSignal!.aborted);await wait(()=>getReaderFetchCacheStatsForTests().bundleInFlight===0);
 const retried=send('final');await wait(()=>calls===3);finish!();assert.equal((await retried).status,200);
}finally{clearReaderFetchCachesForTests();await new Promise<void>(resolve=>server.close(()=>resolve()));}
const hung=express();hung.use(express.json());
registerReaderBundleRoute(hung,{guards:[],origin:'http://127.0.0.1:9999',headers:()=>({}),frame:()=>({}),decorate:p=>p,fetch:(async()=>new Promise(()=>{})) as typeof fetch,timeoutMs:20});
const slow=hung.listen(0,'127.0.0.1');await once(slow,'listening');const p=slow.address();assert.ok(p&&typeof p!=='string');
try{const response=await fetch(`http://127.0.0.1:${p.port}/api/news/reader-bundle`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:'https://publisher.test/hung'})});assert.equal(response.status,504);assert.equal(getReaderFetchCacheStatsForTests().bundleInFlight,0);}
finally{clearReaderFetchCachesForTests();await new Promise<void>(resolve=>slow.close(()=>resolve()));}
console.log('Actual HTTP reader route: guards, same-key parity, subscriber cancellation, final disconnect, fresh retry and hung transport deadline passed.');
