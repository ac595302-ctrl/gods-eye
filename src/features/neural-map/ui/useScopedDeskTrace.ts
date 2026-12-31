import {useCallback,useEffect,useState,useRef} from 'react';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {useNativeWindowVisible} from '../../../shared/nativeVisibility';
import {useAppStore} from '../../../store/useAppStore';
import type {DeskTraceDestination} from '../../../shared/deskTraceLaunch';
import {invalidatedSources,isSeenMedia,listenForMemoryChanges} from '../../unified-memory/runtime/worldMemoryInvalidation';
import {sportsGameTrace} from './sportsGameTrace';
import {scopedTraceResponse,traceInvalidationRelevant,type ScopedTraceGraph} from './scopedDeskTraceProjection';

type Status='checking'|'paused'|'access'|'stale'|'expired'|'unavailable';
export type ScopedDeskState={state:Status}|{state:'ready';graph:ScopedTraceGraph};
type Held={key:string;value:ScopedDeskState};
const pause:ScopedDeskState={state:'paused'};

/** One explicit receiver lifecycle for the existing Neural Map. Clear the
 * graph before any recheck, release requests/listeners on hide or disposal. */
export function useScopedDeskTrace(destination:DeskTraceDestination,windowId:string){
  const owner=useOwnerWindow(),native=useNativeWindowVisible();
  const active=useAppStore(s=>s.activeWindowId===windowId&&s.windows.some(w=>w.id===windowId&&!w.isMinimized));
  const privacy=useAppStore(s=>s.privacyBlur);
  const visible=active&&native&&!privacy;
  const launch=destination.kind==='stock'||destination.kind==='sports'?destination:undefined;
  const base=launch?JSON.stringify(launch):'invalid';
  const [teamSelection,selectTeams]=useState<{base:string}>();
  const teamPin=useRef<{selection:typeof teamSelection;digest:string}|null>(null);
  const expanded=launch?.kind==='sports'&&teamSelection?.base===base;
  const key=expanded?base+'|team-listings':base;
  const toggleTeams=useCallback(()=>selectTeams(previous=>previous?.base===base?undefined:{base}),[base]);
  useEffect(()=>{selectTeams(previous=>previous?.base===base?previous:undefined);},[base]);
  const current=useRef({key,visible});current.current={key,visible};
  const [held,setHeld]=useState<Held>({key:'',value:{state:'checking'}});
  const [attempt,refreshAttempt]=useState(0);
  const refresh=useCallback(()=>refreshAttempt(value=>value+1),[]);

  useEffect(()=>{
    if(!expanded)teamPin.current=null;
    if(!launch){setHeld({key,value:{state:'unavailable'}});return;}
    if(!visible){setHeld({key,value:pause});return;}
    let controller:AbortController|undefined,timer:number|undefined,expiry:number|undefined,retired=false,ownerBlurred=!owner.document.hasFocus();
    let known=new Set<string>(launch.kind==='stock'?[launch.request.workspace.snapshotId,...(launch.request.chart?[launch.request.chart.edition.snapshotId]:[])]:[launch.request.objectId]);
    const publish=(value:ScopedDeskState)=>{if(!retired&&current.current.key===key&&current.current.visible)setHeld({key,value});};
    const clear=(value:ScopedDeskState)=>{controller?.abort();owner.clearTimeout(timer);owner.clearTimeout(expiry);
      publish(value);};
    const read=()=>{
      clear({state:'checking'});
      if(owner.document.hidden||ownerBlurred||!owner.document.hasFocus()||!current.current.visible){publish(pause);return;}
      const expectedDigest=expanded&&teamPin.current?.selection===teamSelection?teamPin.current?.digest:undefined;
      const job=new AbortController();controller=job;
      fetch('/api/world-memory/handoff',{method:'POST',headers:{'Content-Type':'application/json'},
        credentials:'same-origin',cache:'no-store',signal:AbortSignal.any([job.signal,AbortSignal.timeout(15000)]),
        body:JSON.stringify(expanded?{version:2,kind:'sports-game-teams',game:launch.request,
          expectedDigest}:launch.request)}).then(async response=>{
          const raw=await response.json().catch(()=>null);
          if(job.signal.aborted||retired||controller!==job||owner.document.hidden||current.current.key!==key||!current.current.visible)return;
          if(ownerBlurred||!owner.document.hasFocus()){publish(pause);return;}
          if(!response.ok){publish({state:response.status===403?'access':response.status===409?'stale':'unavailable'});return;}
          const result=expanded?sportsGameTrace(launch,raw,expectedDigest):scopedTraceResponse(launch,raw);
          if(result.state!=='ready'){publish(result);return;}
          // Pin the exact checked pair for renewals without scheduling another fetch.
          if(expanded&&!expectedDigest&&result.graph.teamDigest)teamPin.current={selection:teamSelection,digest:result.graph.teamDigest};
          known=new Set([...result.graph.nodes.map(n=>n.id),...result.graph.edges.map(e=>e.id)]);
          publish(result);
          expiry=owner.setTimeout(()=>{if(controller===job)clear({state:'expired'});},Math.max(0,result.graph.expiresAt-Date.now()));
        }).catch(()=>{if(!job.signal.aborted&&!retired)publish({state:'unavailable'});});
    };
    const schedule=()=>{clear({state:'checking'});if(owner.document.hidden||ownerBlurred){publish(pause);return;}
      timer=owner.setTimeout(read,100);};
    const invalidate=(event:Event)=>{
      if(isSeenMedia(event)||!traceInvalidationRelevant(launch,(event as CustomEvent).detail,invalidatedSources(event),known,expanded))return;
      schedule();
    };
    const focus=()=>{ownerBlurred=false;schedule();};
    const blur=()=>{ownerBlurred=true;clear(pause);};
    const release=listenForMemoryChanges();
    const targets=new Set([owner,window]);
    for(const target of targets)target.addEventListener('world-memory:invalidated',invalidate);
    owner.addEventListener('pagehide',blur);owner.addEventListener('pageshow',focus);
    owner.addEventListener('focus',focus);owner.addEventListener('blur',blur);
    owner.document.addEventListener('visibilitychange',schedule);
    schedule();
    return()=>{retired=true;controller?.abort();owner.clearTimeout(timer);owner.clearTimeout(expiry);release();
      for(const target of targets)target.removeEventListener('world-memory:invalidated',invalidate);
      owner.removeEventListener('pagehide',blur);owner.removeEventListener('pageshow',focus);
      owner.removeEventListener('focus',focus);owner.removeEventListener('blur',blur);
      owner.document.removeEventListener('visibilitychange',schedule);known.clear();};
  },[key,visible,owner,attempt]); // key is the complete validated launch
  const value:ScopedDeskState=!visible?pause:!launch?{state:'unavailable'}:
    held.key===key?held.value:{state:'checking'};
  return {key,state:value,refresh,toggleTeams,expanded};
}
