import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = fs.mkdtempSync(path.join(os.tmpdir(),'ge-activity-routes-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory'),GODS_EYE_WORLD_MEMORY_KEY:'disposable-route-checks'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {memoryReadsFor}=await import('../src/platform/memory/server/sharedMemoryReads');
const {registerActivityRoutes}=await import('../src/features/world-map/server/activity/routes');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const reads=memoryReadsFor(store), app=express();
const now=Date.now();
let calls=0, unavailable=false;
const live=registerActivityRoutes(app,{
  read:(req,res,next)=>{ if(!req.headers['x-test-reader']) {res.sendStatus(401); return;} next(); },
  mutate:(req,res,next)=>{ if(!req.headers['x-test-writer']) {res.sendStatus(403);return;} next(); },
  cache:{read:async url=>{
    assert.equal(new URL(url).hostname,'meri.digitraffic.fi');
    assert.deepEqual([...new URL(url).searchParams.keys()],['from']);
    calls++;
    if(unavailable) throw Error('secret-path-for-test');
    return {state:'fresh',nextReadAt:now+5*60_000,answer:{fetchedAt:now,contentType:'application/json',status:200,
      body:JSON.stringify({type:'FeatureCollection',dataUpdatedTime:new Date(now).toISOString(),features:[
        {type:'Feature',properties:{mmsi:231123456,timestampExternal:now-10_000,sog:3,cog:2,navStat:1},
          geometry:{type:'Point',coordinates:[24.95,60.10]}},
      ]})}};
  }},
  worker:()=>reads,store:()=>store,
  regional:{index:async()=>[],references:async()=>[],catalog:async()=>[],objects:async()=>[],places:async()=>new Map()},
});
const server=app.listen(0,'127.0.0.1');
try {
  await once(server,'listening');
  const address=server.address();assert(address && typeof address==='object');
  const path='http://127.0.0.1:'+address.port+'/api/world-map/activity/';
  const read={'x-test-reader':'yes'}, headers={...read,'x-test-writer':'yes'};
  const get=(key:string)=>fetch(path+key,{headers:read});
  const post=(key:string)=>fetch(path+key,{method:'POST',headers});
  assert.equal((await fetch(path+'baltic')).status,401);
  assert.equal((await fetch(path+'baltic',{method:'POST',headers:read})).status,403);
  assert.equal((await fetch(path+'air',{headers:{...headers,authorization:'Bearer gek_v1.example'}})).status,403);
  assert.equal((await post('https%3A%2F%2Fexample.org')).status,404);
  assert.equal((await post('coverage')).status,404);
  assert.deepEqual((await (await get('coverage')).json()).coverage.regions,[]);
  const none=await get('baltic');
  assert.match(none.headers.get('cache-control') || '',/no-store/);
  assert.equal((await none.json()).observation,null);
  const at={lat:60.1,lng:24.95,radiusKm:10,limit:2,now};
  const signal=new AbortController().signal;
  assert.match((await live.ships({...at,lat:-40},signal)).note || '',/Outside/);
  assert.equal(calls,0);
  const response=await post('baltic');
  assert.equal(response.status,200);
  const {observation}=await response.json();
  assert.equal(observation.snapshot.data.rows.length,1);
  assert.ok(observation.objectId && observation.sourceId && observation.versionId);
  assert.deepEqual((await (await get('baltic')).json()).observation,observation);
  assert.equal(calls,1);
  const inArea=await live.ships(at,signal);
  assert.equal(inArea.rows[0].facts?.memoryRecord,observation.objectId);
  assert.equal(inArea.rows[0].facts?.version,observation.versionId);
  assert.equal(inArea.rows[0].date,new Date(now-10_000).toISOString());
  assert.equal(inArea.rows[0].url,observation.source);
  assert.equal((await live.ships({...at,lat:59.2},signal)).total,0);
  unavailable=true;
  const error=await post('baltic');
  assert.equal(error.status,503);
  assert.doesNotMatch(await error.text(),/secret-path-for-test/);
  assert.equal((await (await get('baltic')).json()).observation.objectId,observation.objectId);
  unavailable=false;
  store.deleteWorldMemorySource(observation.sourceId);
  assert.equal((await (await get('baltic')).json()).observation,null);
  assert.equal((await post('baltic')).status,410);
  await assert.rejects(live.ships(at,signal), /no longer available/);
  console.log('Activity routes: local grants, read-back, public fixed requests, exact live handoff, outage and withdrawal pass.');
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  store.close();fs.rmSync(root,{recursive:true,force:true});
}
