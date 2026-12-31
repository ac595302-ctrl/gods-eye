import React from 'react';
import {AlertTriangle,X} from 'lucide-react';
import {useAppStore} from '../../../store/useAppStore';
import {useMemoryDeliveryStatus} from './useMemoryDeliveryStatus';

const FOLD_AFTER_MS=12_000,FINISH_AFTER_MS=8_000;

export default function MemoryDeliveryNotice(){
  const status=useMemoryDeliveryStatus(),[dismissed,setDismissed]=React.useState(''),[folded,setFolded]=React.useState(''),[held,setHeld]=React.useState(false);
  // Saves that the last window left unsent are sent first, when the opening is over. Only what stays then is told.
  const [finished,setFinished]=React.useState(false),unsent=Boolean(status?.recoverable)&&!finished;
  React.useEffect(()=>{
    if(!unsent)return;
    let here=true;const timer=window.setTimeout(()=>void import('../runtime/worldMemoryIngestBridge').then(bridge=>bridge.finishUnsentMemoryChanges()).catch(()=>undefined).finally(()=>{if(here)setFinished(true);}),FINISH_AFTER_MS);
    return()=>{here=false;window.clearTimeout(timer);};
  },[unsent]);
  const key=status&&(status.error||status.recoverable&&finished)?[status.error,status.recoverable,status.rejectedCaptures].join('|'):'';
  // The card says it once, then rests as a small button: it waited over the controls of whatever window stood there.
  React.useEffect(()=>{
    if(!key||folded===key||held)return;
    let timer=0;
    const watch=()=>{window.clearTimeout(timer);if(!document.hidden)timer=window.setTimeout(()=>setFolded(key),FOLD_AFTER_MS);};
    watch();document.addEventListener('visibilitychange',watch);
    return()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',watch);};
  },[key,folded,held]);
  if(!status||!key||dismissed===key)return null;
  if(folded===key)return <button type="button" className="app-notification-fold" aria-label="Memory sync needs attention" title="Memory sync needs attention" onClick={()=>setFolded('')}><AlertTriangle size={16} aria-hidden="true"/></button>;
  return <article role="alert" aria-label="Memory sync needs attention" className="app-notification" data-level="warning" onPointerEnter={()=>setHeld(true)} onPointerLeave={()=>setHeld(false)}>
    <AlertTriangle className="app-notification-icon" size={19} aria-hidden="true"/>
    <button className="app-notification-content" onClick={()=>{setDismissed(key);useAppStore.getState().openWindow('settings','Settings',{initialTab:'data'});}}>
      <small>Unified Memory</small><strong>Memory sync needs attention</strong>
      <p>{status.rejectedCaptures>0?'Some changes could not be saved. Open recovery to check them.':status.error?'Sync is paused. Open recovery to check the reason.':`${status.recoverable} saved change${status.recoverable===1?'':'s'} waiting to sync.`}</p>
      <p className="text-(--ge-accent)">Open Memory recovery →</p>
    </button>
    <button aria-label="Dismiss Memory sync notice" className="app-notification-dismiss" onClick={()=>setDismissed(key)}><X size={15}/></button>
  </article>;
}
