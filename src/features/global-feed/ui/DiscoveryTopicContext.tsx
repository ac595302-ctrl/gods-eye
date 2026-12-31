import React,{useEffect,useMemo,useState} from 'react';
import {ArrowUpRight,RefreshCw} from 'lucide-react';
import {DiscoveryThreatIndicators} from './DiscoveryThreatIndicators';
import {useAppStore} from '../../../store/useAppStore';
import {useForYouStore} from '../../../store/useForYouStore';
import type {Article} from '../../../store/useNewsStore';
import {fetchSportsScores,sportsLeagueEndpoint} from '../runtime/sports/sportsApi';
import {useSportsResource,useSportsVisible,sportsResourceKey,sportsSnapshotSummary} from '../runtime/sports/useSportsResource';
import {getArticlePublisherDisplayName} from '../runtime/sources-review/newsPublisher';
import {discoveryRankingInput} from '../runtime/for-you/useDiscoveryRanking';

const emptySaved=[];
const leagues=['NFL','NBA','MLB','NHL','PL','LL','UCL','F1','MLS','WNBA','CFB'];
export function DiscoveryScoreboard({onSports}:{onSports?():void}){
  const favorites=useForYouStore(state=>state.sports.leagueIds);
  const setLeagues=useForYouStore(state=>state.setSportsLeagueIds);
  const league=favorites.find(value=>leagues.includes(value))||'NFL';
  const visible=useSportsVisible();
  const scoreboard=useSportsResource(sportsResourceKey('scoreboard',sportsLeagueEndpoint(league)),visible,signal=>fetchSportsScores(league,null,signal));
  const matches=scoreboard.snapshot?.data||[],reading=scoreboard.loading;
  const source=scoreboard.snapshot?sportsSnapshotSummary(scoreboard.snapshot.checks):'';
  return <section className="discovery-scoreboard" aria-label="Your scoreboard">
    <header><h2>Your scoreboard</h2>
      <select aria-label="Scoreboard league" value={league} onChange={event=>setLeagues([event.target.value,...favorites.filter(value=>value!==event.target.value)])}>{leagues.map(value=><option key={value}>{value}</option>)}</select>
      <button type="button" className="feed-icon-button" onClick={scoreboard.refresh} aria-label="Refresh scoreboard" title={source||'Read again'} aria-busy={reading||undefined}><RefreshCw className={reading?'animate-spin motion-reduce:animate-none':undefined}/></button>
      {onSports&&<button type="button" className="feed-quiet-button" onClick={onSports}>Sports Desk<ArrowUpRight size={14}/></button>}</header>
    {matches.length?<ul>{matches.slice(0,4).map(match=><li key={match.id}>{[match.away,match.home].map((team,index)=><div key={index}><span>{team.name}</span><b>{team.score||''}</b></div>)}<small>{match.statusDetail||match.status}</small></li>)}</ul>
      :<p role="status">{scoreboard.error?'Scores unavailable. Your reporting is still ready.':scoreboard.snapshot?`No games are listed for ${league} now.`:'Reading the scores'}</p>}
    {source&&<small className="text-(--ge-ink-3)">{source}{scoreboard.error?' · Previous result':''}</small>}
  </section>;
}

/** What a category offers beside its stories: words that narrow the mix, and for Cyber the vulnerabilities its stories name. */
const lenses:Record<string,Array<[string,string]>>={
  SPORTS:[['injury','Injuries'],['trade','Transfers and trades'],['playoff','Playoffs']],
  CYBERSECURITY:[['vulnerability','Vulnerabilities'],['ransomware','Ransomware'],['breach','Breaches']],
  TECHNOLOGY:[['artificial intelligence','Artificial intelligence'],['chip','Semiconductors'],['software','Software']],
  WORLD:[['election','Elections'],['diplomacy','Diplomacy'],['climate','Climate']],
  FINANCE:[['earnings','Earnings'],['inflation','Economy'],['crypto','Digital assets']],
};
export function DiscoveryLenses({category,onQuery}:{category:string;onQuery(query:string):void}){
  const interests=useForYouStore(state=>state.global.keywords);
  const words:Array<[string,string]>=lenses[category]||interests.slice(0,5).map(interest=>[interest,interest]);
  return words.length?<div className="foryou-lenses" role="group" aria-label={lenses[category]?'Narrow this topic':'Your interests in this mix'}>{words.map(([query,label])=><button type="button" key={query} className="feed-quiet-button" onClick={()=>onQuery(query)}>{label}</button>)}</div>:null;
}

export function SecurityWatch({stories,onOpen}:{stories:Article[];onOpen(article:Article):void}){
  const input=discoveryRankingInput(stories);
  const signals=useMemo(()=>stories.flatMap(article=>{
    const codes=[...new Set(`${article.title} ${article.contentSnippet}`.match(/\bCVE-\d{4}-\d{4,7}\b/gi)||[])];
    return codes.map(code=>({code:code.toUpperCase(),article}));
  }).filter((entry,index,all)=>all.findIndex(value=>value.code===entry.code)===index).slice(0,4),[input]);
  return <section className="foryou-security" aria-label="Security context">
    <div><h2>Security watch</h2>{signals.length?<ul>{signals.map(({code,article})=><li key={code}><button type="button" onClick={()=>onOpen(article)}><b>{code}</b><span>{article.title}</span><small>{getArticlePublisherDisplayName(article)}</small></button></li>)}</ul>:<p>No story here names a vulnerability number.</p>}</div>
    <DiscoveryThreatIndicators/>
  </section>;
}

/** The last stories the person kept to read. Nothing kept, nothing shown. */
export function SavedForLater({onOpen}:{onOpen(article:Article):void}){
  const stored=useAppStore(state=>state.storage.articles||emptySaved);
  const saved=useMemo(()=>stored.map(item=>item.content?.article).filter((article):article is Article=>Boolean(article?.title&&article?.link)).slice(-3).reverse(),[stored]);
  return saved.length?<section className="foryou-saved" aria-label="Saved for later"><h2>Saved for later</h2><ul>{saved.map(article=><li key={article.link}><button type="button" onClick={()=>onOpen(article)}><b>{article.title}</b><small>{getArticlePublisherDisplayName(article)}</small></button></li>)}</ul></section>:null;
}

/** How this page is made, with the publishers it draws on most. */
export function AboutYourMix({stories,onQuery}:{stories:Article[];onQuery(query:string):void}){
  const input=discoveryRankingInput(stories);
  const publishers=useMemo(()=>{const counts=new Map<string,number>();for(const article of stories){const publisher=getArticlePublisherDisplayName(article);counts.set(publisher,(counts.get(publisher)||0)+1);}return [...counts].sort((a,b)=>b[1]-a[1]);},[input]);
  return <details className="foryou-about"><summary>How this page is made</summary>
    <p>Your interests, the time of a story and a mix of publishers decide the order, on this device. A larger story is a closer match, not a more important one.</p>
    {publishers.length>0&&<p>{publishers.length} {publishers.length===1?'publisher':'publishers'} now. Most stories come from {publishers.slice(0,3).map(([publisher,count],index)=><React.Fragment key={publisher}>{index>0&&(index===Math.min(publishers.length,3)-1?' and ':', ')}<button type="button" onClick={()=>onQuery(publisher)}>{publisher}</button> ({count})</React.Fragment>)}.</p>}
  </details>;
}
