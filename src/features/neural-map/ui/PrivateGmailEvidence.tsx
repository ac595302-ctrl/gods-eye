import './memorySourceFilter.css';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import { useEffect, useRef, useState } from 'react';
import type { MemoryProvenanceFilter } from '../../../shared/memoryProvenance';
import { useAppStore } from '../../../store/useAppStore';
import { requestGmailSourceHandoff } from '../../external-apps/runtime/gmailSourceHandoff';
type Row={sourceId:string;label:string;topics:string[];grantedAt:string};
/** Separate from canonical graph/Ask AI/export. Labels live only while the view is visible. */
export default function PrivateGmailEvidence({filter}:{filter:MemoryProvenanceFilter}) {
  const [rows,setRows]=useState<Row[]>([]),[next,setNext]=useState<string|null>(null),[after,setAfter]=useState(''),[notice,setNotice]=useState(''),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false);
  const action=useRef<AbortController|null>(null),key=JSON.stringify(filter);
  useEffect(()=>{setAfter('');},[key]);
  const ownerWindow=useOwnerWindow();
  useEffect(()=>{
    const doc=ownerWindow.document,refresh=()=>setRevision(v=>v+1);window.addEventListener('gmail-neural-permission-changed',refresh);
    const visibility=()=>{setRows([]);setNext(null);action.current?.abort();refresh();};doc.addEventListener('visibilitychange',visibility);
    return()=>{window.removeEventListener('gmail-neural-permission-changed',refresh);doc.removeEventListener('visibilitychange',visibility);action.current?.abort();};
  },[ownerWindow]);
  useEffect(()=>{
    const controller=new AbortController();setRows([]);setNext(null);setNotice('');
    if(document.visibilityState==='hidden')return()=>controller.abort();
    let disposed=false;
    const timer=setTimeout(()=>{controller.abort();if(!disposed)setNotice('Gmail permission check timed out. Refresh to retry.');},12000);
    fetch('/api/connectors/gmail/neural?'+new URLSearchParams({provenance:key,after}),{signal:controller.signal,cache:'no-store'})
      .then(async response=>{const value=await response.json();if(!response.ok)throw Error(value.error||'Gmail evidence unavailable.');return value;})
      .then(value=>{if(!controller.signal.aborted){setRows(value.records);setNext(value.next);}})
      .catch(error=>{if(!controller.signal.aborted)setNotice(error.message);})
      .finally(()=>clearTimeout(timer));
    // Refresh bounded grants so expiry, disconnect and withdrawal retire visible labels.
    const refresh=setTimeout(()=>setRevision(v=>v+1),30000);
    return()=>{disposed=true;clearTimeout(timer);clearTimeout(refresh);controller.abort();};
  },[key,after,revision]);
  async function act(row:Row,revoke=false) {
    action.current?.abort();const controller=new AbortController();action.current=controller;setBusy(true);
    const timer=setTimeout(()=>controller.abort(),12000);
    try {
      const response=await fetch('/api/connectors/gmail/neural/'+encodeURIComponent(row.sourceId)+(revoke?'':'/open'),{method:revoke?'DELETE':'GET',signal:controller.signal,cache:'no-store'});
      const value=await response.json();if(!response.ok)throw Error(value.error||'Saved message is unavailable.');
      if(controller.signal.aborted)return;
      if(revoke){setRows(current=>current.filter(item=>item.sourceId!==row.sourceId));window.dispatchEvent(new Event('gmail-neural-permission-changed'));}
      else {const targetId=useAppStore.getState().openWindow('flash-wire','External Apps',{provider:'gmail'});if(!targetId)throw Error('Gmail window could not be opened.');requestGmailSourceHandoff(targetId,value.messageId,value.mailboxKey);}
    }catch(error){if(!controller.signal.aborted){setRows([]);setNotice(error instanceof Error?error.message:'Permission check failed.');}}
    finally{clearTimeout(timer);if(action.current===controller)setBusy(false);}
  }
  return <section className="neural-private-evidence" data-html2canvas-ignore="true" aria-label="Private Gmail evidence">
    <header><div><h3>Saved Gmail evidence</h3><p>Private · local references only</p></div><button onClick={()=>setRevision(v=>v+1)}>Refresh</button></header>
    <p>Only messages you explicitly saved and granted from Gmail appear here. Open the source to read it. Private labels and bodies are excluded from Neural Research, graph exports and saved map payloads.</p>
    {notice&&<p role="status">{notice}</p>}
    {!rows.length&&!notice&&<p>No authorized references on this page. In External Apps → Gmail, save evidence, then confirm local Neural Map access.</p>}
    <div>{rows.map(row=><article key={row.sourceId}><strong>{row.label}</strong><small>{row.topics.map(topic=>'#'+topic).join(' ')||'Saved message reference'}</small><button disabled={busy} onClick={()=>void act(row)}>Open in Gmail</button><button disabled={busy} onClick={()=>void act(row,true)}>Revoke</button></article>)}</div>
    <footer><button disabled={!after} onClick={()=>setAfter('')}>First page</button><button disabled={!next} onClick={()=>setAfter(next||'')}>Next page</button></footer>
  </section>;
}
