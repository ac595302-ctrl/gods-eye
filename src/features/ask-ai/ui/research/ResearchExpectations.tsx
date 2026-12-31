import React from 'react';
import { numberOfSource, useSourceNumbers } from './sourceNumbers';
import type {ResearchCitation} from '../../../../shared/externalResearch';
import {checkIntelExpectations, watchPredictionDraft} from '../../../../shared/intelExpectations';
import {useAppStore} from '../../../../store/useAppStore';

const RESULT={confirmed:'Found',contradicted:'Contradicted',not_found:'Not found',untested:'Not checked'} as const;
const KIND={expect:'Expected to find',absent:'Expected not to find',falsifier:'Would prove it wrong'} as const;

const shortDay=(day:string)=>new Date(`${day}T12:00:00`).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});

/** What a person can do after the answer, on the page and without a box: the next questions go into the composer of this
 * same chat (not sent), a sign to watch opens a Predictions draft (no model call). What the model had expected to find,
 * and what it found, opens from one line: it explains the search, not the subject. */
export default function ResearchExpectations({code,citations,onOpenCitation}:{code:string;citations:ResearchCitation[];onOpenCitation:(citation:ResearchCitation)=>void}){
 const numbers=useSourceNumbers();
 const openWindow=useAppStore(state=>state.openWindow);
 const checked=checkIntelExpectations(code,citations);
 if('error' in checked)return <p className="research-expectations-error" role="note">{checked.error}</p>;
 const {expectations,next=[],watch=[]}=checked.value,byId=new Map(citations.map(item=>[item.id,item]));
 const draft=(event:React.MouseEvent<HTMLButtonElement>,question:string)=>{
  // Dispatch to the chat that owns this answer; it fills its composer and does not send.
  event.currentTarget.closest('.research-panel')?.dispatchEvent(new CustomEvent('godseye:research-draft',{detail:{question}}));
 };
 const count=(result:keyof typeof RESULT)=>expectations.filter(item=>item.result===result).length;
 const summary=(Object.keys(RESULT) as Array<keyof typeof RESULT>).filter(count).map(result=>`${count(result)} ${RESULT[result].toLowerCase()}`).join(', ');
 return <section className="research-expectations" aria-label="Expected and found">
  {next.length>0&&<div className="research-expectations-next"><h4>Ask next</h4>
   {next.map((item,index)=><button key={index} type="button" title={item.why||'Put this question in the composer'} onClick={event=>draft(event,item.question)}>{item.question}</button>)}</div>}
  {watch.length>0&&<div className="research-expectations-watch"><h4>Watch for</h4>
   {watch.map((item,index)=><div key={index} className="research-expectations-watch-row"><span>{item.indicator}{item.by&&<small> · by {shortDay(item.by)}</small>}</span>
    <button type="button" aria-label={`Predict: ${item.indicator}`} onClick={()=>openWindow('predictions','Predictions',watchPredictionDraft(item),{width:1200,height:800})}>Predict</button></div>)}</div>}
  <details className="research-explored-sources"><summary>What the model expected · {summary}</summary>
   <p>Written before the deeper search and checked by the model itself, not by the app.</p>
   <ul className="research-expectations-list">{expectations.map((item,index)=><li key={index} data-result={item.result} data-unsupported={item.unsupported||undefined}>
    <span className="research-expectations-result">{RESULT[item.result]}</span>
    <span className="research-expectations-text"><small>{KIND[item.kind]}</small>{item.text}
     {(item.citationIds||[]).filter(id=>byId.has(id)).map(id=>{const shown=numberOfSource(numbers,byId.get(id)!)??id.slice(1);return <button key={id} type="button" className="research-inline-citation" aria-label={`Open source ${shown}: ${byId.get(id)!.title}`} title={byId.get(id)!.title} onClick={()=>onOpenCitation(byId.get(id)!)}>{shown}</button>;})}
     {item.unsupported&&<em className="research-expectations-flag">No matching source receipt for this result</em>}</span></li>)}</ul></details>
 </section>;
}
