import React,{useLayoutEffect,useRef,useState} from 'react';
import type {MemoryRecord} from '../../../../platform/memory/server/recordDetail';
import {selectedSourceOffer,type SourceExportHost} from '../../runtime/sourceExport';

export default function SourceDownloads({record,host}:{record:MemoryRecord;host?:SourceExportHost}){
 const source=record.selectedSourceRecord;
 const choice=host&&source&&record.selectedSource===source.id&&selectedSourceOffer(record.object,source,host,record.payloads??[]);
 const request=useRef<AbortController|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useLayoutEffect(()=>{
  const cancel=()=>{request.current?.abort();request.current=null;};
  setBusy(false);setError('');
  const changed=()=>{cancel();setBusy(false);};
  window.addEventListener('world-memory:invalidated',changed);
  return()=>{window.removeEventListener('world-memory:invalidated',changed);cancel();};
 },[record,host]);
 if(!choice)return <small>Downloads need an approved current source for this view. Earlier versions and linked or restricted files stay in Unified Memory.</small>;
 const {pin,payload}=choice;
 const save=async(event:React.MouseEvent<HTMLButtonElement>,full:boolean)=>{
  if(!event.nativeEvent.isTrusted||request.current||full&&!payload)return;
  const controller=new AbortController();request.current=controller;setBusy(true);setError('');
  try{
   const response=await fetch('/api/world-memory/records/'+encodeURIComponent(record.object.id)+'/source-export',{
    method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify({...pin,payload:full?payload:null}),
   });
   const filename=full?'source-data.json':'source-receipt.json';
   if(!response.ok||response.headers.get('Content-Disposition')!=='attachment; filename="'+filename+'"')throw Error();
   const blob=await response.blob();
   if(controller.signal.aborted)return;
   if(!blob.size||blob.size>1024*1024||pin.expiresAt&&Date.parse(pin.expiresAt)<=Date.now())throw Error();
   const href=URL.createObjectURL(blob);
   try{const link=document.createElement('a');link.href=href;link.download=filename;link.click();}
   finally{setTimeout(()=>URL.revokeObjectURL(href),1000);}
  }catch{if(!controller.signal.aborted)setError('This download is unavailable. Refresh the record and check the selected source.');}
  finally{if(request.current===controller){request.current=null;setBusy(false);}}
 };
 return <section><h4>Selected source</h4>
   <p>{source!.title}</p>
   <small>The receipt lists this source, its version and the record ID. It excludes other sources, relationships and analysis.</small>
   <p><button type="button" disabled={busy} onClick={event=>void save(event,false)}>Download source receipt (JSON)</button></p>
   {payload?<button type="button" disabled={busy} onClick={event=>void save(event,true)}>Download saved content (JSON)</button>:
     <small>Saved content needs a current, independently approved payload on this page.</small>}
   {busy&&<p role="status">Checking access…</p>}{error&&<p role="alert">{error}</p>}
 </section>;
}
