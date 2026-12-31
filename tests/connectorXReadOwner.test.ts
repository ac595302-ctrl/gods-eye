import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, {type Request, type RequestHandler} from 'express';
import {ConnectorStore} from '../src/features/external-apps/server/connectors/connectorStore';
import {ConnectorGateway} from '../src/features/external-apps/server/connectors/gateway';
import {XConnectorDriver} from '../src/features/external-apps/server/connectors/drivers/x/xConnectorDriver';
import type {ProviderConnectionSnapshot} from '../src/features/external-apps/server/connectors/types';
import {registerXLegacyRoutes, type XLegacyRouteDependencies} from '../src/features/external-apps/server/xLegacyRoutes';
import {registerConnectorRoutes} from '../src/features/external-apps/server/connectors/routes';

process.env.GODS_EYE_VAULT_KEY ||= 'local-x-revision-fixture';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'x-read-revision-'));
const store=new ConnectorStore(path.join(tmp,'connectors.sqlite'));
const account={accountId:'7654321',generation:'first-connection',scopes:['tweet.read','users.read','follows.read']};
let connected:ProviderConnectionSnapshot|null=account;
let duringAuthorization:(()=>void)|undefined;
let duringRead:(()=>void)|undefined, reads=0;
const driver=new XConnectorDriver({
  async resolve(context){
    context.assertCurrentConnection();
    await Promise.resolve();
    duringAuthorization?.();
    return {...connected!,accessToken:'local-fixture-only'};
  },
},{
  async get(endpoint){
    reads++;
    duringRead?.();
    const post={id:'10001',text:'X fixture post',author_id:'9001'};
    return {status:200,payload:{data:endpoint==='/2/tweets/10001'?post:[post],
      includes:{users:[{id:'9001',username:'fixture',name:'Synthetic author'}]},meta:{result_count:1}}};
  },
});
const gateway=new ConnectorGateway({store,drivers:[driver],connection:provider=>provider==='x'?connected:null,
  authenticate:actor=>(actor as Request).get('x-fixture')==='operator'?{kind:'operator'}:{kind:'agent',grantScope:'agent:fixture'}});
const allow:RequestHandler=(_req,_res,next)=>next();
const app=express();
app.use(express.json());
// Only local test transports used by these endpoints are provided.
const routeFixture: Partial<XLegacyRouteDependencies> = {
  connectorStore:store, requireSensitiveRead:allow, requireLocalMutation:allow, searchApiLimiter:allow,
  getEnv:()=>'',getXCrcSecret:()=>'',getAppBaseUrl:()=>'',getXRedirectUri:()=>'',
  readOAuthTokens:()=>({x:{accessToken:'synthetic',accountId:account.accountId,connectedAt:12,scope:account.scopes.join(' ')}}),
};
registerXLegacyRoutes(app, routeFixture as XLegacyRouteDependencies);
registerConnectorRoutes(app,{gateway,store,requireConnectorRead:allow,requireConnectorMutation:allow,requireOperatorMutation:allow,
  ensureXConnection:async()=>{throw Error('Read checks must not connect or contact a provider.');}});
const server=app.listen(0,'127.0.0.1');
try{
  await once(server,'listening');
  const address=server.address();
  assert.ok(address&&typeof address!=='string');
  const base='http://127.0.0.1:'+address.port+'/api/connectors/';
  const settings=async(ask=true)=>{
    const response=await fetch(base+'settings/x/read',{headers:{'x-fixture':'operator',...(ask?{'X-GE-X-Read-Revision':'request'}:{})}});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    return await response.json() as {readEnabled:boolean;followingEnabled:boolean;readRevision?:string};
  };
  const invoke=async(revision?:string,operationId='x.timeline',actor='operator')=>{
    const response=await fetch(base+'invoke',{method:'POST',headers:{'x-fixture':actor,'Content-Type':'application/json',
      ...(revision===undefined?{}:{'X-GE-X-Read-Revision':revision})},
      body:JSON.stringify({operationId,input:operationId==='x.post'?{postId:'10001'}:operationId==='x.search'?{query:'fixture'}:{limit:10}})});
    const body=await response.text();
    if(!response.ok)assert.doesNotMatch(body,/X fixture post|local-fixture-only|first-connection|7654321/);
    return response.status;
  };
  store.setXReadsEnabled(false);
  assert.deepEqual(await settings(),{readEnabled:false,followingEnabled:false});
  store.setXReadsEnabled(true);
  assert.deepEqual(await settings(false),{readEnabled:true,followingEnabled:true},'existing settings response stays compatible');
  const first=(await settings()).readRevision;
  assert.ok(first&&/^[a-f0-9]{64}$/.test(first),'settings must attest to the current connection and operator switches');
  connected={...account,scopes:[...account.scopes].reverse()};
  assert.equal((await settings()).readRevision,first);
  assert.equal(await invoke(first,'x.timeline','agent'),401,'a revision never grants access to an agent');
  assert.equal(await invoke('wrong'),409);
  connected=null;
  assert.equal((await settings()).readRevision,undefined);
  assert.equal(await invoke(first),409);
  connected={...account,generation:'reconnected'};
  const second=(await settings()).readRevision;
  assert.ok(second&&second!==first);
  assert.equal(await invoke(first),409);
  assert.equal(reads,0,'stale or disabled selections do not spend a provider read');
  assert.equal(await invoke(second),200);
  assert.equal(await invoke(second,'x.search'),200);
  assert.equal(reads,2);
  duringRead=()=>{store.setXReadsEnabled(false);store.setXReadsEnabled(true);};
  assert.equal(await invoke(second),409,'a re-enabled switch cannot renew an already billed selection');
  const third=(await settings()).readRevision;
  assert.ok(third&&third!==second);
  duringRead=()=>{connected={...account,accountId:'7654322',generation:'other-account'};};
  assert.equal(await invoke(third,'x.search'),409);
  duringRead=undefined;
  assert.equal(reads,4);
  const last=(await settings()).readRevision;
  assert.ok(last&&last!==third);
  store.setCapabilityEnabled('x','x.following',false);
  assert.equal((await settings()).readRevision,undefined);
  assert.equal(await invoke(last),409);
  assert.equal(reads,4);
  store.setXReadsEnabled(true);
  assert.equal(await invoke(),200,'ordinary invoke callers retain the existing authenticated gateway path');
  assert.equal(reads,5);
  connected={...account,generation:'12'};
  const status=await fetch(new URL('/api/integrations/x/status',base));
  assert.equal(status.headers.get('cache-control'),'no-store');
  const live=(await settings()).readRevision;
  assert.ok(live);
  assert.equal((await status.json()).readRevision,live);
  for(const operation of ['x.mentions','x.post']){
    assert.equal(await invoke(last,operation),409);
    assert.equal(await invoke(live,operation),200);
  }
  assert.equal(reads,7);
  duringAuthorization=()=>{store.setXReadsEnabled(false);store.setXReadsEnabled(true);};
  for(const operation of ['x.timeline','x.search','x.mentions','x.post']){
    assert.equal(await invoke((await settings()).readRevision,operation),409);
  }
  assert.equal(reads,7,'no replacement read during OAuth, even on the same account after a revoke and re-enable');
  console.log('X local read revision covers account, reconnect, both permissions, post-read checks and unbound compatibility.');
}finally{
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  store.close();
  fs.rmSync(tmp,{recursive:true,force:true});
}
