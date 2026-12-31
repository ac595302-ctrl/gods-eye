import React,{useState} from 'react';
import {AlertCircle,ChevronRight,Loader2,Trash2} from 'lucide-react';
import {PictureHeader,SectionHead} from '../../../shared/ui/hubParts';
import {SmallTree} from './AnswerTree';
import {dateLabel,dayLabel,daysUntil,inDays,percent} from './words';
import type {Attention,Summary} from './client';

/** The predictions that were made, as cards that show their answer and how wide it is. First what needs the person. */
export function PredictionList({list,error,attention,onOpen,onAsk,onDelete}:{list:Summary[]|null;error:string;attention:Attention|null;onOpen(id:string):void;onAsk():void;onDelete(question:string,recordIds:string[]):void}){
 const all=list||[],waiting=all.filter(item=>item.status==='committed'&&!item.resolved&&!item.supersededBy),settled=all.filter(item=>item.resolved),rest=all.filter(item=>!waiting.includes(item)&&!settled.includes(item));
 const cards=(title:string,items:Summary[])=>items.length>0&&<CardGroup key={title} title={title} items={items} onOpen={onOpen} onDelete={onDelete}/>;
 return <div className="predictions-list">
  {error&&<p className="predictions-error" role="alert">{error}</p>}
  {!list&&!error&&<p className="predictions-muted ge-late" role="status"><Loader2 className="predictions-spin" size={14} aria-hidden="true"/>Reading your predictions…</p>}
  {list&&!all.length&&!error&&<PictureHeader className="predictions-none" art="leaves" at="50% 30%" title="No predictions yet" lead="Ask a question about the future. Its answer, its reasons and its score are kept here."><button type="button" className="ge-btn ge-btn-primary" onClick={onAsk}>Ask a question</button></PictureHeader>}
  {!!attention?.items.length&&<section className="predictions-attention" aria-label="Needs attention"><SectionHead title="Needs attention"/>
   <ul className="ge-card ge-rows">{attention.items.map(item=><li key={item.predictionId}><button type="button" onClick={()=>onOpen(item.predictionId)}><AlertCircle size={18} strokeWidth={1.5} aria-hidden="true"/><span><strong>{item.question}</strong>{item.reasons.map((reason,index)=><small key={index} className={`is-${reason.kind}`}>{reason.text}</small>)}</span><ChevronRight size={17} strokeWidth={1.5} aria-hidden="true"/></button></li>)}</ul></section>}
  {cards('Waiting for the day',waiting)}
  {cards('Settled',settled)}
  {cards('Earlier versions and stopped runs',rest)}
 </div>;
}

const STEP=24;
/** One group. The first cards are drawn; the others are one press away, so a long history opens as fast as a short one. */
function CardGroup({title,items,onOpen,onDelete}:{title:string;items:Summary[];onOpen(id:string):void;onDelete(question:string,recordIds:string[]):void}){
 const [shown,setShown]=useState(STEP);
 return <section aria-label={title}><SectionHead title={title}/><ul className="predictions-grid">{items.slice(0,shown).map(item=><li key={item.predictionId}><PredictionCard item={item} onOpen={onOpen}/>{!!item.recordIds?.length&&<button type="button" className="ge-btn ge-btn-icon predictions-card-delete" aria-label={`Delete “${item.question}”`} title="Move to the Recycle Bin" onClick={()=>onDelete(item.question,item.recordIds!)}><Trash2 strokeWidth={1.5} aria-hidden="true"/></button>}</li>)}</ul>
  {items.length>shown&&<button type="button" className="ge-btn" onClick={()=>setShown(count=>count+STEP)}>{`Show ${Math.min(STEP,items.length-shown)} more of ${items.length}`}</button>}</section>;
}

function PredictionCard({item,onOpen}:{item:Summary;onOpen(id:string):void}){
 const committed=item.status==='committed',answers=item.answers||[],chosen=Math.max(0,answers.findIndex(answer=>answer.id===item.outcome));
 return <button type="button" className="predictions-list-item ge-card" onClick={()=>onOpen(item.predictionId)}>
  {committed&&answers.length>1?<SmallTree values={answers.map(answer=>answer.value)} chosen={chosen}/>:<span className="predictions-small-tree" aria-hidden="true"/>}
  <span className="predictions-card-answer">{committed?<><b className="ge-figure">{percent(item.probability)||item.outcomeLabel}</b><span>{typeof item.probability==='number'?item.outcomeLabel||item.outcome:'No chance was given'}</span></>:<span>{item.status==='rejected'?'Rejected':item.status.charAt(0).toUpperCase()+item.status.slice(1)}</span>}</span>
  <strong className="predictions-list-question">{item.question}</strong>
  <span className="predictions-list-meta">{item.resolved?`Asked ${dateLabel(item.createdAt)}`:item.horizon&&committed&&!item.supersededBy?(daysUntil(item.horizon)<0?`The day was ${dayLabel(item.horizon)}`:`${dayLabel(item.horizon)}, ${inDays(item.horizon)}`):`Asked ${dateLabel(item.createdAt)}`}{item.about?.length?`. About ${item.about.join(', ')}`:''}</span>
  <span className="predictions-list-tags">
   {item.resolved&&<span className={`predictions-tag ${item.resolved.correct?'is-right':'is-wrong'}`}>{item.resolved.correct?'Correct':'Missed'}</span>}
   {item.attention?.includes('due')&&<span className="predictions-tag is-new" title="The settle date has passed">Due</span>}
   {!!item.newEvidence&&<span className="predictions-tag is-new" title="Evidence learned since this prediction">{item.newEvidence} new</span>}
   {item.supersededBy&&<span className="predictions-tag is-muted">Updated</span>}
   {!item.available&&<span className="predictions-tag is-muted">Unavailable</span>}
  </span>
 </button>;
}
