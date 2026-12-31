import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {onConnectorChange} from '../src/platform/connectorChanges';
import {registerConfigRoutes} from '../src/features/settings/server/configRoutes';
import {resolveDeploymentAuthPolicy} from '../src/server/deploymentAuth';
const app=express();app.use(express.json());const writes:unknown[]=[];const cleared:string[]=[];const order:string[]=[];
const policy=resolveDeploymentAuthPolicy({host:'127.0.0.1',authMode:'local'});
let vaultReady=false;
const guard=(name:string):express.RequestHandler=>(req,res,next)=>{order.push(name);if(req.get('x-fixture')!=='approved'){res.status(403).json({error:'denied'});return;}next();};
registerConfigRoutes(app,{
 requireSensitiveRead:guard('read'),requireLocalMutation:guard('mutation'),deploymentAuthPolicy:policy,
 CONFIG_KEYS:[{key:'OPENAI_API_KEY',aliases:['VITE_OPENAI_API_KEY'],group:'models',label:'OpenAI'},{key:'BLUESKY_HANDLE',aliases:[],group:'integrations',label:'Bluesky'}],
 getEnv:(...names)=>vaultReady&&names.some(name=>name==='GODS_EYE_VAULT_KEY'||name==='GODS_EYE_WORLD_MEMORY_KEY')?'fixture-vault':names.includes('OPENAI_API_KEY')?'synthetic-not-a-key':'',
 getConfigStatus:()=>({models:{openai:true}}),runtimeEnvPayload:()=>({publicRuntime:'fixture'}),
 writeLocalEnvValues:updates=>writes.push(updates),clearAIProviderCooldown:provider=>cleared.push(provider),
});
const server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+String((server.address() as any).port);
const request=(path:string,method='GET',body:unknown=undefined,approved=true)=>fetch(origin+path,{method,headers:{'Content-Type':'application/json',...(approved?{'x-fixture':'approved'}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(3000)});
try{
 assert.equal((await request('/api/config/keys','GET',undefined,false)).status,403);
 assert.equal((await request('/api/config/keys','POST',{updates:{OPENAI_API_KEY:'fixture'}},false)).status,403);assert.equal(writes.length,0);
 order.length=0;const keyResponse=await request('/api/config/keys');const keyBody=await keyResponse.json();assert.deepEqual(order,['read']);
 assert.equal(keyBody.keys[0].configured,true);assert.ok(!JSON.stringify(keyBody).includes('synthetic-not-a-key'),'configured booleans never expose stored secret values');
 const json=await request('/api/config/client-env.json');assert.equal(json.headers.get('cache-control'),'no-store');assert.deepEqual(await json.json(),{publicRuntime:'fixture'});
 const script=await request('/api/config/client-env.js');assert.match(script.headers.get('content-type')!,/application\/javascript/);assert.equal(script.headers.get('cache-control'),'no-store');assert.match(await script.text(),/client-env.json/);
 assert.equal((await request('/api/config/keys','POST',{})).status,400);
 assert.equal((await request('/api/config/keys','POST',{updates:{UNKNOWN_KEY:'ignored'}})).status,400);
 const update=await request('/api/config/keys','POST',{updates:{OPENAI_API_KEY:'  synthetic-fixture  ',UNKNOWN_KEY:'ignored'}});assert.equal(update.status,200);
 assert.deepEqual(writes,[{OPENAI_API_KEY:'synthetic-fixture',VITE_OPENAI_API_KEY:'synthetic-fixture'}]);assert.deepEqual(cleared,['openai']);
 assert.deepEqual((await update.json()).updated,['OPENAI_API_KEY']);
 // Setup's checklist takes a key off: its name and every alias are emptied; an unknown name changes nothing, and a key
 // pasted in the same request wins over its removal.
 assert.equal((await request('/api/config/keys','POST',{removals:['OPENAI_API_KEY']},false)).status,403);assert.equal(writes.length,1);
 const removed=await request('/api/config/keys','POST',{removals:['OPENAI_API_KEY','UNKNOWN_KEY']});assert.equal(removed.status,200);
 assert.deepEqual(writes.pop(),{OPENAI_API_KEY:'',VITE_OPENAI_API_KEY:''});
 assert.equal((await request('/api/config/keys','POST',{removals:['UNKNOWN_KEY']})).status,400);
 assert.equal((await request('/api/config/keys','POST',{updates:{OPENAI_API_KEY:'again'},removals:['OPENAI_API_KEY']})).status,200);assert.deepEqual(writes.pop(),{OPENAI_API_KEY:'again',VITE_OPENAI_API_KEY:'again'});
 let changed=0;
 const unsubscribe=onConnectorChange('bluesky',()=>{changed++;});
 assert.equal((await request('/api/config/keys','POST',{updates:{BLUESKY_HANDLE:'synthetic.test'}},false)).status,403);
 assert.equal(changed,0);
 assert.equal((await request('/api/config/keys','POST',{updates:{BLUESKY_HANDLE:'synthetic.test'}})).status,200);
 assert.equal(changed,1);assert.deepEqual(writes.pop(),{BLUESKY_HANDLE:'synthetic.test'});
 assert.equal((await request('/api/config/keys','POST',{removals:['BLUESKY_HANDLE']})).status,200);
 assert.equal(changed,2);assert.deepEqual(writes.pop(),{BLUESKY_HANDLE:''});
 unsubscribe();
 policy.mode='token';
 assert.equal((await request('/api/config/keys','POST',{updates:{OPENAI_API_KEY:'fixture'}})).status,403);
 assert.equal((await request('/api/config/evidence-vault/prepare','POST',{})).status,403);assert.equal(writes.length,1,'remote mode cannot persist keys');
 policy.mode='local';vaultReady=true;
 assert.equal((await request('/api/config/evidence-vault/prepare','POST',{})).status,409);assert.equal(writes.length,1,'existing vault keys are neither read from disk nor replaced');
 assert.equal((await request('/api/upload-logo','POST',{})).status,400);
 assert.equal((await request('/api/upload-logo','POST',{imageBase64:'not base64'})).status,400);
 assert.equal((await request('/api/upload-logo','POST',{imageBase64:'data:image/svg+xml;base64,ZmFrZQ=='})).status,400);
}finally{
 server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
}
console.log('Configuration extraction: read/mutation guards, secret-free status/public env, alias filtering, cooldown reset, remote-write denial, non-replacement vault refusal and invalid-logo refusal passed with no real writes.');
