import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import type {ReviewAnswer,ReviewDecision,ReviewItem,ReviewSide,ReviewSource} from '../../../../shared/reviewDecisions';
import PublisherMark from '../../../global-feed/ui/PublisherMark';
import {ReviewPhoto,SourceLine,articleOf} from './ReviewParts';
import AssetIdentity from '../../../stock-desk/ui/components/AssetIdentity';
import {keepReviewDraft,reviewDraft} from './reviewStore';
import {things,reviewWords} from './reviewWords';

/** One decision of Memory Review: its evidence at the left, the question and the answers at the right. The same part
 * serves Global Feed's Review and Unified Files. It holds no data: ticks and the note belong to the decision on screen. */
export interface ReviewStageProps{
 decision:ReviewDecision;problems:Record<string,string>;
 onAnswer(answer:ReviewAnswer,options:{left:Set<string>;sourceOnly?:boolean;note?:string}):void;
 onRead?(source:ReviewSource):void;onRecord?(objectId:string):void;
 /** Answers every decision like this one; the host asks first. */
 alike?:{count:number;records:number;onAnswer():void};
 children?:ReactNode;
}

const Read=({source,onRead,children='Read the article'}:{source:ReviewSource;onRead?:ReviewStageProps['onRead'];children?:ReactNode})=>source.url
 ?onRead?<button type="button" className="rv-link" onClick={()=>onRead(source)}>{children}</button>:<a className="rv-link" href={source.url} target="_blank" rel="noreferrer">{children}</a>:null;

function Side({side,onRead,onRecord}:{side:ReviewSide;onRead?:ReviewStageProps['onRead'];onRecord?:ReviewStageProps['onRecord']}){
 const photo=side.sources.find(source=>source.imageUrl)?.imageUrl;
 return <section className="rv-side">
  {photo&&<div className="rv-side-photo"><ReviewPhoto src={photo} eager/></div>}
  <h3>{side.label}</h3>
  {side.summary&&<p>{side.summary}</p>}
  {side.sources.length>0&&<ul>{side.sources.map((source,index)=><li key={index}>{source.url&&onRead?<button type="button" className="rv-title" onClick={()=>onRead(source)}>{source.title}</button>:<span className="rv-title">{source.title}</span>}<SourceLine source={source}/></li>)}</ul>}
  <footer><span>{side.links.toLocaleString('en-US')} {side.links===1?'link':'links'} in Memory</span>{onRecord&&<button type="button" className="rv-link" onClick={()=>onRecord(side.objectId)}>Open</button>}</footer>
 </section>;
}

export default function ReviewStage({decision,problems,onAnswer,onRead,onRecord,alike,children}:ReviewStageProps){
 const kept=reviewDraft(decision.key);
 const [left,setLeft]=useState<Set<string>>(()=>kept?.left||new Set()),[sourceOnly,setSourceOnly]=useState(kept?.sourceOnly||false),[note,setNote]=useState(kept?.note||''),[noting,setNoting]=useState(Boolean(kept?.note));
 const list=useRef<HTMLDivElement>(null),field=useRef<HTMLInputElement>(null);
 // The next decision starts as it was left (at first with every record ticked) and at the top of its list, before it is painted.
 const [shown,setShown]=useState(decision.key);
 if(shown!==decision.key){setShown(decision.key);setLeft(kept?.left||new Set());setNoting(Boolean(kept?.note));setNote(kept?.note||'');setSourceOnly(kept?.sourceOnly||false);}
 useEffect(()=>{if(shown===decision.key)keepReviewDraft(decision.key,{left,sourceOnly,note});},[decision.key,shown,left,sourceOnly,note]);
 useEffect(()=>{if(list.current)list.current.scrollTop=0;},[decision.key]);
 useEffect(()=>{if(noting)field.current?.focus();},[noting]);
 const out=useMemo(()=>new Set([...left].filter(ref=>decision.items.some(item=>item.ref===ref))),[left,decision.items]);
 const words=reviewWords(decision,out.size),none=out.size===decision.items.length;
 const toggle=(ref:string)=>setLeft(current=>{const next=new Set(current);if(!next.delete(ref))next.add(ref);return next;});
 const answer=(value:ReviewAnswer)=>onAnswer(value==='yes'&&none?'no':value,{left:value==='yes'&&!none?out:new Set(),sourceOnly,note:note.trim()||undefined});
 // Keys: Y yes, N no, L later. They answer for this decision wherever the focus is in Review, except in a field.
 const latest=useRef(answer);latest.current=answer;
 const root=useRef<HTMLElement>(null);
 useEffect(()=>{
  const page=root.current?.ownerDocument;if(!page)return;
  const onKey=(event:KeyboardEvent)=>{
   const target=event.target as HTMLElement,host=root.current?.closest('[data-review]')||root.current;
   if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey||event.repeat||!(target===page.body||host?.contains(target))||/^(TEXTAREA|SELECT)$/.test(target.tagName)||(target.tagName==='INPUT'&&(target as HTMLInputElement).type!=='checkbox')||target.isContentEditable)return;
   const key=event.key.toLowerCase(),value=key==='y'?'yes':key==='n'?'no':key==='l'?'later':null;
   if(!value)return;
   event.preventDefault();latest.current(value==='yes'&&reviewWords(decision).main==='no'?'no':value);
  };
  page.addEventListener('keydown',onKey);return()=>page.removeEventListener('keydown',onKey);
 },[decision]);
 const many=decision.items.length>1,source=decision.source,photos=decision.kind==='articles'||decision.kind==='failed';
 const row=(item:ReviewItem,body:ReactNode)=>{
  const off=out.has(item.ref),problem=problems[item.ref];
  return <li key={item.ref} data-out={off||undefined}>
   {many&&decision.kind!=='impossible-links'?<label><input type="checkbox" checked={!off} onChange={()=>toggle(item.ref)} aria-label={item.text}/><span className="rv-row">{body}</span></label>:<div className="rv-row">{body}</div>}
   {item.objectId&&onRecord&&decision.kind!=='links'&&<button type="button" className="rv-link rv-open" aria-label={`Open the record: ${item.text}`} onClick={()=>onRecord(item.objectId!)}>Open</button>}
   {problem&&<p className="rv-problem" role="alert">{problem}</p>}
  </li>;
 };
 const body=decision.kind==='pair'?<div className="rv-sides">{decision.sides!.map(side=><Side key={side.objectId} side={side} onRead={onRead} onRecord={onRecord}/>)}</div>
  :<ul className="rv-items" data-kind={decision.kind} data-few={decision.items.length<3||undefined} data-photos={photos&&decision.items.some(item=>item.imageUrl)||undefined}>{decision.items.map(item=>row(item,
   decision.kind==='statements'?<><strong>{item.text}</strong>{item.quotes?.map((quote,index)=><q key={index}>{quote}</q>)}{!item.quotes&&<small>No sentence was saved for this one.</small>}{item.note&&<small>{item.note}</small>}</>
   :decision.kind==='companies'?<><AssetIdentity symbol={item.note||item.text} website={item.url}/><span className="rv-company"><strong>{item.text}</strong><small>{[item.note,item.url?.replace(/^https?:\/\/(www\.)?|\/.*$/g,'')].filter(Boolean).join(' · ')}</small></span></>
   :photos?<>{item.imageUrl&&<span className="rv-thumb"><ReviewPhoto src={item.imageUrl}/></span>}<span className="rv-article"><strong>{item.text}</strong><SourceLine source={{title:item.text,publisher:decision.kind==='failed'?item.note||'':'',publishedAt:item.publishedAt,url:item.url}}/>{!many&&item.quotes?.map((quote,index)=><span key={index} className="rv-summary">{quote}</span>)}</span></>
   :<><strong>{item.text}</strong>{item.quotes?.map((quote,index)=><q key={index}>{quote}</q>)}{item.note&&<small>{item.note}</small>}</>))}</ul>;
 return <article className="rv-stage" ref={root} data-kind={decision.kind} data-photo={Boolean(source?.imageUrl)||undefined} aria-label={words.question}>
  {source&&<div className="rv-story">
   {source.imageUrl&&<div className="rv-photo"><ReviewPhoto src={source.imageUrl} eager/></div>}
   <div className="rv-story-text"><SourceLine source={source}/><h3>{source.title}</h3><Read source={source} onRead={onRead}/></div>
  </div>}
  <div className="rv-ask">
   <h2>{words.question}</h2>
   {photos&&decision.about&&decision.kind==='articles'&&<p className="rv-about"><PublisherMark article={articleOf({title:decision.about,publisher:decision.about,url:decision.items[0]?.url})} withName/></p>}
   {decision.reasons&&decision.reasons.length>0&&<p className="rv-about">{decision.reasons.join('. ')}.</p>}
   <div className="rv-evidence" ref={list} tabIndex={-1}>{body}</div>
   {noting&&<div className="ge-field rv-note"><input ref={field} value={note} maxLength={1000} onChange={event=>setNote(event.target.value)} aria-label="Note for the record's history" placeholder="Why, for the record" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setNoting(false);setNote('');}}}/></div>}
   <div className="rv-answers">
    {words.main==='yes'&&<button type="button" className="ge-btn ge-btn-primary" aria-keyshortcuts="Y" onClick={()=>answer('yes')}>{none?words.no:words.yes}<kbd aria-hidden="true">Y</kbd></button>}
    <button type="button" className={words.main==='no'?'ge-btn ge-btn-primary':'ge-btn'} aria-keyshortcuts="N" onClick={()=>answer('no')}>{words.no}<kbd aria-hidden="true">N</kbd></button>
    <button type="button" className="ge-btn" aria-keyshortcuts="L" title="Ask again tomorrow at 9:00" onClick={()=>answer('later')}>Later<kbd aria-hidden="true">L</kbd></button>
   </div>
   <div className="rv-under">
    <p className="rv-effect">{decision.kind==='articles'&&sourceOnly?'Only the text is kept.':words.effect}</p>
    {decision.kind==='articles'&&<label><input type="checkbox" checked={sourceOnly} onChange={event=>setSourceOnly(event.target.checked)}/>Text only, no people or places</label>}
    {alike&&<button type="button" className="rv-link" onClick={alike.onAnswer}>{decision.kind==='statements'?`Keep all ${things(decision,alike.records)} from ${alike.count.toLocaleString('en-US')} articles`:`Add all ${things(decision,alike.records)}`}</button>}
    {!noting&&<button type="button" className="rv-link" onClick={()=>setNoting(true)}>Add a note</button>}
   </div>
   {children}
  </div>
 </article>;
}
