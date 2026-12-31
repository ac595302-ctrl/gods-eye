import {useEffect,useMemo,useRef,useState} from 'react';
import {Database,ShieldCheck} from 'lucide-react';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {useNativeWindowVisible} from '../../../shared/nativeVisibility';
import {useAppStore} from '../../../store/useAppStore';
import {invalidatedSources,isSeenMedia,listenForMemoryChanges} from '../runtime/worldMemoryInvalidation';
import {sportsReceiptRequestSchema,checkReceiptView,type SportsReceiptDisplay} from '../../../shared/sportsReview';
import SportsReviewSection from '../../global-feed/ui/sports/SportsReviewSection';

type Status='checking'|'paused'|'unavailable'|'expired';
type Held={key:string;status:Status}|{key:string;status:'ready';value:SportsReceiptDisplay};

export function sportsReceiptInvalidationRelevant(event:Event,objectId:string|undefined,sources:ReadonlySet<string>){
  if(isSeenMedia(event))return false;
  const detail=(event as CustomEvent).detail,ids=invalidatedSources(event);
  if(detail?.kind==='policy')return true;
  if(objectId&&Array.isArray(detail?.recordIds)&&detail.recordIds.includes(objectId))return true;
  if(!ids)return true;
  return ids.some(id=>sources.has(id)||(objectId&&id.startsWith('sports-desk:v2:'+objectId+':')));
}

/** This viewer owns the local read for the exact receipt. Ordinary Memory
 * browsing is an explicit new navigation. No raw facts or grant packet appears. */
export function SportsReceiptView({request,expectedId,windowId}:{request:unknown;expectedId?:string;windowId?:string}){
  const owner=useOwnerWindow(),native=useNativeWindowVisible();
  const privacy=useAppStore(state=>state.privacyBlur);
  const focused=useAppStore(state=>windowId?state.activeWindowId===windowId&&state.windows.some(item=>item.id===windowId&&!item.isMinimized):!state.activeWindowId);
  const visible=focused&&native&&!privacy;
  const parsed=useMemo(()=>sportsReceiptRequestSchema.safeParse(request),[request]);
  const key=parsed.success?JSON.stringify([parsed.data,expectedId]):'invalid';
  const current=useRef({key,visible});current.current={key,visible};
  const [held,setHeld]=useState<Held>({key:'',status:'checking'}),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!parsed.success){setHeld({key,status:'unavailable'});return;}
    if(!visible){setHeld({key,status:'paused'});return;}
    const wanted=parsed.data;
    let controller:AbortController|undefined,timer=0,lease=0,retired=false,blurred=!owner.document.hasFocus();
    let objectId='state' in wanted?wanted.objectId:undefined;
    const sources=new Set<string>('state' in wanted?wanted.sections.map(item=>item.sourceId):[]);
    const publish=(status:Status)=>{if(!retired&&current.current.key===key&&current.current.visible)setHeld({key,status});};
    const clear=(status:Status)=>{controller?.abort();owner.clearTimeout(timer);owner.clearTimeout(lease);publish(status);};
    const read=()=>{
      clear('checking');
      if(blurred||owner.document.hidden||!owner.document.hasFocus()||!current.current.visible){publish('paused');return;}
      const job=new AbortController();controller=job;
      fetch('/api/sports/receipt',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',
        cache:'no-store',signal:AbortSignal.any([job.signal,AbortSignal.timeout(12_000)]),body:JSON.stringify(wanted)})
        .then(async response=>{
          const raw=await response.json().catch(()=>null);
          const value=response.ok?await checkReceiptView(wanted,raw,expectedId):null;
          if(controller!==job||job.signal.aborted||retired||blurred||owner.document.hidden||!owner.document.hasFocus()||current.current.key!==key||!current.current.visible)return;
          if(!value){publish('unavailable');return;}
          objectId=value.objectId;value.observations.forEach(item=>sources.add(item.sourceId));
          setHeld({key,status:'ready',value});
          lease=owner.setTimeout(()=>clear('expired'),60_000);
        }).catch(()=>{if(!job.signal.aborted&&!retired)publish('unavailable');});
    };
    const schedule=()=>{clear('checking');if(blurred||owner.document.hidden){publish('paused');return;}timer=owner.setTimeout(read,80);};
    const invalidate=(event:Event)=>{if(sportsReceiptInvalidationRelevant(event,objectId,sources))schedule();};
    const focus=()=>{blurred=!owner.document.hasFocus();schedule();},blur=()=>{blurred=true;clear('paused');};
    const release=listenForMemoryChanges();
    for(const win of new Set([window,owner]))win.addEventListener('world-memory:invalidated',invalidate);
    owner.addEventListener('focus',focus);owner.addEventListener('blur',blur);owner.addEventListener('pagehide',blur);
    owner.addEventListener('pageshow',focus);owner.document.addEventListener('visibilitychange',schedule);
    schedule();
    return()=>{retired=true;controller?.abort();owner.clearTimeout(timer);owner.clearTimeout(lease);release();sources.clear();
      for(const win of new Set([window,owner]))win.removeEventListener('world-memory:invalidated',invalidate);
      owner.removeEventListener('focus',focus);owner.removeEventListener('blur',blur);owner.removeEventListener('pagehide',blur);
      owner.removeEventListener('pageshow',focus);owner.document.removeEventListener('visibilitychange',schedule);};
  },[key,owner,visible,attempt]); // key is the exact parsed request, including its expected record
  const state:Held=!visible?{key,status:'paused'}:held.key===key?held:{key,status:'checking'};
  const value=state.status==='ready'?state.value:undefined;
  const panels=value?.observations.flatMap(item=>item.panels)||[];
  return <section className="sports-review-shell" aria-label="Saved sports source review">
    <header className="sports-review-shell-header">
      <div><h2>{value?.observations[0].name||'Sports evidence'}</h2>
        <p>Saved sports data{value&&<span className="sports-review-verified"><ShieldCheck size={14} aria-hidden="true"/>Source access verified</span>}</p></div>
      {value&&<div className="sports-review-actions">
        <button type="button" className="ge-btn ge-btn-small" onClick={()=>{
          if(current.current.key!==key||!current.current.visible)return;
          useAppStore.getState().openWindow('database','Unified Memory',{objectId:value.objectId,query:value.observations[0].name});
        }}><Database size={14} aria-hidden="true"/> Browse current record</button>
      </div>}
    </header>
    <div className="sports-review-shell-body">
       {value?<>{panels.length>1&&<div className="sports-review-receipt-summary">
        <strong>{panels.length} sections</strong>
        <span>{panels.reduce((sum,panel)=>sum+panel.rows.length,0).toLocaleString()} displayed rows</span></div>}
        {value.observations.filter(item=>item.description&&(item.section==='listing'||item.section==='Provider snapshot'||item.section==='Team identity')).map(item=><p key={item.sourceId} className="sports-review-note">{item.description}</p>)}
        <div className="sports-review-receipt-grid">{panels.map(panel=><SportsReviewSection key={panel.sourceId+'|'+panel.slot} panel={panel}/>)}</div>
        <p className="sports-review-note">This is a saved snapshot. Browse the current record for later updates.</p>
      </>:<div role={state.status==='unavailable'?'alert':'status'} className="sports-review-section">
        <p className="sports-review-note">{state.status==='checking'?'Checking the exact saved observations…':state.status==='paused'?'Source review paused.':
          state.status==='expired'?'The display check expired. Check the same receipt again.':'This observation changed or cannot be verified. Return to the original selection.'}</p>
        {(state.status==='expired'||state.status==='unavailable')&&parsed.success&&<button type="button" className="ge-btn ge-btn-small" onClick={()=>setAttempt(value=>value+1)}>Check again</button>}
      </div>}
    </div>
  </section>;
}
