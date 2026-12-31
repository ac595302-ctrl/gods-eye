import {noJson} from '../../../../shared/noJson';
import {useSyncExternalStore} from 'react';
import {REVIEW_STEP,reviewHolds,type ReviewAnswer,type ReviewAnswerInput,type ReviewBoard,type ReviewDecision,type ReviewItem,type ReviewOutcome,type ReviewReceipt} from '../../../../shared/reviewDecisions';
import {notifyWorldMemoryRevoked} from '../../runtime/worldMemoryInvalidation';

/** Memory Review in the page (22 Dec 2026). The board stays here while the window is open, so Review opens with what it
 * showed last and reads it again behind that. An answer takes its decision off the board at once and is sent in steps, in
 * order; an answer that Memory refuses puts its records back with the reason. Undo takes back the last answer, then the one
 * before it. Everything here is a view: the records and their history are the only store. Bounds: one board, 60 answers. */
export interface Answered{id:number;decision:ReviewDecision;/** What was done, in words: "Kept 9 statements from BBC News". */words:string;answers:ReviewAnswerInput[];receipts:ReviewReceipt[];state:'sending'|'done'|'undoing'}
export interface ReviewState{
 board:ReviewBoard|null;loading:boolean;error:string;
 /** Why a record came back, by its reference. */
 problems:Record<string,string>;
 answered:Answered[];
 /** What was decided since the window opened, for the closing words. */
 tally:Record<ReviewAnswer,number>;
 note:string;
 /** What was put off to a later day is on the board too. */
 withLater:boolean;
}
const EMPTY:ReviewState={board:null,loading:false,error:'',problems:{},answered:[],tally:{yes:0,no:0,later:0},note:'',withLater:false};
let state=EMPTY,sequence=0,readAt=0,reading:AbortController|null=null,own=0,queue:Promise<unknown>=Promise.resolve();
/** Records that were answered here, with the time their answer was written: a board that was read before that still has them. */
const gone=new Map<string,number>();
/** Ticks and the note of a decision that is not answered yet: they stay when the person looks elsewhere in the app. */
export interface ReviewDraft{left:Set<string>;sourceOnly:boolean;note:string}
const drafts=new Map<string,ReviewDraft>();
export const reviewDraft=(key:string)=>drafts.get(key);
export function keepReviewDraft(key:string,draft:ReviewDraft){drafts.delete(key);if(draft.left.size||draft.sourceOnly||draft.note)drafts.set(key,draft);if(drafts.size>60)drafts.delete(drafts.keys().next().value!);}
const listeners=new Set<()=>void>();
const set=(next:Partial<ReviewState>)=>{state={...state,...next};for(const listener of listeners)listener();};
export const reviewState=()=>state;
export const useReview=()=>useSyncExternalStore(listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},reviewState,reviewState);

const call=async<T>(url:string,init:RequestInit={}):Promise<T>=>{
 const response=await fetch(url,{credentials:'same-origin',cache:'no-store',redirect:'error',...init}),value=await response.json().catch(noJson);
 if(!response.ok)throw Error((value as {error?:string}).error||'Unified Memory did not answer.');
 return value as T;
};
const send=(path:string,body:unknown)=>call<{outcomes:ReviewOutcome[]}>('/api/world-memory/review/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
/** Other open views of these records read again; this board does not, because it already shows the answer. */
const announce=(revoked=false)=>{own++;try{if(revoked)notifyWorldMemoryRevoked();else window.dispatchEvent(new Event('world-memory:invalidated'));}finally{own--;}};
const without=(decisions:ReviewDecision[],refs:{has(ref:string):boolean})=>decisions.flatMap(decision=>{const items=decision.items.filter(item=>!refs.has(item.ref));return items.length===decision.items.length?[decision]:items.length?[{...decision,items}]:[];});
const count=(decisions:ReviewDecision[])=>decisions.reduce((sum,decision)=>sum+decision.items.length,0);
const place=(decisions:ReviewDecision[],back:ReviewDecision)=>{
 const same=decisions.find(decision=>decision.key===back.key),items=[...back.items,...(same?.items||[]).filter(item=>!back.items.some(entry=>entry.ref===item.ref))];
 return [{...(same||back),items},...decisions.filter(decision=>decision!==same)];
};

/** Reads the board. `focus` brings one record along and puts its decision first. */
/** The record asked for last; later reads of the board keep it in. */
let asked='';
export async function readReview(options:{focus?:string|null;later?:boolean;ifOlderThan?:number}={}){
 const withLater=options.later??state.withLater;
 if(options.focus!==undefined)asked=options.focus||'';
 if(options.ifOlderThan&&state.board&&Date.now()-readAt<options.ifOlderThan&&!options.focus)return;
 reading?.abort();
 const read=new AbortController(),started=Date.now();reading=read;
 set({loading:true,withLater});
 try{
  const board=await call<ReviewBoard>('/api/world-memory/review?'+new URLSearchParams({...(asked?{focus:asked}:{}),...(withLater?{later:'1'}:{})}),{signal:read.signal});
  if(reading!==read)return;
  readAt=Date.now();
  for(const [ref,at] of gone)if(at<started)gone.delete(ref);
  let decisions=without(board.decisions,gone);
  if(options.focus){const first=decisions.find(decision=>reviewHolds(decision,options.focus!));if(first)decisions=[first,...decisions.filter(decision=>decision!==first)];}
  set({board:{...board,decisions,records:count(decisions)},loading:false,error:''});
 }catch(error){if(reading===read)set({loading:false,error:error instanceof Error?error.message:'Review could not be read.'});}
 finally{if(reading===read)reading=null;}
}
if(typeof window!=='undefined')window.addEventListener('world-memory:invalidated',()=>{if(!own&&listeners.size&&!state.answered.some(entry=>entry.state==='sending'))void readReview();else if(!own)readAt=0;});

/** Answers one decision, or several alike in one go. `left` holds the records the person unticked: they get "no". */
export function answerReview(decisions:ReviewDecision[],answer:ReviewAnswer,words:string,options:{left?:Set<string>;sourceOnly?:boolean;note?:string}={}){
 const items=decisions.flatMap(decision=>decision.items);
 if(!items.length||!state.board)return;
 const answers:ReviewAnswerInput[]=items.map(item=>({ref:item.ref,answer:answer==='yes'&&options.left?.has(item.ref)?'no':answer,...(options.sourceOnly&&item.ref.startsWith('article:')?{sourceOnly:true}:{}),...(options.note?{note:options.note}:{})}));
 const entry:Answered={id:++sequence,decision:decisions.length===1?decisions[0]:{...decisions[0],items},words,answers,receipts:[],state:'sending'};
 for(const decision of decisions)drafts.delete(decision.key);
 const refs=new Set(items.map(item=>item.ref));for(const ref of refs)gone.set(ref,Infinity);
 const left=without(state.board.decisions,refs),tally={...state.tally};for(const item of answers)tally[item.answer]++;
 const problems={...state.problems};for(const ref of refs)delete problems[ref];
 set({board:{...state.board,decisions:left,records:count(left),later:laterNow(answer==='later'?items.length:0)},answered:[...state.answered.slice(-59),entry],tally,problems,note:''});
 queue=queue.then(async()=>{
  const failed:Array<{item:ReviewItem;error:string}>=[],step=answers.some(item=>item.ref.startsWith('article:'))?5:REVIEW_STEP;
  for(let index=0;index<answers.length;index+=step){
   const part=answers.slice(index,index+step);
   let outcomes:ReviewOutcome[];
   try{outcomes=(await send('decisions',{answers:part})).outcomes;}
   catch(error){const message=error instanceof Error?error.message:'This could not be saved.';outcomes=part.map(item=>({ref:item.ref,ok:false,error:message}));}
   for(const outcome of outcomes){
    if(outcome.receipt)entry.receipts.push(outcome.receipt);
    if(!outcome.ok)failed.push({item:items.find(item=>item.ref===outcome.ref)!,error:outcome.error||'This could not be saved.'});
   }
  }
  entry.state='done';for(const ref of refs)gone.set(ref,Date.now());
  if(failed.length&&state.board){
   const next={...state.problems},counts={...state.tally};
   for(const {item,error} of failed){gone.delete(item.ref);next[item.ref]=error;counts[answers.find(entry=>entry.ref===item.ref)!.answer]--;}
   const back=decisions.map(decision=>({...decision,items:decision.items.filter(item=>failed.some(entry=>entry.item.ref===item.ref))})).filter(decision=>decision.items.length);
   const placed=back.reduceRight((all,decision)=>place(all,decision),state.board.decisions);
   set({board:{...state.board,decisions:placed,records:count(placed),later:laterNow(answer==='later'?-failed.length:0)},problems:next,tally:counts,answered:state.answered.filter(item=>item!==entry||entry.receipts.length)});
  }else set({answered:[...state.answered]});
  announce(entry.receipts.some(receipt=>receipt.answer==='no'));
  // The board holds a bounded part of what waits: the rest follows when little is left.
  if(state.board&&state.board.decisions.length<4&&state.board.behind.statements+state.board.behind.articles>0)void readReview();
 });
}

/** How many put-off records the board has after some were put off or taken back, so that "Show N put off" is there at once.
 * While the put-off ones are on the board, they were counted before. */
const laterNow=(change:number)=>state.withLater?state.board!.later:Math.max(0,state.board!.later+change);
/** Takes back the last answer. */
export function undoReview(){
 const entry=state.answered[state.answered.length-1];
 if(!entry||!state.board||entry.state==='undoing')return;
 entry.state='undoing';
 const refs=entry.answers.map(item=>item.ref),tally={...state.tally};for(const item of entry.answers)tally[item.answer]=Math.max(0,tally[item.answer]-1);
 for(const ref of refs)gone.delete(ref);
 const placed=place(state.board.decisions,entry.decision);
 set({board:{...state.board,decisions:placed,records:count(placed),later:laterNow(-entry.answers.filter(item=>item.answer==='later').length)},answered:state.answered.slice(0,-1),tally,note:''});
 queue=queue.then(async()=>{
  const notes=new Set<string>(),failed:Array<{ref:string;error:string}>=[],moved=new Set<string>(),receipts=[...entry.receipts].reverse(),step=receipts.some(item=>item.ref.startsWith('article:'))?5:REVIEW_STEP;
  for(let index=0;index<receipts.length;index+=step){
   const part=receipts.slice(index,index+step);
   let outcomes:ReviewOutcome[];
   try{outcomes=(await send('undo',{receipts:part})).outcomes;}
   catch(error){const message=error instanceof Error?error.message:'This could not be taken back.';outcomes=part.map(item=>({ref:item.ref,ok:false,error:message}));}
   for(const outcome of outcomes){if(!outcome.ok)failed.push({ref:outcome.ref,error:outcome.error||'This could not be taken back.'});if(outcome.note){notes.add(outcome.note);moved.add(outcome.ref);}}
  }
  // What did not come back to the list (it changed since, or is out of Memory now) leaves the board again.
  const off=new Set([...moved,...failed.map(item=>item.ref)]);
  if(off.size&&state.board){const decisions=without(state.board.decisions,off);set({board:{...state.board,decisions,records:count(decisions)}});}
  set({note:failed[0]?.error||[...notes][0]||''});
  announce(receipts.some(receipt=>receipt.answer!=='later'&&!failed.some(item=>item.ref===receipt.ref)));
 });
}
/** Resolves when every answer so far is written (tests, and leaving the window). */
export const reviewSettled=()=>queue;
export function resetReview(){state=EMPTY;gone.clear();drafts.clear();asked='';readAt=0;for(const listener of listeners)listener();}
