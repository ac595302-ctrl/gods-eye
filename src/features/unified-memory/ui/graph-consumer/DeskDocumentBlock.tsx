import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import {useScreenShown} from '../../../../platform/sessions/screenShown';
import {useNativeWindowVisible} from '../../../../shared/nativeVisibility';
import {useAppStore} from '../../../../store/useAppStore';
import type {DeskPreview} from '../../../../shared/deskDocument';
import {sameGraphBinding,type DeskReference,type GraphBinding} from '../../../../shared/graphReference';
import {listenForMemoryChanges} from '../../runtime/worldMemoryInvalidation';
import {openDeskReference,revokeDeskReference,affectsDeskReference} from '../../runtime/deskDocumentClient';
import DeskDocumentView from './DeskDocumentView';

export default function DeskDocumentBlock({reference,binding,active,onRemove,children}:{
  reference:DeskReference;binding:GraphBinding;active:boolean;onRemove?():void;children?:ReactNode;
}){
  const card=useRef<HTMLElement>(null),owner=useOwnerWindow(),native=useNativeWindowVisible(),shown=useScreenShown();
  const privacy=useAppStore(s=>s.privacyBlur);
  const [visible,show]=useState(false),[attempt,retry]=useState(0),[removing,removal]=useState(false);
  const [reading,set]=useState<{ref:DeskReference;preview:DeskPreview}>();
  const [status,notice]=useState('Checking the saved document and source…');
  const allowed=active&&visible&&native&&shown&&!privacy&&!removing&&sameGraphBinding(reference,binding);
  useEffect(()=>{
    if(!card.current||!active)return;
    const observer=new IntersectionObserver(entries=>show(entries.some(e=>e.isIntersecting)));
    observer.observe(card.current);return()=>{observer.disconnect();show(false);};
  },[active,owner]);
  useEffect(()=>{
    if(!allowed){set(undefined);return;}
    let request:AbortController|undefined,next:number|undefined,expiry:number|undefined,disposed=false;
    const clear=()=>{
      request?.abort();owner.clearTimeout(next);owner.clearTimeout(expiry);
      set(undefined);notice('Checking the saved document and source…');
    };
    const read=async()=>{
      if(disposed||owner.document.hidden||!owner.document.hasFocus())return;
      if(reference.until<=Date.now()){clear();notice('The permission expired. Review a new reference.');return;}
      request?.abort();
      const controller=new AbortController();request=controller;
      try{
        const preview=await openDeskReference(reference,binding,controller.signal);
        if(disposed||controller.signal.aborted||owner.document.hidden||!owner.document.hasFocus())return;
        set({ref:reference,preview});owner.clearTimeout(expiry);
        expiry=owner.setTimeout(()=>{clear();notice('The live source check expired.');},Math.max(0,preview.expiresAt-Date.now()));
        if(preview.expiresAt<reference.until)next=owner.setTimeout(read,Math.max(1000,preview.expiresAt-Date.now()-15000));
      }catch{
        if(!disposed&&!controller.signal.aborted){
          clear();notice('Waiting for an authorized saved version, or this source is no longer available.');
        }
      }
    };
    const invalidate=(event?:Event)=>{
      if(event&&!affectsDeskReference(event))return;
      clear();next=owner.setTimeout(read,120);
    };
    const release=listenForMemoryChanges();
    for(const win of new Set([window,owner]))win.addEventListener('world-memory:invalidated',invalidate);
    owner.addEventListener('focus',invalidate);owner.addEventListener('blur',clear);owner.addEventListener('pagehide',clear);
    owner.document.addEventListener('visibilitychange',invalidate);
    next=owner.setTimeout(read,90);
    return ()=>{
      disposed=true;request?.abort();owner.clearTimeout(next);owner.clearTimeout(expiry);release();
      for(const win of new Set([window,owner]))win.removeEventListener('world-memory:invalidated',invalidate);
      owner.removeEventListener('focus',invalidate);owner.removeEventListener('blur',clear);owner.removeEventListener('pagehide',clear);
      owner.document.removeEventListener('visibilitychange',invalidate);
    };
  },[reference,binding.kind,binding.documentId,binding.elementId,allowed,owner,attempt]);
  // An async revoke can outlive the selected tab. Never call a stale editor callback.
  const target=useRef<{remove?:()=>void}|null>(null);
  useLayoutEffect(()=>{
    target.current={};
    removal(false);
    return()=>{target.current=null;};
  },[binding.kind,binding.documentId,binding.elementId,reference.permit,reference.sealed,reference.until]);
  useLayoutEffect(()=>{
    if(target.current)target.current.remove=active&&sameGraphBinding(reference,binding)?onRemove:undefined;
  });
  const remove=async()=>{
    const requested=target.current;
    if(removing||!requested?.remove)return;
    removal(true);set(undefined);
    try{await revokeDeskReference(reference,binding);}
    catch{
      if(requested===target.current){
        notice('Revocation could not be confirmed. Check your local connection before removing this reference.');
        removal(false);
      }
      return;
    }
    if(requested===target.current){
      removal(false);
      requested.remove?.();
    }
  };
  const preview=allowed&&reading?.ref===reference&&reading.preview.expiresAt>Date.now()?reading.preview:undefined;
  return <section className="graph-reference" ref={card} aria-label="Protected desk reference">
    <header className="graph-reference-head"><h3>Desk evidence</h3>
      {onRemove&&<button type="button" className="ge-btn ge-btn-small" disabled={removing} onClick={remove}>Revoke and remove</button>}
    </header>
    <div className="graph-reference-body" style={{overflowWrap:'anywhere'}}>
      {preview?<DeskDocumentView view={preview.view}/>:<>
        <p role="status">{removing?'Revoking…':allowed?status:'Protected reference · display paused.'}</p>
        {allowed&&<button type="button" className="ge-btn" onClick={()=>retry(n=>n+1)}>Check sources</button>}
      </>}
      <p className="graph-evidence-note">Local viewing until {new Date(reference.until).toLocaleString()} at the latest. Revocation also applies to previous document versions.</p>
      {children}
    </div>
  </section>;
}
