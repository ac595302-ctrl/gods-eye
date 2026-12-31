import {useEffect,useRef,useState} from 'react';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import {useNativeWindowVisible} from '../../../../shared/nativeVisibility';
import {useScreenShown} from '../../../../platform/sessions/screenShown';
import {useAppStore} from '../../../../store/useAppStore';
import type {DeskSelection} from '../../../../shared/deskDocument';
import {listenForMemoryChanges} from '../../runtime/worldMemoryInvalidation';
import {issueDeskOffer,previewDesk,dropDeskOffer,affectsDeskReference} from '../../runtime/deskDocumentClient';
import DeskDocumentView from './DeskDocumentView';

type Kind='report'|'sheet';
type Review=Awaited<ReturnType<typeof previewDesk>>;

export default function DeskReferenceReview({selection,close,expected}:{selection:DeskSelection;close():void;
  expected?:{value:number;unit:string;accession:string;filed:string}}){
  const owner=useOwnerWindow(),ref=useRef<HTMLDialogElement>(null);
  const shown=useScreenShown(),native=useNativeWindowVisible(),privacy=useAppStore(s=>s.privacyBlur);
  const [kind,choose]=useState<Kind>('report'),[attempt,retry]=useState(0);
  const [checked,set]=useState<{key:string;review?:Review;error?:string}>();
  const key=JSON.stringify([selection,kind,attempt,expected]);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  const enabled=shown&&native&&!privacy;
  useEffect(()=>{
    if(!enabled){set(undefined);return;}
    let job:AbortController|undefined,timer:number|undefined,ended=false;
    const reset=()=>{job?.abort();owner.clearTimeout(timer);set(undefined);};
    const fail=()=>{reset();set({key,error:'The exact source is unavailable or was not authorized for document references. Existing permissions are unchanged.'});};
    const read=async()=>{
      reset();
      if(ended||owner.document.hidden||!owner.document.hasFocus())return;
      const check=new AbortController();job=check;
      try{
        const review=await previewDesk(selection,kind,check.signal);
        if(ended||check.signal.aborted||owner.document.hidden||!owner.document.hasFocus())return;
        if(review.view.profile==='sec-filed-facts-v1'){
          const fact=review.view.fact;
          if(!expected||expected.value!==fact.value||expected.unit!==fact.unit||
            expected.accession!==fact.accession||expected.filed!==fact.filed)return fail();
        }
        set({key,review});
        timer=owner.setTimeout(()=>set({key,error:'Review expired. Check the exact selection again.'}),Math.max(0,review.expiresAt-Date.now()));
      }catch{if(!check.signal.aborted&&!ended)fail();}
    };
    const changed=(event:Event)=>{if(affectsDeskReference(event,selection)){reset();set({key,error:'A source changed. Check this selection again.'});}};
    const release=listenForMemoryChanges();
    for(const w of new Set([owner,window]))w.addEventListener('world-memory:invalidated',changed);
    owner.addEventListener('focus',read);owner.addEventListener('blur',reset);owner.document.addEventListener('visibilitychange',read);
    void read();
    return ()=>{
      ended=true;job?.abort();owner.clearTimeout(timer);release();
      for(const w of new Set([owner,window]))w.removeEventListener('world-memory:invalidated',changed);
      owner.removeEventListener('focus',read);owner.removeEventListener('blur',reset);owner.document.removeEventListener('visibilitychange',read);
    };
  },[key,owner,enabled]);
  const held=enabled&&checked?.key===key?checked:undefined;
  const send=()=>{
    if(owner.document.hidden||!owner.document.hasFocus()||!held?.review||held.review.expiresAt<=Date.now())return;
    try{
      const ticket=issueDeskOffer(held.review,kind);
      const target=useAppStore.getState().openWindow('report-studio','Report Studio',{graphConsumer:kind,graphTicket:ticket},{width:1240,height:840});
      if(!target){dropDeskOffer(ticket);throw Error();}
      close();
    }catch{set({key,error:'Could not open Report Studio. Check the source again.'});}
  };
  return <dialog ref={ref} aria-label="Review document evidence" onCancel={event=>{event.preventDefault();close();}}
    className="desk-document-dialog">
    <header>
      <strong>Review evidence</strong>
      <select aria-label="Document type" value={kind} className="ge-field" onChange={e=>choose(e.target.value as Kind)}>
        <option value="report">Report block</option><option value="sheet">Read-only worksheet</option>
      </select>
      <button type="button" className="ge-btn ge-btn-small" onClick={close}>Cancel</button>
    </header>
    <div className="desk-document-scroll" tabIndex={0} aria-label="Source preview" role="region">
      {held?.review?<DeskDocumentView view={held.review.view}/>:held?.error?<><p role="alert">{held.error}</p>
      <button className="ge-btn" type="button" onClick={()=>retry(v=>v+1)}>Check again</button></>:<p role="status">Checking the current source…</p>}
    </div>
    <footer>
      <p>Read-only · Choose the document next. AI, export and sharing stay off while it holds this reference.</p>
      <button type="button" className="ge-btn ge-btn-primary" disabled={!held?.review} onClick={send}>
        {kind==='report'?'Choose report':'Choose workbook'}
      </button>
    </footer>
  </dialog>;
}
