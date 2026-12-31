import {useLayoutEffect, useRef, useState} from 'react';
import {BookOpen, RefreshCw, X} from 'lucide-react';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import {isHTMLElement} from '../../../../platform/dom/realmSafe';
import type {ResearchCitation} from '../../../../shared/externalResearch';
import type {NeuralResearchScope} from '../../../../shared/neuralResearch';
import {deskCitationRequest, deskExpired, validDeskExcerpt, watchDeskExcerpt} from './deskCitationFrame';
import './deskCitation.css';

type View = {text:string;review:string;partial:boolean} | 'loading' | 'check' | 'unavailable';
interface Props { citation:ResearchCitation; neuralScope?:NeuralResearchScope; onClose():void }

/** Desk reads stay separate from canonical record navigation. Only the
 * bounded excerpt actually published in this research turn is available. */
export function DeskCitation({citation, neuralScope, onClose}: Props) {
  const [attempt,retry]=useState(0);
  const [view,show]=useState<View>('loading');
  const close=useRef<HTMLButtonElement>(null);
  const owner=useOwnerWindow();
  const endpoint=neuralScope?'/api/connectors/research/neural/read':'/api/connectors/research/memory/read';
  const body=JSON.stringify({id:citation.remoteId,scope:neuralScope || {},...deskCitationRequest(citation)});
  useLayoutEffect(()=>{
    const prior=owner.document.activeElement;
    close.current?.focus();
    return ()=>{if(isHTMLElement(prior)&&prior.isConnected)prior.focus();};
  },[owner]);
  useLayoutEffect(()=>{
    const controller=new AbortController();
    const check=()=>{controller.abort();show(deskExpired(citation)?'unavailable':'check');};
    show('loading');
    const stop=watchDeskExcerpt(citation,owner,check);
    if(controller.signal.aborted)return stop;
    const timeout=owner.setTimeout(check,10_000);
    void fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
      signal:controller.signal,body}).then(async response=>{
        const data=response.ok?await response.json():null;
        if(controller.signal.aborted)return;
        if(!validDeskExcerpt(citation,data)){stop();show('unavailable');return;}
        show({text:data.object.description,partial:data.truncated===true,
          review:typeof data.object.reviewStatus==='string'?data.object.reviewStatus.replaceAll('_',' '):''});
      }).catch(()=>{if(!controller.signal.aborted)check();})
      .finally(()=>owner.clearTimeout(timeout));
    return ()=>{controller.abort();stop();owner.clearTimeout(timeout);};
  },[attempt,body,citation,endpoint,owner]);

  return <aside className="ge-desk-citation" data-panel={neuralScope?'neural':'feed'} role="dialog" aria-label="Memory citation"
    onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose();}}}>
    <header><BookOpen size={15} aria-hidden/>Cited excerpt
      <button ref={close} type="button" aria-label="Close memory citation" onClick={onClose}><X size={16}/></button>
    </header>
    <h3>{citation.title}</h3>
    {citation.author&&<div className="ge-desk-citation-source">{citation.author}</div>}
    {typeof view==='object'?<>
      <p>{view.text || 'This source supplied a title only.'}</p>
      <footer><span>{view.review}</span>{view.partial?'First excerpt only':'From this answer'}</footer>
    </>:<>
      <p role="status">{view==='loading'?'Checking source access…':view==='unavailable'?
        'This excerpt is no longer available. Ask again for the current source.':'Preview closed. Check access to read this excerpt again.'}</p>
      {view==='check'&&<button type="button" onClick={()=>{close.current?.focus();retry(x=>x+1);}}><RefreshCw size={14}/>Check access</button>}
    </>}
  </aside>;
}
