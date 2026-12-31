import {useLayoutEffect,useState} from 'react';
import {MEMORY_ADAPTER_CHANGED} from '../../../platform/memory/adapter/memoryAdapterClient';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {useNativeWindowVisible} from '../../../shared/nativeVisibility';
import {useScreenShown} from '../../../platform/sessions/screenShown';
import {useFeatureHost} from '../../../platform/sessions/runningWork';
import {useAppStore} from '../../../store/useAppStore';
import {listenForMemoryChanges,isSeenMedia,invalidatedSources} from '../../unified-memory/runtime/worldMemoryInvalidation';
import type {BuildingPin,BuildingHost} from '../../../shared/buildingView';
import type {BuildingPlan} from '../../../shared/buildingFootprints';
import {currentBuildingFile,unavailable} from './buildingRead';

// Both the Files launch check and the plan must retire on a change.
// The map independently authorizes the original again before displaying it.
export function watchBuildingAccess(host:Window,sourceId:string,refuse:()=>void){
  const stop=listenForMemoryChanges();
  const invalidate=(event:Event)=>{
    if(isSeenMedia(event))return;
    const sources=invalidatedSources(event);
    if(sources&&!sources.includes(sourceId)&&(event as CustomEvent).detail?.kind!=='policy')return;
    refuse();
  };
  const windows=new Set([host,window]);
  for(const w of windows){
    w.addEventListener('world-memory:invalidated',invalidate);
    w.addEventListener(MEMORY_ADAPTER_CHANGED,invalidate);
  }
  return ()=>{
    stop();
    for(const w of windows){
      w.removeEventListener('world-memory:invalidated',invalidate);
      w.removeEventListener(MEMORY_ADAPTER_CHANGED,invalidate);
    }
  };
}

export type ReadSession={pin:BuildingPin;until:number};
type Reading={plan?:BuildingPlan;error?:string;session:ReadSession;until:number};
export function useBuildingRead(session:ReadSession,destination:BuildingHost,ticket?:string){
  const host=useOwnerWindow(), feature=useFeatureHost(), shown=useScreenShown(), native=useNativeWindowVisible();
  const visible=useAppStore(s=>!s.privacyBlur && (feature.kind==='window'?
    s.windows.some(w=>w.id===feature.windowId&&!w.isMinimized&&(!ticket || w.data?.buildingTicket===ticket)):
    !ticket));
  const [reading,set]=useState<Reading>();
  const active=visible && shown && native;
  useLayoutEffect(()=>{
    if(!active){set(undefined);return;}
    const {pin}=session;
    let controller:AbortController|undefined,timer:number|undefined,expiry:number|undefined,timeout:number|undefined;
    const clear=()=>{
      controller?.abort();
      host.clearTimeout(timer);host.clearTimeout(expiry);host.clearTimeout(timeout);
    };
    const reset=()=>{clear();set(undefined);};
    const refuse=(message=unavailable)=>{clear();set({session,error:message,until:0});};
    const read=async()=>{
      // A window can receive both focus and visibilitychange on resume.
      // A second in-flight read would allocate another original worker.
      if(!host.document.hidden && controller && !controller.signal.aborted)return;
      reset();
      if(host.document.hidden)return;
      if(Date.now()>=session.until){refuse();return;}
      controller=new AbortController();
      const signal=controller.signal;
      timeout=host.setTimeout(()=>refuse(),14000);
      expiry=host.setTimeout(()=>refuse(),session.until-Date.now());
      try{
        const initial=await currentBuildingFile(pin,destination,signal,'content');
        const {plan}=initial;
        if(!plan)throw Error(unavailable);
        const verify=async()=>{
          if(signal.aborted)return;
          host.clearTimeout(timeout);
          timeout=host.setTimeout(()=>refuse(),5000);
          const checked=await currentBuildingFile(pin,destination,signal,'check');
          if(signal.aborted)return;
          const until=Math.min(session.until,initial.until,checked.until);
          if(until<=Date.now())throw Error(unavailable);
          host.clearTimeout(timeout);host.clearTimeout(expiry);
          set(old=>old?.plan===plan&&old.until===until?old:{session,plan,until});
          expiry=host.setTimeout(()=>refuse(),until-Date.now());
          if(until-Date.now()>20_000)timer=host.setTimeout(()=>void verify().catch(()=>{if(!signal.aborted)refuse();}),20_000);
        };
        await verify();
      }catch(e){if(!signal.aborted)refuse(e instanceof Error?e.message:unavailable);}
    };
    const stop=watchBuildingAccess(host,pin.sourceId,refuse);
    host.addEventListener('pagehide',reset);host.addEventListener('blur',reset);
    host.addEventListener('focus',read);host.document.addEventListener('visibilitychange',read);
    void read();
    return ()=>{
      stop();clear();
      host.removeEventListener('pagehide',reset);host.removeEventListener('blur',reset);
      host.removeEventListener('focus',read);host.document.removeEventListener('visibilitychange',read);
    };
  },[session,host,destination,active]);
  return !active||reading?.session!==session?undefined:
    !reading.error&&reading.until<=Date.now()?{session,error:unavailable,until:0}:reading;
}
