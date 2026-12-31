import { retainRecoveredNewsMedia } from './recoveredNewsMedia';
import { useEffect, useState, type RefObject } from 'react';
import { PHOTOS_AHEAD } from '../../../components/media/ViewportImage';
import { isStoryImage } from '../../../shared/newsStoryImage';

type Request={id:string;revision?:string;larger?:boolean};
type Entry=Request & {key:string;listeners:Set<(image:string)=>void>};
const waiting=new Map<string,Entry>(),cache=new Map<string,{image:string;expires:number}>();
/** Three small requests side by side: a card waits for its own three pages, not for the slowest of eight. The server's own
 * queue still opens at most six publisher pages at a time. */
const BATCH=3,SIDE_BY_SIDE=3;
type Batch={entries:Entry[];controller:AbortController;release?:ReturnType<typeof setTimeout>};
const active=new Set<Batch>();
let timer:ReturnType<typeof setTimeout>|undefined;
const resumeListeners=new Set<()=>void>();
let stopResume:(()=>void)|undefined,lastResume=0,resumeRetry:ReturnType<typeof setTimeout>|undefined;
export function retryVisibleNewsMedia(){
  if(document.visibilityState==='hidden'||navigator.onLine===false)return;
  for(const [id,entry] of cache)if(!entry.image)cache.delete(id);
  resumeListeners.forEach(callback=>callback());
}
/** One shared foreground/online subscription; no per-card polling or hidden work. */
export function subscribeNewsMediaResume(listener:()=>void){
  resumeListeners.add(listener);
  if(!stopResume){
    const resume=()=>{
      if(document.visibilityState==='hidden'||navigator.onLine===false||Date.now()-lastResume<1500)return;
      lastResume=Date.now();retryVisibleNewsMedia();
      // A single follow-up outlives the server's transient-error cooldown.
      // Loaded cards unsubscribe, and hidden/closed views never retry.
      clearTimeout(resumeRetry);resumeRetry=setTimeout(retryVisibleNewsMedia,16000);
    };
    window.addEventListener('online',resume);window.addEventListener('focus',resume);document.addEventListener('visibilitychange',resume);
    stopResume=()=>{window.removeEventListener('online',resume);window.removeEventListener('focus',resume);document.removeEventListener('visibilitychange',resume);clearTimeout(resumeRetry);resumeRetry=undefined;stopResume=undefined;lastResume=0;};
  }
  return ()=>{resumeListeners.delete(listener);if(!resumeListeners.size)stopResume?.();};
}
function drain(){
  timer=undefined;
  while(active.size<SIDE_BY_SIDE&&send());
}
function send(){
  const batch:Entry[]=[];
  // A publisher read is pinned to its revision. A different revision or size gets a separate turn.
  for(const item of waiting.values()){
    if(!item.listeners.size||batch.length&&(batch[0].larger!==item.larger||batch.some(other=>other.id===item.id)))continue;
    batch.push(item);if(batch.length>=BATCH)break;
  }
  if(!batch.length)return false;
  batch.forEach(item=>waiting.delete(item.key));
  const controller=new AbortController(),own:Batch={entries:batch,controller};active.add(own);const deadline=setTimeout(()=>controller.abort(),12000);
  const revisions=batch.flatMap(({id,revision})=>revision?[{id,revision}]:[]);
  void fetch('/api/news/feed/articles/media',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:batch.map(item=>item.id),...(revisions.length?{revisions}:{}),...(batch[0].larger?{larger:true}:{})}),signal:controller.signal})
    .then(async response=>{if(!response.ok)throw Error('Media request unavailable');return response.json();})
    .then((body:{images?:Array<{id:string;image:string;revision?:string}>})=>{
      if(controller.signal.aborted)return;
      const keep=[];
      for(const entry of batch){
        if(!entry.listeners.size)continue;
        const row=body.images?.find(one=>one.id===entry.id && one.revision===entry.revision);
        const image=row && isStoryImage(row.image)?row.image:'';
        if(image&&!entry.larger)keep.push({id:entry.id,image,revision:entry.revision});
        cache.set(entry.key,{image,expires:Date.now()+(image?600000:15000)});
        entry.listeners.forEach(listener=>listener(image));
      }
      retainRecoveredNewsMedia(keep);
    }).catch(()=>{if(controller.signal.aborted)return;for(const entry of batch)cache.set(entry.key,{image:'',expires:Date.now()+15000});})
    .finally(()=>{clearTimeout(deadline);clearTimeout(own.release);active.delete(own);while(cache.size>180)cache.delete(cache.keys().next().value!);if(waiting.size&&!timer)timer=setTimeout(drain,20);});
  return true;
}
const keyFor=({id,revision,larger}:Request)=>JSON.stringify([id,revision||'',!!larger]);
function pendingPhoto(key:string) {
  for(const batch of active)if(!batch.controller.signal.aborted){
    const entry=batch.entries.find(row=>row.key===key);
    if(entry)return {batch,entry};
  }
}
function subscribe(request:Request,listener:(image:string)=>void){
  const key=keyFor(request),previous=cache.get(key);
  if(previous&&previous.expires>Date.now()){listener(previous.image);return ()=>{};}
  if(waiting.size>=60&&!waiting.has(key))return ()=>{};
  const pending=pendingPhoto(key),inFlight=pending?.entry;
  if(pending){clearTimeout(pending.batch.release);pending.batch.release=undefined;}
  const entry=inFlight||waiting.get(key)||{...request,key,listeners:new Set<(image:string)=>void>()};
  entry.listeners.add(listener);if(!inFlight)waiting.set(key,entry);
  if(!timer&&active.size<SIDE_BY_SIDE)timer=setTimeout(drain,40);
  return (replacing=false)=>{
    entry.listeners.delete(listener);
    if(entry.listeners.size)return;
    if(waiting.get(key)===entry)waiting.delete(key);
    for(const batch of active){
      if(!batch.entries.includes(entry)||batch.entries.some(item=>item.listeners.size))continue;
      // During a map refresh, the same article can reappear one frame later.
      // Only an exact ID, revision and size may reattach. No listener means no
      // writes, even if the response wins this race.
      if(!replacing)batch.controller.abort();
      else if(batch.release===undefined)batch.release=setTimeout(()=>{
        batch.release=undefined;
        if(batch.entries.every(item=>!item.listeners.size))batch.controller.abort();
      },80);
    }
  };
}
/** A visible article owns its recovery. The locator is the Feed id, never a URL or private document id.
 * When a source changes, even the first render must not carry the previous picture. */
export function useVisibleNewsMedia(ref:RefObject<HTMLElement|null>,id:string,needed:boolean,revision?:string,larger=false,attempt=0,settleMs=0){
  const [found,setFound]=useState<{key:string;image:string}>();
  const key=keyFor({id,revision,larger});
  useEffect(()=>{
    const node=ref.current;
    if(!needed||!node||!id||id.length>256||/^https?:/i.test(id)||revision&&revision.length>256)return;
    let release:((replacing?:boolean)=>void)|undefined,onScreen=false,disposed=false;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const ready = () => !release && !disposed && onScreen &&
      node.ownerDocument.visibilityState !== 'hidden' && navigator.onLine !== false;
    const start = () => {
      pending = undefined;
      if (ready()) release = subscribe({id,revision,larger},image=>{if(!disposed)setFound({key,image});});
    };
    // The map adds stories in several waves. A transient row can disappear before
    // the first request would finish. Only wait for a missing image, never a cache hit.
    const load = () => {
      if (!ready() || pending !== undefined) return;
      const hit = cache.get(key);
      if (!settleMs || (hit && hit.expires > Date.now()) || pendingPhoto(key)) start();
      else pending = setTimeout(start, settleMs);
    };
    if(attempt&&cache.get(key)?.image==='')cache.delete(key);
    const pause = (replacing=false) => {
      clearTimeout(pending);
      pending = undefined;
      release?.(replacing);
      release = undefined;
    };
    const stop=subscribeNewsMediaResume(()=>{if(onScreen){pause();load();}});
    const visibility=()=>{if(node.ownerDocument.visibilityState==='hidden')pause();else load();};
    node.ownerDocument.addEventListener('visibilitychange',visibility);
    const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
      if(disposed)return;
      onScreen=entries.some(entry=>entry.isIntersecting);
      if(onScreen)load();else pause();
    },PHOTOS_AHEAD);
    if(observer)observer.observe(node);else{onScreen=true;load();}
    return ()=>{disposed=true;stop();node.ownerDocument.removeEventListener('visibilitychange',visibility);observer?.disconnect();pause(settleMs>0&&onScreen&&node.ownerDocument.visibilityState==='visible');};
  },[ref,id,needed,revision,larger,attempt,key,settleMs]);
  return found?.key===key?found.image:'';
}
