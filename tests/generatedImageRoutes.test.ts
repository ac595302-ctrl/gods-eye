import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import express from 'express';import {once} from 'node:events';
const temp=await mkdtemp(path.join(os.tmpdir(),'gods-eye-image-routes-'));
process.env.GODS_EYE_DATA_DIR=path.join(temp,'data');process.env.GODS_EYE_WORKSPACE_DB=path.join(temp,'workspace.sqlite');process.env.GODS_EYE_ENV_DIR=path.join(temp,'env');process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(temp,'world');
const {ResearchService}=await import('../src/features/ask-ai/server/research/researchService');
const {registerResearchRoutes}=await import('../src/features/ask-ai/server/research/routes');
const service=new ResearchService({engines:[],scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'',invoke:async()=>{throw Error('No provider calls allowed');}});
const app=express();const read:express.RequestHandler=(req,res,next)=>req.get('x-fixture-operator')==='yes'?next():void res.status(401).end();
registerResearchRoutes(app,{service,requireRead:read,requireMutation:read,assertOperator:actor=>{if((actor as express.Request).get('x-fixture-operator')!=='yes')throw Error('Not operator');}});
const server=app.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();assert.ok(address&&typeof address!=='string');const root=`http://127.0.0.1:${address.port}`;
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
try{
 const stored=await service.generatedImages.add(png,new AbortController().signal);
 assert.equal((await fetch(root+stored.url)).status,401);
 const headers={'x-fixture-operator':'yes'};
 assert.equal((await fetch(root+stored.url,{headers:{...headers,authorization:'Bearer gek_v1.fixture'}})).status,403);
 const response=await fetch(root+stored.url,{headers});assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(response.headers.get('cache-control'),'no-store');assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);
 assert.equal((await fetch(root+'/api/connectors/research/generated-image/not-an-id',{headers})).status,404);
 await service.generatedImages.discardUndelivered(stored.id);assert.equal((await fetch(root+stored.url,{headers})).status,404);
}finally{await service.dispose();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(temp,{recursive:true,force:true});}
console.log('Generated raster route: operator-only, agent denied, exact ID, encrypted read, no-store and undelivered retirement passed.');
