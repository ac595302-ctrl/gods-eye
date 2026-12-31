import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {ReaderOwnerChanged} from '../src/features/article-reader/server/readerOwner';
import {registerAIProviderRoutes,type ServerAIProvider} from '../src/features/ask-ai/server/providerRoutes';

// Existing API compatibility routes, synthetic key strings and intercepted
// Anthropic bytes only. No native account, API billing or external network.
const app=express();app.use(express.json());const order:string[]=[];
let enabled=false,cached:any=null,cooled=false,externalCalls=0,forwarded:any;
let readerChecks=0,denyAt=Infinity;
const limiter:express.RequestHandler=(_req,_res,next)=>{order.push('limit');next();};
const guard:express.RequestHandler=(req,res,next)=>{order.push('guard');if(req.get('x-fixture')!=='approved'){res.status(403).json({error:'denied'});return;}next();};
const cooldown={until:Date.now()+60000,status:429,reason:'fixture-only'};
registerAIProviderRoutes(app,{
 aiApiLimiter:limiter,requireSensitiveRead:guard,getEnv:()=>enabled?'synthetic-fixture-not-a-key':'',
 getAppBaseUrl:()=>'',normalizeGeminiModelForApi:()=> 'fixture-model',
 activeAIProviderCooldown:()=>cooled?cooldown:null,
 sendAIProviderCooldown:(res,provider)=>res.status(503).json({code:'PROVIDER_UNAVAILABLE',provider}),
 sendAIProviderError:(res,provider,error:any)=>{res.setHeader('Retry-After',error.headers?.get('retry-after')||'1');return res.status(error.status||500).json({code:'PROVIDER_ERROR',provider});},
 getOpenAICompatibleProvider:(provider:ServerAIProvider)=>provider==='openai'?{apiKey:enabled?'synthetic-fixture-not-a-key':'',baseURL:'https://api.openai.com/v1',defaultModel:'fixture'}:null,
 geminiPromptCacheKey:()=> 'fixture-cache',readGeminiPromptCache:()=>cached,
 writeGeminiPromptCache:()=>{throw Error('No live Gemini SDK call is allowed in this fixture');},
 readerOwner:()=>()=>{if(++readerChecks>=denyAt)throw new ReaderOwnerChanged();},
});
const nativeFetch=globalThis.fetch;let origin='';
const event=(name:string,data:unknown)=>'event: '+name+'\ndata: '+JSON.stringify(data)+'\n\n';
globalThis.fetch=(async(input:any,init:any={})=>{
 const url=typeof input==='string'?input:input.url;
 if(origin&&String(url).startsWith(origin+'/'))return nativeFetch(input,init);
 if(url!=='https://api.anthropic.com/v1/messages')throw Error('External network forbidden in provider fixture');
 externalCalls++;forwarded=JSON.parse(init.body);
 if(forwarded.fixtureError)return new Response(JSON.stringify({error:{message:'Synthetic upstream 429'}}),{status:429,headers:{'retry-after':'17','Content-Type':'application/json'}});
 if(!forwarded.stream)return new Response(JSON.stringify({content:[{type:'text',text:'Original reply'}]}),{headers:{'Content-Type':'application/json'}});
 const sse=event('content_block_delta',{delta:{type:'thinking_delta',thinking:'Evidence checked. 🔎'}})
  +event('content_block_delta',{delta:{type:'text_delta',text:'Complete reply'}})
  +event('message_delta',{delta:{stop_reason:'end_turn'}});
 // Chunk across event and UTF-8 boundaries, exactly as a network body can.
 const bytes=new TextEncoder().encode(sse),unicode=bytes.findIndex(value=>value===0xf0);
 assert.ok(unicode>0);
 return new Response(new ReadableStream({start(controller){controller.enqueue(bytes.slice(0,unicode+1));controller.enqueue(bytes.slice(unicode+1,unicode+3));controller.enqueue(bytes.slice(unicode+3));controller.close();}}),{headers:{'Content-Type':'text/event-stream'}});
}) as typeof fetch;
const server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
origin='http://127.0.0.1:'+String((server.address() as any).port);
const post=(path:string,body:unknown={},approved=true)=>nativeFetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',...(approved?{'x-fixture':'approved'}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(3000)});
try{
 const routes=['/api/ai/generate','/api/ai/generate/stream','/api/ai/embed','/api/ai/chat','/api/ai/chat/stream','/api/ai/anthropic','/api/ai/anthropic/stream'];
 for(const route of routes)assert.equal((await post(route,{contents:['fixture']},false)).status,403);
 assert.equal(externalCalls,0);
 for(const route of routes){
  order.length=0;assert.equal((await post(route,{contents:['fixture']})).status,400,route);assert.deepEqual(order,['limit','guard']);
 }
 assert.equal((await post('/api/ai/generate',{provider:'openai'})).status,400);
 assert.equal((await post('/api/ai/chat',{provider:'unsupported'})).status,400);
 assert.equal((await post('/api/ai/embed',{contents:[]})).status,413,'embedding admission runs before SDK/key lookup');
 enabled=true;cached={text:'Full cached reply',cached:true,candidates:[]};
 const result=await (await post('/api/ai/generate',{contents:['fixture']})).json();assert.deepEqual(result,cached);assert.equal(externalCalls,0,'cache hit cannot construct/contact a provider');
 denyAt=1;readerChecks=0;
 assert.equal((await post('/api/ai/generate',{contents:['fixture'],readerOwner:{reference:'fixture'}})).status,409,'revoked Reader cannot receive a generic model cache hit');
 assert.equal(externalCalls,0);
 readerChecks=0;denyAt=1;
 assert.equal((await post('/api/ai/anthropic/stream',{messages:[],readerOwner:{reference:'fixture'}})).status,409,'denied Reader prompt never reaches provider');
 assert.equal(externalCalls,0);
 denyAt=Infinity;readerChecks=0;

 cooled=true;
 for(const route of routes)assert.equal((await post(route,{contents:['fixture']})).status,503,route);
 assert.equal(externalCalls,0,'shared cooldown blocks all provider paths');
 cooled=false;
 const plain=await post('/api/ai/anthropic',{messages:[{role:'user',content:'Synthetic prompt'}]});
 assert.equal(plain.status,200);assert.equal((await plain.json()).content[0].text,'Original reply');assert.equal(forwarded.messages[0].content,'Synthetic prompt');
 const limited=await post('/api/ai/anthropic',{fixtureError:true});assert.equal(limited.status,429);assert.equal(limited.headers.get('retry-after'),'17');
 const stream=await post('/api/ai/anthropic/stream',{messages:[]});assert.equal(stream.status,200);
 assert.match(stream.headers.get('content-type')!,/text\/event-stream/);assert.equal(stream.headers.get('x-accel-buffering'),'no');assert.equal(forwarded.stream,true);
 const body=await stream.text();const packets=body.trim().split('\n\n').map(packet=>({event:packet.split('\n')[0],data:JSON.parse(packet.split('\n')[1].slice(6))}));
 assert.deepEqual(packets.map(packet=>packet.event),['event: delta','event: delta','event: done']);
 assert.deepEqual(packets[0].data,{channel:'thinking',text:'Evidence checked. 🔎'});
 assert.deepEqual(packets[1].data,{channel:'content',text:'Complete reply'});
 assert.deepEqual(packets[2].data,{content:'Complete reply',thinking:'Evidence checked. 🔎',tool_calls:[],finish_reason:'end_turn'});
}finally{
 globalThis.fetch=nativeFetch;server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
}
console.log('AI provider extraction: all guard/validation/cooldown paths, cache identity, upstream status/Retry-After and split-body SSE reasoning/content/done framing passed without billing.');
