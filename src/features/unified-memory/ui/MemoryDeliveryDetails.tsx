import React,{useEffect,useState} from 'react';
import {inspectPausedMemoryChanges} from '../runtime/worldMemoryIngestBridge';

export default function MemoryDeliveryDetails(){
 const [open,setOpen]=useState(false),[revision,setRevision]=useState(0),[items,setItems]=useState<Awaited<ReturnType<typeof inspectPausedMemoryChanges>>>([]),[status,setStatus]=useState('');
 useEffect(()=>{if(!open)return;let retired=false;setStatus('Reading local delivery details…');inspectPausedMemoryChanges().then(value=>{if(!retired){setItems(value);setStatus(value.length?'':'No paused ingress captures in the first 20 saved changes. Entity edits and withdrawals have separate recovery receipts.');}}).catch(()=>{if(!retired)setStatus('Local delivery details are unavailable. The saved changes were preserved.');});return()=>{retired=true;};},[open,revision]);
 return <details className="mt-3 text-xs text-(--ge-ink-2)" onToggle={event=>setOpen(event.currentTarget.open)}><summary className="cursor-pointer">Inspect paused changes</summary>{open&&<div className="mt-3 space-y-3">{status&&<p role="status">{status}</p>}{items.map(item=><article key={item.id}><strong>{item.sourceApp} · {item.code}</strong><p className="mt-1 break-words">{item.reason}</p><small className="break-all text-(--ge-ink-3)">Source {item.id}</small></article>)}<button type="button" className="ge-btn ge-btn-small" onClick={()=>setRevision(value=>value+1)}>Refresh delivery details</button></div>}</details>;
}
