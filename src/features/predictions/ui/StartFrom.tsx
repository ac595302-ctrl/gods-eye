import React,{useEffect,useState} from 'react';
import {ChevronRight} from 'lucide-react';
import {fetchNewsFeed} from '../../../utils/newsFeedClient';
import {SectionHead} from '../../../shared/ui/hubParts';
import {Bone} from '../../../shared/ui/loadingBones';
import PublisherMark from '../../global-feed/ui/PublisherMark';
import {getArticlePublisherDisplayName} from '../../global-feed/runtime/sources-review/newsPublisher';
import AssetIdentity from '../../stock-desk/ui/components/AssetIdentity';
import type {Article} from '../../../store/useNewsStore';
import {comingResults,dollars,resultsDraft,shortName,startingStories,type Cluster,type Story} from './startingPoints';
import {dayLabel} from './words';
import {clearsWhenQuiet} from '../../../platform/windowCache';
import type {Draft} from './AskView';

const storyDraft=({lead,articles}:Story):Draft=>({story:{storyTitle:lead.title,articles:articles.map(item=>({link:item.link||item.url||item.id,title:item.title,publisher:getArticlePublisherDisplayName(item),...(item.pubDate?{publishedAt:String(item.pubDate)}:{}),...(item.contentSnippet?{snippet:item.contentSnippet.slice(0,1200)}:{}),...(item.image?{image:item.image}:{})}))}});

/** Read once in ten minutes, so a return to this page shows them at once. */
let kept:{at:number;stories:Story[]}|null=null;
const quiet=clearsWhenQuiet(()=>{kept=null;});
const recent=()=>kept&&Date.now()-kept.at<600_000?kept.stories:null;

/** The photo this app keeps of the report, else the publisher's picture through the app's own reader. */
function StoryPicture({lead,onLost}:{lead:Article;onLost():void}){
 const revision=(lead as {canonicalRevisionId?:unknown}).canonicalRevisionId,[at,setAt]=useState(0);
 const sources=[typeof revision==='string'&&/^[A-Za-z0-9_:.-]{1,200}$/.test(revision)?`/api/news/canonical/revisions/${encodeURIComponent(revision)}/photo?size=small`:'',/^https?:/i.test(lead.image||'')?`/api/connectors/research/image?${new URLSearchParams({url:lead.image!})}`:lead.image||''].filter(Boolean);
 return <img src={sources[Math.min(at,sources.length-1)]} alt="" decoding="async" onError={()=>{if(at+1<sources.length)setAt(at+1);else onLost();}}/>;
}

/** The coming results stand below the stories and come with them: a card is as high as its headline, so results that were
 * there first moved down. After this time they no longer wait. */
const STORIES_MS=3_000;

export function StartFrom({onStart}:{onStart(draft:Draft):void}){
 const [stories,setStories]=useState<Story[]|null>(recent),[results,setResults]=useState<ReturnType<typeof comingResults>|null>(null),[lost,setLost]=useState<string[]>([]),[waited,setWaited]=useState(false);
 useEffect(()=>{const owner=new AbortController(),limit=setTimeout(()=>setWaited(true),STORIES_MS);
  // Stories from the reports of two days that this app keeps come first: no news source is read, so they show at once.
  // A new installation keeps too few, and then the sources are read as Coverage Lens does.
  const read=async(kept:string)=>{const data=await fetchNewsFeed(`/api/news/feed?topic=WORLD&page=0&pageSize=60&region=global&language=any&coverage=1${kept}`,{signal:owner.signal}) as {articles?:Article[];analysis?:{clusters?:Cluster[]}};return startingStories(data.articles||[],data.analysis?.clusters||[],6);};
  if(!recent())void (async()=>{
   let next=await read('&kept=1').catch(()=>[] as Story[]);
   if(next.length<3&&!owner.signal.aborted)next=await read('').catch(()=>next);
   if(owner.signal.aborted)return;
   if(next.length){kept={at:Date.now(),stories:next};quiet();}setStories(next);
  })();
  void (async()=>{
   const options={credentials:'same-origin' as const,signal:owner.signal};
   let response=await fetch('/api/calendar/earnings',options);
   const status=()=>response.headers.get('X-GodsEye-Calendar-Status');
   if(status()==='refreshing'){
    await response.body?.cancel(); owner.signal.throwIfAborted();
    response=await fetch('/api/calendar/earnings?wait=1',options);
   }
   if(!response.ok||status()){await response.body?.cancel();return [];}
   const rows=await response.json();
   return comingResults(Array.isArray(rows)?rows:[]);
  })().then(rows=>{if(!owner.signal.aborted)setResults(rows);}).catch(()=>{if(!owner.signal.aborted)setResults([]);});
  return()=>{owner.abort();clearTimeout(limit);};},[]);
 // Remove expired forecast starters even after a suspended window wakes.
 // This boundary check never reads a provider.
 useEffect(()=>{
  if(!results?.length)return;
  const expires=Math.min(...results.map(row=>Math.min(Date.parse(row.retrievedAt!)+60*60_000,Date.parse(row.day))));
  const check=()=>{if(Date.now()>=expires)setResults(rows=>rows&&comingResults(rows));};
  const timer=setTimeout(check,Math.max(0,expires-Date.now())+1);
  window.addEventListener('focus',check);
  document.addEventListener('visibilitychange',check);
  return ()=>{clearTimeout(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check);};
 },[results]);
 const shown=stories?.filter(item=>!lost.includes(item.lead.id)).slice(0,3);
 return <div className="predictions-start">
  {(!shown||shown.length>0)&&<section aria-label="Ask about a story of today"><SectionHead title="Ask about a story of today"/>
   <div className="predictions-ideas" aria-busy={!shown||undefined}>{!shown?[0,1,2].map(index=><div key={index} className="predictions-idea ge-card ge-late" aria-hidden="true"><Bone style={{height:148,borderRadius:0}}/><span className="predictions-idea-text"><Bone style={{width:'46%'}}/><Bone style={{width:'94%'}}/><Bone style={{width:'70%'}}/></span></div>)
    :shown.map(item=><button key={item.lead.id} type="button" className="predictions-idea ge-card" onClick={()=>onStart(storyDraft(item))}>
     <StoryPicture lead={item.lead} onLost={()=>setLost(list=>[...list,item.lead.id])}/>
     <span className="predictions-idea-text"><span className="predictions-story-meta"><PublisherMark article={item.lead} missing="none"/><span>{getArticlePublisherDisplayName(item.lead)}</span>{item.articles.length>1&&<em>{item.articles.length} reports</em>}</span><strong>{item.lead.title}</strong></span></button>)}</div></section>}
  {(shown||waited)&&results&&results.length>0&&<section aria-label="Ask about coming results"><SectionHead title="Ask about coming results" note="Companies that report in the next six weeks"/>
   <ul className="predictions-results ge-card ge-rows">{results.map(call=><li key={call.symbol}><button type="button" onClick={()=>{
    const current=comingResults([call])[0];
    if(current)onStart(resultsDraft(current));
    else setResults(comingResults(results));
   }}><AssetIdentity symbol={call.symbol}/><span><strong>Will {shortName(call.name)} report more than {dollars(call.forecast)} a share?</strong><small>{dayLabel(call.day)}. EPS estimate {dollars(call.forecast)} · {call.source} · Read {new Date(call.retrievedAt!).toLocaleString()}.</small></span><ChevronRight size={17} strokeWidth={1.5} aria-hidden="true"/></button></li>)}</ul></section>}
 </div>;
}
