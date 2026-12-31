import './deskDocument.css';
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {deskOffer,dropDeskOffer,type DeskOffer} from '../../runtime/deskDocumentClient';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
export default function DeskDocumentOffer({ticket,kind,options,accept,onDone,onCancel,disabled,destinationName,destinationKey}:{
  ticket:string;kind:'report'|'sheet';options?:ReactNode;accept(graph:DeskOffer,signal:AbortSignal):Promise<void>;
  onDone():void;onCancel():void;disabled?:boolean;destinationName:string;destinationKey:string;
}){
  const offer=deskOffer(ticket,kind),owner=useOwnerWindow();
  const [choice,setChoice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const job=useRef<AbortController|null>(null);
  const key=JSON.stringify([ticket,destinationKey,destinationName]);
  useLayoutEffect(()=>{setChoice('');},[key]);
  // Applying a sheet advances its revision before the checkpoint completes.
  // Acceptance rechecks the target immediately before writing; only a change
  // of offer, host or lifetime may retire the completion it is waiting on.
  useLayoutEffect(()=>{
    setError('');setBusy(false);
    return ()=>{job.current?.abort();job.current=null;};
  },[ticket,kind,owner]);
  useEffect(()=>{
    if(!offer)return;
    const expire=()=>{if(!job.current)setError('The review expired. Return to the source to review it again.');};
    const timer=owner.setTimeout(expire,Math.max(0,offer.expiresAt-Date.now()));
    return ()=>owner.clearTimeout(timer);
  },[ticket,owner,offer]);
  const confirm=async()=>{
    if(owner.document.hidden||!owner.document.hasFocus()||!offer||disabled||choice!==key||job.current||!destinationName.trim()||offer!==deskOffer(ticket,kind))return;
    const controller=new AbortController();job.current=controller;setBusy(true);
    try{
      await accept(offer,controller.signal);
      dropDeskOffer(ticket);
      if(job.current===controller&&!controller.signal.aborted)onDone();
    }catch{
      if(!controller.signal.aborted)setError('The reference could not be confirmed. Check the document and review the source again.');
    }finally{
      if(job.current===controller){job.current=null;setBusy(false);}
    }
  };
  return <section className="graph-arrival desk-document-arrival" aria-label="Approve desk reference">
    <header><h2>Place reviewed evidence</h2><button type="button" className="ge-btn" disabled={busy}
      onClick={()=>{dropDeskOffer(ticket);onCancel();}}>Cancel</button></header>
    <div className="graph-arrival-body">
      {!offer||error?<p role="alert">{error||'Review unavailable. Reopen the original desk selection.'}</p>:<>
        <fieldset className="graph-arrival-options" disabled={busy} style={{border:0,minWidth:0}}>{options}</fieldset>
        <div className="desk-document-terms">
          <h3>Local viewing for up to 24 hours</h3>
          <p>Only this document can display the selection after it saves to Unified Memory. A change to the source or its permissions ends access.</p>
          <p>AI, export and sharing stay off until the reference is removed.</p>
        </div>
        <label className="desk-document-consent"><input type="checkbox" checked={choice===key} disabled={busy||disabled||!destinationName.trim()}
          onChange={e=>setChoice(e.target.checked?key:'')}/><span>I approve this read-only reference in {destinationName.trim()?'“'+destinationName+'”':'the named document'} only.</span></label>
      </>}
    </div>
    <footer className="graph-arrival-footer"><button type="button" className="ge-btn ge-btn-primary" disabled={busy||disabled||!offer||!!error||choice!==key}
      onClick={()=>void confirm()}>{busy?'Checking and saving…':'Insert reference'}</button></footer>
  </section>;
}
