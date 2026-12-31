import React,{useRef,useState,type ReactNode,useLayoutEffect} from 'react';
import {PencilLine,Trash2} from 'lucide-react';
import LightArt from '../../../shared/ui/LightArt';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {dayLabel,inDays,percent} from './words';
import type {Outcome} from './client';

/** The question as a picture that the person can read and change: one line from today that divides into the answers.
 * Before a forecast each branch is a thin line; after it, a branch is as wide as its chance, so the picture is the
 * forecast. The branch ends are measured, because an answer with a long text is a taller row. */
const branch=(from:number,wide:number,to:number,end:number)=>`M0,${from}H30C62,${from} 58,${to} 100,${to}V${to+end}C58,${to+end} 62,${from+wide} 30,${from+wide}H0Z`;

function useRowMiddles(count:number){
 const list=useRef<HTMLOListElement>(null),ownerWindow=useOwnerWindow(),[middles,setMiddles]=useState<number[]>([]);
 useLayoutEffect(()=>{
  const box=list.current,Observer=(ownerWindow as Window&typeof globalThis).ResizeObserver;if(!box||typeof Observer==='undefined')return;
  const measure=()=>{const height=box.offsetHeight||1,next=[...box.children].map(row=>Math.round(((row as HTMLElement).offsetTop+(row as HTMLElement).offsetHeight/2)/height*1000)/10);
   setMiddles(current=>current.length===next.length&&current.every((value,index)=>value===next[index])?current:next);};
  const observer=new Observer(measure);observer.observe(box);for(const row of box.children)observer.observe(row);measure();
  return()=>observer.disconnect();
 },[count,ownerWindow]);
 return [list,Array.from({length:count},(_,index)=>middles.length===count?middles[index]:(index+.5)/count*100)] as const;
}

function Branches({middles,values,chosen}:{middles:number[];values?:number[];chosen:number}){
 if(!values)return <svg className="predictions-tree-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
  <path className="is-stem" d="M0,50H30"/>{middles.map((y,index)=><path key={index} d={`M30,50C62,50 58,${y} 100,${y}`}/>)}</svg>;
 const total=values.reduce((sum,value)=>sum+value,0)||1,stem=26;let at=50-stem/2;
 return <svg className="predictions-tree-river" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
  {values.map((value,index)=>{const wide=Math.max(.7,value/total*stem),from=at;at+=value/total*stem;return <path key={index} className={index===chosen?'is-chosen':undefined} d={branch(from,wide,middles[index]-wide/2,wide)}/>;})}
 </svg>;
}

/** One field of an answer, as a well with its name, so that it reads as something to change (owner, 23 Dec 2026: the flat
 * text "doesn't really imply that I can edit"). */
const oneLine=(text:string)=>text.replace(/\s*\n\s*/g,' ');
const AnswerField=({name,className,children}:{name:string;className:string;children:ReactNode})=><label className={`predictions-answer-field ${className}`}><span>{name}</span><span className="predictions-answer-well">{children}<PencilLine size={13} strokeWidth={1.5} aria-hidden="true"/></span></label>;

/** The answers of a question that is not asked yet. */
export function QuestionTree({outcomes,usual,horizon,head,onChange,onRemove,foot}:{outcomes:Outcome[];/** What settles an answer that has no text of its own. */usual(item:Outcome):string;horizon:string;head?:ReactNode;/** Absent when the answers come from dividing values. */onChange?(index:number,patch:Partial<Outcome>):void;onRemove?(index:number):void;foot?:ReactNode}){
 const [list,middles]=useRowMiddles(outcomes.length);
 return <section className="predictions-tree ge-card ge-card-clear" aria-label="The answers">
  {onChange&&<header className="predictions-tree-head"><h3>The answers</h3><p>Change any of them: its words, when it is right and who settles it.</p></header>}
  {head}
  {outcomes.length>0&&<div className="predictions-tree-body">
   <div className="predictions-tree-side"><LightArt className="predictions-tree-art" x={.46} y={.5} strength={.85} tilt={-.06} scale={.7}/><Branches middles={middles} chosen={-1}/></div>
   <ol ref={list} aria-label="Outcomes">{outcomes.map((item,index)=><li key={index} className={`predictions-answer${onChange?' is-open':''}`}>
    {onChange?<>
     <AnswerField name="Answer" className="is-name"><textarea className="predictions-answer-name" rows={1} aria-label={`Outcome ${index+1} name`} placeholder={`Answer ${index+1}`} value={item.label} maxLength={120} onChange={event=>onChange(index,{label:oneLine(event.target.value)})}/></AnswerField>
     <AnswerField name="It is right when" className="is-when"><textarea className="predictions-answer-when" aria-label={`Outcome ${index+1} is settled when`} rows={1} placeholder={usual(item)||'Write the name of this answer'} value={item.criterion} maxLength={600} onChange={event=>onChange(index,{criterion:event.target.value})}/></AnswerField>
     <AnswerField name="Settled by" className="is-source"><textarea rows={1} aria-label={`Outcome ${index+1} settling source`} placeholder="official statement or news" value={item.resolvingSourceKind} maxLength={120} onChange={event=>onChange(index,{resolvingSourceKind:oneLine(event.target.value)})}/></AnswerField>
     {onRemove&&outcomes.length>2&&<button type="button" className="predictions-icon-button" aria-label={`Remove outcome ${index+1}`} onClick={()=>onRemove(index)}><Trash2 size={15} strokeWidth={1.5} aria-hidden="true"/></button>}
    </>:<><strong className="predictions-answer-name">{item.label}</strong><p>{item.criterion}</p></>}
   </li>)}</ol>
  </div>}
  <p className="predictions-tree-ends"><span>Today</span><span>{dayLabel(horizon)}, {inDays(horizon)}</span></p>
  {foot}
 </section>;
}

/** The forecast: the chosen answer with its number, and every other one, on branches as wide as their chances. */
export function ForecastTree({outcomes,values,chosen,horizon,happened,children}:{outcomes:Outcome[];values?:Record<string,number>;chosen:string;horizon:string;happened?:string;children?:ReactNode}){
 const [list,middles]=useRowMiddles(outcomes.length);
 return <div className="predictions-verdict">
  <div className="predictions-tree-body">
   <div className="predictions-tree-side"><Branches middles={middles} values={values&&outcomes.map(item=>values[item.id]||0)} chosen={outcomes.findIndex(item=>item.id===chosen)}/></div>
   <ol ref={list} aria-label="Answers">{outcomes.map(item=>{const lead=item.id===chosen;return <li key={item.id} className={`predictions-answer${lead?' is-chosen predictions-verdict-head':''}`}>
    <div>{lead&&<span className="predictions-verdict-label">Predicted</span>}<strong className="predictions-answer-name">{item.label}</strong>{happened===item.id&&<em>This happened</em>}<p>{item.criterion}</p></div>
    {values&&<b className="ge-figure">{percent(values[item.id]||0)}</b>}
   </li>;})}</ol>
  </div>
  <p className="predictions-tree-ends"><span>The day it was asked</span><span>{dayLabel(horizon)}, {inDays(horizon)}</span></p>
  {children}
 </div>;
}

/** The same picture, small, for a card in the list. */
export function SmallTree({values,chosen}:{values:number[];chosen:number}){
 return <div className="predictions-small-tree"><Branches middles={values.map((_,index)=>(index+.5)/values.length*100)} values={values} chosen={chosen}/></div>;
}
