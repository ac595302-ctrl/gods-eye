import WaitButton from '../../../shared/ui/WaitButton';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import { lazy } from '../../../platform/lazyView';
import {createPortal} from 'react-dom';
import {Bookmark,Check,SlidersHorizontal,Sparkles,X} from 'lucide-react';
import PublisherMark from './PublisherMark';
import CoverageButton from './CoverageButton';
import {useCloseOnOutside} from '../../../shared/ui/closeOnOutside';
import type {Article} from '../../../store/useNewsStore';
import type {VideoItem} from '../shared/videoFeed';
import {useForYouStore} from '../../../store/useForYouStore';
import StoryPhoto from './StoryPhoto';
import FeedPart from './FeedPart';
import {hasDiscoveryMediaAccess} from '../runtime/for-you/discoveryArticlePool';
import {useForYouEdition} from '../runtime/for-you/useForYouEdition';
import {articleMatchesFeedCategory} from '../runtime/feedCategoryMatch';
import {getArticlePublisherDisplayName as articlePublisherName} from '../runtime/sources-review/newsPublisher';
import {cleanArticleCaption} from '../runtime/canonical-news/canonicalArticleTopics';
import {leadSentences} from '../../../shared/wordLines';
import {AUTO_FEED_PAGES,FeedEnd,FeedTop} from './KeepReading';
import './discoveryView.css';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';

const DiscoveryContext=lazy(()=>import('./DiscoveryContext'));
// The line over the stories is in the page's first picture (platform/lazyView.ts).
if(typeof window!=='undefined')void DiscoveryContext.preload();
const topicParts=()=>import('./DiscoveryTopicContext');
const DiscoveryLenses=lazy(()=>topicParts().then(part=>({default:part.DiscoveryLenses}))),SecurityWatch=lazy(()=>topicParts().then(part=>({default:part.SecurityWatch}))),SavedForLater=lazy(()=>topicParts().then(part=>({default:part.SavedForLater}))),AboutYourMix=lazy(()=>topicParts().then(part=>({default:part.AboutYourMix})));
const ForYouVideos=lazy(()=>import('./video/ForYouVideos'));
const topics=[['ALL','Your mix'],['WORLD','World'],['TECHNOLOGY','Technology'],['FINANCE','Markets'],['SPORTS','Sports'],['CYBERSECURITY','Cyber']] as const;
const regions=[['us','United States'],['europe','Europe'],['asia','Asia Pacific'],['africa','Africa'],['middleeast','Middle East'],['latinamerica','Latin America']] as const;
const choice=(label:string,on:boolean,choose:()=>void)=><button key={label} type="button" role="menuitemcheckbox" aria-checked={on} onClick={choose}><span>{label}</span>{on&&<Check size={15} aria-hidden="true"/>}</button>;
const key=(article:Article)=>article.link||article.url||article.id;
const time=(article:Article)=>Number.isFinite(Date.parse(article.pubDate||''))?new Date(article.pubDate!).toLocaleDateString(undefined,{month:'short',day:'numeric'}):'Date unavailable';

export default function ForYouView({refresh,shown,topicsSlot,query,onQuery:setQuery,articles,onOpen,onCoverage,onAsk,onSave,onMarket,onBrowse,onTopic,onSports,onWatch,hasMore,loading,onMore,pages=1,error,outage,onCheck,checking}:{refresh?:number;/** Takes what is on the page, in its order, the first story last: that one has its own Ask button. */shown?:React.RefObject<Article[]>;/** The place in the feed's header for the topics; without one they stand at the top of the page. */topicsSlot?:HTMLElement|null;/** The feed could not be read: an empty mix then says so, and not that the topics are at fault. */outage?:boolean;/** Pages of reporting the mix draws on; past the limit the reader asks for more. */pages?:number;error?:string;onCheck?():void;checking?:boolean;/** The header's search words narrow this mix as they are typed. */query:string;onQuery(query:string):void;onWatch?(item:VideoItem):void;hasMore:boolean;loading:boolean;onMore():void;onTopic?(topic:string):void;onSports?():void;articles:Article[];/** `items`: the stories in the order this view shows them, so the reader goes on in that order. */onOpen(article:Article,items:Article[]):void;onCoverage(article:Article):void;onAsk(article:Article):void;onSave(article:Article):void;onMarket(symbol:string):void;onBrowse(topic:string):void}){
  const preferences=useForYouStore(state=>state.global);
  const setTopics=useForYouStore(state=>state.setGlobalTopics),setRegions=useForYouStore(state=>state.setGlobalRegions),setKeywords=useForYouStore(state=>state.setGlobalKeywords),setLanguages=useForYouStore(state=>state.setGlobalLanguages);
  const [customize,setCustomize]=useState(false),[keyword,setKeyword]=useState(''),[visibleLimit,setVisibleLimit]=useState(20);
  const interests=useRef<HTMLDivElement>(null);
  useCloseOnOutside(interests,customize,()=>setCustomize(false));
  const {stories:ranked,category,chooseCategory:setCategory,waiting,showUpdates,more}=useForYouEdition(loading&&!articles.length?undefined:articles,true,refresh);
  const chooseCategory=(value:string)=>{setCategory(value);setVisibleLimit(20);onTopic?.(value);};
  const stories=useMemo(()=>ranked.filter(article=>!query.trim()||`${article.title} ${article.contentSnippet||''} ${articlePublisherName(article)}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())),[ranked,query]);
  const lead=stories[0];
  useEffect(()=>{if(shown)shown.current=[...stories.slice(1),...stories.slice(0,1)];},[shown,stories]);
  const remaining=stories.filter(article=>article!==lead),headlines=remaining.slice(0,3);
  // The next two stand under the lead, so the page has no empty place beside a long column. One story at least stays for the list.
  const under=remaining.slice(3,Math.min(5,remaining.length-1)),stream=remaining.slice(3+under.length,visibleLimit-1);
  const toggle=(values:string[],value:string)=>values.includes(value)?values.filter(item=>item!==value):[...values,value];
  const caption=(article:Article)=>cleanArticleCaption({title:article.title,snippet:article.contentSnippet,publisher:articlePublisherName(article)});
  const source=(article:Article)=><div className="discovery-source"><PublisherMark article={article} missing="none"/><span>{articlePublisherName(article)}</span><time>{time(article)}</time></div>;
  const actions=(article:Article)=><div className="discovery-actions"><button type="button" className="feed-icon-button" aria-label={`Ask Feed about ${article.title}`} title="Ask Feed about this story" onClick={()=>onAsk(article)}><Sparkles/></button><CoverageButton article={article} onCoverage={onCoverage}/><WaitButton className="feed-icon-button" aria-label={`Review and save ${article.title}`} title="Opens it in Memory Review, where you keep it or leave it out" onPress={()=>onSave(article)} icon={<Bookmark/>}/></div>;
  const moreRanked=ranked.length>visibleLimit,endMode=loading?'loading' as const:moreRanked?'auto' as const:!hasMore?'end' as const:pages>=AUTO_FEED_PAGES?'ask' as const:'auto' as const;
  const bar=<div className="foryou-topics" ref={interests}>
    <nav className="ge-tabs global-topic-tabs" aria-label="For You topics">{topics.map(([value,label])=><button key={value} type="button" className="ge-tab" aria-pressed={category===value} onClick={()=>chooseCategory(value)}>{label}</button>)}</nav>
      <button className="feed-icon-button" type="button" aria-label="Your interests" title="Your interests" aria-haspopup="dialog" aria-expanded={customize} onClick={()=>setCustomize(value=>!value)}><SlidersHorizontal/></button>
    {customize&&<div className="feed-popover discovery-preferences" role="dialog" aria-label="Personalize For You"><header><h2>Your interests</h2><button type="button" className="feed-icon-button" aria-label="Close interests" onClick={()=>setCustomize(false)}><X/></button></header>
      <form onSubmit={event=>{event.preventDefault();if(keyword.trim()){setKeywords([...new Set([...preferences.keywords,keyword.trim()])].slice(0,8));setKeyword('');}}}><input aria-label="For You interest keyword" value={keyword} onChange={event=>setKeyword(event.target.value)} maxLength={100} placeholder="A person, place or idea"/><button type="submit">Add</button></form>
      {preferences.keywords.length>0&&<div className="discovery-interest-chips">{preferences.keywords.map(value=><span key={value}>{value}<button type="button" aria-label={`Remove ${value}`} onClick={()=>setKeywords(preferences.keywords.filter(item=>item!==value))}><X size={13}/></button></span>)}</div>}
      <p>Topics first</p><div className="feed-menu-columns">{topics.filter(([value])=>value!=='ALL').map(([value,label])=>choice(label,preferences.topics.includes(value),()=>setTopics(toggle(preferences.topics,value))))}</div>
      <hr/><p>Regions first</p><div className="feed-menu-columns">{regions.map(([value,label])=>choice(label,preferences.regions.includes(value),()=>setRegions(toggle(preferences.regions,value))))}</div>
      <hr/><label><span>Language</span><select aria-label="For You language" value={preferences.languages.length===1?preferences.languages[0]:''} onChange={event=>setLanguages(event.target.value?[event.target.value]:[])}><option value="">All languages</option>{[['en','English'],['es','Spanish'],['fr','French'],['de','German'],['pt','Portuguese'],['it','Italian'],['ar','Arabic']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    </div>}
  </div>;
  return <section className="discovery-view" aria-label="For You briefing">
    {topicsSlot===undefined?bar:topicsSlot&&createPortal(bar,topicsSlot)}
    <FeedTop count={waiting} onShow={showUpdates} onCheck={onCheck} checking={checking}/>
    {!stories.length&&loading&&!query?<LoadingSkeleton label="Loading reporting" shape="cards"/>
      :!stories.length&&outage&&!query&&!articles.length?<div className="discovery-empty"><h2>Feed temporarily unavailable</h2><p>The latest reporting could not be read, and no stories are saved for this view. Your interests are unchanged.</p><button className="ge-btn" type="button" disabled={checking} onClick={onCheck}>{checking?'Trying again':'Try again'}</button></div>
      :!stories.length?<div className="discovery-empty"><h2>{query?'No stories match this search':loading?'Loading reporting':'Your mix is ready for more reporting'}</h2><p>{query?'Press Enter to search every feed tab and Memory, or clear the search.':'No loaded story matches this topic and your interests.'}</p><button className="ge-btn" type="button" onClick={()=>{setCategory('ALL');setQuery('');onBrowse('ALL');}}>Browse live reporting</button></div>
      :<>
      <div className="foryou-strip-place" data-category={category}><FeedPart name="Markets and weather" quiet><React.Suspense fallback={null}><DiscoveryContext category={category} onSports={onSports} onMarket={onMarket} onLocationTopic={location=>{setQuery(location);setCategory('ALL');}}/></React.Suspense></FeedPart></div>
      <div className="discovery-layout">
        <article className="discovery-lead" data-article-key={key(lead)}><button type="button" className="discovery-story-open" onClick={()=>onOpen(lead,stories)}><StoryPhoto article={lead} lead/><h2>{lead.title}</h2><p>{leadSentences(caption(lead),320)}</p></button><footer>{source(lead)}{actions(lead)}</footer></article>
        {headlines.length>0&&<section className="discovery-headlines" aria-label="More headlines">{headlines.map(article=><article key={key(article)} data-article-key={key(article)}><button type="button" className="discovery-story-open" onClick={()=>onOpen(article,stories)}><StoryPhoto article={article}/><h3>{article.title}</h3><p>{leadSentences(caption(article),210)}</p></button><footer>{source(article)}</footer></article>)}</section>}
        {under.length>0&&<section className="discovery-under" aria-label="Next headlines">{under.map(article=><article key={key(article)} data-article-key={key(article)} className="discovery-story"><button type="button" className="discovery-story-open" onClick={()=>onOpen(article,stories)}><StoryPhoto article={article}/><h3>{article.title}</h3></button><footer>{source(article)}</footer></article>)}</section>}
      </div>
      {onWatch&&!query&&<FeedPart name="Videos for you" quiet><React.Suspense fallback={null}><ForYouVideos category={category} onWatch={onWatch}/></React.Suspense></FeedPart>}
      {category==='CYBERSECURITY'&&<FeedPart name="Security watch" quiet><React.Suspense fallback={null}><SecurityWatch stories={stories} onOpen={article=>onOpen(article,stories)}/></React.Suspense></FeedPart>}
      {!query&&<React.Suspense fallback={null}><SavedForLater onOpen={article=>onOpen(article,stories)}/></React.Suspense>}
      {stream.length>0&&<section className="discovery-body discovery-stream" aria-label="Explore your topics"><header><h2>More for you</h2><React.Suspense fallback={null}><DiscoveryLenses category={category} onQuery={setQuery}/></React.Suspense></header>
        <div className="discovery-grid">{stream.map(article=><article key={key(article)} data-article-key={key(article)} className="discovery-story"><button type="button" className="discovery-story-open" onClick={()=>onOpen(article,stories)}><StoryPhoto article={article}/><h3>{article.title}</h3><p>{leadSentences(caption(article),210)}</p></button><footer>{source(article)}{actions(article)}</footer></article>)}</div></section>}
    </>}
    {stories.length>0&&!query&&<FeedEnd mode={endMode} shown={stories.length+visibleLimit+pages} error={error} onMore={()=>{setVisibleLimit(value=>{more(value+36);return value+20;});if(hasMore&&!moreRanked)onMore();}} ended="That is your whole mix for now."><LoadingSkeleton label="Loading older stories" shape="cards" count={3} decorative/></FeedEnd>}
    {stories.length>0&&<React.Suspense fallback={null}><AboutYourMix stories={stories} onQuery={setQuery}/></React.Suspense>}
  </section>;
}
