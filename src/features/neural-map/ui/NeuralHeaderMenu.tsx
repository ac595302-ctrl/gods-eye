import React,{useEffect,useId,useRef,useState} from 'react';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {Check,ChevronDown} from 'lucide-react';

export type NeuralHeaderMenuItem={id:string;label:string;description:string;icon:React.ReactNode;onSelect():void;disabled?:boolean;title?:string;
 /** A toggle row (menuitemcheckbox): the menu stays open so several can be switched. */
 checked?:boolean};

/** One header menu in the sidebar's design: a sidebar button opens a sidebar surface of navigation rows, each with a
 * plain label and one line saying what it does (owner, 26 Nov 2026: "I don't know what half the shit is"). Occasional
 * actions live here so the header keeps fewer top-level buttons; nothing is removed. */
export default function NeuralHeaderMenu({label,shown=label,icon,title,items,className='',align='end'}:{label:string;/** The word on the button where the name is longer than the row has room for. */shown?:string;icon:React.ReactNode;title:string;items:NeuralHeaderMenuItem[];className?:string;align?:'start'|'end'}){
 const [open,setOpen]=useState(false);
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
 const id=useId(),ownerWindow=useOwnerWindow();
 useEffect(()=>{
  if(!open)return;
  const doc=ownerWindow.document;
  const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
  doc.addEventListener('pointerdown',outside);
  requestAnimationFrame(()=>menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus());
  return()=>doc.removeEventListener('pointerdown',outside);
 },[open,ownerWindow]);
 const close=(focus:boolean)=>{setOpen(false);if(focus)trigger.current?.focus();};
 return <div ref={root} className={`neural-header-menu ${className}`} onKeyDown={event=>{
  if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();close(true);}
 }}>
  <button ref={trigger} type="button" className="neural-header-menu-trigger ge-side-button" aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open?id:undefined} title={title} onClick={()=>setOpen(value=>!value)}>
   {icon}<span>{shown}</span><ChevronDown size={12} aria-hidden="true"/>
  </button>
  {open&&<div ref={menu} id={id} role="menu" aria-label={label} data-align={align} className="neural-header-menu-list ge-side-surface" onKeyDown={event=>{
   const rows=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
   const at=rows.indexOf(ownerWindow.document.activeElement as HTMLButtonElement);
   const next=event.key==='ArrowDown'?(at+1)%rows.length:event.key==='ArrowUp'?(at+rows.length-1)%rows.length:event.key==='Home'?0:event.key==='End'?rows.length-1:null;
   if(next!==null){event.preventDefault();rows[next]?.focus();}
  }}>
   {items.map(item=><button key={item.id} type="button" role={item.checked===undefined?'menuitem':'menuitemcheckbox'} aria-checked={item.checked} className="ge-side-item" disabled={item.disabled} title={item.title}
    onClick={()=>{item.onSelect();if(item.checked===undefined)close(false);}}>
    {item.icon}<span><b>{item.label}</b><small>{item.description}</small></span>{item.checked!==undefined&&<Check size={14} aria-hidden="true" className="neural-header-menu-check" data-on={item.checked?'true':undefined}/>}
   </button>)}
  </div>}
 </div>;
}
