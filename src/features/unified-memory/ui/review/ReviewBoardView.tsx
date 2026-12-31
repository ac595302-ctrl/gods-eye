import {useEffect,useRef,useState,type ReactNode} from 'react';
import {reviewHolds,type ReviewAnswer,type ReviewDecision,type ReviewSource} from '../../../../shared/reviewDecisions';
import {askFirst} from '../../../../shared/ui/askFirst';
import {ReviewPhoto} from './ReviewParts';
import ReviewStage from './ReviewStage';
import {answerReview,readReview,undoReview,useReview} from './reviewStore';
import {doneWords,shortWords,things} from './reviewWords';
import './reviewStage.css';

/** Memory Review, one decision after the other (22 Dec 2026): the decision, the last answer with Undo, and what comes
 * next. Global Feed shows it as Review; Unified Files opens the same view from its own list. */
export interface ReviewBoardViewProps{
 /** The record that a card, an alert or a list asked for: `article:<id>`, `record:<id>`. It is shown first. */
 focus?:string|null;
 onRead?(source:ReviewSource):void;onRecord?(objectId:string):void;
 /** The host's own way to add every waiting article (it runs in steps and can be stopped). */
 onAddAll?:{records:number;run():void};
 /** Shown when nothing is left: what the host has next. */
 finished?:ReactNode;
}
const plural=(n:number,one:string)=>`${n.toLocaleString('en-US')} ${one}${n===1?'':'s'}`;
const photoOf=(decision:ReviewDecision)=>decision.source?.imageUrl||decision.items.find(item=>item.imageUrl)?.imageUrl||decision.sides?.flatMap(side=>side.sources).find(source=>source.imageUrl)?.imageUrl;

export default function ReviewBoardView({focus,onRead,onRecord,onAddAll,finished}:ReviewBoardViewProps){
 const state=useReview(),{board,problems,answered,tally}=state,root=useRef<HTMLElement>(null);
 const [chosen,setChosen]=useState<string|null>(null);
 useEffect(()=>{setChosen(null);void readReview(focus?{focus}:{focus:null,ifOlderThan:15_000});},[focus]);
 const decisions=board?.decisions||[],index=Math.max(0,decisions.findIndex(decision=>chosen?decision.key===chosen:focus?reviewHolds(decision,focus):false)),current=decisions[index];
 // The next one takes the place of the one that was answered, so the order on screen is kept.
 const answer=(value:ReviewAnswer,options:{left:Set<string>;sourceOnly?:boolean;note?:string})=>{
  const next=decisions[index+1]||decisions[index-1];
  answerReview([current],value,doneWords(current,value,options.left.size),options);
  setChosen(next?.key||null);
 };
 const move=(step:number)=>{const next=decisions[index+step];if(next)setChosen(next.key);};
 const undo=()=>{const last=answered[answered.length-1];if(last){setChosen(last.decision.key);undoReview();}};
 const latest=useRef({move,undo});latest.current={move,undo};
 useEffect(()=>{
  const page=root.current?.ownerDocument;if(!page)return;
  const onKey=(event:KeyboardEvent)=>{
   const target=event.target as HTMLElement;
   if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey||!(target===page.body||root.current?.contains(target))||/^(TEXTAREA|SELECT)$/.test(target.tagName)||(target.tagName==='INPUT'&&(target as HTMLInputElement).type!=='checkbox')||target.isContentEditable)return;
   const key=event.key.toLowerCase(),step=key==='j'||key==='arrowright'?1:key==='k'||key==='arrowleft'?-1:0;
   if(step){event.preventDefault();latest.current.move(step);}else if(key==='z'&&!event.repeat){event.preventDefault();latest.current.undo();}
  };
  page.addEventListener('keydown',onKey);return()=>page.removeEventListener('keydown',onKey);
 },[]);
 // Everything the model read with a sentence from its article can be kept in one go. The person confirms the exact count.
 const alikeOnes=current?.kind==='statements'?decisions.filter(item=>item.kind==='statements').map(item=>({...item,items:item.items.filter(entry=>entry.quotes?.length)})).filter(item=>item.items.length):[];
 const records=alikeOnes.reduce((sum,item)=>sum+item.items.length,0);
 const keepAll=async()=>{
  if(!await askFirst({near:root.current,title:`Keep all ${things(alikeOnes[0],records)} from ${alikeOnes.length.toLocaleString('en-US')} articles?`,detail:'Each one has a sentence from its article, but you did not check them one by one. Undo takes all of them back.',yes:'Keep them all'}))return;
  answerReview(alikeOnes,'yes',doneWords({...alikeOnes[0],source:undefined,items:alikeOnes.flatMap(item=>item.items)},'yes',0,alikeOnes.length));setChosen(null);
 };
 const alike=current?.kind==='statements'&&alikeOnes.length>1?{count:alikeOnes.length,records,onAnswer:()=>void keepAll()}
  :current?.kind==='articles'&&onAddAll&&onAddAll.records>current.items.length?{count:1,records:onAddAll.records,onAnswer:onAddAll.run}:undefined;
 const last=answered[answered.length-1],strip=useRef<HTMLDivElement>(null),waiting=decisions.length,behind=board?board.behind.statements+board.behind.articles:0;
 useEffect(()=>{const row=strip.current,on=row?.querySelector<HTMLElement>('[aria-current]');if(row&&on)row.scrollLeft+=on.getBoundingClientRect().left-row.getBoundingClientRect().left-14;},[current?.key]);
 const decided=tally.yes+tally.no;
 return <section className="rv" data-review ref={root} aria-label="Decisions" aria-busy={state.loading||undefined}>
  <div className="sr-only" role="status" aria-live="polite">{last&&last.state!=='undoing'?last.words:''}{state.note}</div>
  {current?<ReviewStage decision={current} problems={problems} onAnswer={answer} onRead={onRead} onRecord={onRecord} alike={alike}/>
   :board?<div className="rv-finished"><h2>{decided?'All done':'Nothing waits for you'}</h2><p>{[tally.yes&&`${tally.yes.toLocaleString('en-US')} kept`,tally.no&&`${tally.no.toLocaleString('en-US')} left out`,tally.later&&`${tally.later.toLocaleString('en-US')} put off until tomorrow`].filter(Boolean).join(', ')||'What the app cannot decide alone appears here.'}{decided?'.':''}</p>{finished}</div>
   :state.error?<div className="rv-finished" data-testid="memory-review-load-error" role="alert"><h2>Review could not be read</h2><p>{state.error}</p><button type="button" className="ge-btn" onClick={()=>void readReview()}>Try again</button></div>
   :<div className="rv-reading" role="status">Reading what waits for you</div>}
  {board&&(waiting>0||last||board.later>0||state.note||state.error)&&<footer className="rv-foot">
   <div className="rv-last">
    {last&&<p className="rv-did">{last.words}</p>}
    {state.note&&<p>{state.note}</p>}
    {state.error&&<p role="alert">{state.error}<button type="button" className="rv-link" onClick={()=>void readReview()}>Try again</button></p>}
    <p>{last&&<button type="button" className="ge-btn ge-btn-small" aria-keyshortcuts="Z" onClick={undo}>Undo<kbd aria-hidden="true">Z</kbd></button>}
     {waiting>0&&<span data-testid="review-left">{`${plural(waiting,'decision')} left, ${plural(board.records+behind,'record')}`}</span>}
     {board.later>0&&<button type="button" className="rv-link" onClick={()=>void readReview({later:!state.withLater})}>{state.withLater?'Hide what you put off':`Show ${board.later.toLocaleString('en-US')} put off`}</button>}</p>
   </div>
   {waiting>1&&<div className="rv-next" ref={strip} role="group" aria-label="All decisions">{decisions.map(decision=>{const words=shortWords(decision),photo=photoOf(decision);
    return <button key={decision.key} type="button" aria-current={decision===current?'true':undefined} onClick={()=>setChosen(decision.key)}>{photo&&<ReviewPhoto src={photo}/>}<span><strong>{words.who}</strong><small>{words.what}</small></span></button>;})}</div>}
  </footer>}
 </section>;
}
