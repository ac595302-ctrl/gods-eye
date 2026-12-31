import {useEffect,useRef,useState} from 'react';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import {useScreenShown} from '../../../../platform/sessions/screenShown';
import {useNativeWindowVisible} from '../../../../shared/nativeVisibility';
import {onPresenceChange,personIsAway} from '../../../../utils/visibilityScheduler';
import type {SportsCheck} from '../../contracts/sportsObservations';

/** The actual hosting document and route own automatic reads. Native-hidden
 * or kept screens preserve settled display but release pending consumers. */
export function useSportsVisible(){
  const owner=useOwnerWindow(),shown=useScreenShown(),native=useNativeWindowVisible();
  const [page,setPage]=useState(()=>!owner.document?.hidden&&!personIsAway());
  useEffect(()=>{
    const sync=()=>setPage(!owner.document.hidden&&!personIsAway());
    sync();owner.document.addEventListener('visibilitychange',sync);const stop=onPresenceChange(sync);
    return()=>{owner.document.removeEventListener('visibilitychange',sync);stop();};
  },[owner]);
  return shown&&native&&page;
}
export type SportsResourceSnapshot<T>={data:T;checks:SportsCheck[]};
type CacheEntry<T>={snapshot:SportsResourceSnapshot<T>;keptAt:number;bytes:number};
const cache=new Map<string,CacheEntry<unknown>>();
const KEEP_MS=30*60_000,MAX_ITEMS=24,MAX_BYTES=4*1024*1024;
let keptBytes=0;
// Short resource cooldowns survive a view switch. The server also enforces
// upstream backoff across all callers, including separate windows.
const paused=new Map<string,number>();
function rememberPause(key:string,until?:number){
 if(!until||!Number.isSafeInteger(until)||until<=Date.now()){paused.delete(key);return;}
 paused.set(key,until);
 while(paused.size>MAX_ITEMS)paused.delete(paused.keys().next().value!);
}
function peek<T>(key:string):CacheEntry<T>|undefined{
 const value=cache.get(key);return value&&Date.now()-value.keptAt<KEEP_MS?value as CacheEntry<T>:undefined;
}
function keep<T>(key:string,snapshot:SportsResourceSnapshot<T>){
 const bytes=JSON.stringify(snapshot).length*2;if(bytes>MAX_BYTES)return;
 const old=cache.get(key);if(old){keptBytes-=old.bytes;cache.delete(key);}
 cache.set(key,{snapshot,keptAt:Date.now(),bytes});keptBytes+=bytes;
 while(cache.size>MAX_ITEMS||keptBytes>MAX_BYTES){const first=cache.keys().next().value!;keptBytes-=cache.get(first)!.bytes;cache.delete(first);}
}
export function sportsResourceKey(kind:string,endpoint:string,day?:string|null){return JSON.stringify([kind,endpoint,day||'current']);}
export const usableSportsChecks=(checks:SportsCheck[])=>checks.some(check=>check.state!=='unavailable'&&Boolean(check.checkedAt));
export function sportsResourceFresh(checks:SportsCheck[],now=Date.now()){
 return checks.length>0&&checks.every(check=>check.state!=='unavailable'&&!!check.expiresAt&&Date.parse(check.expiresAt)>now);
}
/** Automatic reads require a checked current period. Historical calendars
 * remain on the selected day until the operator requests another read. */
export function sportsNextCheck(checks:SportsCheck[],now=Date.now(),retryAt=0,failures=0){
 if(!checks.length||checks.some(check=>check.scope!=='current'))return;
 const expiries=checks.flatMap(check=>check.expiresAt?[Date.parse(check.expiresAt)]:[]).filter(Number.isFinite);
 const earliest=Math.min(...expiries);
 const pause=Math.max(retryAt,...checks.map(check=>Number.isSafeInteger(check.retryAt)?check.retryAt!:0));
 if(!Number.isFinite(earliest))return;
 const failureDelay=failures?Math.min(15*60_000,60_000*2**Math.min(4,failures-1)):0;
 const limited=checks.some(check=>check.state==='unavailable');
 // The live board may have six feeds. A stale, partial or near-expired
 // response cannot turn into an unbounded retry loop.
 return Math.max(earliest+250,pause,now+Math.max(failureDelay,limited?60_000:30_000));
}
export function sportsSnapshotSummary(checks:SportsCheck[]){
 const times=checks.flatMap(check=>check.checkedAt&&Number.isFinite(Date.parse(check.checkedAt))?[check.checkedAt]:[]).sort();
 const label=(value:string)=>new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
 const limited=checks.some(check=>check.state==='partial'||check.state==='unavailable');
 const stale=checks.some(check=>!!check.expiresAt&&Date.parse(check.expiresAt)<=Date.now());
 const providers=[...new Set(checks.map(check=>check.provider))].slice(0,4).join(', ');
 return [providers||'Sports provider',times.length?`Checked ${label(times[0])}${times.at(-1)!==times[0]?` – ${label(times.at(-1)!)}`:''}`:'Acquisition time unavailable',limited?'Partial source coverage':'',stale?'Previous read':''].filter(Boolean).join(' · ');
}

type ResourceState<T>={key:string;snapshot?:SportsResourceSnapshot<T>;loading?:boolean;error?:string;retryAt?:number};
/** One exact resource and scope per hook. An unavailable read cannot erase
 * previously readable same-scope content; a new scope never borrows it. */
export function useSportsResource<T>(key:string,enabled:boolean,read:(signal:AbortSignal)=>Promise<SportsResourceSnapshot<T>>){
 const owner=useOwnerWindow();
 const [attempt,retry]=useState(0),[state,setState]=useState<ResourceState<T>>({key:''});
 const reader=useRef(read);reader.current=read;
 const last=useRef({key:'',attempt:0});
 const own=state.key===key?state:undefined,previous=own?.snapshot||peek<T>(key)?.snapshot;
 useEffect(()=>{
  if(!enabled)return;
  const explicit=last.current.key===key&&last.current.attempt!==attempt;
  last.current={key,attempt};
  let held=peek<T>(key)?.snapshot;
  let failures=0,timer:number|undefined;
  const controller=new AbortController(),signal=controller.signal;
  const schedule=(retryAt=0)=>{
   if(!held||signal.aborted)return;
   const now=Date.now();
   const at=sportsNextCheck(held.checks,now,retryAt,failures);
   if(at===undefined)return;
   const resume=()=>{
    if(signal.aborted||owner.document.hidden||personIsAway())return;
    const remaining=at-Date.now();
    if(remaining>0){timer=owner.setTimeout(resume,Math.min(remaining,2_147_483_647));return;}
    void load(true);
   };
   timer=owner.setTimeout(resume,Math.min(at-now,2_147_483_647));
  };
  const load=async(quiet=false)=>{
   if(!quiet)setState(old=>({key,snapshot:old.key===key?old.snapshot||held:held,loading:true}));
   try{
    const snapshot=await reader.current(signal);
    if(signal.aborted)return;
    if(snapshot.checks.length&&!usableSportsChecks(snapshot.checks)){
     const at=snapshot.checks.flatMap(check=>check.retryAt?[check.retryAt]:[]).sort((a,b)=>b-a)[0];
     throw Object.assign(Error('The sports source is unavailable.'),{retryAt:at});
    }
    rememberPause(key,Math.max(0,...snapshot.checks.map(check=>check.retryAt||0)));
    keep(key,snapshot);
    held=snapshot;failures=0;
    setState({key,snapshot});
    schedule();
   }catch(error){
    if(signal.aborted)return;
    const pause=(error as {retryAt?:number}|null)?.retryAt;
    const retryAt=typeof pause==='number'&&Number.isSafeInteger(pause)?pause:undefined;
    rememberPause(key,retryAt);
    setState(old=>({key,snapshot:old.key===key?old.snapshot||held:held,error:error instanceof Error?error.message:'The sports source is unavailable.',retryAt}));
    failures++;
    schedule(retryAt);
   }
  };
  const retryAt=paused.get(key);
  if(retryAt&&retryAt>Date.now()){
   setState({key,snapshot:held,error:'The provider paused this view.',retryAt});
   schedule(retryAt);
  }else if(!explicit&&held&&sportsResourceFresh(held.checks)){
   setState({key,snapshot:held});schedule();
  }else void load();
  return()=>{controller.abort();owner.clearTimeout(timer);};
 },[key,enabled,attempt,owner]);
 return {snapshot:previous,loading:enabled&&(!own||!!own.loading),error:own?.error,retryAt:own?.retryAt,refresh:()=>retry(value=>value+1)};
}
