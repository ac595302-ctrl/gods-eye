import { namedBackgroundWork } from '../../../platform/process/server/backgroundWork';
import {randomUUID} from 'node:crypto';
import {getWorkspaceDb,workspaceStore,encryptLocalSecret,decryptLocalSecret} from '../../../platform/workspace/server/workspaceStore';
import type {InvestigationContext} from '../../../shared/investigationContext';
import {contextCheckBaseline,type InvestigationCheck} from '../../../shared/investigationChecks';
import {applySourceCheck} from '../ui/applySourceCheck';
import type {ResearchConversationPersistence} from '../../ask-ai/server/research/conversationRoutes';
import {evidenceWatchRequest,type EvidenceWatch} from '../shared/evidenceWatch';
type Pin={annotationId:string;context:InvestigationContext};
type Stored=EvidenceWatch&{pins:Pin[]};
type Row={conversation_id?:string;id:string;generation:number;lease:string|null;payload:string};
const fail=(message:string)=>Object.assign(Error(message),{statusCode:409});
export class EvidenceWatchRuntime {
 private db=getWorkspaceDb();private timer:ReturnType<typeof setInterval>|undefined;private disposed=false;private busy=false;private controllers=new Map<string,AbortController>();
 constructor(private options:{conversations:ResearchConversationPersistence;read:(context:InvestigationContext,signal:AbortSignal)=>Promise<InvestigationCheck>;active:(id:string)=>boolean;now?:()=>number;autostart?:boolean}){
  this.db.exec('CREATE TABLE IF NOT EXISTS investigation_evidence_watches(id TEXT PRIMARY KEY,conversation_id TEXT UNIQUE NOT NULL,status TEXT NOT NULL,next_run_at INTEGER NOT NULL,lease_until INTEGER NOT NULL DEFAULT 0,lease TEXT,generation INTEGER NOT NULL,payload TEXT NOT NULL)');
  if(options.autostart!==false){this.timer=setInterval(()=>void namedBackgroundWork('evidence-watch',()=>this.tick()).catch(()=>console.warn('Evidence watch scheduler unavailable; inspect its local run receipts.')),30000);this.timer.unref();void this.tick().catch(()=>console.warn('Evidence watch scheduler unavailable; inspect its local run receipts.'));}
 }
 private now(){return this.options.now?.()??Date.now();}
 private seal(value:Stored){return JSON.stringify(encryptLocalSecret(JSON.stringify(value),value.id+':evidence-watch'));}
 private open(row:Row){return JSON.parse(decryptLocalSecret(JSON.parse(row.payload),row.id+':evidence-watch')) as Stored;}
 private row(conversationId:string){return this.db.prepare('SELECT * FROM investigation_evidence_watches WHERE conversation_id=?').get(conversationId) as Row|undefined;}
 private public(value:Stored):EvidenceWatch{const {pins,...metadata}=value;return metadata;}
 /** Changes when a watch is created, stopped, run or replaced (generation and next run). */
 revision(){const row=this.db.prepare('SELECT count(*) n,COALESCE(sum(generation),0) g,COALESCE(max(next_run_at),0) t FROM investigation_evidence_watches').get() as {n:number;g:number;t:number};return `${row.n}:${row.g}:${row.t}`;}
 list(){return(this.db.prepare('SELECT * FROM investigation_evidence_watches ORDER BY rowid DESC LIMIT 100').all() as Row[]).map(row=>{try{return this.public(this.open(row));}catch{return{id:row.id,conversationId:row.conversation_id||'',status:'paused' as const,annotationCount:0,intervalMinutes:0,expiresAt:'',nextRunAt:'',error:'Unreadable saved watch. Its bytes are preserved; remove this schedule explicitly.'};}});}
 get(conversationId:string){this.options.conversations.getConversation(conversationId);const row=this.row(conversationId);return row?this.public(this.open(row)):null;}
 create(conversationId:string,raw:unknown){
  const input=evidenceWatchRequest.parse(raw),chat=this.options.conversations.getConversation(conversationId);if(chat.archived||this.options.active(conversationId))throw fail('Restore this investigation and wait for its active turn before scheduling checks.');
  const pins=[...new Set(input.annotationIds)].map(annotationId=>{const item=chat.investigation?.annotations.find(pin=>pin.id===annotationId);if(!item?.context||!(item.context.kind==='artifact'||item.context.kind==='analytics'||item.context.kind==='memory'&&item.context.textRevision))throw fail('Only captured retained-file or eligible Memory versions can be watched.');return{annotationId,context:item.context};});
  const previous=this.row(conversationId);if(!previous&&(this.db.prepare('SELECT COUNT(*) AS count FROM investigation_evidence_watches').get() as {count:number}).count>=100)throw fail('Evidence watch capacity reached. Stop and remove an old watch first.');
  const now=this.now(),id=previous?.id||randomUUID(),value:Stored={id,conversationId,title:chat.title,status:'active',intervalMinutes:input.intervalMinutes,expiresAt:new Date(now+input.durationDays*86400000).toISOString(),nextRunAt:new Date(now+input.intervalMinutes*60000).toISOString(),annotationCount:pins.length,pins};
  this.controllers.get(id)?.abort();this.db.prepare('INSERT OR REPLACE INTO investigation_evidence_watches(id,conversation_id,status,next_run_at,lease_until,lease,generation,payload) VALUES(?,?,?,?,0,NULL,?,?)').run(id,conversationId,'active',Date.parse(value.nextRunAt),(previous?.generation||0)+1,this.seal(value));return this.public(value);
 }
 stop(conversationId:string,remove=false){const row=this.row(conversationId);if(!row)return null;this.controllers.get(row.id)?.abort();if(remove){this.db.prepare('DELETE FROM investigation_evidence_watches WHERE id=?').run(row.id);return null;}const value=this.open(row);value.status='paused';this.db.prepare('UPDATE investigation_evidence_watches SET status=?,generation=generation+1,lease=NULL,lease_until=0,payload=? WHERE id=?').run('paused',this.seal(value),row.id);return this.public(value);}
 private claim():Row|undefined{return this.db.transaction(()=>{const row=this.db.prepare("SELECT * FROM investigation_evidence_watches WHERE status='active' AND next_run_at<=? AND lease_until<=? ORDER BY next_run_at LIMIT 1").get(this.now(),this.now()) as Row|undefined;if(!row)return;const lease=randomUUID();this.db.prepare('UPDATE investigation_evidence_watches SET lease=?,lease_until=? WHERE id=?').run(lease,this.now()+120000,row.id);return{...row,lease};})();}
 private owns(row:Row){const current=this.db.prepare('SELECT generation,lease FROM investigation_evidence_watches WHERE id=?').get(row.id) as Row|undefined;return current?.generation===row.generation&&current?.lease===row.lease;}
 async tick(){if(this.busy||this.disposed)return;this.busy=true;try{for(let n=0;n<5&&!this.disposed;n++){const row=this.claim();if(!row)break;try{await this.run(row);}catch{this.db.prepare("UPDATE investigation_evidence_watches SET status='paused',lease=NULL,lease_until=0,generation=generation+1 WHERE id=?").run(row.id);workspaceStore.createRun({appId:'evidence-watches',title:'Evidence watch could not be read',trigger:'schedule',status:'failed',startedAt:new Date(this.now()).toISOString(),finishedAt:new Date(this.now()).toISOString(),metrics:{watchId:row.id},logs:[{timestamp:new Date(this.now()).toISOString(),level:'error',message:'Saved watch is unreadable. Its bytes were preserved and the schedule paused; inspect or remove it before renewal.'}]});}}}finally{this.busy=false;}}
 private async run(row:Row){
  const value=this.open(row),controller=new AbortController();this.controllers.set(row.id,controller);const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(45000)]),started=new Date(this.now()).toISOString();
  const run=workspaceStore.createRun({appId:'evidence-watches',title:'Pinned evidence check',trigger:'schedule',status:'running',startedAt:started,metrics:{watchId:value.id,conversationId:value.conversationId,checks:value.pins.length}});
  let status:'succeeded'|'failed'|'cancelled'='succeeded',message='',changed=0;
  try{
   if(Date.parse(value.expiresAt)<=this.now()){value.status='expired';throw fail('Watch consent expired. Renew explicitly to continue.');}
   const current=(()=>{try{return this.options.conversations.getConversation(value.conversationId);}catch{value.status='paused';throw fail('Owning investigation is unavailable. Watch paused; remove the schedule in saved watch management.');}})();if(current.archived){value.status='paused';throw fail('Investigation archived. Restore it and renew this watch.');}
   if(this.options.active(value.conversationId))throw fail('Investigation has an active turn; this scheduled check made no annotation changes.');
   const results=new Map<string,InvestigationCheck>();
   for(const pin of value.pins){signal.throwIfAborted();const annotation=current.investigation?.annotations.find(item=>item.id===pin.annotationId);if(!annotation?.context||JSON.stringify(annotation.context)!==JSON.stringify(pin.context)){value.status='paused';throw fail('Pinned evidence scope changed. Review sources and renew this watch.');}const check=await this.options.read(pin.context,signal);if(check.baseline!==contextCheckBaseline(pin.context))throw fail('Source check binding mismatch.');results.set(pin.annotationId,check);}
   signal.throwIfAborted();if(!this.owns(row))throw fail('Watch was stopped or replaced. No annotation changes were saved.');
   const latest=this.options.conversations.getConversation(value.conversationId);if(latest.archived||this.options.active(value.conversationId)||!latest.investigation||!this.options.conversations.setInvestigation)throw fail('Investigation is no longer editable. No annotation changes were saved.');
   for(const pin of value.pins)if(JSON.stringify(latest.investigation.annotations.find(item=>item.id===pin.annotationId)?.context)!==JSON.stringify(pin.context))throw fail('Pinned scope changed during this check. Renew the watch.');
   const annotations=latest.investigation.annotations.map(item=>{const result=results.get(item.id);if(!result)return item;const next=applySourceCheck(item,result);if(next.contextChange?.detectedAt!==item.contextChange?.detectedAt)changed++;return next;});
   this.options.conversations.setInvestigation(value.conversationId,{...latest.investigation,annotations});
   const unavailable=[...results.values()].filter(item=>item.state==='unavailable').length;
   message=`${results.size} source checks saved; ${changed} new version changes queued.`+(unavailable?` ${unavailable} source reads unavailable; earlier pending changes preserved.`:'');if(unavailable)status='failed';
  }catch(error){status=signal.aborted?'cancelled':'failed';message=signal.aborted?'Check cancelled or timed out. Earlier saved changes remain.':error instanceof Error?error.message:'Scheduled evidence check failed.';}
  finally{
   const finished=new Date(this.now()).toISOString();workspaceStore.updateRun(run.id,{status,finishedAt:finished,logs:[{timestamp:finished,level:status==='succeeded'?'info':'warning',message}],metrics:{watchId:value.id,conversationId:value.conversationId,changed}});
   if(this.owns(row)){value.nextRunAt=new Date(this.now()+value.intervalMinutes*60000).toISOString();value.lastRun={id:run.id,at:finished,status,message,changed};this.db.prepare('UPDATE investigation_evidence_watches SET status=?,next_run_at=?,lease=NULL,lease_until=0,payload=? WHERE id=? AND generation=? AND lease=?').run(value.status,Date.parse(value.nextRunAt),this.seal(value),row.id,row.generation,row.lease);}
   if(this.controllers.get(row.id)===controller)this.controllers.delete(row.id);
  }
 }
 dispose(){this.disposed=true;if(this.timer)clearInterval(this.timer);for(const c of this.controllers.values())c.abort();}
}
