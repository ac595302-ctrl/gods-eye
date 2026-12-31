import {useEffect, useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';

/** Keep large retained cells readable without laying out megabytes of text at
 * once. Source content remains complete; review jumps to the exact quoted part. */
export default function SourceCell({value,quote,location}:{value:string|number|boolean|null;quote?:string;location:string}) {
  const text=value===null?'':String(value),size=2000;
  const [offset,setOffset]=useState(0);
  useEffect(()=>{const at=quote?text.indexOf(quote):-1;setOffset(at>=0?Math.max(0,Math.min(at-80,text.length-size)):0);},[text,quote]);
  if(value===null||value==='')return <span className="analytics-missing-value">Empty</span>;
  if(text.length<=size)return <>{text}</>;
  return <div className="analytics-cell-excerpt"><span>{text.slice(offset,offset+size)}</span><div><small>First part of the cell · the original has it all</small><button aria-label={'Previous part of '+location} disabled={!offset} onClick={()=>setOffset(value=>Math.max(0,value-size))}><ChevronLeft size={12}/></button><button aria-label={'Next part of '+location} disabled={offset+size>=text.length} onClick={()=>setOffset(value=>value+size)}><ChevronRight size={12}/></button></div></div>;
}
