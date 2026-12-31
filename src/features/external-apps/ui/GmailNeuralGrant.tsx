import { useEffect, useRef, useState } from 'react';
export default function GmailNeuralGrant({sourceId,messageId,contentRevision,title}:{sourceId:string;messageId:string;contentRevision:string;title:string}) {
  const [label,setLabel]=useState(title),[topics,setTopics]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const active=useRef<AbortController|null>(null);useEffect(()=>()=>active.current?.abort(),[]);
  async function submit(revoke=false) {
    active.current?.abort();const controller=new AbortController();active.current=controller;setBusy(true);setNotice('');
    const timer=setTimeout(()=>controller.abort(),12000);
    try {
      const response=await fetch('/api/connectors/gmail/neural'+(revoke?'/'+encodeURIComponent(sourceId):''),{method:revoke?'DELETE':'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
        ...(revoke?{}:{body:JSON.stringify({sourceId,messageId,contentRevision,label,topics:topics.split(',').map(value=>value.trim()).filter(Boolean),confirmed:true})})});
      const value=await response.json();if(!response.ok)throw Error(value.error||'Local map permission failed.');
      if(!controller.signal.aborted){setNotice(revoke?'Neural Map access revoked.':'Available under Neural Map → Sources → Saved Gmail evidence.');window.dispatchEvent(new Event('gmail-neural-permission-changed'));}
    }catch(error){if(active.current===controller)setNotice(controller.signal.aborted?'Permission check timed out. Retry to verify.':error instanceof Error?error.message:'Permission failed.');}
    finally{clearTimeout(timer);if(active.current===controller)setBusy(false);}
  }
  return <section className="mt-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-xs text-(--ge-ink-2)" aria-label="Saved Gmail Neural Map permission">
    <h4 className="font-semibold">Neural Map · local evidence</h4>
    <p className="mt-2 leading-5 text-(--ge-ink-3)">Show this saved message reference in the private source view. The body stays in Gmail; AI and export access stay prohibited. Reconnecting or saving a changed message requires a new grant.</p>
    <label className="mt-2 block">Local label<input value={label} maxLength={300} onChange={e=>setLabel(e.target.value)} className="mt-1 w-full rounded border border-(--ge-hair) bg-(--ge-field) p-2" /></label>
    <label className="mt-2 block">Topics (comma-separated)<input value={topics} maxLength={1000} onChange={e=>setTopics(e.target.value)} className="mt-1 w-full rounded border border-(--ge-hair) bg-(--ge-field) p-2" /></label>
    <div className="mt-3 flex flex-wrap gap-2"><button disabled={busy||!label.trim()} onClick={()=>void submit()} className="ge-btn ge-btn-small">Confirm local Neural Map access</button><button disabled={busy} onClick={()=>void submit(true)} className="ge-btn ge-btn-small">Revoke Neural Map access</button></div>
    {notice&&<p role="status" className="mt-2">{notice}</p>}
  </section>;
}
