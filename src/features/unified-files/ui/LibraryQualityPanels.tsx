import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import React,{Suspense,useEffect,useId,useRef,useState} from 'react';
import { ChevronDown } from 'lucide-react';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import { lazy } from '../../../platform/lazyView';
const RemovedRecords=lazy(()=>import('./RemovedRecords'));
const DataHealth=lazy(()=>import('./DataHealth'));
const AttentionList=lazy(()=>import('../../unified-memory/ui/attention/AttentionList'));

type Panel='attention'|'removed'|'health';
const LABELS:Record<Panel,string>={attention:'Needs attention',removed:'Removed from Memory',health:'Data health'};
const isPanel=(value:unknown):value is Panel=>value==='attention'||value==='removed'||value==='health';
/** The library's quality panels: what needs attention, what was removed, and data health with coverage by type.
 * The three names sit beside the search; the open panel takes a row of its own under them, one at a time. Loaded after
 * the collection paints; an attention item opens its record or another panel here. */
export default function LibraryQualityPanels({initial,launch,coverage,onSelect,onRestored}:{initial?:string;launch?:unknown;coverage?:{type?:string;key?:string};onSelect(id:string,focus?:string):void;onRestored():void}){
 const [open,setOpen]=useState<Panel|null>(isPanel(initial)?initial:null);
 const [focus,setFocus]=useState(coverage);
 const panelId=useId();
 const [menu,setMenu]=useState(false),menuRoot=useRef<HTMLDivElement>(null);
 useCloseOnOutside(menuRoot,menu,()=>setMenu(false));
 // A later launch into the same window opens its panel again, also after it was closed here.
 useEffect(()=>{if(isPanel(initial))setOpen(initial);},[launch]);
 return <>
   {/* With little width the three names wait behind one button, so they take no row of their own. */}
   <div className="unified-library-checks" ref={menuRoot} data-menu={menu||undefined}>
    <button type="button" className="unified-library-checks-open" aria-expanded={menu} aria-haspopup="true" onClick={()=>setMenu(value=>!value)}>Checks<ChevronDown size={14} aria-hidden="true"/></button>
    <div role="group" aria-label="Library checks">
     {(Object.keys(LABELS) as Panel[]).map(panel=><button key={panel} type="button" aria-expanded={open===panel} aria-controls={panelId} onClick={()=>{setMenu(false);setOpen(current=>current===panel?null:panel);}}>{LABELS[panel]}</button>)}
    </div>
   </div>
  {open&&<div id={panelId} className={'unified-library-quality-panel'+(open==='attention'?' unified-library-attention':'')}>
   {open==='attention'&&<Suspense fallback={<p>Checking what needs attention…</p>}>
    <AttentionList host={{openRecord:onSelect,openPanel:(panel,detail)=>{if(panel==='health')setFocus(detail?.type?{type:detail.type,key:detail.key}:undefined);if(isPanel(panel))setOpen(panel);}}}/></Suspense>}
   {open==='removed'&&<Suspense fallback={<LoadingSkeleton label="Reading removed records" count={3} height={40} />}><RemovedRecords onRestored={onRestored}/></Suspense>}
   {open==='health'&&<Suspense fallback={<p>Checking data health…</p>}>
    <DataHealth key={focus?`${focus.type}:${focus.key}`:'all'} initialCoverage={focus} onSelect={id=>onSelect(id)}/></Suspense>}
  </div>}
 </>;
}
