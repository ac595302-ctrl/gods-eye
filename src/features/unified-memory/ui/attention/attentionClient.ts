import {noJson} from '../../../../shared/noJson';
import {useCallback} from 'react';
import {requestError} from '../../../../platform/keptState';
import {useAppStore} from '../../../../store/useAppStore';
import {reviewFocusOf} from '../../../../shared/reviewDecisions';
import type {AttentionActionKind,AttentionItem,AttentionList,RecordDossier,TimePrecision} from '../../../../shared/recordTypeContract';

/** Client calls for the attention list and record dossiers. Every write announces itself, so each open view of the
 * same records refreshes (the record inspector, the library, the list). */
const json=async<T>(response:Response):Promise<T>=>{const value=await response.json().catch(noJson);if(!response.ok)throw requestError((value as {error?:string}).error||'Unified Memory could not be read.',response.status);return value as T;};
const request=(url:string,init:RequestInit={})=>fetch(url,{credentials:'same-origin',cache:'no-store',redirect:'error',...init});
const announce=()=>window.dispatchEvent(new Event('world-memory:invalidated'));

export const readAttention=(signal:AbortSignal,group?:AttentionItem['group'],limit=50)=>request('/api/world-memory/attention?'+new URLSearchParams({limit:String(limit),...(group?{group}:{})}),{signal}).then(json<AttentionList>);
export const readDossier=(id:string,signal:AbortSignal)=>request('/api/world-memory/records/'+encodeURIComponent(id)+'/dossier',{signal}).then(json<RecordDossier>);
const post=(url:string,body:unknown)=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(json<unknown>);
export async function actOnItem(key:string,action:AttentionActionKind,extra:{comment?:string;until?:string}={}){
 const result=await post('/api/world-memory/attention/actions',{key,action,...extra});announce();return result;
}
export async function actOnRecord(id:string,action:'confirmed'|'rejected'|'milestone'|'unmilestone'|'comment',extra:{relatedId?:string;comment?:string}={}){
 const result=await post('/api/world-memory/records/'+encodeURIComponent(id)+'/actions',{action,...extra});announce();return result;
}
/** Accept writes the suggested link to the graph as reviewed by you; reject closes it. Both show in the record's history. */
export async function decideSuggestedLink(id:string,decision:'accept'|'reject',comment?:string){
 const result=await post('/api/world-memory/suggested-links/'+encodeURIComponent(id)+'/decision',{decision,...(comment?{comment}:{})});announce();return result;
}
/** Defer choices: the next morning, or a week from now, at 9:00 local time. */
export function deferDate(choice:'tomorrow'|'week',from=new Date()){
 const date=new Date(from);date.setDate(date.getDate()+(choice==='tomorrow'?1:7));date.setHours(9,0,0,0);return date.toISOString();
}

const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
/** A date at the precision it was written: 2025, Jan 2026, 7 Mar 2026. Never finer. A clock time, when written, is
 * shown separately (clockTime). */
export function formatAtPrecision(iso:string,precision:TimePrecision){
 const [year,month,day]=iso.slice(0,10).split('-').map(Number);
 if(precision==='year'||!month)return String(year);
 if(precision==='month'||!day)return `${MONTHS[month-1]} ${year}`;
 if(precision==='time'){const date=new Date(iso);return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;}
 return `${day} ${MONTHS[month-1]} ${year}`;
}
export function age(since?:string,now=Date.now()){
 if(!since||!Number.isFinite(Date.parse(since)))return '';
 const days=Math.floor((now-Date.parse(since))/86_400_000);
 return days<=0?'today':days===1?'1 day':`${days} days`;
}

/** Review, with the decision that holds this item on screen. A new press asks again, also for the same item. */
export const openReview=(key?:string)=>useAppStore.getState().openWindow('global-feed','Global Feed',{initialView:'memory-review',initialReviewStatus:'pending',initialReviewFocus:{focus:key?reviewFocusOf(key):null,at:Date.now()}});

/** Opens the editor that resolves an item, in the feature that owns it. What waits for a yes or no opens in Review; a host may handle records and its own panels
 * in place (Unified Files selects the record instead of opening another window). */
export interface AttentionHost{openRecord?(id:string,focus?:string):void;openPanel?(panel:'health'|'removed'|'attention',detail?:{type?:string;key?:string;check?:string}):void}
export function useAttentionOpener(host:AttentionHost={}){
 const openWindow=useAppStore(state=>state.openWindow);
 return useCallback((open:AttentionItem['open'],item?:AttentionItem)=>{
  if(item?.group==='review'&&reviewFocusOf(item.key)&&!(open.kind==='record'&&host.openRecord)){openReview(item.key);return;}
  switch(open.kind){
   case 'record':if(host.openRecord)host.openRecord(open.objectId,open.focus);else openWindow('files','Unified Files',{objectId:open.objectId,focus:open.focus});return;
   case 'identity-review':openWindow('files','Unified Files',{identityReview:true});return;
   // Review opens on the attention item's own decision: 'See the error' shows the failed articles, not the queue.
   case 'news-review':openReview('news-review:'+open.status);return;
   case 'coverage':if(host.openPanel)host.openPanel('health',{type:open.type,key:open.key});else openWindow('files','Unified Files',{panel:'health',coverage:{type:open.type,key:open.key}});return;
   case 'health':if(host.openPanel)host.openPanel('health',{check:open.check});else openWindow('files','Unified Files',{panel:'health'});return;
   case 'removed':if(host.openPanel)host.openPanel('removed');else openWindow('files','Unified Files',{panel:'removed'});return;
   case 'task':return;
   // The investigation owns its review queue and watches: open it there (the sidebar selects it and opens the panel).
   case 'investigation':window.dispatchEvent(new CustomEvent('gods-eye:open-investigation',{detail:{conversationId:open.conversationId}}));return;
   // A fired market rule opens Stock Desk on its instrument (the alco window takes a market context).
   case 'market':openWindow('alco','Stock Desk',{investigationContext:{kind:'market',title:open.symbol,symbol:open.symbol}});return;
  }
 },[host.openPanel,host.openRecord,openWindow]);
}
export const clockTime=(iso:string,precision:TimePrecision)=>precision==='time'?new Date(iso).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):'';
