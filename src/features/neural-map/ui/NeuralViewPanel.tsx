import React,{useEffect,useId,useRef,useState} from 'react';
import {Check,ChevronDown,SlidersHorizontal} from 'lucide-react';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';

/** Everything that changes how the map is drawn, behind one "View" button (owner, 18 Dec 2026: "minimal headers/menus").
 * The panel stays open while several settings change, and closes on Escape or a press outside it. */
export default function NeuralViewPanel({children}:{children(close:()=>void):React.ReactNode}){
 const [open,setOpen]=useState(false);
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const id=useId(),ownerWindow=useOwnerWindow();
 useEffect(()=>{
  if(!open)return;
  const doc=ownerWindow.document;
  const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
  doc.addEventListener('pointerdown',outside);
  return()=>doc.removeEventListener('pointerdown',outside);
 },[open,ownerWindow]);
 return <div ref={root} className="neural-header-menu" onKeyDown={event=>{if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();setOpen(false);trigger.current?.focus();}}}>
  <button ref={trigger} type="button" className="ge-side-button neural-header-menu-trigger" aria-haspopup="dialog" aria-expanded={open} aria-controls={open?id:undefined} title="View: which records the map draws, how many, their names, clusters and legend" onClick={()=>setOpen(value=>!value)}>
   <SlidersHorizontal size={14} aria-hidden="true"/><span>View</span><ChevronDown size={12} aria-hidden="true"/>
  </button>
  {open&&<div id={id} role="dialog" aria-label="Map view" data-align="end" className="neural-header-menu-list neural-view-panel ge-side-surface">{children(()=>setOpen(false))}</div>}
 </div>;
}

/** A setting that is on or off: its name, and a tick when it is on. */
export function NeuralViewToggle({label,on,title,icon,onChange}:{label:string;on:boolean;title:string;icon:React.ReactNode;onChange():void}){
 return <button type="button" className="ge-side-item" aria-label={label} aria-pressed={on} title={title} onClick={onChange}>{icon}<span><b>{label}</b></span><Check size={14} aria-hidden="true" className="neural-header-menu-check" data-on={on?'true':undefined}/></button>;
}
