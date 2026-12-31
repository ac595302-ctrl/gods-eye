import EvidenceWatchControl from './EvidenceWatchControl';
import {useAppStore} from '../../../store/useAppStore';
import {captureReportWithOutputs} from '../ui/captureReport';
import {useEffect,useState,useRef} from 'react';
import {ArrowUpRight,Check,Plus,RefreshCw} from 'lucide-react';
import {conversationClient,onInvestigationSaved} from '../../ask-ai/ui/research/conversationClient';
import {emptyIntelInvestigation,type IntelInvestigation} from '../../../shared/intelInvestigation';
import type {SavedResearchConversation} from '../../../shared/researchConversations';
import type {FeatureWidgetProps} from '../../../platform/widgets/types';
import {checkInvestigationContext,type ContextCheck} from '../ui/contextChecks';
import PinnedSourceCard from '../ui/PinnedSourceCard';
import {applySourceCheck} from '../ui/applySourceCheck';
import {sourceChangeNeedsReview} from '../../../shared/investigationChecks';
import '../ui/investigationContext.css';
type Mode='context'|'questions'|'changes';

export default function InvestigationWidget({mode,variant,refreshKey,onOpen}:FeatureWidgetProps&{mode:Mode}){
 const openWindow=useAppStore(s=>s.openWindow);
 const key='gods-eye:investigation-widget:'+mode;
 const [id,setId]=useState(()=>{try{return localStorage.getItem(key)||'';}catch{return '';}});
 const [rows,setRows]=useState<SavedResearchConversation[]>([]),[chat,setChat]=useState<SavedResearchConversation|null>(null);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[drafts,setDrafts]=useState<Record<string,string>>({});
 const [savingChecks,setSavingChecks]=useState(false);
 const [checks,setChecks]=useState<Record<string,ContextCheck>>({}),[refresh,setRefresh]=useState(0),[questionFilter,setQuestionFilter]=useState<'open'|'resolved'|'all'>('open');
 const [changeFilter,setChangeFilter]=useState<'pending'|'all'|'reviewed'>('pending');
 const draft=drafts[id]||'';
 const setDraft=(value:string)=>setDrafts(current=>({...current,[id]:value}));
 const current=useRef(id),mounted=useRef(true),checkOwner=useRef<AbortController|null>(null),saving=useRef(false);
 current.current=id;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;checkOwner.current?.abort();};},[]);
 useEffect(()=>onInvestigationSaved(value=>setChat(previous=>previous?.id===value.id&&value.investigation.revision>(previous.investigation?.revision||0)?{...previous,investigation:value.investigation}:previous)),[]);
 useEffect(()=>{const owner=new AbortController();void conversationClient.list(owner.signal).then(value=>{if(!owner.signal.aborted)setRows(value.conversations.filter(item=>!item.archived));}).catch(()=>{if(!owner.signal.aborted)setError('Saved investigations unavailable.');});return()=>owner.abort();},[refreshKey,refresh]);
 useEffect(()=>{
  const owner=new AbortController();checkOwner.current?.abort();checkOwner.current=null;
  setChat(shown=>shown?.id===id?shown:null);setChecks({});setSavingChecks(false);setError('');setNotice('');setBusy(false);
  if(id)void conversationClient.read(id,owner.signal).then(value=>{if(!owner.signal.aborted)setChat(value);}).catch(()=>{if(!owner.signal.aborted)setError('Investigation unavailable. Choose another saved chat.');});
  return()=>owner.abort();
 },[id,refreshKey,refresh]);
 const investigation=chat?.investigation||emptyIntelInvestigation(),pins=investigation.annotations.filter(item=>item.context),questions=investigation.annotations.filter(item=>item.kind==='question');
 const isCurrent=(owner:string)=>mounted.current&&current.current===owner;
 const save=async(value:IntelInvestigation,clearDraft=false)=>{
  if(!chat||saving.current||busy||chat.archived)return;
  const owner=chat.id;saving.current=true;setBusy(true);setError('');setNotice('');
  try{const updated=await conversationClient.saveInvestigation(owner,value);if(isCurrent(owner)){setChat(updated);if(clearDraft)setDrafts(current=>({...current,[owner]:''}));}}
  catch(reason){if(isCurrent(owner))setError((reason instanceof Error?reason.message:'Could not save.')+' Refresh before retrying; your draft remains.');}
  finally{saving.current=false;if(isCurrent(owner))setBusy(false);}
 };
 const runChecks=async()=>{
  if(savingChecks)return;
  if(checkOwner.current){checkOwner.current.abort();checkOwner.current=null;setBusy(false);setChangeFilter('all');setNotice('Check stopped. Results for this visit are unsaved; earlier saved changes remain queued.');return;}
  if(!chat||!pins.length||busy||saving.current)return;
  const owner=chat.id,controller=new AbortController();checkOwner.current=controller;setBusy(true);setError('');setNotice('');setChecks({});
  const results:Record<string,ContextCheck>={};
  try{
   for(const pin of pins){controller.signal.throwIfAborted();const result=await checkInvestigationContext(pin.context!,controller.signal);results[pin.id]=result;if(isCurrent(owner)&&!controller.signal.aborted)setChecks({...results});}
   controller.signal.throwIfAborted();
   if(chat.archived){if(isCurrent(owner)){setChangeFilter('all');setNotice('Read-only investigation. Results are shown for this visit and are not saved.');}return;}
   if(isCurrent(owner))setSavingChecks(true);
   const updated=await conversationClient.saveInvestigation(owner,{...investigation,annotations:investigation.annotations.map(item=>results[item.id]?applySourceCheck(item,results[item.id]):item)});
   if(isCurrent(owner)&&!controller.signal.aborted){setChat(updated);const values=Object.values(results),compared=values.filter(v=>v.state==='changed'||v.state==='unchanged').length,unavailable=values.filter(v=>v.state==='unavailable').length,untracked=values.filter(v=>v.state==='untracked').length;setNotice('Check results saved. '+[compared&&`${compared} compared`,unavailable&&`${unavailable} unavailable`,untracked&&`${untracked} untracked`].filter(Boolean).join(' · ')+'.'+(unavailable||untracked?' See All sources for coverage.':''));}
  }catch(reason){if(isCurrent(owner)&&!controller.signal.aborted){setChangeFilter('all');setError((reason instanceof Error?reason.message:'Checks could not finish.')+' Results for this visit are unsaved. Earlier saved changes remain queued. Refresh before checking again.');}}
  finally{if(checkOwner.current===controller){checkOwner.current=null;if(isCurrent(owner)){setBusy(false);setSavingChecks(false);}}}
 };
 const limit=variant==='detail'?80:4;
 const shownQuestions=questions.filter(item=>questionFilter==='all'||(item.questionState==='resolved')===(questionFilter==='resolved'));
 const openCount=questions.filter(item=>item.questionState!=='resolved').length;
 const pendingCount=pins.filter(sourceChangeNeedsReview).length,reviewedCount=pins.filter(item=>item.contextChange?.reviewedAt).length;
 const shownPins=mode!=='changes'||changeFilter==='all'?pins:pins.filter(item=>changeFilter==='pending'?sourceChangeNeedsReview(item):item.contextChange?.reviewedAt);
 return <div className="investigation-widget">
  <label>Investigation<select aria-label={`${mode} investigation`} disabled={busy} value={id} onChange={event=>{setId(event.target.value);try{localStorage.setItem(key,event.target.value);}catch{}}}>
   <option value="">Choose a saved investigation</option>{rows.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}{id&&!rows.some(item=>item.id===id)&&<option value={id}>{chat?.title||'Saved selection'}</option>}
  </select></label>
  {error&&<p role="alert">{error}</p>}{error&&mode==='changes'&&<button className="liquid-pill p-2 text-xs" disabled={busy} onClick={()=>setRefresh(value=>value+1)}>Refresh investigation</button>}{notice&&<p role="status">{notice}</p>}
  {!id&&<p>Choose the saved research chat this widget should follow. Your other widgets keep their own selections.</p>}
  {chat&&<>
   {mode==='context'&&<button className="liquid-pill p-2 text-xs" disabled={busy} onClick={async()=>{setBusy(true);try{const current=await conversationClient.read(chat.id);const investigationSnapshot=await captureReportWithOutputs(current);if(!isCurrent(current.id))return;openWindow('report-studio','Report Studio',{source:'Investigation',question:current.title,investigationSnapshot});}catch(reason){setError(reason instanceof Error?reason.message:'Could not capture the investigation. Refresh before creating its report.');}finally{setBusy(false);}}}>Create report from investigation</button>}
   {mode==='questions'&&<nav className="investigation-question-filters" aria-label="Question status"><button aria-pressed={questionFilter==='open'} onClick={()=>setQuestionFilter('open')}>Open {openCount}</button><button aria-pressed={questionFilter==='resolved'} onClick={()=>setQuestionFilter('resolved')}>Resolved {questions.length-openCount}</button><button aria-pressed={questionFilter==='all'} onClick={()=>setQuestionFilter('all')}>All</button></nav>}
   {mode==='changes'&&<nav className="investigation-question-filters" aria-label="Evidence review"><button aria-pressed={changeFilter==='pending'} onClick={()=>setChangeFilter('pending')}>Needs review {pendingCount}</button><button aria-pressed={changeFilter==='all'} onClick={()=>setChangeFilter('all')}>All sources {pins.length}</button><button aria-pressed={changeFilter==='reviewed'} onClick={()=>setChangeFilter('reviewed')}>Reviewed {reviewedCount}</button></nav>}
   <div className="investigation-items">
    {mode==='questions'?<>
     {!shownQuestions.length&&<p>{questionFilter==='resolved'?'No resolved questions yet.':questionFilter==='open'?'No open questions. Add one below.':'No questions recorded.'}</p>}
     {shownQuestions.slice(0,limit).map(item=><article className="investigation-item" key={item.id} data-resolved={item.questionState==='resolved'}>
      <small>{item.questionState==='resolved'?'Resolved by operator':'Open'} · {item.evidence.length} citation references</small><strong>{item.text}</strong>
      <div className="investigation-item-actions"><button disabled={busy||chat.archived} onClick={()=>void save({...investigation,annotations:investigation.annotations.map(value=>value.id===item.id?{...value,questionState:item.questionState==='resolved'?'open':'resolved'}:value)})}><Check size={12}/>{item.questionState==='resolved'?'Reopen':'Mark resolved'}</button><button onClick={()=>onOpen({conversationId:chat.id,question:'Investigate this question: '+item.text})}>Research question <ArrowUpRight size={12}/></button></div>
     </article>)}
     {shownQuestions.length>limit&&<p>{limit} of {shownQuestions.length} shown. Choose Detail in Edit layout to see every question.</p>}
    </>:<>
     {!pins.length&&<p>Pin a source from Analytics, Article Reader, Neural Map or Stock Desk to keep it here.</p>}
     {mode==='changes'&&pins.length>0&&!shownPins.length&&<p>{changeFilter==='pending'?'No saved source changes need review. Check pinned versions to compare the sources you can access now.':'No reviewed changes yet.'}</p>}
     {shownPins.slice(0,mode==='changes'?80:limit).map(item=><PinnedSourceCard key={item.id} item={item} investigationTitle={chat.title} investigationId={chat.id} mode={mode} check={checks[item.id]} busy={busy||Boolean(chat.archived)} review={()=>void save({...investigation,annotations:investigation.annotations.map(value=>value.id===item.id&&value.contextChange?{...value,contextChange:{...value.contextChange,reviewedAt:new Date().toISOString()}}:value)})} remove={()=>void save({...investigation,annotations:investigation.annotations.filter(value=>value.id!==item.id)})}/>)}
     {mode==='context'&&pins.length>limit&&<p>{limit} of {pins.length} pinned sources shown. Choose Detail in Edit layout to see all sources.</p>}
    </>}
   </div>
   {mode==='questions'&&<form onSubmit={event=>{event.preventDefault();if(draft.trim())void save({...investigation,annotations:[...investigation.annotations,{id:crypto.randomUUID(),kind:'question',questionState:'open',text:draft.trim(),evidence:[]}]},true);}}>
    <textarea aria-label="New investigation question" placeholder="What needs an answer?" rows={2} maxLength={3000} value={draft} onChange={event=>setDraft(event.target.value)}/><button disabled={busy||chat.archived||!draft.trim()||investigation.annotations.length>=1000}><Plus size={13}/>Save question</button>
   </form>}
   {mode==='changes'&&<EvidenceWatchControl id={chat.id} pins={pins} archived={chat.archived} refresh={()=>setRefresh(value=>value+1)}/>}
   <footer>{mode==='changes'?<button disabled={!pins.length||savingChecks} onClick={()=>void runChecks()}><RefreshCw size={13}/>{savingChecks?'Saving check results…':busy?'Stop checks':'Check pinned versions'}</button>:<button disabled={busy} onClick={()=>setRefresh(value=>value+1)}><RefreshCw size={13}/>Refresh</button>}<small>{mode==='questions'?`${openCount} open · ${questions.length-openCount} resolved`:mode==='changes'?'Manual checks · optional scheduled watch':`${pins.length} pinned source locations`}</small></footer>
  </>}
 </div>;
}
export function ContextWidget(props:FeatureWidgetProps){return <InvestigationWidget {...props} mode="context"/>;}
export function QuestionsWidget(props:FeatureWidgetProps){return <InvestigationWidget {...props} mode="questions"/>;}
export function ChangesWidget(props:FeatureWidgetProps){return <InvestigationWidget {...props} mode="changes"/>;}
