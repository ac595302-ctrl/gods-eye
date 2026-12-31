import fs from 'node:fs';
import path from 'node:path';
import {spawnOwned} from '../../../platform/process/server/ownedProcesses';
import {runtimeResourceDirectory} from '../../../server/runtimePaths';
import type {ChildProcess} from 'node:child_process';

/** The operating system's own picture reader (desktop/vision/Vision.swift), one small process that stops after 90 idle
 * seconds. Other systems have no helper: pictures still open, can be cut and are found again when they are
 * the same picture (pictureLikeness.ts), without subjects, words or what merely looks alike. */
const IDLE_MS=90_000,TIMEOUT_MS=45_000,MAX_WAITING=64;
const candidates=()=>[process.env.GODS_EYE_VISION_HELPER,path.join(runtimeResourceDirectory(),'vision-helper'),path.join(process.cwd(),'desktop/backend/vision-helper')].filter((item):item is string=>Boolean(item));

export class VisionHelper{
 private child:ChildProcess|null=null;
 private waiting=new Map<number,{resolve(value:any):void;reject(error:Error):void;timer:ReturnType<typeof setTimeout>}>();
 private next=1;
 private buffer='';
 private idle:ReturnType<typeof setTimeout>|undefined;
 private located:string|null|undefined;
 /** `GODS_EYE_VISION_HELPER=none` runs without the reader, as on another system: the browser tests use it, so they do not
  * depend on what was built in the folder before. */
 constructor(private readonly locate:()=>string|null=()=>process.platform==='darwin'&&process.env.GODS_EYE_VISION_HELPER!=='none'?candidates().find(file=>fs.existsSync(file))||null:null){}

 get available(){if(this.located===undefined||(this.located===null&&process.env.NODE_ENV!=='production'))this.located=this.locate();return Boolean(this.located);}

 private start(){
  if(this.child)return this.child;
  if(!this.available)throw Object.assign(Error('This computer has no picture reader.'),{statusCode:501});
  const child=spawnOwned(this.located!,[],{stdio:['pipe','pipe','ignore']});
  this.child=child;this.buffer='';
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data',(chunk:string)=>{
   this.buffer+=chunk;
   let end:number;
   while((end=this.buffer.indexOf('\n'))>=0){
    const line=this.buffer.slice(0,end);this.buffer=this.buffer.slice(end+1);
    try{this.settle(JSON.parse(line));}catch{/* a partial or foreign line is not an answer */}
   }
  });
  const gone=()=>{if(this.child!==child)return;this.child=null;for(const [id,job] of this.waiting){clearTimeout(job.timer);job.reject(Error('The picture reader stopped. Try again.'));this.waiting.delete(id);}};
  child.once('error',gone);child.once('exit',gone);
  child.stdin!.on('error',()=>{});
  return child;
 }
 private settle(answer:{id?:number;error?:string}){
  const job=this.waiting.get(Number(answer.id));
  if(!job)return;
  this.waiting.delete(Number(answer.id));clearTimeout(job.timer);
  if(answer.error)job.reject(Object.assign(Error(answer.error),{statusCode:422}));else job.resolve(answer);
  if(!this.waiting.size)this.rest();
 }
 private rest(){clearTimeout(this.idle);this.idle=setTimeout(()=>{if(!this.waiting.size)this.stop();},IDLE_MS);this.idle.unref?.();}

 ask<T>(op:'look'|'text'|'crop'|'cutout'|'rank'|'print'|'warm',input:Record<string,unknown>={}):Promise<T&{ms:number}>{
  if(this.waiting.size>=MAX_WAITING)return Promise.reject(Object.assign(Error('The picture reader is busy. Try again in a moment.'),{statusCode:503}));
  clearTimeout(this.idle);
  return new Promise((resolve,reject)=>{
   let child:ChildProcess;
   try{child=this.start();}catch(error){reject(error as Error);return;}
   const id=this.next++;
   const timer=setTimeout(()=>{this.waiting.delete(id);reject(Object.assign(Error('Reading this picture took too long.'),{statusCode:504}));if(!this.waiting.size)this.stop();},TIMEOUT_MS);
   timer.unref?.();
   this.waiting.set(id,{resolve,reject,timer});
   child.stdin!.write(JSON.stringify({...input,op,id})+'\n');
  });
 }
 /** Called when Lens opens, so the first picture does not wait for the system to load its models. */
 warm(){if(this.available&&!this.waiting.size)void this.ask('warm').catch(()=>{});}
 stop(){clearTimeout(this.idle);const child=this.child;this.child=null;child?.stdin?.end();child?.kill('SIGTERM');}
}
