import {useEffect,useRef,useState,type ReactNode} from 'react';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import {useNativeWindowVisible} from '../../../../shared/nativeVisibility';
import {useAppStore} from '../../../../store/useAppStore';
import {sameGraphBinding,type GraphBinding,type GraphReference} from '../../../../shared/graphReference';
import type {ResolvedGraphHandoff} from '../../../../shared/graphHandoff';
import {reopenGraphReference} from '../../runtime/graphReference';
import {isSeenMedia,invalidatedSources,listenForMemoryChanges} from '../../runtime/worldMemoryInvalidation';
import GraphEvidence from './GraphEvidence';
import DeskDocumentBlock from './DeskDocumentBlock';

type Props={reference:GraphReference;binding:GraphBinding;active:boolean;onRemove?():void;children?:ReactNode};
export default function GraphReferenceBlock(props:Props){
  if(props.reference.version===2)return <DeskDocumentBlock key={props.reference.permit} {...props} reference={props.reference}/>;
  return <OrdinaryGraphReference {...props}/>;
}
function OrdinaryGraphReference({reference,binding,active,onRemove,children}:Props) {
  const owner=useOwnerWindow(),native=useNativeWindowVisible(),privacy=useAppStore(s=>s.privacyBlur);
  const [visible,setVisible]=useState(false),root=useRef<HTMLElement|null>(null),[attempt,retry]=useState(0);
  useEffect(()=>{
    const element=root.current;
    if(!element||!active)return;
    const observer=new IntersectionObserver(entries=>setVisible(entries.some(entry=>entry.isIntersecting)),{rootMargin:'0px'});
    observer.observe(element);return()=>{observer.disconnect();};
  },[active,owner]);
  const allowed=active&&native&&!privacy&&visible&&sameGraphBinding(reference,binding);
  const current=useRef({reference,allowed});current.current={reference,allowed};
  const [held,setHeld]=useState<{reference:GraphReference;graph?:ResolvedGraphHandoff;status:string}|undefined>(undefined);
  useEffect(()=>{
    if(!allowed){setHeld(undefined);return;}
    let controller:AbortController|undefined,timer:number|undefined,expiry:number|undefined,retired=false;
    let sources=new Set<string>(),records=new Set<string>();
    const publish=(status:string,graph?:ResolvedGraphHandoff)=>{
      if(!retired&&current.current.reference===reference&&current.current.allowed)setHeld({reference,status,graph});
    };
    const clear=(status:string)=>{controller?.abort();owner.clearTimeout(timer??0);owner.clearTimeout(expiry??0);publish(status);};
    const read=(renew=false)=>{
      if(!renew)clear('Checking exact sources…');
      else {controller?.abort();owner.clearTimeout(timer??0);}
      if(owner.document.hidden||!owner.document.hasFocus()){publish('Source display paused.');return;}
      const job=new AbortController();controller=job;
      void reopenGraphReference(reference,binding,job.signal).then(graph=>{
        if(job.signal.aborted||retired||controller!==job||owner.document.hidden||!owner.document.hasFocus())return;
        const deadline=Math.min(Date.now()+60000,graph.expiresAt?Date.parse(graph.expiresAt):Infinity);
        if(!Number.isFinite(deadline)||deadline<=Date.now()){publish('Source display unavailable.');return;}
        sources=new Set([...graph.items,...graph.relations].flatMap(item=>item.sourceIds.map(source=>source.sourceId)));
        records=new Set([...graph.items.map(item=>item.objectId),...graph.relations.map(edge=>edge.relationId)]);
        owner.clearTimeout(expiry??0);
        publish('',graph);
        expiry=owner.setTimeout(()=>clear('Source check expired. Check again.'),deadline-Date.now());
        if(!graph.expiresAt||deadline<Date.parse(graph.expiresAt)){
          timer=owner.setTimeout(()=>read(true),Math.max(0,deadline-Date.now()-16_000));
        }
      }).catch(()=>{if(!job.signal.aborted&&!retired)publish('The exact selection is unavailable or permission changed.');});
    };
    const schedule=()=>{clear('Checking exact sources…');if(!owner.document.hidden&&owner.document.hasFocus())timer=owner.setTimeout(read,100);};
    const invalidate=(event:Event)=>{
      if(isSeenMedia(event))return;
      const ids=invalidatedSources(event),detail=(event as CustomEvent).detail;
      // Without a confirmed current graph, or for a new source membership, rely
      // on the owning generic invalidation (never claim an unverified scope).
      if(ids&&detail?.kind!=='policy'&&sources.size&&!ids.some(id=>sources.has(id)||id.startsWith('wm_news_'))
        && (!detail.recordIds||Array.isArray(detail.recordIds)&&!detail.recordIds.some((id:string)=>records.has(id))))return;
      schedule();
    };
    const blur=()=>clear('Source display paused.');
    const release=listenForMemoryChanges();
    for(const w of new Set([window,owner]))w.addEventListener('world-memory:invalidated',invalidate);
    owner.addEventListener('focus',schedule);owner.addEventListener('blur',blur);owner.document.addEventListener('visibilitychange',schedule);
    schedule();
    return()=>{retired=true;controller?.abort();owner.clearTimeout(timer??0);owner.clearTimeout(expiry??0);release();sources.clear();records.clear();
      for(const w of new Set([window,owner]))w.removeEventListener('world-memory:invalidated',invalidate);owner.removeEventListener('focus',schedule);
      owner.removeEventListener('blur',blur);owner.document.removeEventListener('visibilitychange',schedule);};
  },[reference,binding.kind,binding.documentId,binding.elementId,allowed,owner,attempt]);
  const graph=allowed&&held?.reference===reference?held.graph:undefined;
  const status=allowed&&held?.reference===reference?held.status:'Protected graph reference · display checks on view.';
  return <section ref={root} className="graph-reference" aria-label="Retained graph figure">
    <header className="graph-reference-head"><h3>Graph evidence</h3>{onRemove&&<button type="button" className="ge-btn ge-btn-small" onClick={onRemove}>Remove graph</button>}</header>
    <div className="graph-reference-body">
      {graph?<GraphEvidence graph={graph}/>:<><p role="status" className="graph-reference-status">{status}</p>{allowed&&<button type="button" className="ge-btn ge-btn-small" onClick={()=>retry(value=>value+1)}>Check sources</button>}</>}
      {children}
    </div>
  </section>;
}
