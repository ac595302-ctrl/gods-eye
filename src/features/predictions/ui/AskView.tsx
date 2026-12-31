import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ArrowUp,ChevronDown,ChevronRight,Loader2,Plus,Sparkles,X} from 'lucide-react';
import {isText,readPlace,writePlace} from '../../../platform/rememberedPlace';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {useAppStore} from '../../../store/useAppStore';
import type {Article} from '../../../store/useNewsStore';
import type {PriceSelection} from '../../../shared/priceHistory';
import {MEMORY_RECORD_TYPES} from '../../../shared/memoryRecordPresentation';
import {PictureHeader} from '../../../shared/ui/hubParts';
import DateField from '../../../components/ui/DateField';
import ReaderResearchControl from '../../article-reader/ui/ReaderResearchControl';
import type {ResearchSelection} from '../../ask-ai/runtime/researchSelection';
import PublisherMark from '../../global-feed/ui/PublisherMark';
import {dateRangeOutcomes,numericRangeOutcomes} from './questionForms';
import {answerOf,choicesInQuestion,dateInQuestion,namedExactly,namedInReports,namesInQuestion,type Answer} from './questionReading';
import {dateLabel,namedAnswers,slug,subjectTypeLabel,usualCriterion,yesNo} from './words';
import {predictionsClient,searchWords,type AddedRecord,type Job,type Outcome,type OutlookDraft,type Question,type RunResult,type StoryContext,type StoryDraft,type StorySubject,type Subject} from './client';
import {AboutMenu,AnswerMenu,DateMenu} from './askMenus';
import {MOST_READ,ReadingList} from './ReadingList';
import {PriceHistoryPanel,type PriceQuestion} from './PriceHistoryPanel';
import {QuestionTree} from './AnswerTree';
import {BaseRateNote} from './RunProgress';
import {openRuns,useRuns} from './runs';
import {StartFrom} from './StartFrom';

/** A draft from another place (a story, a price, Intel Search) or from "Start from": it fills the question, nothing runs. */
export type Draft={draftQuestion?:string;subjectQuery?:string;/** Another record that the question needs, by its exact name. */relatedQuery?:string;draftOutcomes?:Outcome[];price?:PriceQuestion;draftHorizon?:string;story?:StoryDraft;outlookItem?:OutlookDraft};

const LIKELIHOOD_LABEL={likely:'Likely',possible:'Possible',unlikely:'Unlikely'} as const;
const typeLabel=(type:string)=>(MEMORY_RECORD_TYPES as Record<string,{label:string}>)[type]?.label||type;
const storySubject=(item:StorySubject):Subject=>({id:item.id,label:item.label,kind:item.kind,subtype:item.subtype,description:item.description});
const reportSubject=(item:StoryContext['articles'][number]):Subject=>({id:item.objectId!,label:item.title,kind:'evidence',subtype:'news_article',description:item.publisher||''});
const isReport=(item?:Subject)=>item?.subtype==='news_article';
/** Yes/No from a light-outlook item. Each answer says what settles it, worded against the settle date
 * so it stays true if the operator moves the date. The operator can edit both before predicting. */
function outlookOutcomes(item:OutlookDraft):Outcome[]{
 const what=item.development.replace(/[.?!\s]+$/,'');
 return [{id:'yes',label:'Yes',criterion:`${what}, confirmed by a published report or an official statement on or before the settle date.`.slice(0,600),resolvingSourceKind:'official statement or news'},
  {id:'no',label:'No',criterion:'Not confirmed by the end of the settle date (UTC): no published report or official statement shows it happened.',resolvingSourceKind:'later news report'}];
}
/** The question that a light-outlook item asks. */
export const outlookQuestion=(item:{question?:string;development:string;by?:string})=>(item.question||`Will this happen${item.by?` by ${dateLabel(`${item.by}T12:00:00Z`)}`:''}: ${item.development.replace(/[.?!\s]+$/,'')}?`).slice(0,400);
const inAMonth=()=>{const now=new Date();return new Date(Date.UTC(now.getFullYear(),now.getMonth()+1,now.getDate())).toISOString().slice(0,10);};
/** Reports after which a story needs no others, and how many it takes. */
const STORY_ENOUGH=4,STORY_MOST=8;
/** How many runs go on side by side (the server holds the same number). */
const MOST_RUNS=3;
/** The records that a name was looked up for in this visit. */
const lookedUpNames=new Map<string,Promise<Subject[]>>();
const recordsNamed=(name:string)=>{const key=name.toLowerCase();let found=lookedUpNames.get(key);
 if(!found){found=predictionsClient.subjects(name).then(result=>result.subjects);found.catch(()=>lookedUpNames.delete(key));lookedUpNames.set(key,found);if(lookedUpNames.size>40)lookedUpNames.delete(lookedUpNames.keys().next().value!);}
 return found;};
const KEPT='predictions:question';
/** An unsent question with what the person chose for it and the draft it started from. */
export type Kept={text:string;draft?:Draft;answer?:Answer|null;day?:string|null;closed?:Outcome[];picked?:Subject[];added?:AddedRecord[];reach?:'best'|'all'};
/** Puts a question back, so that one whose run made nothing can be changed and asked again. */
export const keepQuestion=(value:Kept|undefined)=>writePlace(KEPT,value);
const isKept=(value:unknown):value is Kept=>Boolean(value)&&typeof value==='object'&&typeof (value as Kept).text==='string';

/** Ask about the future in one field (owner, 20 Dec 2026: Predictions was not "easy to use"). The question gives the kind
 * of answer, the day and who it is about; the answers are drawn under it and can be changed there; the reports about it
 * stand beside them. Nothing but the question is required, and nothing reaches a model before Predict. */
export function AskView({initialSubject,initialDraft:given,onRun,onStart,onReset}:{initialSubject:Subject|null;initialDraft?:Draft;/** A run started; the question it asks stays with it. */onRun(job:Job,asked:Kept):void;onStart(draft:Draft):void;onReset():void}){
 // Nothing was handed over: the unsent question comes back, with its draft (a coming result's answers and day, a story).
 const [kept]=useState(()=>given&&Object.keys(given).length||initialSubject?undefined:readPlace(KEPT,isKept)),initialDraft=kept?kept.draft:given;
 const ownerWindow=useOwnerWindow(),outlookItem=initialDraft?.outlookItem,storyDraft=initialDraft?.story,drafted=Boolean(initialDraft&&Object.keys(initialDraft).length||initialSubject);
 const [text,setText]=useState(()=>(kept?kept.text:initialDraft?.draftQuestion||'').slice(0,600)),field=useRef<HTMLTextAreaElement>(null);
 // A story was chosen: the next thing to do is to write the question.
 useEffect(()=>{if(storyDraft&&!initialDraft?.draftQuestion)field.current?.focus({preventScroll:true});
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 const changed=text!==(initialDraft?.draftQuestion||'');

 // The kind of answer, the day and the subject are read from the question until the person chooses them.
 const fixedAnswers=Boolean(outlookItem||initialDraft?.draftOutcomes?.length);
 const [answerChosen,setAnswerChosen]=useState<Answer|null>(kept?.answer||(fixedAnswers?'yesno':null)),answer=answerChosen||answerOf(text);
 const [closed,setClosed]=useState<Outcome[]>(()=>kept?.closed||(outlookItem?outlookOutcomes(outlookItem):initialDraft?.draftOutcomes?.length?initialDraft.draftOutcomes:yesNo())),[named,setNamed]=useState<Outcome[]>(namedAnswers);
 const outcomes=answer==='names'?named:closed,setOutcomes=answer==='names'?setNamed:setClosed;
 // "Who will win, Arsenal or Chelsea?" already names its answers; what the person wrote there stays.
 const offered=useMemo(()=>answer==='names'?choicesInQuestion(text):[],[answer,text]).join('|'),filled=useRef('');
 useEffect(()=>{if(answer!=='names')return;setNamed(items=>{const written=items.slice(0,-1).map(item=>item.label).join('|').replace(/^\|+$/,'');if(written!==filled.current||written===offered)return items;filled.current=offered;
  return namedAnswers(offered?offered.split('|'):undefined);});},[answer,offered]);
 const [cuts,setCuts]=useState(''),[unit,setUnit]=useState(''),[measure,setMeasure]=useState(''),[dividers,setDividers]=useState<string[]>([]),[rangeSource,setRangeSource]=useState('official statement or news');
 const found=useMemo(()=>dateInQuestion(text),[text]),handed=initialDraft?.draftHorizon&&/^\d{4}-\d{2}-\d{2}$/.test(initialDraft.draftHorizon)&&Date.parse(initialDraft.draftHorizon)>Date.now()?initialDraft.draftHorizon:null;
 const [dayChosen,setDayChosen]=useState<string|null>(kept?.day||null),[usualDay]=useState(inAMonth),horizon=dayChosen||(changed?found:null)||handed||found||usualDay;
 const [since,setSince]=useState('');

 const [picked,setPicked]=useState<Subject[]>(initialSubject?[initialSubject]:kept?.picked||[]),[auto,setAuto]=useState<Subject[]>([]),[near,setNear]=useState<Subject[]>([]),[dropped,setDropped]=useState<string[]>([]);
 const chosen=useMemo(()=>(picked.length?picked:auto.filter(item=>!dropped.includes(item.id))).slice(0,4),[picked,auto,dropped]),chosenNow=useRef(chosen);chosenNow.current=chosen;
 const [askAbout,setAskAbout]=useState(0);
 const [added,setAdded]=useState<AddedRecord[]>(kept?.added||[]),[reach,setReach]=useState<'best'|'all'>(kept?.reach||'best');
 const asKept:Kept={text,draft:initialDraft,answer:answerChosen,day:dayChosen,closed,picked,added,reach};
 useEffect(()=>{writePlace(KEPT,text||drafted?asKept:undefined);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[text,answerChosen,dayChosen,closed,picked,added,reach]);
 // The names of the question, looked up in Memory once the person stops typing. Only an exact name is taken by itself.
 const names=useMemo(()=>picked.length?[]:namesInQuestion(text),[picked.length,text]),nameKeys=names.join('|'),[namesRead,setNamesRead]=useState('');
 useEffect(()=>{if(!names.length){setAuto([]);setNear([]);setNamesRead('');return;}let live=true;
  const timer=ownerWindow.setTimeout(()=>void Promise.all(names.map(name=>recordsNamed(name).then(records=>({exact:namedExactly(name,records),records})).catch(()=>({exact:[] as Subject[],records:[] as Subject[]})))).then(all=>{if(!live)return;
   const first=all.flatMap(item=>item.exact.slice(0,1)).filter((item,index,list)=>list.findIndex(other=>other.id===item.id)===index);
   setAuto(first.slice(0,4));setNamesRead(nameKeys);
   setNear(all.flatMap(item=>item.exact.length?item.exact.slice(1,3):item.records.filter(record=>!record.blocked).slice(0,3)).filter((item,index,list)=>!first.some(other=>other.id===item.id)&&list.findIndex(other=>other.id===item.id)===index).slice(0,4));}),450);
  return()=>{live=false;ownerWindow.clearTimeout(timer);};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[nameKeys,ownerWindow]);
 const removeSubject=(subject:Subject)=>{setDropped(items=>[...items,subject.id]);setPicked(chosen.filter(item=>item.id!==subject.id));};
 const addSubject=(subject:Subject)=>{setPicked(chosen.some(item=>item.id===subject.id)?chosen:isReport(chosen[0])?[subject]:[...chosen,subject].slice(0,4));};
 // A record named exactly by the place that opened this is the subject; a similar name is only offered.
 useEffect(()=>{const wanted=initialDraft?.subjectQuery;if(!wanted||initialSubject)return;let live=true;
  const exact=(name:string)=>recordsNamed(name).then(records=>namedExactly(name,records)[0]||null).catch(()=>null);
  void Promise.all([exact(wanted),initialDraft?.relatedQuery?exact(initialDraft.relatedQuery):null]).then(([first,second])=>{const both=[first,second].filter((item):item is Subject=>Boolean(item));
   if(live&&both.length)setPicked(current=>current.length&&!isReport(current[0])?current:both.filter((item,index)=>both.findIndex(other=>other.id===item.id)===index));});
  return()=>{live=false;};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);

 // A story handed over from Coverage Lens: read its articles and linked subjects from Memory (no model call).
 // The most-reported person or organisation is proposed as the subject; nothing runs until Predict.
 const [story,setStory]=useState<StoryContext|null>(null),[storyError,setStoryError]=useState('');
 useEffect(()=>{if(!storyDraft)return;const owner=new AbortController();
  const read=(draft:StoryDraft)=>predictionsClient.storyContext(draft,owner.signal).then(value=>{setStory(value);
   // Proposed as the subject: who or what at least half of the reports name. A place they all mention is rarely what the question
   // is about, and then it is the story itself.
   const half=Math.max(1,value.articles.length/2),top=value.subjects.find(item=>['person','organization','organisation','company','event','instrument'].includes(item.type)&&item.articles.length>=half);
   const reports=value.articles.flatMap(item=>item.objectId?[reportSubject(item)]:[]);
   setPicked(current=>current.length&&!isReport(current[0])?current:top?[storySubject(top)]:reports.slice(0,4));});
  // A story handed over as one or two reports: other saved reports about it join, so that the evidence is the story and
  // not one article. They are listed, and only those a chosen subject is linked to become evidence.
  read(storyDraft).then(async()=>{
   if(storyDraft.articles.length>=STORY_ENOUGH)return;
   const related=await predictionsClient.relatedReports(storyDraft.articles[0]?.title||storyDraft.storyTitle,owner.signal).catch(()=>[]),links=new Set(storyDraft.articles.map(item=>item.link));
   const added=related.filter(item=>!links.has(item.link)).slice(0,STORY_MOST-storyDraft.articles.length);
   if(added.length&&!owner.signal.aborted)await read({...storyDraft,articles:[...storyDraft.articles,...added]}).catch(()=>{});
  }).catch(cause=>{if(!owner.signal.aborted)setStoryError((cause as Error).message);});
  return()=>owner.abort();
 // The view is mounted again for each new draft, so the story is read once.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 const storyRecordIds=useMemo(()=>(story?.articles||[]).flatMap(item=>item.objectId?[item.objectId]:[]).slice(0,12),[story]);
 const unsavedStory=useMemo<Article[]>(()=>{const links=new Set(story?.unsaved||[]);return (storyDraft?.articles||[]).filter(item=>links.has(item.link)).map(item=>({id:item.link,title:item.title,link:item.link,url:item.link,
  pubDate:item.publishedAt||'',source:item.publisher||'',contentSnippet:item.snippet||'',image:item.image||'',category:'world',tags:[]} as unknown as Article));},[story,storyDraft]);

 // Range questions build their answers from the dividing values; the person sees every one.
 const ranges=useMemo(()=>answer==='number'?numericRangeOutcomes(cuts.split(/[;\s]+|,\s+/).filter(Boolean).map(token=>Number(token.replace(/,/g,''))),unit,measure,rangeSource.trim())
  :answer==='date'?dateRangeOutcomes(dividers.filter(Boolean),horizon,measure,rangeSource.trim()):null,[answer,cuts,unit,measure,dividers,horizon,rangeSource]);
 const activeOutcomes=ranges?ranges.outcomes:outcomes;
 const asked=useMemo<Omit<Question,'subjectId'>>(()=>({...(answer==='number'?{form:'numeric_range' as const}:answer==='date'?{form:'date_range' as const}:{}),...(reach==='all'?{memoryReach:'all' as const}:{}),text:text.trim(),
  outcomes:activeOutcomes.map((item,index)=>({...item,id:ranges?item.id:slug(item.id||item.label,index),label:item.label.trim(),criterion:item.criterion.trim()||usualCriterion(item,activeOutcomes),resolvingSourceKind:item.resolvingSourceKind.trim()||'official statement or news'})),
  horizon:new Date(`${horizon}T23:59:59.000Z`).toISOString(),...(since?{knownSince:new Date(`${since}T00:00:00.000Z`).toISOString()}:{})}),[answer,text,activeOutcomes,ranges,horizon,since,reach]);
 const setOutcome=(index:number,patch:Partial<Outcome>)=>setOutcomes(items=>items.map((item,position)=>position===index?{...item,...patch,...(patch.label!==undefined?{id:slug(patch.label,index)}:{})}:item));

 // Reports chosen from the current ones are saved first and join the evidence; the rest of the question is unchanged.
 const [current,setCurrent]=useState<Article[]>([]),currentReports=useRef<Article[]>([]);currentReports.current=current;
 const [waitingFor,setWaitingFor]=useState(false),[look,setLook]=useState(()=>{try{return localStorage.getItem('predictions-current-reports')!=='off';}catch{return true;}});
 const chooseLook=(value:boolean)=>{setLook(value);try{localStorage.setItem('predictions-current-reports',value?'on':'off');}catch{/* the choice holds for this view */}};
 const price=!changed&&answer==='yesno'&&initialDraft?.price?.thresholdVersion===1&&
  JSON.stringify(closed)===JSON.stringify(initialDraft.draftOutcomes)?initialDraft.price:undefined,priceInput=useRef<PriceSelection|null>(null),priceReady=useCallback((input:PriceSelection|null)=>{priceInput.current=input;},[]);
 const [selection,setSelection]=useState<ResearchSelection|null>(null),[plan,setPlan]=useState<RunResult|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState<'plan'|'run'|null>(null),[preparing,setPreparing]=useState('');
 const [readNote,setReadNote]=useState('');
 useEffect(()=>{setPlan(null);setError('');setReadNote('');},[asked,chosen,added,current]);

 /** The complete question: its reports are saved and read, its subject is known, and the measured history is kept. */
 const complete=async():Promise<Question>=>{
  // The measured history comes first, so that it is never the one that does not fit.
  const selection=priceInput.current;
  if(price&&(!selection||selection.symbol!==price.symbol||selection.level!==price.level||selection.horizon!==horizon||selection.currency!==price.currency))
   throw Error('Review a matching price history first. Edit the question to use reports alone.');
  const kept=price&&selection?await predictionsClient.keepPriceHistory(selection).catch(()=>{throw Error('The measured price history could not be saved, so the question was not sent without it. Try again.');}):null;
  if(price&&priceInput.current!==selection)throw Error('The price selection changed. Review it before sending.');
  let subjects=chosenNow.current,ids=storyRecordIds;
  try{
   const held=(story?story.articles:storyDraft?.articles||[]).map(({link,title})=>({link,title})),links=new Set(held.map(item=>item.link));
   const reports=currentReports.current.slice(0,MOST_READ-added.length);
   if(reports.length||held.length){
    if(reports.length){setPreparing(`Saving ${reports.length} ${reports.length===1?'report':'reports'} to Memory…`);await predictionsClient.saveReports(reports);}
    const read=[...held,...reports.filter(item=>!links.has(item.link)).map(({link,title})=>({link,title}))].slice(0,MOST_READ),saved=await predictionsClient.reportRecords(read.map(item=>item.link));
    const unread=saved.flatMap(item=>item.articleId&&item.revisionId?[{articleId:item.articleId,revisionId:item.revisionId}]:[]);
    setPreparing('Reading the reports…');
    const previews=await predictionsClient.readReports(unread,(done,total)=>setPreparing(`Reading the reports: ${done} of ${total}`));
    if(previews)setReadNote(`${previews} of ${unread.length} ${unread.length===1?'report':'reports'} could not be read in full. ${previews===1?'It is':'They are'} used with the text of the feed.`);
    ids=[...new Set([...ids,...saved.map(item=>item.objectId)])];
    // No record was chosen: who the reports are about, if the question names them; else the reports themselves.
    if(!subjects.length){const next=await predictionsClient.storyContext({storyTitle:storyDraft?.storyTitle||asked.text.slice(0,200),articles:read.slice(0,12)}),named=namedInReports(asked.text,next.subjects);subjects=named?[storySubject(named)]:next.articles.flatMap(item=>item.objectId?[reportSubject(item)]:[]).slice(0,4);}
   }
   if(!subjects.length)subjects=added.filter(item=>item.type==='Report').slice(0,4).map(item=>({id:item.id,label:item.label,kind:'evidence',subtype:'news_article',description:item.publisher||''}));
  }finally{setPreparing('');}
  if(!subjects.length){setAskAbout(count=>count+1);throw Error('Memory holds no record with a name from this question, and no current report about it was found. Choose what the question is about.');}
  if(!chosenNow.current.length)setPicked(subjects);
  if(price&&priceInput.current!==selection)throw Error('The price selection changed. Review it before sending.');
  const records=[...new Set([...added.map(item=>item.id),...ids])].slice(0,MOST_READ-(kept?1:0));
  return {...asked,...(kept?{requiredPriceEvidence:kept.receipt}:{}),subjectId:subjects[0].id,...(subjects.length>1?{relatedSubjectIds:subjects.slice(1,4).map(item=>item.id)}:{}),...(records.length?{evidenceRecordIds:records}:{})};
 };
 const problem=ranges?.problem||(outcomes===named&&named.some(item=>!item.label.trim())?'Write the name of each answer.':'');
 // Predict waits until what it will read is known (owner, 23 Dec 2026).
 const looking=waitingFor||Boolean(names.length&&namesRead!==nameKeys),running=openRuns(useRuns()).filter(item=>item.job.status==='running').length;
 const ready=text.trim().length>=10&&!problem&&busy===null&&!looking;
 const attempt=async(kind:'plan'|'run')=>{setBusy(kind);setError('');setReadNote('');try{const question=await complete();
  if(kind==='plan')setPlan(await predictionsClient.plan(question));else if(selection){const job=await predictionsClient.run(question,{model:selection.model,effort:selection.effort});writePlace(KEPT,undefined);onRun(job,asKept);}}
  catch(cause){setError((cause as Error).message);}finally{setBusy(null);}};
 const submit=()=>{if(ready&&selection&&running<MOST_RUNS)void attempt('run');};

 // How much of the story a subject's evidence will include: the articles Memory links to it.
 const coverage=(id:string)=>{if(!story)return null;const linked=story.subjects.find(item=>item.id===id)?.articles.length||0;
  return linked?<small className="predictions-subject-note">in {linked} of {story.articles.length} story articles</small>:<small className="predictions-subject-note is-warning">not linked to this story's articles</small>;};
 const aboutStory=isReport(chosen[0]),others=story?story.subjects.filter(item=>!chosen.some(other=>other.id===item.id)).slice(0,8):[];
 const about=aboutStory?[{subject:{id:chosen[0].id,label:chosen.length===1?'This report':'These reports',kind:'evidence',subtype:'news_article',description:''},note:<small className="predictions-subject-note">{chosen.length} saved {chosen.length===1?'report':'reports'}</small>}]:chosen.map(subject=>({subject,note:coverage(subject.id)}));
 const written=Boolean(text.trim()),started=written||drafted||chosen.length>0;
 const use=(item:OutlookDraft&{question?:string})=>onStart({...initialDraft,draftQuestion:outlookQuestion(item),draftHorizon:item.by,outlookItem:item});
 const suggest=(items:Subject[],label:string)=><div className="predictions-suggestions" aria-label={label}><span>{label}</span>{items.map(item=><button key={item.id} type="button" className="predictions-suggestion" title={`Ask about ${item.label}`} onClick={()=>addSubject(item)}><strong>{item.label}</strong><em>{subjectTypeLabel(item)}</em></button>)}</div>;
 return <div className="predictions-composer" data-started={started||undefined}>
  <PictureHeader art="leaves" at="50% 30%" title="What happens next?" lead="Ask about the future. You get a chance for each answer, the reasons and the sources. When the day comes, the answer is scored."/>
  <form className="ge-composer predictions-question" onSubmit={event=>{event.preventDefault();submit();}}>
   <textarea ref={field} aria-label="Question" rows={1} maxLength={600} placeholder={storyDraft?'What do you want to know about this story?':'Will the Fed cut rates by the end of March?'} value={text} onChange={event=>setText(event.target.value)}
    onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();submit();}}}/>
   <div className="ge-composer-row">
    <AnswerMenu value={answer} onChange={setAnswerChosen}/>
    <DateMenu value={horizon} fromQuestion={Boolean(found&&horizon===found)} onChange={setDayChosen}/>
    <AboutMenu chosen={about} onRemove={subject=>aboutStory?(setPicked([]),setDropped(items=>[...items,subject.id])):removeSubject(subject)} onAdd={addSubject} initialQuery={initialDraft?.subjectQuery} openWhen={askAbout}>
     {others.length>0&&<div className="predictions-suggestions" aria-label="In this story"><span>In this story</span>{others.map(item=><button key={item.id} type="button" className="predictions-suggestion" title={chosen.length&&!aboutStory?`Add ${item.label} as another subject`:`Ask about ${item.label}`} onClick={()=>addSubject(storySubject(item))}><strong>{item.label}</strong><em>{typeLabel(item.type)}, in {item.articles.length} of {story!.articles.length}</em></button>)}</div>}
    </AboutMenu>
    <span className="ge-composer-sep"/>
    <ReaderResearchControl remember="Predictions" contextLabel="Predictions model" onSelection={setSelection}/>
    <span className="ge-composer-end"><button type="submit" className="ge-btn ge-btn-primary predictions-go" disabled={!ready||!selection||running>=MOST_RUNS} title={looking&&written?'It waits for the reports':undefined}>{busy==='run'||(looking&&text.trim().length>=10)?<Loader2 className="predictions-spin" size={15} aria-hidden="true"/>:<ArrowUp size={16} strokeWidth={1.8} aria-hidden="true"/>}Predict</button></span>
   </div>
  </form>

  <div className="predictions-ask-state">
   {near.length>0&&!picked.length&&!busy&&suggest(near,chosen.length?'Another record has this name':'Is it about one of these?')}
   {preparing&&<p className="predictions-muted" role="status"><Loader2 className="predictions-spin" size={14} aria-hidden="true"/>{preparing}</p>}
   {error&&<p className="predictions-error" role="alert">{error}</p>}
   {readNote&&<p className="predictions-muted" role="status">{readNote}</p>}
   {started&&!busy&&<p className="predictions-ask-line">
    {written&&!selection&&<span>Choose a model in the question field.</span>}
    {written&&selection&&looking&&<span role="status">Looking for reports about this. Then you can predict.</span>}
    {running>=MOST_RUNS&&<span role="status">{MOST_RUNS} predictions run now. You can ask this one when one of them is done.</span>}
    {written&&<button type="button" className="predictions-link" disabled={!ready} onClick={()=>void attempt('plan')}>Check evidence</button>}
    {written&&!looking&&<span>It shows what would be read and calls no model.</span>}
    <button type="button" className="predictions-link" onClick={()=>{writePlace(KEPT,undefined);onReset();}}>Start again</button></p>}
   {busy==='plan'&&!preparing&&<p className="predictions-muted" role="status"><Loader2 className="predictions-spin" size={14} aria-hidden="true"/>Checking the evidence…</p>}
   {plan&&<PlanCard plan={plan} outcomes={activeOutcomes}/>}
  </div>

  {!started?<StartFrom onStart={onStart}/>:<div className="predictions-ask-grid" data-side={Boolean(storyDraft&&written)||undefined}>
   <div className="predictions-ask-main">
    {storyDraft&&!outlookItem&&<StoryQuestions draft={storyDraft} story={story} unsaved={unsavedStory} selection={selection} onUse={use}/>}
    {storyDraft&&!written&&<StoryPanel wide draft={storyDraft} story={story} error={storyError} item={outlookItem}/>}
    {written&&<QuestionTree outcomes={activeOutcomes} usual={item=>usualCriterion(item,activeOutcomes)} horizon={horizon} onChange={ranges?undefined:setOutcome} onRemove={ranges?undefined:index=>setOutcomes(items=>items.filter((_,position)=>position!==index))}
     head={ranges&&<div className="predictions-range">
      {answer==='number'?<><label className="predictions-field"><span>Dividing values</span><input placeholder="100, 200, 300" value={cuts} maxLength={200} onChange={event=>setCuts(event.target.value)}/></label>
       <label className="predictions-field"><span>Unit <small>optional</small></span><input placeholder="USD" value={unit} maxLength={40} onChange={event=>setUnit(event.target.value)}/></label></>
       :<div className="predictions-field is-wide"><span>Dividing dates <small>optional</small></span><div className="predictions-dates">{dividers.map((value,index)=><span key={index}><DateField aria-label={`Dividing date ${index+1}`} value={value} max={horizon} onValueChange={next=>setDividers(items=>items.map((item,position)=>position===index?next:item))}/><button type="button" className="predictions-icon-button" aria-label={`Remove dividing date ${index+1}`} onClick={()=>setDividers(items=>items.filter((_,position)=>position!==index))}><X size={14} strokeWidth={1.5} aria-hidden="true"/></button></span>)}
        {dividers.length<6&&<button type="button" className="predictions-link" onClick={()=>setDividers(items=>[...items,''])}><Plus size={14} strokeWidth={1.5} aria-hidden="true"/>Add a date</button>}</div></div>}
      <label className="predictions-field"><span>{answer==='number'?'What is measured':'What happens'} <small>optional</small></span><input placeholder={answer==='number'?'The closing price on the settle date':'The vote takes place'} value={measure} maxLength={200} onChange={event=>setMeasure(event.target.value)}/></label>
      <label className="predictions-field"><span>Settled by</span><input value={rangeSource} maxLength={120} onChange={event=>setRangeSource(event.target.value)}/></label>
     </div>}
     foot={<>{problem&&<p className="predictions-note" role="status">{problem}</p>}
      {answer==='names'&&named.length<8&&<button type="button" className="predictions-link" onClick={()=>setNamed(items=>[...items.slice(0,-1),{id:`outcome_${items.length+1}`,label:'',criterion:'',resolvingSourceKind:'official statement or news'},items[items.length-1]])}><Plus size={14} strokeWidth={1.5} aria-hidden="true"/>Add an answer</button>}</>}/>}
   </div>
   {storyDraft&&written&&<aside className="predictions-ask-side">
    <StoryPanel draft={storyDraft} story={story} error={storyError} item={outlookItem}/>
   </aside>}
   {initialDraft?.price&&!price&&<p className="predictions-note predictions-price">The draft changed. The previous price calculation is detached.</p>}
   {price&&<PriceHistoryPanel key={price.symbol+':'+price.currency} question={price} horizon={horizon} onReady={priceReady}/>}
   <ReadingList query={searchWords(text.trim()||storyDraft?.storyTitle||'')} fallback={searchWords(chosen[0]&&!aboutStory?chosen[0].label:storyDraft?.storyTitle||'')} atOnce={Boolean(storyDraft)} known={(story?.articles||storyDraft?.articles||[]).map(item=>item.title)} extra={unsavedStory} chosen={current} onChosen={setCurrent}
    added={added} onAdded={setAdded} onWaiting={setWaitingFor} on={look} setOn={chooseLook} about={aboutStory?[]:chosen.map(item=>({id:item.id,label:item.label}))} reach={reach} onReach={setReach} since={since} onSince={setSince}/>
  </div>}
 </div>;
}

/** What a run would read, in one sentence; how a run works is one press away. */
function PlanCard({plan,outcomes}:{plan:RunResult;outcomes:Outcome[]}){
 const lines=plan.plan||[],counts=/(\d+) members? known now(?:, chosen by the question from \d+)?, (\d+) excluded/.exec(lines.join('\n')),read=Number(counts?.[1]||0),left=Number(counts?.[2]||0);
 return <div className="predictions-plan ge-card" role="status">
  <strong>{plan.status!=='dry_run'?plan.reason||'This question cannot run yet':counts&&!read?'Nothing to read yet':'Ready to run'}</strong>
  {counts&&<p>{read?`The model will read ${read} saved ${read===1?'source':'sources'} and nothing that was published later.`:'Memory holds nothing about this yet, and no prediction is made from nothing. Choose a report, or another subject.'}{left>0&&` ${left} ${left===1?'source is':'sources are'} left out because of ${left===1?'its':'their'} date or permission.`}</p>}
  {plan.comparables.length>0&&<p className="predictions-note">{plan.comparables.length} earlier {plan.comparables.length===1?'prediction that settled is':'predictions that settled are'} shown to the model as context, never as evidence.</p>}
  {plan.baseRate&&plan.baseRate.n>=5&&<BaseRateNote rate={plan.baseRate} outcomes={outcomes}/>}
  <details><summary>How a run works<ChevronDown size={14} strokeWidth={1.5} aria-hidden="true"/></summary><ol>{lines.map(line=><li key={line}>{line}</li>)}</ol></details>
 </div>;
}

/** Questions that a story raises, from its light outlook: a saved one is read for free; a new one is one model call that the
 * person asks for. A press on a question fills the field. */
function StoryQuestions({draft,story,unsaved,selection,onUse}:{draft:StoryDraft;story:StoryContext|null;unsaved:Article[];selection:ResearchSelection|null;onUse(item:OutlookDraft&{question?:string}):void}){
 const [items,setItems]=useState<Array<OutlookDraft&{question?:string}>>([]),[state,setState]=useState<'idle'|'running'>('idle'),[error,setError]=useState('');
 const body=useMemo(()=>({storyTitle:draft.storyTitle.slice(0,400),articles:draft.articles.slice(0,12).map(({link,title,publisher,publishedAt,snippet})=>({link,title:title.slice(0,400),publisher,publishedAt,snippet}))}),[draft]);
 useEffect(()=>{if(!story||story.unsaved?.length)return;const owner=new AbortController();predictionsClient.outlookSaved(body,owner.signal).then(value=>{if(!owner.signal.aborted&&value.outlook)setItems(value.outlook.outlook);}).catch(()=>{});return()=>owner.abort();},[story,body]);
 const run=async()=>{if(!selection)return;setState('running');setError('');try{if(unsaved.length)await predictionsClient.saveReports(unsaved);const value=await predictionsClient.outlookRun(body,{model:selection.model,effort:selection.effort});setItems(value.outlook.outlook);}
  catch(cause){setError((cause as Error).message);}finally{setState('idle');}};
 return <section className="predictions-story-questions ge-card" aria-label="Questions about this story">
  <header><div><h3>What could happen next here</h3>{!items.length&&<p>Write a question above, or let your model read these reports once and suggest some.</p>}</div>
   {!items.length&&<button type="button" className="ge-btn" disabled={!selection||state==='running'} onClick={()=>void run()}>{state==='running'?<Loader2 className="predictions-spin" size={15} aria-hidden="true"/>:<Sparkles size={15} strokeWidth={1.5} aria-hidden="true"/>}{state==='running'?'Reading the reports':'Suggest questions'}</button>}</header>
  {error&&<p className="predictions-error" role="alert">{error}</p>}
  {items.length>0&&<ul>{items.map(item=><li key={item.development}><button type="button" onClick={()=>onUse(item)}><span><strong>{outlookQuestion(item)}</strong><small>{LIKELIHOOD_LABEL[item.likelihood]}{item.by?`, by ${dateLabel(`${item.by}T12:00:00Z`)}`:''}. A quick reading, not a scored forecast.</small></span><ChevronRight size={17} strokeWidth={1.5} aria-hidden="true"/></button></li>)}</ul>}
 </section>;
}

/** The story the prediction started from: the outlook item, and the story's articles as Memory holds them. */
function StoryPanel({draft,story,error,item,wide=false}:{draft:StoryDraft;story:StoryContext|null;error:string;item?:OutlookDraft;/** Before a question is written, the story has the room. */wide?:boolean}){
 const [imageFailed,setImageFailed]=useState(false);
 const image=story?.articles.find(article=>article.image)?.image||draft.articles.find(article=>article.image)?.image;
 const openArticle=(article:StoryContext['articles'][number])=>{if(article.articleId&&article.revisionId)useAppStore.getState().openWindow('reader','Article Reader',{newsReference:{articleId:article.articleId,revisionId:article.revisionId},returnTo:{title:'Predictions'}},{width:1100,height:760});};
 return <section className="predictions-story ge-card" data-wide={wide||undefined} aria-label="From the story">
  {image&&!imageFailed&&<img className="predictions-story-image" src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>setImageFailed(true)}/>}
  <div className="predictions-story-body">
   <h3>{story?.storyTitle||draft.storyTitle}</h3>
   {item&&<div className="predictions-story-outlook">
    <div className="predictions-story-outlook-head"><span className="predictions-likelihood" data-likelihood={item.likelihood}>{LIKELIHOOD_LABEL[item.likelihood]}</span><span>Light outlook{item.by?`, by ${dateLabel(`${item.by}T12:00:00Z`)}`:''}</span></div>
    <p className="predictions-story-development">{item.development}</p>
    {item.why&&<p>{item.why}</p>}
    {item.watch&&<p className="predictions-story-watch">Watch for: {item.watch}</p>}
   </div>}
   {error&&<p className="predictions-error" role="alert">{error}</p>}
   {!story&&!error&&<p className="predictions-muted ge-late" role="status"><Loader2 className="predictions-spin" size={14} aria-hidden="true"/>Reading the story from Memory…</p>}
   {story&&<>
    {story.articles.length>0&&<h4>{story.articles.length} {story.articles.length===1?'article':'articles'} in the story</h4>}
    <ol className="predictions-story-articles">{story.articles.map(article=><li key={article.link}>
     <button type="button" disabled={!article.revisionId} title="Open in Article Reader" onClick={()=>openArticle(article)}>
      <span className="predictions-story-meta"><PublisherMark article={{source:article.publisher||'',link:article.link}} missing="none"/><span>{article.publisher||'Unknown publisher'}</span>{article.publishedAt?<em>{dateLabel(article.publishedAt)}</em>:null}</span>
      <span className="predictions-story-title">{article.title}</span></button></li>)}</ol>
    <p className="predictions-note">{story.articles.length?'The reports that Memory links to what you ask about are its evidence.':'Memory does not hold this story yet. The reports that you choose are saved when you predict, and are its evidence.'}{item?' The light outlook is a model claim: it is shown for you and is never given to the model as evidence.':''}</p>
   </>}
  </div>
 </section>;
}
