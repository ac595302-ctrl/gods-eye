import React,{useEffect,useId,useRef,useState} from 'react';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {Check,ChevronDown,Pencil,Trash2} from 'lucide-react';

type MapRow={id:string;name:string;shown:string};
/** The maps of this window (owner, 23 Dec 2026: "there's no way to delete a tab"). A native list can only switch, so each
 * map stands in the sidebar's own menu with its name, a pencil and a bin. The last map stays: an empty window has no map. */
export default function MapPicker({maps,activeId,onSwitch,onRename,onDelete}:{maps:MapRow[];activeId:string;onSwitch(id:string):void;onRename(id:string,name:string):void;onDelete(id:string):void}){
 const [open,setOpen]=useState(false),[asking,setAsking]=useState(''),[renaming,setRenaming]=useState(''),[draft,setDraft]=useState('');
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),list=useRef<HTMLDivElement>(null),id=useId(),ownerWindow=useOwnerWindow();
 const active=maps.find(map=>map.id===activeId);
 useEffect(()=>{
  if(!open){setAsking('');setRenaming('');return;}
  const doc=ownerWindow.document,outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
  doc.addEventListener('pointerdown',outside);
  requestAnimationFrame(()=>list.current?.querySelector<HTMLButtonElement>('.neural-map-row-name[aria-current=true]')?.focus());
  return()=>doc.removeEventListener('pointerdown',outside);
 },[open,ownerWindow]);
 const close=()=>{setOpen(false);trigger.current?.focus();};
 const save=(map:MapRow)=>{const name=draft.trim().replace(/\s+/g,' ').slice(0,80);if(name&&name!==map.name)onRename(map.id,name);setRenaming('');};
 return <div ref={root} className="neural-map-picker-root" onKeyDown={event=>{
  if(event.key!=='Escape'||!open)return;
  event.preventDefault();event.stopPropagation();if(renaming)setRenaming('');else if(asking)setAsking('');else close();
 }}>
  <button ref={trigger} type="button" className="neural-map-picker ge-side-button" data-map={activeId} aria-label={`Active Neural Map workspace: ${active?.shown||''}`} aria-expanded={open} aria-controls={open?id:undefined} onClick={()=>setOpen(value=>!value)}><span>{active?.shown}</span><ChevronDown size={13} aria-hidden="true"/></button>
  {open&&<div ref={list} id={id} role="group" aria-label="Maps" className="neural-map-list ge-side-surface" onKeyDown={event=>{
   if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
   const rows=[...event.currentTarget.querySelectorAll<HTMLButtonElement>('.neural-map-row-name')],at=rows.findIndex(row=>row===event.target);
   if(at<0)return;
   event.preventDefault();rows[(at+(event.key==='ArrowDown'?1:rows.length-1))%rows.length]?.focus();
  }}>
   {maps.map(map=><div key={map.id} className="neural-map-row" data-map={map.id} data-active={map.id===activeId||undefined}>
    {renaming===map.id?<form onSubmit={event=>{event.preventDefault();save(map);}}>
     <input autoFocus className="ge-field" aria-label={`New name for ${map.shown}`} value={draft} maxLength={80} onChange={event=>setDraft(event.target.value)} onFocus={event=>event.currentTarget.select()}/>
     <button type="submit" className="ge-btn ge-btn-icon" aria-label="Save name" title="Save name" disabled={!draft.trim()}><Check aria-hidden="true"/></button>
    </form>:<>
     <button type="button" className="neural-map-row-name" aria-current={map.id===activeId} onClick={()=>{close();if(map.id!==activeId)onSwitch(map.id);}}>{map.shown}</button>
     <span className="neural-map-row-tools">
      <button type="button" className="ge-btn ge-btn-icon" aria-label={`Rename ${map.shown}`} title="Rename" onClick={()=>{setAsking('');setDraft(map.name);setRenaming(map.id);}}><Pencil aria-hidden="true"/></button>
      {maps.length>1&&<button type="button" className="ge-btn ge-btn-icon" aria-label={`Delete ${map.shown}`} title="Delete" onClick={()=>setAsking(asking===map.id?'':map.id)}><Trash2 aria-hidden="true"/></button>}
     </span></>}
    {asking===map.id&&<div className="neural-map-row-ask" role="group" aria-label={`Confirm deleting ${map.shown}`}><p>Delete this map? Its records and saved builds stay in Unified Memory.</p>
     <button type="button" className="ge-btn ge-btn-small ge-btn-danger" onClick={()=>{setAsking('');onDelete(map.id);}}>Delete</button><button type="button" className="ge-btn ge-btn-small" onClick={()=>setAsking('')}>Cancel</button></div>}
   </div>)}
  </div>}
 </div>;
}
