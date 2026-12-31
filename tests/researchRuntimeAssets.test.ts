import assert from 'node:assert/strict';
import express from 'express';
import {createServer} from 'node:http';
import {registerResearchArtifactRuntime,RESEARCH_ARTIFACT_FRAME_PATH,RESEARCH_ARTIFACT_WORKER_PATH} from '../src/features/ask-ai/server/research/artifactRuntime';
import {RESEARCH_SCENE_FRAME_PATH} from '../src/features/ask-ai/server/research/sceneRuntime';
import {RESEARCH_COMPUTATION_FRAME_URL,RESEARCH_DISPLAY_FRAME_URL} from '../src/shared/researchRuntimePaths';
const app=express(),deny:express.RequestHandler=(_req,res)=>{res.status(401).json({error:'Private API denied'});};
app.use('/api',deny);registerResearchArtifactRuntime(app,deny);
const server=createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
 const address=server.address();if(!address||typeof address==='string')throw Error('No test origin');const origin='http://127.0.0.1:'+address.port;
 for(const url of [RESEARCH_ARTIFACT_FRAME_PATH,RESEARCH_SCENE_FRAME_PATH,RESEARCH_ARTIFACT_WORKER_PATH,'/api/health'])assert.equal((await fetch(origin+url)).status,401);
 for(const url of [RESEARCH_COMPUTATION_FRAME_URL,RESEARCH_DISPLAY_FRAME_URL]){
  const response=await fetch(origin+url);assert.equal(response.status,200);assert.match(response.headers.get('content-security-policy')||'',/connect-src 'none'/);assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');assert.equal(response.headers.get('set-cookie'),null);assert.equal(response.headers.get('cache-control'),'no-store');
  const html=await response.text();assert.match(html,/event\.source !== parent/);assert.match(html,/event\.origin !== location\.origin/);assert.doesNotMatch(html,/x-gods-eye-desktop|authorization|research-conversations\.json/i);
 }
 console.log('Static sandbox bootstraps load without API authority; private API/legacy endpoints stay denied, CSP stays networkless, same-origin bridge and no session/cookie grant passed.');
}finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
