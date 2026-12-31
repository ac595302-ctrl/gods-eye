import React from 'react';
import {CheckCircle2,X} from 'lucide-react';
import {useIntelBridgeToastStore} from '../../store/useIntelBridgeToastStore';
import './appNotifications.css';
const label=(value:string)=>value.replace(/\$?ALCO\b/gi,'Stock Desk');
export default function IntelBridgeToasts(){
 const toasts=useIntelBridgeToastStore(state=>state.toasts),dismiss=useIntelBridgeToastStore(state=>state.dismissToast);
 const timers=React.useRef(new Map<string,number>());
 React.useEffect(()=>{const active=new Set(toasts.map(item=>item.id));for(const toast of toasts){if(!timers.current.has(toast.id)&&toast.timeoutMs!==0)timers.current.set(toast.id,window.setTimeout(()=>{dismiss(toast.id);timers.current.delete(toast.id);},toast.timeoutMs??6500));}for(const [id,timer] of timers.current){if(!active.has(id)){clearTimeout(timer);timers.current.delete(id);}}},[toasts,dismiss]);
 React.useEffect(()=>()=>{for(const timer of timers.current.values())clearTimeout(timer);timers.current.clear();},[]);
 if(!toasts.length)return null;
 return <aside className="app-notification-stack app-bridge-notification-stack" aria-label="Research confirmations">{toasts.slice(0,2).map(toast=><article key={toast.id} className="app-notification" data-level="success" role="status"><CheckCircle2 className="app-notification-icon" size={19}/><div className="app-notification-content"><small>{label(toast.source||'Research')}</small><strong>{label(toast.title)}</strong><p>{label(toast.message)}</p></div><button className="app-notification-dismiss" aria-label="Dismiss Intel bridge confirmation" onClick={()=>dismiss(toast.id)}><X size={15}/></button></article>)}</aside>;
}
