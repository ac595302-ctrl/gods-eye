import {workspaceRecoveryContext} from '../../workspace/server/workspaceStore';
import type {Express,RequestHandler} from 'express';
import {runArchiveWorker} from './memoryArchiveWorker';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,mkdtemp,rm,statfs} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import {godsEyeDataDirectory} from '../../../server/dataDirectory';
import {registerMemoryStorageRoutes} from './storage/storageRoutes';

function archiveJob(operation:'export'|'restore',input:unknown,signal:AbortSignal):Promise<any>{return runArchiveWorker(operation,input,signal);}
/** Local operator only. No generic SQL import and no live profile replacement. */
export function registerMemoryArchiveRoutes(app:Express,store:IntelRuntimeStore,read:RequestHandler,mutate:RequestHandler){
 let active=false;
 const downloads=new Map<string,{directory:string;expires:number;timer:ReturnType<typeof setTimeout>}>();
 const operator:RequestHandler=(req,res,next)=>/^Bearer gek_v1\./i.test(req.headers.authorization||'')?void res.status(403).json({error:'Memory recovery requires the local operator.'}):next();
 app.post('/api/world-memory/recovery/export',mutate,operator,async(req,res)=>{
  if(active)return void res.status(409).json({error:'A Memory recovery operation is already running.'});
  if(typeof req.body?.passphrase!=='string'||req.body.passphrase.length<12||req.body.passphrase.length>1024)return void res.status(400).json({error:'Use a recovery passphrase of 12–1024 characters.'});
  if(downloads.size)return void res.status(409).json({error:'Download the prepared Memory archive before preparing another.'});
  active=true;let directory='';const owner=new AbortController();res.once('close',()=>{if(!res.writableEnded)owner.abort();});
  try{directory=await mkdtemp(path.join(os.tmpdir(),'godseye-memory-export-'));const key=store.worldMemoryRecallReaderContext().key;
   const workspace=workspaceRecoveryContext();
   const receipt=await archiveJob('export',{databasePath:store.path,directory,passphrase:req.body.passphrase,memoryKey:key?.toString('base64')||null,workspaceKey:path.resolve(store.path)===path.resolve(workspace.databasePath)?workspace.keyMaterial:null},owner.signal);key?.fill(0);
   if(owner.signal.aborted)return;
   const exportDirectory=directory;const ticket=randomUUID(),timer=setTimeout(()=>{downloads.delete(ticket);void rm(exportDirectory,{recursive:true,force:true});},300000);timer.unref();downloads.set(ticket,{directory,expires:Date.now()+300000,timer});
   res.setHeader('Cache-Control','no-store');res.json({...receipt,downloadUrl:'/api/world-memory/recovery/download/'+ticket,expiresInSeconds:300});directory='';
  }catch(error){if(!owner.signal.aborted)res.status(400).json({error:error instanceof Error?error.message:'Memory export failed.'});}
  finally{active=false;if(directory)await rm(directory,{recursive:true,force:true});if(req.body)req.body.passphrase=undefined;}
 });
 app.get('/api/world-memory/recovery/download/:ticket',read,operator,async(req,res)=>{
  const value=downloads.get(req.params.ticket);if(!value||value.expires<Date.now())return void res.status(404).json({error:'Archive expired. Prepare another export.'});
  downloads.delete(req.params.ticket);clearTimeout(value.timer);
  res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/octet-stream');res.setHeader('Content-Disposition','attachment; filename="gods-eye-memory-'+new Date().toISOString().slice(0,10)+'.gememory"');
  try{await pipeline(createReadStream(path.join(value.directory,'memory.gememory')),res);}catch{if(!res.headersSent)res.status(500).end();}finally{await rm(value.directory,{recursive:true,force:true});}
 });
 app.post('/api/world-memory/recovery/verify',mutate,operator,async(req,res)=>{
  if(active)return void res.status(409).json({error:'A Memory recovery operation is already running.'});
  const encoded=req.headers['x-memory-passphrase'];let passphrase:string;try{passphrase=typeof encoded==='string'?decodeURIComponent(encoded):'';}catch{return void res.status(400).json({error:'Invalid recovery passphrase encoding.'});}const length=Number(req.headers['content-length']);
  if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>1024||!Number.isSafeInteger(length)||length<56||length>32*1024**3||!req.is('application/octet-stream'))return void res.status(400).json({error:'Choose a .gememory archive (maximum 32 GiB) and its recovery passphrase.'});
  active=true;let temporary='',recovery='';const owner=new AbortController();res.once('close',()=>{if(!res.writableEnded)owner.abort();});
  try{
   const root=path.join(godsEyeDataDirectory(),'memory-recoveries');await mkdir(root,{recursive:true,mode:0o700});const disk=await statfs(root);if(disk.bavail*disk.bsize<length*3+64*1024**2)throw Error('Insufficient disk space to upload and verify this archive.');
   temporary=await mkdtemp(path.join(os.tmpdir(),'godseye-memory-upload-'));const archive=path.join(temporary,'upload.gememory');let received=0;
   await pipeline(req,new Transform({transform(chunk,_encoding,callback){received+=chunk.length;callback(received>length?Error('Archive exceeded its declared length.'):null,chunk);}}),createWriteStream(archive,{flags:'wx',mode:0o600}),{signal:owner.signal});if(received!==length)throw Error('Archive upload was incomplete.');
   recovery=path.join(root,randomUUID());const receipt=await archiveJob('restore',{archive,directory:recovery,passphrase},owner.signal);if(!owner.signal.aborted){res.setHeader('Cache-Control','no-store');res.json({receipt});recovery='';}
  }catch(error){if(!owner.signal.aborted)res.status(400).json({error:error instanceof Error?error.message:'Memory recovery failed.'});}
  finally{active=false;if(temporary)await rm(temporary,{recursive:true,force:true});if(recovery)await rm(recovery,{recursive:true,force:true});}
 });
 store.registerReadDisposer(()=>{for(const item of downloads.values()){clearTimeout(item.timer);void rm(item.directory,{recursive:true,force:true});}downloads.clear();});
 // Storage policy (retention and cold tier switches) beside recovery: the same local-operator boundary.
 registerMemoryStorageRoutes(app,store,read,mutate);
}
