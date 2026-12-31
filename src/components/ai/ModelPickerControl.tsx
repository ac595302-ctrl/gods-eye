import React,{useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown} from 'lucide-react';
import {useOwnerWindow} from '../../platform/windows/ownerWindow';
import {useLiquidLens} from '../../shared/ui/liquidLens';

/** One popover owner for research and API catalogs: viewport placement, Escape,
 * outside click, disabled state and focus return. Callers own selection/run data. */
export default function ModelPickerControl({label,dialogLabel=label,selection,disabled=false,children,onOpenChange,openRequest=0,onIntent}:{
 label:string;dialogLabel?:string;selection:string;disabled?:boolean;
 /** `requested`: `openRequest` opened it ("All models"), not the chip. */
 children(close:()=>void,requested:boolean):React.ReactNode;onOpenChange?(open:boolean):void;openRequest?:number;
 /** The pointer or focus reached the chip: a caller fetches what the popover needs. */
 onIntent?():void;
}){
 const [open,setOpen]=useState(false),[position,setPosition]=useState<React.CSSProperties>({left:12,top:12});
 const requested=useRef(false);
 const ownerWindow=useOwnerWindow();
 const trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null),id=useId(),listener=useRef(onOpenChange);listener.current=onOpenChange;
 useLiquidLens(panel,open);
 const close=()=>{setOpen(false);trigger.current?.focus({preventScroll:true});};
 useEffect(()=>{listener.current?.(open);},[open]);
 useEffect(()=>{if(openRequest&&!disabled){requested.current=true;setOpen(true);}},[openRequest]);
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 useLayoutEffect(()=>{
  if(!open)return;
  // The popup is an extension of its chip (owner, 16 Dec 2026: it "pops up in the most random spots"). The side is
  // chosen once when it opens; that edge stays on the chip while the content grows away from it (reasoning -> models).
  let side:'up'|'down'|null=null;
  const measure=()=>{const anchor=trigger.current?.getBoundingClientRect(),popup=panel.current?.getBoundingClientRect();if(!anchor||!popup)return;
   const height=ownerWindow.innerHeight,width=ownerWindow.innerWidth,above=anchor.top-18,below=height-anchor.bottom-18;
   side??=above>=Math.min(popup.height,360)||above>below?'up':'down';
   const left=Math.max(12,Math.min(anchor.left,width-popup.width-12));
   const next={left,...(side==='up'?{top:'auto',bottom:height-anchor.top+6,maxHeight:Math.min(460,Math.max(160,above))}:{top:anchor.bottom+6,bottom:'auto',maxHeight:Math.min(460,Math.max(160,below))}),['--ge-popover-origin' as string]:side==='up'?'0% 100%':'0% 0%'} as React.CSSProperties;
   setPosition(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);};
  measure();const resize=typeof ResizeObserver==='function'?new ResizeObserver(measure):null;if(panel.current)resize?.observe(panel.current);ownerWindow.addEventListener('resize',measure);ownerWindow.addEventListener('scroll',measure,true);
  return()=>{resize?.disconnect();ownerWindow.removeEventListener('resize',measure);ownerWindow.removeEventListener('scroll',measure,true);};
 },[open,ownerWindow]);
 useEffect(()=>{if(!open)return;const outside=(event:PointerEvent)=>{const target=event.target as Node;if(!trigger.current?.contains(target)&&!panel.current?.contains(target))setOpen(false);};const doc=ownerWindow.document;doc.addEventListener('pointerdown',outside);return()=>doc.removeEventListener('pointerdown',outside);},[open,ownerWindow]);
 return <div className="research-catalog-control">
  <button ref={trigger} type="button" className="research-catalog-trigger" aria-label={label} aria-expanded={open} aria-controls={open?id:undefined} aria-haspopup="dialog" disabled={disabled} onPointerEnter={onIntent} onFocus={onIntent} onClick={()=>{requested.current=false;setOpen(value=>!value);}}><span>{selection}</span><ChevronDown size={13}/></button>
  {open&&createPortal(<div ref={panel} id={id} role="dialog" aria-label={dialogLabel} className="research-catalog-popover" style={position} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}if(event.key==='Tab'){event.stopPropagation();const items=[...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')||[])].filter(item=>item.getClientRects().length),first=items[0],last=items.at(-1);if(event.shiftKey&&ownerWindow.document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&ownerWindow.document.activeElement===last){event.preventDefault();first?.focus();}}}}>{children(close,requested.current)}</div>,ownerWindow.document.body)}
 </div>;
}
