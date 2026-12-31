import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import {registerNodeBuildRoute} from '../src/features/neural-map/server/nodeBuildRoute';
const app=express();app.use(express.json());let busy=false,calls=0,finish:()=>void=()=>{};
let started:()=>void;let start=new Promise<void>(r=>started=r);
const status:any={id:'codex',installed:true,authenticated:true,models:[{id:'fixture',efforts:['low']}]};
const spec={version:1,title:'Fixture bridge',summary:'Illustration.',space:'object',basis:{kind:'illustration',note:'Synthetic test'},groups:[{id:'g',label:'Deck'}],parts:[{id:'deck',label:'Deck',group:'g',shape:'box',size:[4,.2,1],at:[0,0,0],count:200,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'Built',description:'Fixture layout',axes:[{label:'Illustrated'}],layout:'as-built'}]};
const engine:any={id:'codex',run:async(input:any)=>{calls++;input.onText('Writing');started();await new Promise<void>((resolve,reject)=>{finish=resolve;input.signal.addEventListener('abort',()=>reject(Error('Stopped')),{once:true});});return JSON.stringify(spec);}};
registerNodeBuildRoute(app,{guards:[(_req,_res,next)=>next()],reserve:()=>{if(busy)return false;busy=true;return true;},release:()=>{busy=false;},status:async()=>status,engine:()=>engine});
const server=app.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address() as any,url=`http://127.0.0.1:${address.port}/api/connectors/research/node-scene`;
const post=(body:any,signal?:AbortSignal)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify(body),signal});
try{
 const response=await post({model:'fixture',effort:'low',request:'Bridge'});await start;
 const reader=response.body!.getReader();const first=await reader.read();const text=new TextDecoder().decode(first.value);assert.match(text,/progress/);assert.match(text,/Checking model/);assert.equal(busy,true,'progress arrives while the run is still held');
 assert.equal((await post({model:'fixture',effort:'low',request:'Other bridge'})).status,409);assert.equal(calls,1);
 finish();let all=text;while(true){const next=await reader.read();if(next.done)break;all+=new TextDecoder().decode(next.value);}assert.match(all,/"type":"complete"/);assert.match(all,/Fixture bridge/);assert.equal(busy,false);
 const missing=await post({model:'fixture',effort:'low',request:'Private data',useMemory:true});assert.match(await missing.text(),/Unified Memory is unavailable/);assert.equal(calls,1,'unavailable source resolution cannot spend a model run');
 console.log('Real HTTP Build progress before completion, shared admission409, terminal scene and unavailable Memory preflight passed. No model calls.');
}finally{finish();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
