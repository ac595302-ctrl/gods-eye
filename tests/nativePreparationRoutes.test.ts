import assert from 'node:assert/strict';
import express from 'express';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {registerResearchRoutes} from '../src/features/ask-ai/server/research/routes';
import type {ResearchEngine,ResearchEngineRun} from '../src/shared/externalResearch';
let calls=0,pending=false,aborted=false;
const engine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['high']}]}),run:async(v:ResearchEngineRun)=>{calls++;if(pending)await new Promise<void>(resolve=>v.signal.addEventListener('abort',()=>{aborted=true;resolve();},{once:true}));return JSON.stringify({summary:'Retained wording.',findings:[],questions:[]});},dispose:async()=>{},login:async()=>({status:'completed'})} as ResearchEngine;
const service=new ResearchService({engines:[engine],scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'',invoke:async()=>{throw Error('No connector tools');}} as any);
const app=express();app.use(express.json());registerResearchRoutes(app,{service,requireRead:(_q,_r,n)=>n(),requireMutation:(_q,_r,n)=>n(),assertOperator:(actor:any)=>{if(actor.headers['x-fixture-operator']!=='1')throw Error('Denied');}});const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const origin='http://127.0.0.1:'+(server.address() as any).port;
const body={kind:'echo',model:'fixture',passages:[{id:'p',text:'Retained wording.',start:0,end:1}]};const request=(headers:Record<string,string>,value:any=body,signal?:AbortSignal)=>fetch(origin+'/api/connectors/research/prepare',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(value),signal});
try{
 assert.equal((await request({})).status,403);assert.equal((await request({'x-fixture-operator':'1',Authorization:'Bearer gek_v1.fake'})).status,403);assert.equal(calls,0);
 assert.equal((await request({'x-fixture-operator':'1'},{...body,tools:['shell']})).status,400);assert.equal(calls,0);
 const ok=await request({'x-fixture-operator':'1'});assert.equal(ok.status,200);assert.equal((await ok.json()).summary,'Retained wording.');assert.equal(calls,1);
 pending=true;const controller=new AbortController();const first=request({'x-fixture-operator':'1'},body,controller.signal).catch(()=>null);while(calls<2)await new Promise(r=>setTimeout(r,5));assert.equal((await request({'x-fixture-operator':'1'})).status,409);controller.abort();await first;for(let i=0;i<40&&!aborted;i++)await new Promise(r=>setTimeout(r,5));assert.equal(aborted,true);
 console.log('Native preparation routes enforce operator access, strict input, bounded concurrency and disconnect cancellation.');
}finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
