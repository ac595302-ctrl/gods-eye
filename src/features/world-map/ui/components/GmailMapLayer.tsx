import MapLayerGlyph from './MapLayerGlyph';
import { useEffect, useRef, useState } from 'react';
import { Marker3D } from '@vis.gl/react-google-maps';
import type { GmailMapPin } from '../../../../shared/worldView';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import type { MapLayerHealth } from '../layerRegistry';

/** Private pins intentionally do not enter the shared research snapshot or public news arrays. */
export function useGmailMapPins(enabled: boolean, onHealth?: (id:string,health:MapLayerHealth)=>void) {
  const [pins,setPins]=useState<GmailMapPin[]>([]);
  const [after,setAfter]=useState(''),[next,setNext]=useState<string|null>(null);
  useEffect(()=>{
    if(!enabled){setPins([]);setNext(null);setAfter('');return;}
    let disposed=false,controller:AbortController|null=null;
    const read=async()=>{
      controller?.abort();controller=new AbortController();const current=controller;
      const timer=setTimeout(()=>current.abort(),12_000);
      // Fail closed across disconnect, account switch and failed authority checks.
      setPins([]);
      try {
        const response=await fetch(`/api/connectors/gmail/map${after?`?after=${encodeURIComponent(after)}`:''}`,{signal:current.signal,cache:'no-store'});
        const value=await response.json();if(!response.ok)throw new Error(value.error||'Gmail map permission unavailable.');
        if(!disposed&&!current.signal.aborted){setPins(value.pins);setNext(value.next);onHealth?.('gmailEvidence',{state:value.pins.length?'ready':'empty',count:value.pins.length,updatedAt:Date.now(),message:value.next?'100 authorized pins on this page · next page available':'Explicit saved-message grants only · local/private'});}
      }catch(error){if(!disposed&&controller===current){setPins([]);setNext(null);if(document.visibilityState!=='hidden')onHealth?.('gmailEvidence',{state:'credentials',message:current.signal.aborted?'Gmail permission check timed out. Retry the layer.':error instanceof Error?error.message:'Gmail map unavailable.'});}}
      finally{clearTimeout(timer);}
    };
    void read();const scheduler=startVisibilityOwnedInterval(read,30_000);
    const invalidate=()=>{setPins([]);setNext(null);setAfter('');if(document.visibilityState!=='hidden')void read();};
    const hide=()=>{if(document.visibilityState==='hidden'){controller?.abort();setPins([]);}};
    window.addEventListener('gmail-map-permission-changed',invalidate);document.addEventListener('visibilitychange',hide);
    return()=>{disposed=true;controller?.abort();scheduler.stop();window.removeEventListener('gmail-map-permission-changed',invalidate);document.removeEventListener('visibilitychange',hide);};
  },[enabled,onHealth,after]);
  return {pins,next,first:()=>setAfter(''),more:()=>{if(next)setAfter(next);}};
}
export default function GmailMapMarkers({pins,onSelect}:{pins:GmailMapPin[];onSelect(pin:GmailMapPin):void}) {
  return <>{pins.map(pin=><Marker3D key={pin.sourceId} position={{...pin.location,altitude:0}} label={pin.label} onClick={()=>onSelect(pin)}><MapLayerGlyph kind="mail" color="#c6a6dc" label="Private saved Gmail evidence"/></Marker3D>)}</>;
}

export function GmailMapPanel({pins,next,onFirst,onMore,onSelect}:{pins:GmailMapPin[];next:string|null;onFirst():void;onMore():void;onSelect(pin:GmailMapPin):void}) {
  const controller=useRef<AbortController|null>(null),[notice,setNotice]=useState('');
  useEffect(()=>()=>controller.current?.abort(),[]);
  const revoke=async(sourceId:string)=>{
    controller.current?.abort();const current=new AbortController();controller.current=current;const timer=setTimeout(()=>current.abort(),12000);
    try{const response=await fetch(`/api/connectors/gmail/map/${encodeURIComponent(sourceId)}`,{method:'DELETE',signal:current.signal});if(!response.ok)throw new Error('Could not revoke map access. Please retry.');if(!current.signal.aborted){setNotice('Map access revoked.');window.dispatchEvent(new Event('gmail-map-permission-changed'));}}
    catch(error){if(controller.current===current&&!current.signal.aborted)setNotice(error instanceof Error?error.message:'Revoke failed.');}finally{clearTimeout(timer);}
  };
  return <section className="world-map-glass world-gmail-panel" aria-label="Private Gmail map evidence"><header><strong>Saved Gmail · private</strong><span>{pins.length} this page</span></header><p>Explicit message grants only. No message body, label or private pin is included in Ask Map context.</p>{notice&&<p role="status">{notice}</p>}<div>{pins.map(pin=><article key={pin.sourceId}><button onClick={()=>onSelect(pin)}>{pin.label}</button><small>{pin.topics.map(topic=>`#${topic}`).join(' ')} · Operator-selected location</small><button onClick={()=>void revoke(pin.sourceId)}>Revoke map access</button></article>)}</div><footer><button onClick={onFirst}>First page</button><button disabled={!next} onClick={onMore}>Next page</button></footer></section>;
}
