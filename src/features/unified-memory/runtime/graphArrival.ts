import {useNativeWindowVisible} from '../../../shared/nativeVisibility';
import {matchesDisplay,until} from '../../../shared/matchesDisplayGraph';
import {useCallback,useEffect,useLayoutEffect,useState} from 'react';
import {useFeatureHost} from '../../../platform/sessions/runningWork';
import {useScreenShown} from '../../../platform/sessions/screenShown';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {useAppStore} from '../../../store/useAppStore';
import {graphHandoffRequestSchema,graphHandoffVerification,type GraphHandoffRequest,type ResolvedGraphHandoff} from '../../../shared/graphHandoff';
import {listenForMemoryChanges,invalidatedSources,isSeenMedia} from './worldMemoryInvalidation';

type Destination=GraphHandoffRequest['destination'];
export type GraphReturn={windowId?:string;stillCurrent:()=>boolean;restore?:()=>void;onAccepted?:()=>void};
type Temporary={read:(signal:AbortSignal)=>Promise<ResolvedGraphHandoff>;close:()=>void};
type Lease={dispose?:()=>void;timeout?:number;native?:Temporary;request:GraphHandoffRequest;origin:GraphReturn;expires:number;target?:string;policy:string;accepted:boolean};
const held=new Map<string,Lease>();
function retain(ticket:string,lease:Lease){
  held.set(ticket,lease);
  lease.timeout=window.setTimeout(()=>revokeDisplayGraph(ticket),Math.max(0,lease.expires-Date.now()));
}
// The session outlives the active tab's React subtree. End it on loss of
// the original host or receiver, including while another tab is active.
function bind(ticket:string,entry:Lease,target:string){
  if(entry.target||held.get(ticket)!==entry)return;
  const mounted=()=>{
    const {windows}=useAppStore.getState();
    return windows.some(w=>w.id===target&&w.type===entry.request.destination&&
      w.data?.graphTicket===ticket&&w.data?.graphConsumer===entry.request.consumer)&&
      (!entry.origin.windowId||windows.some(w=>w.id===entry.origin.windowId&&w.type===entry.request.origin));
  };
  if(!mounted())return;
  entry.target=target;
  entry.dispose=useAppStore.subscribe((next,previous)=>{
    if(next.windows!==previous.windows&&!mounted())revokeDisplayGraph(ticket);
  });
}
const stale=()=>Object.assign(Error('This selection changed or is unavailable. Check it again in the source map.'),{status:409});
const refusal=(status:number,reason:string)=>Object.assign(Error(reason),{status});
export async function checkDisplayGraph(request:GraphHandoffRequest,signal:AbortSignal):Promise<ResolvedGraphHandoff>{
  const body=JSON.stringify(graphHandoffRequestSchema.parse(request));
  const response=await fetch('/api/world-memory/handoff',{method:'POST',headers:{'Content-Type':'application/json'},
    credentials:'same-origin',redirect:'error',cache:'no-store',body,signal});
  if(!response.ok)throw Object.assign(stale(),{status:response.status});
  const graph=await response.json();
  signal.throwIfAborted();
  if(!matchesDisplay(request,graph))throw stale();
  return graph;
}

// A native approval can never issue a reusable HTTP reference or authorize
// another host. The session UUID stays in this closure, separate from graphTicket.
export async function issueOperatorGraph(request:GraphHandoffRequest,origin:GraphReturn,signal:AbortSignal){
  const bridge=window.desktopGraphExport;
  if(!bridge?.showOnce||!bridge.readView||!bridge.onViewClosed)
    throw refusal(503,'Temporary operator display requires the desktop app.');
  const input=graphHandoffRequestSchema.parse(request);
  signal.throwIfAborted();
  if(!origin.stillCurrent()||!input.consumer||input.stage!=='prepare')throw stale();
  if(input.records.length>12||input.relations.length>20)
    throw refusal(422,'Choose up to 12 manual records and 20 operator links for one display.');
  for(const [key,entry] of held)if(entry.expires<=Date.now())revokeDisplayGraph(key);
  if(held.size>=8)throw stale();
  const id=crypto.randomUUID(),ticket=crypto.randomUUID(),view=bridge.readView;
  let ended=false,drained=Promise.resolve();
  const stop=bridge.onViewClosed(id,()=>{ended=true;revokeDisplayGraph(ticket);});
  const close=()=>{ended=true;stop();bridge.cancel(id);};
  signal.addEventListener('abort',close,{once:true});
  try{
    const session=await bridge.showOnce(id,input,input.consumer);
    signal.throwIfAborted();
    if(session.state==='cancelled')throw new DOMException('Display cancelled.','AbortError');
    if(session.state==='blocked'){
      const status={limit:422,integrity:400,policy:403,stale:409,failed:500,unavailable:503}[session.reason];
      throw refusal(status,'The desktop could not approve this selection.');
    }
    const {expires,policy}=session,verifier=graphHandoffRequestSchema.parse(session.verifier);
    if(ended||!origin.stillCurrent()||held.size>=8||verifier.stage!=='verify'||!policy||
      verifier.consumer!==input.consumer||verifier.destination!==input.destination||verifier.scope!==input.scope||
      !(expires>Date.now()&&expires<=Date.now()+60_000))throw stale();
    const check=async()=>{
      const reply=await view(id);
      if(ended||expires<=Date.now()||reply.state!=='view'||!matchesDisplay(verifier,reply.graph)||
        !matchesDisplay(input,{...reply.graph,stage:'prepare'})||
        reply.graph.items.some(r=>r.location!==null||r.sourceIds.length||r.originals.length)||
        reply.graph.relations.some(e=>e.basis!=='operator'||e.sourceIds.length||e.originals.length))throw stale();
      return reply.graph;
    };
    // The main process allows one read at a time. A visibility or authority
    // change must discard any old result before issuing a fresh read.
    const read=(signal:AbortSignal)=>{
      const task=drained.then(()=>{
        signal.throwIfAborted();
        if(ended||expires<=Date.now()||!origin.stillCurrent())throw stale();
        return check();
      });
      drained=task.then(()=>{},()=>{});
      return task;
    };
    retain(ticket,{native:{read,close},request:verifier,origin,expires,policy,accepted:false});
    return ticket;
  }catch(error){close();throw error;}
  finally{signal.removeEventListener('abort',close);}
}

// Opaque launch handles only. No saved workspace, camera, record cache or window data contains the payload.
export function issueDisplayGraph(preview:ResolvedGraphHandoff,origin:GraphReturn){
  if(!origin.stillCurrent()||preview.stage!=='prepare'||!(until(preview)>Date.now())||
    preview.origin===preview.destination||!preview.policyFingerprint)throw stale();
  const request=graphHandoffVerification(preview);
  for(const [key,entry] of held)if(entry.expires<=Date.now())revokeDisplayGraph(key);
  if(held.size>=8)throw stale();
  const id=crypto.randomUUID(),expires=Math.min(until(preview),Date.now()+5*60_000);
  retain(id,{request,origin,expires,policy:preview.policyFingerprint,accepted:false});
  return id;
}
export function revokeDisplayGraph(ticket:unknown){
  if(typeof ticket!=='string')return;
  const entry=held.get(ticket);
  if(entry&&held.delete(ticket)){
    entry.dispose?.();
    window.clearTimeout(entry.timeout);
    try{entry.native?.close();}finally{window.dispatchEvent(new CustomEvent('map-selection:expired',{detail:ticket}));}
  }
}
export function readDisplayGraph(ticket:unknown,destination:Destination){
  const entry=typeof ticket==='string'?held.get(ticket):undefined;
  return entry&&entry.request.destination===destination&&entry.expires>Date.now()?entry:undefined;
}
// Discard only this exact delivery. A newer singleton launch may already
// own the same window. Keep the sentinel suppressing legacy draft handling.
export function dismissDisplayGraph(ticket:unknown){
  if(typeof ticket!=='string')return;
  revokeDisplayGraph(ticket);
  const store=useAppStore.getState(),w=store.windows.find(w=>w.data?.graphTicket===ticket);
  if(w?.data){const {graphTicket:_,...data}=w.data;store.updateWindow(w.id,{data});}
}
type State={ticket:unknown;graph?:ResolvedGraphHandoff;failed?:boolean;until:number};
export function useDisplayGraph(ticket:unknown,destination:Destination,consumer?:GraphHandoffRequest['consumer']){
  const host=useOwnerWindow(),feature=useFeatureHost(),shown=useScreenShown();
  const target=feature.kind==='window'?feature.windowId:undefined;
  const nativeVisible=useNativeWindowVisible();
  const visible=useAppStore(s=>!s.privacyBlur&&!!target&&s.windows.some(w=>w.id===target&&w.type===destination&&
    !w.isMinimized&&w.data?.graphTicket===ticket&&w.data?.graphConsumer===consumer));
  const [state,set]=useState<State>(),[removed,removeTicket]=useState<unknown>();
  const heldEntry=readDisplayGraph(ticket,destination);
  const entry=heldEntry?.request.consumer===consumer?heldEntry:undefined;
  useLayoutEffect(()=>{
    if(entry&&target&&typeof ticket==='string'&&ticket!==removed)bind(ticket,entry,target);
  },[ticket,entry,target,removed,destination,consumer]);
  useEffect(()=>{
    if(!entry||entry.target!==target||!target||removed===ticket||!shown||!visible||!nativeVisible){set(undefined);return;}
    const stop=listenForMemoryChanges();
    const sources=new Set([...entry.request.records,...entry.request.relations].flatMap(r=>r.expectedSources!.map(s=>s.sourceId)));
    let owner:AbortController|undefined,timer=0,expiry=0;
    const stopReading=()=>{owner?.abort();host.clearTimeout(timer);};
    const reset=()=>{stopReading();host.clearTimeout(expiry);set(undefined);};
    const ready=()=>!useAppStore.getState().privacyBlur&&entry.origin.stillCurrent()&&host.document.hasFocus()&&host.document.visibilityState!=='hidden'&&readDisplayGraph(ticket,destination)===entry;
    // Revalidate before the current lease ends. Ordinary renewal never remounts
    // the canvas or resets its camera. Invalidation and expiry still hide it immediately.
    const check=(renew=false)=>{
      if(renew)stopReading();else reset();
      if(!ready()){if(!entry.origin.stillCurrent()||!readDisplayGraph(ticket,destination))revokeDisplayGraph(ticket);return;}
      const read=new AbortController();owner=read;
      const pending=entry.native?entry.native.read(read.signal):checkDisplayGraph(entry.request,AbortSignal.any([read.signal,AbortSignal.timeout(12_000)]));
      void pending.then(graph=>{
        if(read.signal.aborted)return;
        if(!ready()||graph.policyFingerprint!==entry.policy)throw stale();
        const until=Math.min(entry.expires,Date.now()+(entry.native?18_000:30_000));
        host.clearTimeout(expiry);
        set(previous=>({ticket,graph:previous?.ticket===ticket&&previous?.graph?.proofDigest===graph.proofDigest?previous.graph:graph,until}));
        expiry=host.setTimeout(()=>set(undefined),Math.max(0,until-Date.now()));
        if(until<entry.expires)timer=host.setTimeout(()=>check(true),Math.max(0,until-Date.now()-6_000));
      }).catch(()=>{if(!read.signal.aborted){set({ticket,failed:true,until:0});revokeDisplayGraph(ticket);}});
    };
    const foreground=()=>check(false);
    const invalidate=(e:Event)=>{
      if(isSeenMedia(e))return;
      const ids=invalidatedSources(e);
      if(!entry.native&&ids&&!ids.some(id=>sources.has(id)||id.startsWith('wm_news_'))&&(e as CustomEvent).detail?.kind!=='policy')return;
      reset();timer=host.setTimeout(check,120);
    };
    const expired=(e:Event)=>{if((e as CustomEvent).detail===ticket){reset();set({ticket,failed:true,until:0});}};
    window.addEventListener('map-selection:expired',expired);
    for(const w of new Set([host,window]))w.addEventListener('world-memory:invalidated',invalidate);
    host.document.addEventListener('visibilitychange',foreground);host.addEventListener('pagehide',reset);
    host.addEventListener('focus',foreground);host.addEventListener('blur',reset);
    host.addEventListener('pageshow',foreground);check();
    return ()=>{
      stopReading();host.clearTimeout(expiry);stop();
      window.removeEventListener('map-selection:expired',expired);
      for(const w of new Set([host,window]))w.removeEventListener('world-memory:invalidated',invalidate);
      host.document.removeEventListener('visibilitychange',foreground);host.removeEventListener('pagehide',reset);
      host.removeEventListener('focus',foreground);host.removeEventListener('blur',reset);
      host.removeEventListener('pageshow',foreground);
    };
  },[host,ticket,target,entry,visible,nativeVisible,shown,removed,destination]);
  const live=entry?.origin.stillCurrent();
  const canReturn=!!entry&&!!live&&(entry.origin.windowId?useAppStore.getState().windows.some(w=>w.id===entry.origin.windowId&&w.type===entry.request.origin):!!entry.origin.restore);
  const graph=shown&&visible&&nativeVisible&&host.document.hasFocus()&&live&&target&&entry?.target===target&&state?.ticket===ticket&&
    state&&state.until>Date.now()&&host.document.visibilityState!=='hidden'?state.graph:undefined;
  const acknowledge=useCallback(()=>{
    if(!graph||!entry||entry.accepted||!entry.origin.stillCurrent()||readDisplayGraph(ticket,destination)!==entry)return;
    entry.accepted=true;
    const done=entry.origin.onAccepted;
    entry.origin={...entry.origin,onAccepted:undefined};
    done?.();
  },[entry,graph,ticket,destination]);
  const remove=useCallback(()=>{
    removeTicket(ticket);dismissDisplayGraph(ticket);
  },[ticket]);
  const returnToOrigin=useCallback(()=>{
    const s=useAppStore.getState(),origin=entry?.origin;
    if(!canReturn||!origin?.stillCurrent())return;
    if(origin.windowId&&s.windows.some(w=>w.id===origin.windowId&&w.type===entry?.request.origin)){
      if(target)s.minimizeWindow(target);
      s.restoreWindow(origin.windowId);s.focusWindow(origin.windowId);
    }else if(!origin.windowId)origin.restore?.();
  },[entry,target,canReturn]);
  if(ticket===undefined||ticket===removed)return null;
  const status:'loading'|'unavailable'|'ready'=graph?'ready':!entry||!target||!live||
    (!!entry.target&&entry.target!==target)||(state?.ticket===ticket&&state?.failed)?'unavailable':'loading';
  return {status,graph,remove,returnToOrigin,acknowledge,canReturn,ephemeral:!!entry?.native};
}
