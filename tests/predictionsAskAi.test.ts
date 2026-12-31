import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type {ResearchEngine,ResearchEngineRun} from '../src/shared/externalResearch';

// Predictions on Ask AI's cloud models (owner instruction, 9 November 2026): the adapter
// calls the shared engine tool-free with the chosen catalog model; the owner's recorded
// cloud permission lets local-only evidence reach it, never private sources; the daily
// limit and allowance floor apply; runs are background jobs with steps and Cancel.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-predictions-askai-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {createAskAiPredictionModel,extractJsonObject,validateSelection}=await import('../src/features/predictions/server/askAiPredictionModel');
const {PredictionSettingsStore,DEFAULT_CLOUD_BASIS}=await import('../src/features/predictions/server/predictionSettings');
const {registerPredictionRoutes}=await import('../src/features/predictions/server/predictionRoutes');
const engineModule=await import('../src/features/predictions/server/predictionEngine');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
let counter=0;
const publish=(title:string)=>{
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-askai',url:`https://example.com/askai/${++counter}`,title,summary:title,content:title,publisher:'Synthetic Wire',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic.'});
 const promoted=store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Synthetic.'});
 const actor=store.projectCanonicalNewsActors(observed.projection.id);
 return {sourceId:promoted.item.projection.worldMemorySourceId as string,personId:actor.links?.[0]?.objectId as string};
};
const ids=(prompt:string)=>[...new Set([...prompt.matchAll(/^\[(P\d+)\]/gm)].map(match=>match[1]))];
/** A fake shared engine that records each run and answers like a model would. */
const fakeEngine=(delayMs=0)=>{
 const runs:ResearchEngineRun[]=[];
 const engine:ResearchEngine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'gpt-test',name:'GPT Test',efforts:['low','high']}]} as any),login:async()=>({status:'unsupported'}),dispose:async()=>{},
  run:async input=>{runs.push(input);if(delayMs)await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,delayMs);input.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(Object.assign(Error('Codex Research was cancelled.'),{name:'AbortError'}));},{once:true});});
   input.onTokenUsage?.({inputTokens:100,cachedInputTokens:0,outputTokens:20,reasoningOutputTokens:5});
   const evidence=ids(input.prompt);const subject=input.prompt.match(/^Subject ID: (\S+)/m)?.[1];
   if(input.developerInstructions?.includes('Predict which'))return '```json\n'+JSON.stringify({outcome:'yes',argument:`It is scheduled [${evidence[0]}]. A review came first [${evidence[1]}].`,citations:evidence.slice(0,2)})+'\n```';
   if(input.developerInstructions?.includes('You are the critic'))return JSON.stringify({objections:[]});
   return 'Here is the answer: '+JSON.stringify({recommendations:[{action:'verify_claim',targetId:subject,rationale:'Confirm the date officially.',citations:[evidence[0]],expectedEffect:'A confirmed date.',risk:'Low.',reversibility:'reversible',tripwires:[]}],explanation:'One check.'});
  }};
 return {engine,runs};
};
try{
 const a=publish('President Donald J. Trump announces a port policy review');
 const b=publish('President Trump schedules the port policy decision for December');
 const person=a.personId;assert.ok(person&&b.personId===person);
 const question={subjectId:person,text:'Will the port policy decision be announced by the horizon?',horizon:new Date(Date.now()+30*86400000).toISOString(),
  outcomes:[{id:'yes',label:'Announced',criterion:'An official statement announces the decision before the horizon.',resolvingSourceKind:'official statement'},
   {id:'no',label:'Not announced',criterion:'No official announcement is made before the horizon.',resolvingSourceKind:'later report'}]};
 // A report's publisher text, saved through the Reader before the forecast, is part of what the model reads.
 const savedReport=store.resolveCanonicalFeedReferences([{id:'',url:'https://example.com/askai/2'}])[0];
 assert.equal(savedReport.status,'available');
 const publisherBody='The port authority said the minister will sign on 12 December after the harbour vote.';
 if(savedReport.status==='available')store.retainReaderSourceSnapshot({articleId:savedReport.articleId,revisionId:savedReport.revisionId},{title:'Port decision',content:publisherBody,htmlContent:`<p>${publisherBody}</p>`,excerpt:'',byline:'',siteName:'Synthetic Wire',length:publisherBody.length,extractionMethod:'readability'} as any);
 await new Promise(resolve=>setTimeout(resolve,15));

 // 1. JSON extraction and catalog validation (no substitution of a missing model).
 assert.equal(extractJsonObject('```json\n{"a":"}"}\n```'),'{"a":"}"}');
 assert.equal(extractJsonObject('Answer: {"a":{"b":1}} thanks'),'{"a":{"b":1}}');
 const status={id:'codex',installed:true,authenticated:true,models:[{id:'gpt-test',name:'GPT Test',efforts:['low']}]} as any;
 assert.throws(()=>validateSelection(status,{model:'gone'}),/not in the current Codex catalog/);
 assert.throws(()=>validateSelection(status,{model:'gpt-test',effort:'max'}),/not offered/);
 assert.throws(()=>validateSelection({...status,authenticated:false},{model:'gpt-test'}),/not connected/);

 // 2. Settings: cloud allowed by the owner's instruction, recorded; limits enforced.
 const settings=new PredictionSettingsStore(path.join(root,'predictions-settings.json'));
 assert.equal(settings.read().cloud.allowed,true);assert.equal(settings.read().cloud.changedAt,'','nobody has changed it in a new profile');assert.equal(settings.read().cloud.basis,DEFAULT_CLOUD_BASIS);
 settings.update({runsPerDay:2});settings.reserveRun();settings.reserveRun();
 assert.throws(()=>settings.reserveRun(),/limit of 2 model runs is reached/);
 assert.equal(settings.read().forecast?.samples,3,'a new profile combines three forecasts');
 settings.update({runsPerDay:20,samples:1});

 // 3. The adapter calls the shared engine tool-free, with the chosen model, allowance floor and signal.
 const fake=fakeEngine();const usage:any[]=[];
 const model=createAskAiPredictionModel({engine:fake.engine,selection:{model:'gpt-test',effort:'high'},minimumRemainingPercent:15,onUsage:entry=>usage.push(entry)});
 assert.equal(model.locality,'cloud');assert.equal(model.id,'codex:gpt-test:high');
 const grant={allowed:true,basis:DEFAULT_CLOUD_BASIS,grantedAt:'2026-11-09T00:00:00.000Z'};
 const steps:string[]=[];
 const run=await engineModule.runPrediction(store,model,question,{cloudGrant:grant,onStep:step=>steps.push(step)});
 assert.ok(fake.runs[0].prompt.includes(publisherBody),'the forecast reads the saved publisher text');
 assert.equal(run.status,'committed',run.reason);assert.equal(run.recommendationIds!.length,1);
 for(const call of fake.runs){
  assert.equal(call.capabilityProfile,'source-structuring');assert.deepEqual(call.tools,[]);assert.equal(call.allowNativeExperts,false);
  assert.equal(call.model,'gpt-test');assert.equal(call.effort,'high');assert.equal(call.minimumRemainingPercent,15);assert.ok(call.signal);
 }
 assert.deepEqual(fake.runs.map(call=>call.developerInstructions!.split('.')[0].slice(0,40)).length,3,'predict, critic, recommend (no revise without objections)');
 assert.deepEqual(steps,['bind','pack','predict','critic','validate','commit','recommend','done']);
 assert.equal(usage.length,3);
 const saved=(engineModule.readPrediction(store,run.predictionId!) as any).prediction;
 assert.equal(saved.processing.locality,'cloud');assert.equal(saved.processing.cloudGrant,undefined,'plain news needs no permission, so none is recorded');

 // 4. Without the permission, local-only evidence is not sent; private sources never are.
 const db=(store as any).db;
 const original=db.prepare('SELECT sensitivity, metadata_json FROM intel_world_memory_sources WHERE id=?').get(a.sourceId);
 const setPolicy=(sourceId:string,policy:Record<string,unknown>)=>db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(COALESCE(metadata_json,'{}'),'$.policyEnvelope',json(?)) WHERE id=?").run(JSON.stringify(policy),sourceId);
 // News members carry no local-only policy: a cloud model may read them without the permission.
 const plainNews=fakeEngine();
 assert.equal((await engineModule.runPrediction(store,createAskAiPredictionModel({engine:plainNews.engine,selection:{model:'gpt-test'},minimumRemainingPercent:15}),question,{cloudGrant:{...grant,allowed:false}})).status,'committed');
 setPolicy(a.sourceId,{modelProcessing:'local_only'});
 const noGrantLocal=fakeEngine();
 const blockedLocal=await engineModule.runPrediction(store,createAskAiPredictionModel({engine:noGrantLocal.engine,selection:{model:'gpt-test'},minimumRemainingPercent:15}),question,{cloudGrant:{...grant,allowed:false}});
 assert.equal(blockedLocal.status,'stopped');assert.match(blockedLocal.reason!,/Allow cloud models/);assert.equal(noGrantLocal.runs.length,0);
 const granted=fakeEngine();
 const grantedRun=await engineModule.runPrediction(store,createAskAiPredictionModel({engine:granted.engine,selection:{model:'gpt-test'},minimumRemainingPercent:15}),question,{cloudGrant:grant});
 assert.equal(grantedRun.status,'committed','the owner permission lets local-only evidence reach the cloud model');
 assert.equal((engineModule.readPrediction(store,grantedRun.predictionId!) as any).prediction.processing.cloudGrant.basis,DEFAULT_CLOUD_BASIS,'the permission used is recorded on the prediction');
 db.prepare("UPDATE intel_world_memory_sources SET sensitivity='sensitive' WHERE id=?").run(a.sourceId);
 const privateRun=fakeEngine();
 const kept=await engineModule.runPrediction(store,createAskAiPredictionModel({engine:privateRun.engine,selection:{model:'gpt-test'},minimumRemainingPercent:15}),question,{cloudGrant:grant});
 assert.equal(kept.status,'stopped');assert.match(kept.reason!,/private pack member/);assert.equal(privateRun.runs.length,0);
 db.prepare('UPDATE intel_world_memory_sources SET sensitivity=? WHERE id=?').run(original.sensitivity,a.sourceId);
 setPolicy(a.sourceId,{});

 // 5. Routes: a run is a background job with steps; one at a time; Cancel stops it.
 const slow=fakeEngine(400);
 const app=express();app.use(express.json());
 const pass:express.RequestHandler=(_req,_res,next)=>next();
 registerPredictionRoutes(app,{store,read:pass,mutate:pass,engine:()=>slow.engine,settings});
 const server=app.listen(0);const base=`http://127.0.0.1:${(server.address() as any).port}`;
 const post=(url:string,body:unknown)=>fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
  const unverified=await post('/api/predictions/run',{question});
  assert.equal(unverified.status,409,'an incomplete policy must not be treated as a fresh grant');
  assert.equal(slow.runs.length,0);
  db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(original.metadata_json,a.sourceId);
  const plan=await (await post('/api/predictions/run',{question})).json();
  assert.equal(plan.status,'dry_run',JSON.stringify(plan).slice(0,240));assert.equal(slow.runs.length,0,'a plan makes no model call');
  assert.equal((await post('/api/predictions/run',{question,dryRun:false})).status,422,'a real run needs a chosen model');
  assert.equal((await post('/api/predictions/run',{question,dryRun:false,model:'gone'})).status,409,'a model outside the catalog is refused');
  const started=await (await post('/api/predictions/run',{question,dryRun:false,model:'gpt-test',effort:'low'})).json();
  assert.equal(started.status,'running');assert.equal(started.model,'codex:gpt-test:low');assert.equal(started.controller,undefined,'internal state is not exposed');
  // Three questions can run side by side (owner, 23 Dec 2026); the fourth waits.
  const beside=[] as any[];for(let index=0;index<2;index++)beside.push(await (await post('/api/predictions/run',{question,dryRun:false,model:'gpt-test'})).json());
  assert.deepEqual(beside.map(item=>item.status),['running','running']);
  assert.equal((await post('/api/predictions/run',{question,dryRun:false,model:'gpt-test'})).status,409,'three at a time');
  for(const item of beside)await post(`/api/predictions/runs/${item.jobId}/cancel`,{});
  const cancelled=await (await post(`/api/predictions/runs/${started.jobId}/cancel`,{})).json();
  assert.equal(cancelled.jobId,started.jobId);
  let job:any;for(let tries=0;tries<50;tries++){job=await (await fetch(`${base}/api/predictions/runs/${started.jobId}`)).json();if(job.status!=='running')break;await new Promise(resolve=>setTimeout(resolve,50));}
  assert.equal(job.status,'cancelled',JSON.stringify(job));
  const fast=fakeEngine();
  const app2=express();app2.use(express.json());registerPredictionRoutes(app2,{store,read:pass,mutate:pass,engine:()=>fast.engine,settings});
  const server2=app2.listen(0);const base2=`http://127.0.0.1:${(server2.address() as any).port}`;
  try{
   const second=await (await fetch(base2+'/api/predictions/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,dryRun:false,model:'gpt-test'})})).json();
   let done:any;for(let tries=0;tries<100;tries++){done=await (await fetch(`${base2}/api/predictions/runs/${second.jobId}`)).json();if(done.status!=='running')break;await new Promise(resolve=>setTimeout(resolve,30));}
   assert.equal(done.status,'finished');assert.equal(done.result.status,'committed');assert.ok(done.steps.some((item:any)=>item.step==='recommend'));
   const list=await (await fetch(base2+'/api/predictions')).json();
   assert.ok(list.predictions.some((item:any)=>item.predictionId===done.result.predictionId&&item.outcomeLabel==='Announced'));
   const detail=await (await fetch(`${base2}/api/predictions/${done.result.predictionId}`)).json();
   assert.equal(detail.status,'available');assert.equal(detail.pack.members.length,2);assert.ok(detail.pack.members.some((item:any)=>item.cited));
   assert.equal(detail.recommendations[0].status,'open');assert.equal(detail.recommendations[0].targetLabel!=null,true);
   const subjects=await (await fetch(base2+'/api/predictions/subjects?q=Trump')).json();
   assert.ok(subjects.subjects.some((item:any)=>item.id===person),'the person is findable as a subject');
   assert.ok(settings.read().usage.runs>=1,'real runs count against today\'s limit');
  }finally{server2.close();}
 }finally{server.close();}
 console.log('Predictions on Ask AI: tool-free catalog model, recorded cloud permission, private sources kept local, daily limit, background jobs with steps and Cancel, list/detail/subject reads');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
