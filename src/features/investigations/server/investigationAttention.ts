import crypto from 'node:crypto';
import type {AttentionContribution,AttentionContributor} from '../../../platform/memory/server/attention/memoryAttention';
import type {EvidenceWatch} from '../shared/evidenceWatch';
import {sourceChangeNeedsReview,type InvestigationChange,type InvestigationCheck} from '../../../shared/investigationChecks';

/** Investigations' contribution to the one attention list (23 Nov 2026). Two rules, both read from the investigation's
 * own store, never inferred: a pinned source changed after it was pinned and nobody has reviewed the change yet
 * (the same unread state the investigation shows), and an evidence watch that stopped (failed, paused with a reason,
 * or expired). Opening either goes to that investigation, where the change is reviewed or the watch renewed. */
interface Annotation{id:string;text:string;contextChange?:InvestigationChange;contextCheck?:InvestigationCheck}
export interface InvestigationAttentionSources{
 investigations():Array<{id:string;title:string;archived:boolean;updatedAt:string;annotations:Annotation[]}>;
 revision():string;
 watches():EvidenceWatch[];
 watchRevision():string;
}
const DAY=86_400_000;
const days=(from:string|undefined,now:number)=>from&&Number.isFinite(Date.parse(from))?Math.max(0,Math.floor((now-Date.parse(from))/DAY)):0;
const plural=(n:number,one:string)=>`${n.toLocaleString('en-US')} ${n===1?one:one+'s'}`;
const hash=(value:unknown)=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
/** A fact as written: the attention card wraps it rather than cutting it (owner, 4 Dec 2026: no cut-off text). */
const clip=(text:string)=>text.replace(/\s+/g,' ').trim();

export function investigationAttention(sources:InvestigationAttentionSources):AttentionContributor{
 return {id:'investigations',rules:['investigation-source-changed','evidence-watch-stopped'],
  marker:()=>sources.revision()+'|'+sources.watchRevision(),
  read(now){
   const items:AttentionContribution[]=[];
   for(const chat of sources.investigations()){
    if(chat.archived)continue;
    const changed=chat.annotations.filter(sourceChangeNeedsReview);
    if(!changed.length)continue;
    const since=changed.map(item=>item.contextChange?.firstDetectedAt||item.contextCheck?.checkedAt||'').filter(Boolean).sort()[0];
    const age=days(since,now),restored=changed.filter(item=>item.contextChange?.state==='restored').length;
    const score=[[40,'pinned evidence changed'],[Math.min(24,8*changed.length),plural(changed.length,'source')],[Math.min(15,age),age?`waiting ${plural(age,'day')}`:'']] as Array<[number,string]>;
    items.push({key:`investigation-source-changed:${chat.id}`,rule:'investigation-source-changed',group:'changed',title:`Investigation: ${chat.title}`,typeLabel:'Investigation',
     reason:`${plural(changed.length,'pinned source')} changed after you pinned ${changed.length===1?'it':'them'}${restored?` (${restored} back to the pinned version)`:''}. Review the change in the investigation; reviewing acknowledges it and does not verify it.`,
     facts:changed.slice(0,3).map(item=>clip(item.text)),...(since?{since}:{}),owner:'You',
     priority:{score:score.filter(([value,text])=>value>0&&text).reduce((sum,[value])=>sum+value,0),because:score.filter(([value,text])=>value>0&&text).map(([,text])=>text)},
     open:{kind:'investigation',conversationId:chat.id,label:'Open the investigation'},
     fingerprint:hash(changed.map(item=>[item.id,item.contextChange?.detectedAt||item.contextCheck?.checkedAt]))});
   }
   for(const watch of sources.watches()){
    const failed=watch.lastRun?.status==='failed',expired=watch.status==='expired'||(watch.status==='active'&&Date.parse(watch.expiresAt)<=now);
    if(!(failed||expired||watch.status==='paused'&&(watch.error||watch.lastRun)))continue;
    const why=watch.error||watch.lastRun?.message||(expired?'Its agreed checking period ended.':'It was paused.');
    items.push({key:`evidence-watch-stopped:${watch.id}`,rule:'evidence-watch-stopped',group:'changed',title:`Evidence watch: ${watch.title||'investigation'}`,typeLabel:'Evidence watch',
     reason:`${expired?'This watch expired':failed?'The last scheduled check failed':'This watch is paused'}: ${why} Pinned sources are not checked until you renew it.`,
     facts:[plural(watch.annotationCount,'pinned source'),`every ${watch.intervalMinutes>=60?plural(watch.intervalMinutes/60,'hour'):plural(watch.intervalMinutes,'minute')}`],
     ...(watch.lastRun?.at?{since:watch.lastRun.at}:{}),owner:'You',
     priority:{score:failed?30:20,because:[failed?'scheduled check failed':expired?'watch expired':'watch paused']},
     open:{kind:'investigation',conversationId:watch.conversationId,label:'Open the investigation'},
     fingerprint:hash([watch.status,watch.lastRun?.id,watch.expiresAt,watch.error])});
   }
   return items;
  }};
}
