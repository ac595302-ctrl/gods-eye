import {useLayoutEffect,useRef,useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {useBoxWidth} from '../../../../platform/windows/useBoxWidth';
import {Options,Word} from '../../../automation/ui/Words';
import '../../../automation/ui/flows.css';
import {fitTools} from './fitTools';
import {INVESTIGATE_TOOLS,type InvestigatePane} from './tools';

export default function ToolRow({pane,onPane}:{pane:InvestigatePane;onPane(pane:InvestigatePane):void}){
 const [box,room]=useBoxWidth(960,120),ruler=useRef<HTMLDivElement>(null),[sizes,setSizes]=useState<number[]|null>(null),open=Math.max(0,INVESTIGATE_TOOLS.findIndex(item=>item.id===pane));
 // Read again with each new width: the letters are not the same size in a small window.
 useLayoutEffect(()=>{
  const read=()=>{const now=[...ruler.current?.children||[]].map(node=>Math.ceil(node.getBoundingClientRect().width/(ruler.current!.getBoundingClientRect().width/ruler.current!.offsetWidth||1)));setSizes(old=>old&&old.length===now.length&&old.every((value,index)=>value===now[index])?old:now);};
  read();let current=true;void ruler.current?.ownerDocument.fonts?.ready.then(()=>{if(current&&ruler.current)read();});return()=>{current=false;};
 },[room]);
 const widths=sizes?.slice(0,-1),shown=widths?.length&&widths.some(Boolean)?fitTools(widths,room,sizes!.at(-1)!,open):INVESTIGATE_TOOLS.map((_tool,index)=>index),rest=shown.length<INVESTIGATE_TOOLS.length;
 return <><nav className="inv-strip" aria-label="Investigation tools">
   <div className="inv-strip-line" ref={box}>
    {shown.map(index=>{const item=INVESTIGATE_TOOLS[index];return <button key={item.id} type="button" aria-label={item.name} aria-current={item.id===pane?'page':undefined} onClick={()=>onPane(item.id)}>{item.short}</button>;})}
    {rest&&<Word label="All look-up tools" className="inv-strip-all" text={<>All tools<ChevronDown size={14} aria-hidden="true"/></>} panel={close=><Options label="All look-up tools" value={pane} onPick={value=>{close();onPane(value);}} options={INVESTIGATE_TOOLS.map(item=>({value:item.id,label:item.name,text:item.brief}))}/>}/>}
   </div>
   <div className="inv-strip-ruler" ref={ruler} aria-hidden="true">{INVESTIGATE_TOOLS.map(item=><span key={item.id}>{item.short}</span>)}<span>All tools<ChevronDown size={14}/></span></div>
  </nav>
  <div className="inv-tool-choice"><select aria-label="Investigation tool" value={pane} onChange={event=>onPane(event.target.value as InvestigatePane)}>{INVESTIGATE_TOOLS.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></div></>;
}
