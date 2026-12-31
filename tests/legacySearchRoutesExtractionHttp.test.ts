import assert from 'node:assert/strict';import http from 'node:http';import express from 'express';
import {registerLegacySearchRoutes} from '../src/features/intel-search/server/legacySearchRoutes';
const app=express();app.use(express.json());const order:string[]=[];let runs=0;
const guard=(name:string):express.RequestHandler=>(req,res,next)=>{order.push(name);if(req.get('x-fixture')!=='approved'){res.status(403).end();return;}next();};
const cache=new Map(),cooldowns=new Map();const result={title:'Original fixture',url:'https://public.test/report',description:'Original evidence for fixture query',source:'Fixture',providerId:'wikipedia',score:30};
const runtime={
 INTEL_SEARCH_CACHE_MAX_ENTRIES:250,INTEL_SEARCH_CACHE_TTL_MS:480000,INTEL_SEARCH_PROVIDERS:[{id:'wikipedia',label:'Fixture',keyed:false,lane:'free-reference',search:async()=>[result]}],
 intelSearchCache:cache,intelSearchProviderCooldowns:cooldowns,
 cleanSearchQuery:(value:unknown)=>String(value||'').trim(),canonicalSearchUrl:(value:string)=>value,
 buildIntelSearchQueries:(query:string)=>[query],buildGlobalFeedIntelQueries:(query:string)=>[query],companyAuditSupplementLikely:()=>false,
 runLimitedConcurrency:async(jobs:Array<()=>Promise<unknown>>)=>Promise.all(jobs.map(job=>job())),
 runIntelSearchProvider:async()=>{runs++;return {results:[result],outcome:{id:'wikipedia',provider:'Fixture',lane:'free-reference',query:'fixture',ok:true,count:1,durationMs:0}};},
} as any;
registerLegacySearchRoutes(app,{runtime,searchApiLimiter:guard('limit'),requireSensitiveRead:guard('read'),isDevelopment:false,getEnv:()=> 'synthetic-admin-token',isLoopbackRequest:()=>true,readOAuthTokens:()=>({}),
 normalizeInvestigationId:()=> 'fixture-investigation',braveUsageStatus:()=>({month:'fixture',requests:0,limit:100,remaining:100,exhausted:false,policy:'fixture'}),
 getBraveInvestigationUsage:()=>({budget:10,used:0,touchedAt:1}),
 reserveBraveInvestigationRequest:()=>{throw Error('Fixture never queries a paid provider');}});
const server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+String((server.address() as any).port);
const post=(path:string,body:unknown,approved=true,admin=false)=>fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',...(approved?{'x-fixture':'approved'}:{}),...(admin?{'x-gods-eye-admin-token':'synthetic-admin-token'}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(3000)});
try{
 for(const path of ['/api/intel/search','/api/search'])assert.equal((await post(path,{query:'fixture'},false)).status,403);assert.equal(runs,0);
 assert.equal((await post('/api/intel/search',{})).status,400);
 order.length=0;const first=await (await post('/api/intel/search',{query:'fixture',brave_bypass_monthly_limit:true})).json();assert.deepEqual(order,['limit','read']);
 assert.equal(first.results[0].title,result.title);assert.equal(first.diagnostics.brave.bypassMonthlyLimit,false,'unauthenticated override cannot bypass quota');
 const before=runs;const alias=await (await post('/api/search',{query:'fixture',brave_bypass_monthly_limit:true},true,true)).json();assert.equal(alias.cached,true);assert.equal(runs,before,'aliases reuse one cache owner');
 assert.equal(alias.diagnostics.brave.bypassMonthlyLimit,true,'fresh operator authority evaluated even on cache hits');
}finally{server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
console.log('Legacy search HTTP extraction: guard/alias order, validation, unchanged results, shared cache and non-bypassable monthly operator authority passed without providers.');
