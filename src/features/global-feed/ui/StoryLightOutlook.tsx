import {noJson} from '../../../shared/noJson';
import React,{useEffect,useMemo,useState} from 'react';
import {modelLabel} from '../../../shared/modelName';
import WaitButton from '../../../shared/ui/WaitButton';
import './storyOutlook.css';
import type {Article} from '../../../store/useNewsStore';
import {getArticlePublisherDisplayName} from '../runtime/sources-review/newsPublisher';
import ReaderResearchControl from '../../article-reader/ui/ReaderResearchControl';
import type {ResearchSelection} from '../../ask-ai/runtime/researchSelection';
import {useAppStore} from '../../../store/useAppStore';

type Item={development:string;question?:string;likelihood:'likely'|'possible'|'unlikely';by?:string;why:string;citations:string[];watch?:string};
type Outlook={key:string;storyTitle:string;articles:Array<{id:string;link:string;title:string;publisher?:string;publishedAt?:string}>;outlook:Item[];caveat?:string;model:string;createdAt:string;usedArticles:number;suppliedArticles:number};
const LIKELIHOOD={likely:'Likely',possible:'Possible',unlikely:'Unlikely'} as const;
const readableDay=(day:string)=>new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});

/** Light outlook for a Coverage Lens story: what may happen next, from this story's loaded reporting.
 * Opening the story only reads a saved outlook (free). A new one is one model call, made only when the
 * operator presses Light outlook. It is not a scored prediction; "Full prediction" opens Predictions. */
export default function StoryLightOutlook({title,articles,onOpenArticle}:{title:string;articles:Article[];onOpenArticle(article:Article):void}){
 const openWindow=useAppStore(state=>state.openWindow);
 const body=useMemo(()=>({storyTitle:title.slice(0,400),articles:articles.slice(0,40).map(item=>({link:(item.link||item.url||item.id).slice(0,2000),title:item.title.slice(0,400),publisher:getArticlePublisherDisplayName(item).slice(0,200),
  ...(item.pubDate?{publishedAt:String(item.pubDate).slice(0,40)}:{}),snippet:(item.contentSnippet||'').slice(0,4000)}))}),
  // Keyed by the story's content, not the array identity, so a re-render never repeats the lookup.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [title,articles.map(item=>(item.link||item.url||item.id)+'|'+item.title).join('\n')]);
 const [outlook,setOutlook]=useState<Outlook|null>(null),[state,setState]=useState<'checking'|'idle'|'running'|'error'>('checking'),[error,setError]=useState(''),[selection,setSelection]=useState<ResearchSelection|null>(null);
 useEffect(()=>{const controller=new AbortController();setOutlook(null);setState('checking');
  fetch('/api/predictions/light-outlook/lookup',{method:'POST',signal:controller.signal,credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body)})
   .then(response=>response.ok?response.json():{outlook:null}).then(value=>{if(!controller.signal.aborted){setOutlook(value.outlook||null);setState('idle');}}).catch(()=>{if(!controller.signal.aborted)setState('idle');});
  return ()=>controller.abort();},[body]);
 const run=async()=>{
  if(!selection)return;setState('running');setError('');
  try{const response=await fetch('/api/predictions/light-outlook',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({...body,model:selection.model,effort:selection.effort||undefined})});
   const value=await response.json().catch(noJson);if(!response.ok)throw Error(typeof value.error==='string'?value.error:`Request failed (${response.status}).`);setOutlook(value.outlook);setState('idle');}
  catch(caught){setError(caught instanceof Error?caught.message:'The light outlook failed.');setState('error');}
 };
 const byLink=new Map(articles.map(item=>[item.link||item.url||item.id,item]));
 const cite=(id:string)=>{const source=outlook?.articles.find(item=>item.id===id);const article=source&&byLink.get(source.link);
  return <button key={id} type="button" className="story-outlook-cite" title={source?.title||id} aria-label={`Report ${id.replace(/^A/,'')}: ${source?.title||'not loaded'}`} disabled={!article} onClick={()=>article&&onOpenArticle(article)}>{id.replace(/^A/,'')}</button>;};
 // The full prediction starts from this story: its articles (Predictions resolves them from Memory and offers
 // the people they mention as subjects) and the chosen outlook item (prefills the question and how it settles).
 const full=(item?:Item)=>openWindow('predictions','Predictions',{draftQuestion:(item?.question?item.question:item?`Will this happen${item.by?` by ${readableDay(item.by)}`:''}: ${item.development.replace(/[.?!\s]+$/,'')}?`:'').slice(0,400),...(item?.by?{draftHorizon:item.by}:{}),
  story:{storyTitle:body.storyTitle,articles:body.articles.map(article=>({link:article.link,title:article.title}))},
  ...(item?{outlookItem:{development:item.development,likelihood:item.likelihood,...(item.by?{by:item.by}:{}),why:item.why.replace(/\s*\[A\d+\]/g,'').slice(0,900),...(item.watch?{watch:item.watch}:{})}}:{})},{width:1200,height:800});
 return <section className="story-outlook" aria-label="Light outlook">
  <header><h3>What may happen next</h3><p>A quick reading of this story's {articles.length===1?'one report':`${articles.length} reports`}. It is not a scored prediction.</p></header>
  {state==='checking'&&<p className="story-outlook-note" role="status">Checking for a saved outlook…</p>}
  {outlook&&<>
   <ol className="story-outlook-list">{outlook.outlook.map((item,index)=><li key={index}>
    <span className="story-outlook-likelihood" data-likelihood={item.likelihood}>{LIKELIHOOD[item.likelihood]}</span>
    <div><strong>{item.development}{item.by&&<em>, by {readableDay(item.by)}</em>}</strong><p>{item.why.replace(/\s*\[A\d+\]/g,'')} {item.citations.map(cite)}</p>{item.watch&&<small>Watch for: {item.watch}</small>}
     <button type="button" className="feed-quiet-button" onClick={()=>full(item)}>Full prediction</button></div></li>)}</ol>
   <p className="story-outlook-note">{outlook.caveat?`${outlook.caveat} `:''}Written {new Date(outlook.createdAt).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})} by {modelLabel(outlook.model)} from {outlook.usedArticles} of {outlook.suppliedArticles} articles. Saved in Unified Memory as a model claim; it is reused until this story's articles change.</p>
  </>}
  {!outlook&&state!=='checking'&&<div className="story-outlook-start">
   <ReaderResearchControl remember="Light outlook" contextLabel="Light outlook model" onSelection={setSelection} disabled={state==='running'}/>
   <WaitButton className="ge-btn ge-btn-small" disabled={!selection||state==='running'} onPress={run} waiting="Writing…">{state==='running'?'Writing…':'Light outlook'}</WaitButton>
   <button type="button" className="feed-quiet-button" onClick={()=>full()}>Full prediction</button>
   <p className="story-outlook-note">{selection?'One model call when you press it. Nothing runs by itself.':'Choose a model to write one. Nothing runs by itself.'}</p>
  </div>}
  {state==='error'&&<p className="story-outlook-error" role="alert">{error}</p>}
 </section>;
}
