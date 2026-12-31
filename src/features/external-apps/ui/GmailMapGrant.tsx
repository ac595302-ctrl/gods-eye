import { useEffect, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';

export default function GmailMapGrant({ sourceId, messageId, contentRevision, title }: { sourceId: string; messageId: string; contentRevision: string; title: string }) {
  const [lat,setLat]=useState(''),[lng,setLng]=useState(''),[topics,setTopics]=useState(''),[label,setLabel]=useState(title);
  const [notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const submit=async(revoke=false)=>{
    request.current?.abort();const controller=new AbortController();request.current=controller;setBusy(true);let expired=false;const timer=setTimeout(()=>{expired=true;controller.abort();},12000);
    try {
      const response=await fetch(`/api/connectors/gmail/map${revoke?`/${encodeURIComponent(sourceId)}`:''}`,{method:revoke?'DELETE':'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
        ...(revoke?{}:{body:JSON.stringify({sourceId,messageId,contentRevision,label,location:{lat,lng},topics:topics.split(',').map(value=>value.trim()).filter(Boolean),confirmed:true})})});
      const value=await response.json();if(!response.ok)throw new Error(value.error||'Map permission failed.');
      if(!controller.signal.aborted){setNotice(revoke?'Map access revoked.':'Selected evidence mapped locally. No body or pin is sent to an AI model.');window.dispatchEvent(new Event('gmail-map-permission-changed'));}
    }catch(error){if(request.current===controller&&(!controller.signal.aborted||expired))setNotice(expired?'Permission request timed out. Verify the grant or retry.':error instanceof Error?error.message:'Map permission failed.');}
    finally{clearTimeout(timer);if(request.current===controller&&(!controller.signal.aborted||expired))setBusy(false);}
  };
  return <section className="mt-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-xs text-(--ge-ink-2)" aria-label="Saved Gmail map permission">
    <h4 className="flex items-center gap-2 font-semibold"><MapPin size={14}/>Map this saved evidence</h4>
    <p className="mt-2 text-[11px] leading-5 text-(--ge-ink-3)">Only this saved message reference is shared with the local map. Choose its location and semantic topics; the sender is not location evidence. AI/export access stays prohibited. Reconnecting requires a new grant.</p>
    <label className="mt-2 block">Map label<input value={label} maxLength={300} onChange={event=>setLabel(event.target.value)} className="mt-1 w-full rounded border border-(--ge-hair) bg-(--ge-field) p-2"/></label>
    <div className="mt-2 flex gap-2"><label>Latitude<input aria-label="Gmail map latitude" value={lat} onChange={event=>setLat(event.target.value)} className="mt-1 w-full rounded border border-(--ge-hair) bg-(--ge-field) p-2"/></label><label>Longitude<input aria-label="Gmail map longitude" value={lng} onChange={event=>setLng(event.target.value)} className="mt-1 w-full rounded border border-(--ge-hair) bg-(--ge-field) p-2"/></label></div>
    <label className="mt-2 block">Topics (comma-separated)<input value={topics} onChange={event=>setTopics(event.target.value)} className="mt-1 w-full rounded border border-(--ge-hair) bg-(--ge-field) p-2"/></label>
    <div className="mt-3 flex gap-2"><button disabled={busy||!lat.trim()||!lng.trim()||!label.trim()} onClick={()=>void submit()} className="ge-btn ge-btn-small">Confirm local map access</button><button disabled={busy} onClick={()=>void submit(true)} className="ge-btn ge-btn-small">Revoke</button></div>
    {notice&&<p role="status" className="mt-2 text-[11px]">{notice}</p>}
  </section>;
}
