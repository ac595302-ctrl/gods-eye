import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type {Express,RequestHandler} from 'express';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import type {ResearchEngine} from '../../../shared/externalResearch';
import {UNAUTHORISED_PREDICTION_MODEL,type PredictionModel} from '../contracts/prediction';
import {bindPrediction,decideRecommendation,readRecommendation,resolvePrediction,runPrediction,type ListingDecisions,type PredictionRunResult,type PredictionStep} from './predictionEngine';
import {PredictionSettingsStore} from './predictionSettings';
import {requirePriceEvidence} from './requiredPriceProof';
import {createAskAiPredictionModel,validateSelection,type StepUsage} from './askAiPredictionModel';
import {PredictionPriceReceipts,type PredictionHistoryReader} from './priceHistoryRecord';
import {listPredictions,memoryAbout,predictionAttention,predictionDetail,reportRecords,searchEvidence,searchSources,searchSubjects,trackRecord,type RecordList} from './predictionReads';
import {createFixturePredictionModel} from './fixturePredictionModel';
import {createHttpRequestLifetime,withHttpRequestLifetime} from '../../../server/httpRequestLifetime';
import {findLightOutlook,canonicalLightOutlookInput,outlookArticles,runLightOutlook} from './lightOutlook';
import {findStoryFacts,storyReports,writeStoryFacts} from './storyFacts';
import {storyContext} from './storyContext';

/** Predictions routes. Local operator only. A model run uses Ask AI's Codex engine with the
 * model and reasoning level the operator chose from the signed-in catalog, under the owner's
 * recorded cloud permission, the daily run limit and the account-allowance floor. A run is a
 * background job with real step progress and Cancel; a few can run side by side (23 Dec 2026: a second question had to wait
 * for the first). */
interface Job{jobId:string;status:'running'|'finished'|'failed'|'cancelled';step:PredictionStep;steps:Array<{step:PredictionStep;at:string}>;startedAt:string;finishedAt?:string;
 model:string;/** What is asked, so a screen that comes back to the run can say it. */question?:{text:string;horizon:string;outcomes?:unknown[]};result?:PredictionRunResult;error?:string;usage:StepUsage[];controller:AbortController}
const MAX_JOBS=20,MAX_RUNNING=3;
const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
/** The fixed test model is honoured only for a private temporary data folder (browser tests). */
const fixtureModelEnabled=()=>process.env.GODS_EYE_PREDICTIONS_FIXTURE_MODEL==='1'&&path.resolve(process.env.GODS_EYE_DATA_DIR||'/').startsWith(path.resolve(os.tmpdir()));

export function registerPredictionRoutes(app:Express,deps:{store:IntelRuntimeStore;read:RequestHandler;mutate:RequestHandler;listings?:ListingDecisions;/** Lists of records from the background reader. */list?:RecordList;engine?:()=>ResearchEngine;/** The newest rows of a live table, by its record. */tableText?(objectId:string):string;settings?:PredictionSettingsStore;model?:PredictionModel;chart?:PredictionHistoryReader}){
 const settings=deps.settings||new PredictionSettingsStore(),listings=deps.listings;
 const jobs=new Map<string,Job>();
 const local:RequestHandler=(req,res,next)=>{if(/^Bearer gek_v1\./i.test(req.get('authorization')||''))return void res.status(403).json({error:'Predictions require the local operator.'});next();};
 const send=(res:any,work:()=>unknown)=>Promise.resolve().then(work).then(value=>{res.setHeader('Cache-Control','no-store');res.json(value??{});})
  .catch((error:any)=>res.status(Number(error?.statusCode)||400).json({error:error instanceof Error?error.message:'Prediction request failed.'}));
 const view=(job:Job)=>{const {controller:_controller,...rest}=job;return rest;};
 const remember=(job:Job)=>{jobs.set(job.jobId,job);for(const [id,item] of jobs){if(jobs.size<=MAX_JOBS)break;if(item.status!=='running')jobs.delete(id);}};

 /** The model for a real run: an injected one (tests), the fixed test model, or Ask AI's engine. */
 const modelFor=async(body:any,usage:StepUsage[],signal:AbortSignal):Promise<PredictionModel>=>{
  if(deps.model)return deps.model;
  if(fixtureModelEnabled())return createFixturePredictionModel();
  if(!deps.engine)return UNAUTHORISED_PREDICTION_MODEL;
  const selection={model:String(body?.model||'').slice(0,200),...(typeof body?.effort==='string'&&body.effort?{effort:body.effort.slice(0,40)}:{})};
  if(!selection.model)throw fail('Choose a model for this run.',422);
  const engine=deps.engine(),status=await engine.status(signal);
  validateSelection(status,selection);
  return createAskAiPredictionModel({engine,selection,minimumRemainingPercent:settings.read().limits.minimumRemainingPercent,onUsage:entry=>usage.push(entry)});
 };

 app.get('/api/predictions/settings',deps.read,local,(_req,res)=>send(res,()=>settings.read()));
 app.put('/api/predictions/settings',deps.mutate,local,(req,res)=>send(res,()=>settings.update(req.body)));
 app.get('/api/predictions/subjects',deps.read,local,(req,res)=>send(res,async()=>({subjects:await searchSubjects(deps.store,String(req.query.q||''),12,listings,deps.list)})));
 app.get('/api/predictions/evidence',deps.read,local,(req,res)=>send(res,async()=>({records:await searchEvidence(deps.store,String(req.query.q||''),12,deps.list)})));
 app.get('/api/predictions/memory-about',deps.read,local,(req,res)=>send(res,()=>({subjects:memoryAbout(deps.store,String(req.query.ids||'').split(',').filter(Boolean))})));
 app.post('/api/predictions/report-records',deps.read,local,(req,res)=>send(res,()=>({records:reportRecords(deps.store,(Array.isArray(req.body?.links)?req.body.links:[]).filter((link:unknown):link is string=>typeof link==='string'&&/^https?:/.test(link)))})));
 app.get('/api/predictions',deps.read,local,(_req,res)=>send(res,()=>({predictions:listPredictions(deps.store)})));
 // Zero-model watch: what needs the operator now (settle date passed, new evidence, a possible tripwire).
 app.get('/api/predictions/attention',deps.read,local,(_req,res)=>send(res,()=>predictionAttention(deps.store)));
 app.get('/api/predictions/track-record',deps.read,local,(_req,res)=>send(res,()=>trackRecord(deps.store)));
 app.get('/api/predictions/sources',deps.read,local,(req,res)=>send(res,()=>({sources:searchSources(deps.store,String(req.query.q||''))})));
 // The runs of this visit, the newest first, so the screen can return to them after the operator leaves.
 app.get('/api/predictions/runs/active',deps.read,local,(_req,res)=>send(res,()=>{const all=[...jobs.values()].reverse(),job=all.find(item=>item.status==='running');return {job:job?view(job):null,jobs:all.map(view)};}));
 app.post('/api/predictions/bind',deps.mutate,local,(req,res)=>send(res,()=>bindPrediction(deps.store,req.body,new Date(),listings)));
 // A dry run binds and packs and makes no model call; it never counts against the limit.
 app.post('/api/predictions/run',deps.mutate,local,(req,res)=>send(res,async()=>{
  if(req.body?.dryRun!==false)return runPrediction(deps.store,UNAUTHORISED_PREDICTION_MODEL,req.body?.question,{dryRun:true,listings,samples:settings.read().forecast?.samples??1});
  if([...jobs.values()].filter(job=>job.status==='running').length>=MAX_RUNNING)throw fail(`${MAX_RUNNING} predictions already run. Wait for one of them, or cancel one.`,409);
  const {question}=bindPrediction(deps.store,req.body?.question,new Date(),listings);
  requirePriceEvidence(deps.store,question,new Date(),listings);
  const usage:StepUsage[]=[],controller=new AbortController();
  const model=await modelFor(req.body,usage,controller.signal);
  requirePriceEvidence(deps.store,question,new Date(),listings);
  settings.reserveRun();
  const now=new Date().toISOString();
  const job:Job={jobId:crypto.randomUUID(),status:'running',step:'bind',steps:[{step:'bind',at:now}],startedAt:now,model:model.id,question:{text:String(req.body?.question?.text||'').slice(0,600),horizon:String(req.body?.question?.horizon||'').slice(0,40),outcomes:Array.isArray(req.body?.question?.outcomes)?req.body.question.outcomes.slice(0,8):undefined},usage,controller};
  remember(job);
  const current=settings.read();
  const previousPredictionId=typeof req.body?.previousPredictionId==='string'&&req.body.previousPredictionId?req.body.previousPredictionId.slice(0,120):undefined;
  void runPrediction(deps.store,model,req.body?.question,{signal:controller.signal,listings,previousPredictionId,tableText:deps.tableText,samples:current.forecast?.samples??1,cloudGrant:{allowed:current.cloud.allowed,basis:current.cloud.basis,grantedAt:current.cloud.changedAt},
   onStep:step=>{job.step=step;job.steps.push({step,at:new Date().toISOString()});}})
   // Historical context was authorized for that run, not for later
   // activity-list polling. The dry plan has its own live projection.
   .then(result=>{job.result={...result,comparables:[]};job.status='finished';})
   .catch(error=>{job.status=controller.signal.aborted?'cancelled':'failed';job.error=error instanceof Error?error.message.slice(0,600):'The prediction run failed.';})
   .finally(()=>{job.finishedAt=new Date().toISOString();});
  return view(job);
 }));
 // Light outlook for a Coverage Lens story: a read of a saved one is free; a new one is one model call,
 // counted against the daily limit, only when the operator presses Light outlook.
 app.post('/api/predictions/light-outlook/lookup',deps.read,local,(req,res)=>send(res,()=>{const input=canonicalLightOutlookInput(deps.store,req.body);const {key}=outlookArticles(input);return {outlook:findLightOutlook(deps.store,key)};}));
 // A story as the start of a full prediction: its articles, saved outlook and linked subjects (read only, no model call).
 const prices=new PredictionPriceReceipts(deps.chart);
 app.post('/api/predictions/price-history/preview',deps.mutate,local,(req,res)=>send(res,()=>
  withHttpRequestLifetime(req,res,signal=>prices.preview(req.body,signal))));
 app.post('/api/predictions/price-history',deps.mutate,local,(req,res)=>send(res,()=>prices.keep(deps.store,req.body,listings)));
 app.post('/api/predictions/story-context',deps.read,local,(req,res)=>send(res,()=>storyContext(deps.store,req.body)));
 let outlookRunning=false;
 app.post('/api/predictions/light-outlook',deps.mutate,local,(req,res)=>send(res,async()=>{
  const input=canonicalLightOutlookInput(deps.store,req.body);
  const saved=findLightOutlook(deps.store,outlookArticles(input).key);if(saved)return {outlook:saved,cached:true};
  if(outlookRunning)throw fail('A light outlook is already being written. Wait for it.',409);
  outlookRunning=true;const lifetime=createHttpRequestLifetime(req,res);
  // A closed tab stops the model call; the daily run is reserved only once a model is ready.
  try{const usage:StepUsage[]=[];const model=await modelFor(req.body,usage,lifetime.signal);settings.reserveRun();return await runLightOutlook(deps.store,model,input,{signal:lifetime.signal});}
  finally{outlookRunning=false;lifetime.dispose();}
 }));
 // A story's own headline and summary: the read of a kept one is free; writing one is one model call when the operator asks.
 app.post('/api/predictions/story-facts/lookup',deps.read,local,(req,res)=>send(res,()=>({kept:findStoryFacts(deps.store,req.body)})));
 let factsRunning=false;
 app.post('/api/predictions/story-facts',deps.mutate,local,(req,res)=>send(res,async()=>{
  if(factsRunning)throw fail('A story summary is already being written. Wait for it.',409);
  if(storyReports(deps.store,req.body).length<2)throw fail('This needs saved reports of at least two publishers.',409);
  factsRunning=true;const lifetime=createHttpRequestLifetime(req,res);
  try{const usage:StepUsage[]=[];const model=await modelFor(req.body,usage,lifetime.signal);settings.reserveRun();return {kept:await writeStoryFacts(deps.store,model,req.body,{signal:lifetime.signal})};}
  finally{factsRunning=false;lifetime.dispose();}
 }));
 app.get('/api/predictions/runs/:jobId',deps.read,local,(req,res)=>send(res,()=>{const job=jobs.get(String(req.params.jobId));if(!job)throw fail('Run not found.',404);return view(job);}));
 app.post('/api/predictions/runs/:jobId/cancel',deps.mutate,local,(req,res)=>send(res,()=>{const job=jobs.get(String(req.params.jobId));if(!job)throw fail('Run not found.',404);if(job.status==='running')job.controller.abort();return view(job);}));
 app.get('/api/predictions/recommendations/:id',deps.read,local,(req,res)=>send(res,()=>readRecommendation(deps.store,String(req.params.id))||Promise.reject(fail('Recommendation not found.',404))));
 app.post('/api/predictions/recommendations/:id/decision',deps.mutate,local,(req,res)=>send(res,()=>decideRecommendation(deps.store,String(req.params.id),{decision:req.body?.decision,reason:typeof req.body?.reason==='string'?req.body.reason.slice(0,1000):undefined})));
 app.get('/api/predictions/:id',deps.read,local,(req,res)=>send(res,()=>predictionDetail(deps.store,String(req.params.id))||Promise.reject(fail('Prediction not found.',404))));
 app.post('/api/predictions/:id/resolve',deps.mutate,local,(req,res)=>send(res,()=>resolvePrediction(deps.store,String(req.params.id),{outcome:String(req.body?.outcome||''),resolvingSourceId:String(req.body?.resolvingSourceId||''),resolver:'operator'})));
}
