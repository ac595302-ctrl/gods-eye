import {randomUUID} from 'node:crypto';
import type {Express,RequestHandler,Response} from 'express';
import type {ResearchEngine,ResearchEngineStatus} from '../../../shared/externalResearch';
import {MAX_BUILD_SCREEN_BYTES,buildEndNote,type NodeBuildJob} from '../../../shared/nodeBuildJob';
import {nodeTranslateInput} from '../../../shared/nodeSceneSpec';
import {godsEyeDataPath} from '../../../server/dataDirectory';
import {sharedMemoryReads} from '../../../platform/memory/server/sharedMemoryReads';
import {readModelEligibleMemoryObjects} from '../../../platform/memory/server/search/unifiedMemorySearch';
import {researchStreamWriter} from '../../ask-ai/server/research/streamWriter';
import {resolveBuildEvidence} from './buildEvidence';
import {translateNodeScene} from './nodeSceneTranslator';
import {MAX_JOBS,BuildJobError,NodeBuildJobs,type AccessCheck,type BuildEvent,type BuildRunner} from './nodeBuildJobs';

type Slot=boolean|null|(()=>void);
export interface NodeBuildRouteDeps{
 guards:RequestHandler[];
 /** Guards of the reads (attach, list). Without them the reads use `guards`. */
 readGuards?:RequestHandler[];
 /** A place among the parallel runs: a function that gives it back, or true with `release`. */
 reserve():Slot;release?():void;
 status(signal:AbortSignal):Promise<ResearchEngineStatus|undefined>;engine():ResearchEngine;
 /** Tests: another folder, another access check. */
 root?:string;access?(sources:Array<{id:string;revision:number}>,signal:AbortSignal):Promise<AccessCheck>;
}
const FULL='Three research runs are already working. Stop one or wait for one to finish.';
const BASE='/api/connectors/research/node-scene';

/** Reads the records again, as the map reads them: deleted, merged-away, quarantined and rejected records and records
 * without a live source are gone (constructReadAccess.ts has the same rule for the screen). */
export async function checkBuildSources(sources:Array<{id:string;revision:number}>,signal:AbortSignal):Promise<AccessCheck>{
 if(!sources.length)return {missing:0,changed:0};
 const {objects}=await sharedMemoryReads().objectsByIds(sources.map(source=>source.id),signal);
 const live=new Map(objects.filter(object=>!object.deletedAt&&(!object.quarantineStatus||object.quarantineStatus==='clear')&&object.reviewStatus!=='rejected'&&object.sourceCount!==0).map(object=>[object.id,object.revision]));
 return {missing:sources.filter(source=>!live.has(source.id)).length,changed:sources.filter(source=>live.has(source.id)&&live.get(source.id)!==source.revision).length};
}

/** Feature-owned Build transport. The research host owns shared run admission. A Build with a map tab (`job` in the body)
 * belongs to the server: the answer of this route is only the first screen that watches it. */
export function registerNodeBuildRoute(app:Express,deps:NodeBuildRouteDeps){
 const access=deps.access||checkBuildSources,readGuards=deps.readGuards||deps.guards;
 const run:BuildRunner=async({input,continued,session,signal,emit,resolved})=>{
  const slot=deps.reserve();if(!slot)throw Error(FULL);
  let received=false;
  try{
   emit({type:'progress',stage:'preparing',message:'Checking model and source access'});
   const engine=await deps.status(signal);
   if(!engine)throw Error('Connect Codex first.');
   const translate=async(value:unknown,conversation?:Parameters<typeof translateNodeScene>[7])=>translateNodeScene(value,deps.engine(),engine,signal,characters=>{received=true;emit({type:'progress',stage:'model',message:'Writing the scene',characters});},emit as (event:BuildEvent)=>void,summary=>emit({type:'progress',stage:'search',message:`Web: ${summary}`.slice(0,240)}),conversation);
   const complete=(result:Awaited<ReturnType<typeof translate>>,evidence:Array<{id:string;title:string}>,memoryRecordIds:string[],note?:string)=>({...result,memoryRecordIds,evidence:evidence.map(row=>({id:row.id,title:row.title})),...(note?{note}:{})});
   let restarted='';
   const conversation=(key:string,threadId?:string)=>session&&{session:{key,directory:session.directory,...(threadId?{threadId}:{}),onThreadId:(id:string)=>session.opened(key,id)},resumed:Boolean(threadId)};
   if(continued?.thread){
    // The records are in that conversation: they must still be allowed for a model, not only for the screen.
    const {key,id:threadId,evidence}=continued.thread,asked=nodeTranslateInput.parse(input.body),ids=continued.sources.map(source=>source.id);
    const allowed=ids.length?await readModelEligibleMemoryObjects(ids,signal,asked.memoryScope):[];
    if(!allowed)throw Error('Unified Memory is unavailable. No model request was started.');
    if(allowed.length<ids.length){const blockedIds=ids.filter(id=>!allowed.some(object=>object.id===id));throw Object.assign(Error(`${blockedIds.length} of the ${ids.length} records of this Build can no longer be sent to a model. It was not continued.`),{sourceBlock:{total:ids.length,blockedIds}});}
    emit({type:'progress',stage:'model',message:'Going on in the same model conversation'});
    try{return complete(await translate({...asked,evidence},conversation(key,threadId)),evidence,ids,'This Build went on in the same model conversation after the interruption.');}
    catch(error){
     // Only a conversation that cannot be opened starts again: not a refused scene, a Stop, a missing sign-in or a used-up plan.
     if(signal.aborted||received||!(error as {interrupted?:boolean}).interrupted||['auth','model','not_installed','disabled','disposed','cancelled','timeout'].includes(String((error as {code?:unknown}).code)))throw error;
     restarted='The earlier model conversation could not be opened again, so this Build started again from your request.';
    }
   }else if(continued)restarted='The earlier model conversation was not kept, so this Build started again from your request.';
   if(restarted)emit({type:'progress',stage:'preparing',message:restarted});
   emit({type:'progress',stage:'sources',message:(input.body as {useMemory?:unknown})?.useMemory?'Searching model-eligible Unified Memory':'Using supplied inputs'});
   const {memoryRecordIds,revisions,...value}=await resolveBuildEvidence(input.body,signal);
   await resolved(revisions,value.evidence);
   emit({type:'progress',stage:'model',message:'Writing the scene',sourceCount:value.evidence.length});
   // Several builders are several conversations: such a Build starts again after an interruption.
   return complete(await translate(value,value.agents>1?undefined:conversation(randomUUID())),value.evidence,memoryRecordIds,restarted||undefined);
  }finally{if(typeof slot==='function')slot();else deps.release?.();}
 };
 const jobs=new NodeBuildJobs({root:deps.root||godsEyeDataPath('node-builds'),run,access,ended:job=>{const note=buildEndNote(job);tellShell({type:'build-ended',title:note.title,body:note.message});},changed:()=>tellShell({type:'builds',running:jobs.running,kept:jobs.kept})});
 followShell(jobs);
 const fail=(res:Response,error:unknown)=>{if(res.headersSent||res.destroyed)return;const known=error instanceof BuildJobError;res.status(known?error.status:500).json({error:known?error.message:'This Build could not be read.'});};
 const watch=async(res:Response,id:string,after:number,first?:BuildEvent)=>{
  const owner=new AbortController(),writer=researchStreamWriter<BuildEvent>(res,owner);
  res.setHeader('Content-Type','application/x-ndjson');res.setHeader('Cache-Control','no-store');
  try{if(first)writer.write(first);await jobs.attach(id,after,event=>writer.write(event),owner.signal);await writer.flush();}
  // `unread`: the Build itself is still kept, so the screen must not take this for its end.
  catch(error){if(error instanceof BuildJobError)writer.write({type:'error',message:error.message,withdrawn:error.status===403,unread:error.status>=500});else if(!owner.signal.aborted)writer.write({type:'error',message:'This Build could not be read. It is still kept. Try again.',unread:true});await writer.flush();}
  finally{writer.dispose();if(!res.writableEnded)res.end();}
 };

 app.post(BASE,...deps.guards,async(req,res)=>{
  const {job:about,...body}=(req.body||{}) as {job?:{id?:unknown;workspaceId?:unknown;screen?:unknown};[key:string]:unknown};
  const text=(value:unknown,limit:number)=>typeof value==='string'?value.slice(0,limit):'';
  const streamed=Boolean(req.get('accept')?.includes('application/x-ndjson')),workspaceId=text(about?.workspaceId,200);
  if(streamed&&workspaceId){
   // A place is taken for a moment, so that a full app says so before anything is stored; the run takes its own.
   const slot=deps.reserve();if(!slot){res.status(409).json({error:FULL});return;}
   if(typeof slot==='function')slot();else deps.release?.();
   try{
    const screen=about?.screen&&JSON.stringify(about.screen).length<=MAX_BUILD_SCREEN_BYTES?about.screen as Record<string,unknown>:undefined;
    const job=await jobs.start({body,screen},{...(typeof about?.id==='string'?{id:about.id}:{}),workspaceId,request:text(body.request,4000),model:text(body.model,200),effort:text(body.effort,30)});
    await watch(res,job.id,0);
   }catch(error){fail(res,error);}
   return;
  }
  await answerOnce(deps,run,req,res,body,streamed);
 });
 app.get(`${BASE}/jobs`,...readGuards,async(req,res)=>{
  try{res.setHeader('Cache-Control','no-store');res.json({jobs:await jobs.list(typeof req.query.workspace==='string'?req.query.workspace:undefined)});}catch(error){fail(res,error);}
 });
 app.get(`${BASE}/jobs/ended`,...readGuards,async(req,res)=>{
  const owner=new AbortController();res.once('close',()=>owner.abort());
  const ids=(typeof req.query.ids==='string'?req.query.ids:'').split(',').filter(Boolean).slice(0,MAX_JOBS);
  try{const found=await jobs.ended(ids,owner.signal);if(!owner.signal.aborted)res.json(found);}catch(error){fail(res,error);}
 });
 app.get(`${BASE}/jobs/:id`,...readGuards,async(req,res)=>{
  const owner=new AbortController();res.once('close',()=>owner.abort());
  try{const found=await jobs.input(String(req.params.id),owner.signal);res.setHeader('Cache-Control','no-store');res.json(found);}catch(error){fail(res,error);}
 });
 app.get(`${BASE}/jobs/:id/events`,...readGuards,async(req,res)=>{const after=Number(req.query.after);await watch(res,String(req.params.id),Number.isSafeInteger(after)&&after>0?after:0);});
 app.post(`${BASE}/jobs/:id/stop`,...deps.guards,async(req,res)=>{try{await jobs.stop(String(req.params.id));res.json({ok:true});}catch(error){fail(res,error);}});
 app.post(`${BASE}/jobs/:id/continue`,...deps.guards,async(req,res)=>{
  const owner=new AbortController();res.once('close',()=>owner.abort());
  const slot=deps.reserve();if(!slot){res.status(409).json({error:FULL});return;}
  if(typeof slot==='function')slot();else deps.release?.();
  try{res.json({job:await jobs.continue(String(req.params.id),owner.signal)});}catch(error){fail(res,error);}
 });
 app.delete(`${BASE}/jobs/:id`,...deps.guards,async(req,res)=>{try{await jobs.remove(String(req.params.id));res.json({ok:true});}catch(error){fail(res,error);}});
 return jobs;
}

/** A caller without a map tab (a script, a test): the run ends with its request, and nothing is stored. */
async function answerOnce(deps:NodeBuildRouteDeps,run:BuildRunner,req:Parameters<RequestHandler>[0],res:Response,body:unknown,streamed:boolean){
 const probe=deps.reserve();if(!probe){res.status(409).json({error:FULL});return;}
 // The run below takes the place itself; give this one back first.
 if(typeof probe==='function')probe();else deps.release?.();
 const controller=new AbortController(),abort=()=>{if(!res.writableEnded)controller.abort();};req.once('aborted',abort);res.once('close',abort);
 const writer=streamed?researchStreamWriter<BuildEvent>(res,controller):null;
 if(streamed){res.setHeader('Content-Type','application/x-ndjson');res.setHeader('Cache-Control','no-store');}
 try{
  const result=await run({job:{id:'',request:''},input:{body},signal:controller.signal,emit:event=>writer?.write(event),resolved:async()=>{}});
  if(controller.signal.aborted)return;
  if(writer){writer.write({type:'complete',result});await writer.flush();res.end();}else res.json(result);
 }catch(error){
  const message=error instanceof Error?error.message:'The scene could not be written.',{diagnostic,sourceBlock}=(error||{}) as {diagnostic?:unknown;sourceBlock?:unknown};
  if(writer){writer.write({type:'error',message,diagnostic,sourceBlock});await writer.flush();res.end();}
  else if(!res.headersSent&&!res.destroyed)res.status(400).json({error:message,...(diagnostic?{diagnostic}:{sourceBlock})});
 }finally{writer?.dispose();req.removeListener('aborted',abort);res.removeListener('close',abort);}
}

/** The desktop shell (desktop/main.cjs): it asks to be told when no Build runs, so that the app can end by itself after
 * "Finish in the background, then quit", and shows a notification when a Build ends that no screen watches. */
const tellShell=(message:Record<string,unknown>)=>{(process as unknown as {parentPort?:{postMessage(value:unknown):void}}).parentPort?.postMessage(message);};
function followShell(jobs:NodeBuildJobs){
 let forget:(()=>void)|undefined;
 // Only under the shell, where the server ends itself on this signal (serveApplication.ts).
 if((process as unknown as {parentPort?:unknown}).parentPort)process.once('SIGTERM',()=>jobs.end());
 (process as NodeJS.EventEmitter).on('gods-eye-builds-finish',(wait:boolean)=>{forget?.();forget=wait?jobs.whenIdle(()=>tellShell({type:'builds-idle'})):undefined;});
}
export type {NodeBuildJob};
