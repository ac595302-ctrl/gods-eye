import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Check,ChevronDown,FileText,Loader2,Plus,RefreshCw,Search,StickyNote,Table2,X} from 'lucide-react';
import type {Article} from '../../../store/useNewsStore';
import {useAppStore} from '../../../store/useAppStore';
import DateField from '../../../components/ui/DateField';
import {Switch} from '../../../shared/ui/hubParts';
import {useCloseOnOutside} from '../../../shared/ui/closeOnOutside';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import PublisherMark from '../../global-feed/ui/PublisherMark';
import {shownPublisher} from '../../global-feed/runtime/sources-review/newsPublisher';
import {predictionsClient,type AddedRecord} from './client';
import {useEvidenceSearch} from './useEvidenceSearch';

/** How many current reports are chosen at first, how many are listed, and how many one question can take. */
const CHOSEN_FIRST=12,LISTED_FIRST=12,LISTED=24;
export const MOST_READ=40;
/** What a run reads of the records that Memory links to a subject: see PROMPT_MEMBER_LIMIT and ALL_MEMBER_LIMIT on the server. */
const BEST_FEW=12,BEST_MOST=80,ALL_MOST=240;
const LOOK_FOR_MS=15_000;
const dateLabel=(value:string)=>new Date(value).toLocaleDateString(undefined,{month:'short',day:'numeric'});
const titleKey=(title:string)=>title.toLowerCase().replace(/[^a-z0-9]+/g,'');
const one=(items:Article[])=>items.filter((item,index,all)=>all.findIndex(other=>titleKey(other.title)===titleKey(item.title))===index);
const openReport=(article:Partial<Article>)=>useAppStore.getState().openWindow('reader','Article Reader',{...article,returnTo:{title:'Predictions'}},{width:1100,height:760});
const openAdded=(record:AddedRecord)=>record.type==='Report'&&record.link?openReport({id:record.link,title:record.label,link:record.link,url:record.link,source:record.publisher||'',pubDate:record.at||''} as Partial<Article>):useAppStore.getState().openWindow('files','Unified Files',{objectId:record.id});
const AddedIcon=({type}:{type:string})=>/table|dataset|workbook|sheet/i.test(type)?<Table2 size={14} strokeWidth={1.5} aria-hidden="true"/>:/note|memo/i.test(type)?<StickyNote size={14} strokeWidth={1.5} aria-hidden="true"/>:<FileText size={14} strokeWidth={1.5} aria-hidden="true"/>;
const recordMark=(record:AddedRecord)=>record.type==='Report'&&record.link?<PublisherMark article={{source:record.publisher||'',link:record.link}} missing="none"/>:<AddedIcon type={record.type}/>;
const recordBy=(record:AddedRecord)=>record.type==='Report'?record.publisher||'Saved report':record.type;

/** Everything a prediction will read, in one place: this week's reports about the question (from the feed's news index, no
 * model), what the person adds from Memory or the news, and how much of what Memory links to the subject. The chosen reports
 * are saved to Memory when the evidence is checked or the prediction runs. Nothing else is kept. */
export function ReadingList({query,fallback='',atOnce,known,extra=[],chosen,onChosen,added,onAdded,onWaiting,on,setOn,about,reach,onReach,since,onSince}:{
 query:string;/** Used when the question finds nothing. */fallback?:string;/** A story is looked up at once; a question when the typing stops. */atOnce:boolean;known:string[];
 /** Reports of the story that are not saved yet. */extra?:Article[];chosen:Article[];onChosen(articles:Article[]):void;added:AddedRecord[];onAdded(records:AddedRecord[]):void;
 /** True while the reports of this question are still looked up. */onWaiting(waiting:boolean):void;on:boolean;setOn(value:boolean):void;
 /** What the question is about, by its records. */about:Array<{id:string;label:string}>;reach:'best'|'all';onReach(value:'best'|'all'):void;since:string;onSince(value:string):void}){
 const ownerWindow=useOwnerWindow();
 const [state,setState]=useState<{kind:'idle'|'loading'}|{kind:'failed'|'ready';articles:Article[];about:string}>({kind:'idle'}),owner=useRef<AbortController|null>(null),[more,setMore]=useState(false);
 const knownKeys=new Set(known.map(titleKey));
 // What someone chose by hand stays; until then the best of every look is chosen.
 const spare=useRef(fallback);spare.current=fallback;
 const touched=useRef(false),lists=useRef<Article[]>([]),byHand=useRef<Article[]>([]),first=useRef(atOnce);
 const look=useCallback(()=>{if(!query)return;owner.current?.abort();const current=owner.current=new AbortController(),limit=ownerWindow.setTimeout(()=>current.abort(new Error('slow')),LOOK_FOR_MS),asked=query;
  setState(value=>value.kind==='ready'?value:{kind:'loading'});
  predictionsClient.newReports(asked,current.signal).then(articles=>articles.length||!spare.current||spare.current===asked?articles:predictionsClient.newReports(spare.current,current.signal)).then(articles=>{if(owner.current!==current)return;
   // A story keeps what every look found; a question that was changed keeps only what is about it now, and what was chosen by hand.
   const merged=one([...byHand.current,...extra,...articles,...(atOnce?lists.current:touched.current?chosen:[])]);
   lists.current=merged;setState({kind:'ready',articles:merged,about:asked});})
   .catch(()=>{if(owner.current===current)setState({kind:'failed',articles:lists.current,about:asked});}).finally(()=>ownerWindow.clearTimeout(limit));
 // The list is read for one question at a time.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[query,atOnce]);
 const looked='about' in state?state.about:'',enough=query.split(' ').length>1;
 useEffect(()=>{if(!on||!enough||looked===query)return;const wait=first.current?0:1200;first.current=false;const timer=ownerWindow.setTimeout(look,wait);return()=>ownerWindow.clearTimeout(timer);},[on,enough,query,looked,look,ownerWindow]);
 useEffect(()=>()=>{const last=owner.current;owner.current=null;last?.abort();},[]);
 const waiting=on&&enough&&looked!==query;
 useEffect(()=>{onWaiting(waiting);},[waiting,onWaiting]);
 const listedAll=one([...byHand.current,...extra,...('articles' in state?state.articles:[])]).filter(item=>!knownKeys.has(titleKey(item.title))).slice(0,LISTED+byHand.current.length),shown=more?listedAll:listedAll.slice(0,LISTED_FIRST+byHand.current.length);
 // The first ones are chosen until a person chooses. The story's own reports come first; they are known a moment after the
 // lookup, when Memory has said which of them it does not hold (20 Dec 2026: they were listed, but not chosen).
 const listed=listedAll.map(item=>titleKey(item.title)).join('|');
 useEffect(()=>{if(!touched.current&&(listed||state.kind==='ready'))onChosen(listedAll.slice(0,CHOSEN_FIRST));
 // The titles name the list.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[listed,state.kind,onChosen]);
 const room=MOST_READ-added.length,every=Math.min(room,listedAll.length),choose=(articles:Article[])=>{touched.current=true;onChosen(articles.slice(0,room));};
 const toggle=(article:Article)=>choose(chosen.some(item=>item.id===article.id)?chosen.filter(item=>item.id!==article.id):[...chosen,article]);
 const addReport=(article:Article)=>{byHand.current=one([article,...byHand.current]);choose(one([article,...chosen]));};
 const addRecord=(record:AddedRecord)=>onAdded(added.some(item=>item.id===record.id)?added:[record,...added].slice(0,MOST_READ));

 // How much Memory holds about the subject: counted once for each subject.
 const ids=about.map(item=>item.id).join(','),[held,setHeld]=useState<{ids:string;count:number;more:boolean}|null>(null);
 useEffect(()=>{if(!ids){setHeld(null);return;}const read=new AbortController();
  predictionsClient.memoryAbout(ids.split(','),read.signal).then(all=>setHeld({ids,count:all.reduce((sum,item)=>sum+item.count,0),more:all.some(item=>item.more)})).catch(()=>{if(!read.signal.aborted)setHeld(null);});return()=>read.abort();},[ids]);
 const memory=held&&held.ids===ids?held:null,records=memory?`${memory.more?'more than ':''}${memory.count.toLocaleString('en-US')} records`:'';
 const memoryText=!memory?'What Memory links to it is read too.':!memory.count?'Memory links no record to it yet. The reports below are read.':memory.count===1?'The one record that Memory links to it is read.':memory.count<=BEST_FEW?`All ${records} that Memory links to it are read.`
  :reach==='all'?`${memory.count<=ALL_MOST?`All ${records} are read.`:`Memory links ${records} to it. The ${ALL_MOST} that fit the question best are read.`} This uses more of your model allowance.`:`Memory links ${records} to it. Those that fit the question are read, at most ${BEST_MOST}.`;
 const total=chosen.length+added.length;
 return <section className="predictions-read ge-card" aria-label="What it will read">
  <header className="predictions-read-head"><div><h3>What it will read</h3><p>{waiting?'Looking for this week’s reports.':total?`${total} ${total===1?'report or record':'reports and records'}${about.length?', and your Memory':''}. Add more, or take some out.`:'Add reports or data, or let it read your Memory.'}</p></div>
   <AddToList chosen={chosen} added={added} full={total>=MOST_READ} onReport={addReport} onRecord={addRecord}/></header>
  {about.length>0&&<div className="predictions-read-memory">
   <div><strong>Your Memory about {about.map(item=>item.label).join(' and ')}</strong><p>{memoryText}</p>
    <details className="predictions-more"><summary>{since?`Only what was learned since ${dateLabel(`${since}T12:00:00`)}`:'Use only recent evidence'}<ChevronDown size={14} strokeWidth={1.5} aria-hidden="true"/></summary><label className="predictions-field"><span>Evidence learned since</span><DateField aria-label="Evidence learned since" value={since} max={new Date().toISOString().slice(0,10)} onValueChange={onSince}/></label></details></div>
   {memory&&memory.count>BEST_FEW&&<div className="ge-tabs" role="group" aria-label="How much of your Memory it reads">
    <button type="button" className="ge-tab" aria-pressed={reach==='best'} onClick={()=>onReach('best')}>What fits</button>
    <button type="button" className="ge-tab" aria-pressed={reach==='all'} onClick={()=>onReach('all')}>Everything</button></div>}
  </div>}
  {waiting&&!shown.length&&<div className="predictions-read-list" role="status" aria-label="Looking for this week’s reports">{[0,1,2,3,4,5].map(item=><span key={item} className="predictions-read-bone" aria-hidden="true"/>)}</div>}
  {!enough&&!added.length&&!shown.length&&<p className="predictions-note">Write the question. This week’s reports about it appear here.</p>}
  {state.kind==='failed'&&!waiting&&<p className="predictions-error" role="alert">Current reports could not be looked up. What Memory holds is still used.</p>}
  {state.kind==='ready'&&!waiting&&!listedAll.length&&!added.length&&<p className="predictions-note">{known.length?'No other current report was found.':'No current report was found for these words. What Memory holds is used.'}</p>}
  {(shown.length>0||added.length>0)&&<ol className="predictions-read-list" data-old={waiting||undefined}>
   {added.map(record=><li key={record.id}>
    <button type="button" className="predictions-use is-on" aria-label={`Take out ${record.label}`} title="Take out" onClick={()=>onAdded(added.filter(item=>item.id!==record.id))}><X size={12} strokeWidth={2.2} aria-hidden="true"/></button>
    <button type="button" className="predictions-read-report" title="Open" onClick={()=>openAdded(record)}>
     <span className="predictions-story-meta">{recordMark(record)}<span>{recordBy(record)}, from Memory</span>{record.at&&<em>{dateLabel(record.at)}</em>}</span>
     <span className="predictions-story-title">{record.label}</span></button></li>)}
   {shown.map(article=>{const used=chosen.some(item=>item.id===article.id);return <li key={article.id}>
    <label className="predictions-use" title={used?'This report is read':'This report is not read'}><input type="checkbox" aria-label={`Use ${article.title}`} checked={used} onChange={()=>toggle(article)}/><Check size={12} strokeWidth={2.4} aria-hidden="true"/></label>
    <button type="button" className="predictions-read-report" title="Open in Article Reader" data-off={!used||undefined} onClick={()=>openReport(article)}>
     <span className="predictions-story-meta"><PublisherMark article={article} missing="none"/><span>{shownPublisher(article)}</span><em>{article.pubDate?dateLabel(article.pubDate):'No date'}</em></span>
     <span className="predictions-story-title">{article.title}</span></button></li>;})}</ol>}
  <footer className="predictions-read-foot">
   {listedAll.length>0&&<span><span className="ge-figure">{chosen.length} of {listedAll.length}</span> reports chosen</span>}
   {listedAll.length>1&&<button type="button" className="predictions-link" onClick={()=>choose(chosen.length<every?listedAll:[])}>{chosen.length<every?'Choose all':'Choose none'}</button>}
   {listedAll.length>shown.length&&<button type="button" className="predictions-link" onClick={()=>setMore(true)}>Show {listedAll.length-shown.length} more</button>}
   {query&&state.kind!=='loading'&&!waiting&&<button type="button" className="predictions-link" onClick={look}><RefreshCw size={13} strokeWidth={1.5} aria-hidden="true"/>{state.kind==='idle'?'Find current reports':'Look again'}</button>}
   <span className="predictions-read-switch"><span>Look up the question’s words in the news</span><Switch checked={on} onChange={setOn} label="Look up the question’s words in the news"/></span>
  </footer>
 </section>;
}

/** One field that finds what the person wants to add: records of Memory (reports, tables, notes, files) and reports in the news. */
const searchRecords=(query:string,signal:AbortSignal)=>predictionsClient.evidence(query,signal);
const searchReports=(query:string,signal:AbortSignal)=>predictionsClient.newReports(query,signal);
export function AddToList({chosen,added,full,onReport,onRecord}:{chosen:Article[];added:AddedRecord[];full:boolean;onReport(article:Article):void;onRecord(record:AddedRecord):void}){
 const [query,setQuery]=useState(''),[open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null),ownerWindow=useOwnerWindow(),words=query.trim(),shown=open&&words.length>1;
 const records=useEvidenceSearch(words,searchRecords,260,ownerWindow),news=useEvidenceSearch(words,searchReports,900,ownerWindow);
 useCloseOnOutside(root,shown,()=>{setOpen(false);setQuery('');});
 const reports=news.state.items.filter(item=>!records.state.items.some(record=>titleKey(record.label)===titleKey(item.title))).slice(0,10);
 const row=(key:string,inList:boolean,icon:React.ReactNode,by:string,at:string|undefined,title:string,add:()=>void)=><li key={key}><button data-search-result type="button" disabled={inList||full} aria-label={inList?`${title}, in the list`:`Add ${title}`} onClick={add}>
  <span className="predictions-add-text"><span className="predictions-story-meta">{icon}<span>{by}</span>{at&&<em>{dateLabel(at)}</em>}</span><span className="predictions-story-title">{title}</span></span>{inList?<Check size={16} strokeWidth={1.8} aria-hidden="true"/>:<Plus size={16} strokeWidth={1.6} aria-hidden="true"/>}</button></li>;
 const looking=(where:string)=><p className="predictions-muted" role="status"><Loader2 className="predictions-spin" size={14} aria-hidden="true"/>{where}</p>;
 const failed=(where:string,retry:()=>void)=><p className="predictions-error" role="alert">{where} could not be searched. <button type="button" className="predictions-link" onClick={retry}>Try again</button></p>;
 const navigate=(event:React.KeyboardEvent)=>{if(event.key==='Escape'&&shown){event.preventDefault();event.stopPropagation();setOpen(false);input.current?.focus();return;}if(!shown||!['ArrowDown','ArrowUp'].includes(event.key))return;
  const buttons=Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button[data-search-result]:not(:disabled)')||[]);if(!buttons.length)return;
  event.preventDefault();const index=buttons.indexOf(event.target as HTMLButtonElement),next=event.key==='ArrowDown'?(index+1)%buttons.length:(index<=0?buttons.length-1:index-1);buttons[next].focus();};
 return <div className="predictions-add" ref={root} onKeyDown={navigate}>
  <Search size={15} strokeWidth={1.6} aria-hidden="true"/>
  <input ref={input} type="search" className="predictions-add-field" aria-label="Add reports or data" aria-controls={shown?"predictions-add-results":undefined} placeholder="Add reports, tables, notes or files" value={query} onClick={()=>setOpen(true)} onKeyDown={event=>{if(event.key==='ArrowDown')setOpen(true);}} onChange={event=>{setQuery(event.target.value);setOpen(true);}}/>
  {shown&&<div id="predictions-add-results" className="predictions-add-results" role="region" aria-label="What you can add">
   {full&&<p className="predictions-note">A question can take {MOST_READ} reports and records. Take one out to add another.</p>}
   <h4>In your Memory</h4>
   {records.state.status==='failed'?failed('Memory',records.retry):records.state.status==='loading'?looking('Looking in your Memory…'):records.state.items.length?<ul>{records.state.items.map(record=>row(record.id,added.some(item=>item.id===record.id),recordMark(record),recordBy(record),record.at,record.label,()=>onRecord(record)))}</ul>:<p className="predictions-note">Memory holds no report, table, note or file with these words.</p>}
   <h4>In the news now</h4>
   {news.state.status==='failed'?failed('News',news.retry):news.state.status==='loading'?looking('Looking in the news…'):reports.length?<ul>{reports.map(article=>row(article.id,chosen.some(item=>titleKey(item.title)===titleKey(article.title)),<PublisherMark article={article} missing="none"/>,shownPublisher(article),article.pubDate||undefined,article.title,()=>onReport(article)))}</ul>:<p className="predictions-note">No other current report has these words.</p>}
  </div>}
 </div>;
}
