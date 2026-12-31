import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {registerAIProviderRoutes,type AIProviderRouteDependencies} from '../src/features/ask-ai/server/providerRoutes';
const nativeFetch=globalThis.fetch;let configured=false,calls=0;
globalThis.fetch=(async(url,init)=>{calls++;assert.match(String(url),/^https:\/\/openrouter.ai\/api\/v1\/models/);assert.equal(new Headers(init?.headers).get('authorization'),'Bearer fixture-private-key');return Response.json({data:[{id:'current/model',name:'Current text model',architecture:{output_modalities:['text']}}]});}) as typeof fetch;
const app=express();
try {registerAIProviderRoutes(app,{
 aiApiLimiter:(_req,_res,next)=>next(),requireSensitiveRead:(req,res,next)=>{if(req.get('x-fixture')==='allowed')next();else res.status(403).json({error:'denied'});},
 getAppBaseUrl:()=>'',normalizeGeminiModelForApi:model=>String(model||'fixture'),activeAIProviderCooldown:()=>null,sendAIProviderCooldown:res=>res.status(503).json({error:'cooldown'}),sendAIProviderError:res=>res.status(502).json({error:'fixture failure'}),geminiPromptCacheKey:()=>'',readGeminiPromptCache:()=>null,writeGeminiPromptCache:()=>{},
 getEnv:()=>'',getOpenAICompatibleProvider:()=>({apiKey:configured?'fixture-private-key':'',baseURL:'https://openrouter.ai/api/v1',defaultModel:'default'}),
} as AIProviderRouteDependencies);} finally {globalThis.fetch=nativeFetch;}
const server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${(server.address() as any).port}`;
const get=(query:string,allowed=true)=>nativeFetch(origin+'/api/ai/models?'+query,{headers:allowed?{'x-fixture':'allowed'}:{}});
try {
 assert.equal((await get('provider=openrouter',false)).status,403);assert.equal(calls,0);
 assert.equal((await get('provider=untrusted')).status,400);assert.equal(calls,0);
 assert.equal((await get('provider=openrouter')).status,503);assert.equal(calls,0);
 configured=true;
 const [one,two]=await Promise.all([get('provider=openrouter'),get('provider=openrouter')]);assert.equal(one.status,200);assert.equal(two.status,200);const body=await one.json();assert.deepEqual(body,{provider:'openrouter',models:[{id:'current/model',name:'Current text model'}]});assert.equal(JSON.stringify(body).includes('private-key'),false);assert.equal(calls,1);
} finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
console.log('Authenticated metadata endpoint rejects invalid providers, preserves missing-key errors, coalesces reads and never returns credentials.');
