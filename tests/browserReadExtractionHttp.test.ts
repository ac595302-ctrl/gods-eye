import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import type {Browser} from 'playwright';
import {BrowserLeasePool} from '../src/platform/browser/server/browserLeasePool';
import {registerBrowserReadRoute} from '../src/features/external-apps/server/browserReadRoute';

// Real HTTP and lease owner; fake browser/page only. Never launches Chromium,
// controls native UI, reads cookies or contacts a public/private website.
const app=express();app.use(express.json());const order:string[]=[];
let contexts=0,closed=0,launches=0,url='',routeHandler:any;
const page={
 on() {},goto:async(value:string)=>{url=value;if(value.endsWith('/failure'))throw Error('Synthetic navigation failure');return {status:()=>200};},
 waitForTimeout:async(ms:number)=>{assert.equal(ms,750);},url:()=>url,
 evaluate:async()=>({title:'Original source',text:'Full source text',headings:['Original'],
  links:[{label:'Valid',url:'https://public.test/link'},{label:'Private',url:'http://127.0.0.1/secret'}],
  forms:[{action:'http://127.0.0.1/write',method:'POST',fields:[]}]}),
};
const browser={
 isConnected:()=>true,on(){},close:async()=>{},
 newContext:async(options:any)=>{
  assert.equal(options.acceptDownloads,false);assert.equal(options.bypassCSP,false);assert.equal(options.ignoreHTTPSErrors,false);assert.equal(options.serviceWorkers,'block');
  assert.equal(options.storageState,undefined,'no account cookies injected');contexts++;
  return {route:async(pattern:string,handler:any)=>{assert.equal(pattern,'**/*');routeHandler=handler;},newPage:async()=>page,close:async()=>{closed++;}};
 },
} as unknown as Browser;
const pool=new BrowserLeasePool(async()=>{launches++;return browser;},60000,2);
const safe=async(value:string)=>{const parsed=new URL(value);if(parsed.protocol!=='https:'||parsed.hostname!=='public.test')throw Error('Untrusted destination refused');return parsed.href;};
const limiter:express.RequestHandler=(_req,_res,next)=>{order.push('limit');next();};
const guard:express.RequestHandler=(req,res,next)=>{order.push('guard');if(req.get('x-fixture')!=='approved'){res.status(403).end();return;}next();};
registerBrowserReadRoute(app,{expensiveApiLimiter:limiter,requireSensitiveRead:guard,assertSafeExternalUrl:safe,secureBrowserPool:pool});
const server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+String((server.address() as any).port);
const request=(body:unknown,approved=true)=>fetch(origin+'/api/browser/read',{method:'POST',headers:{'Content-Type':'application/json',...(approved?{'x-fixture':'approved'}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(3000)});
try{
 assert.equal((await request({url:'https://public.test/story'},false)).status,403);assert.equal(launches,0);
 assert.equal((await request({})).status,400);assert.equal(launches,0);
 assert.equal((await request({url:'http://127.0.0.1/secret'})).status,502);assert.equal(launches,0);
 order.length=0;const result=await request({url:'https://public.test/story'});assert.equal(result.status,200);assert.deepEqual(order,['limit','guard']);
 const body=await result.json();assert.equal(body.readOnly,true);assert.equal(body.text,'Full source text');
 assert.deepEqual(body.links,[{label:'Valid',url:'https://public.test/link'}]);assert.equal(body.forms[0].action,'');
 assert.equal(contexts,1);assert.equal(closed,1);assert.equal(pool.stats().active,0);
 for(const [kind,target,expected] of [['image','https://public.test/photo','abort'],['websocket','https://public.test/socket','abort'],['script','http://127.0.0.1/private','abort'],['script','https://public.test/script','continue']]){
  let observed='';await routeHandler({request:()=>({resourceType:()=>kind,url:()=>target}),abort:async()=>{observed='abort';},continue:async()=>{observed='continue';}});assert.equal(observed,expected);
 }
 const failure=await request({url:'https://public.test/failure'});assert.equal(failure.status,502);assert.equal(closed,2);assert.equal(pool.stats().active,0);
 assert.equal(launches,1,'same injected pool reused after normal completion and failure');
}finally{
 await pool.close();server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
}
console.log('Browser-read extraction: guards, pre-lease URL refusal, isolated-context protections, per-resource filtering, response shape and normal/error lease cleanup passed.');
