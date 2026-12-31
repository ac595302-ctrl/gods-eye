import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import './appStyles';
import ForYouView from '../../../src/features/global-feed/ui/ForYouView';
import type {Article} from '../../../src/store/useNewsStore';
const base=Array.from({length:600},(_,i)=>({id:'stable-'+i,title:'Synthetic public reporting '+i,source:'Synthetic publisher '+(i<40?'early':i%11),sourceId:'synthetic-'+(i<40?'early':i%11),link:'https://example.test/'+i,pubDate:new Date(Date.now()-(i+60)*1000).toISOString(),contentSnippet:'Synthetic World reporting for idle stability qualification.',image:'/stability-photo.svg',category:'WORLD',language:'en',factualityRating:i<40?'unknown':'high'} as Article));
function Fixture(){
 const [articles,setArticles]=useState(base),[writes,setWrites]=useState(0),[running,setRunning]=useState(false),[opened,setOpened]=useState(''),[query,setQuery]=useState('');
 const cycles=Number(new URLSearchParams(location.search).get('cycles')||40);
 useEffect(()=>{if(!running)return;let n=0;const timer=setInterval(()=>{n++;setArticles(current=>current.map(article=>({...article,canonicalRevisionId:'metadata-'+n,canonicalProjectionStatus:'projected'})));setWrites(n);if(n>=cycles)setRunning(false);},100);return()=>clearInterval(timer);},[running]);
 return <><div style={{position:'fixed',right:0,top:0,zIndex:20,background:'#041020',padding:5}}><button onClick={()=>setRunning(true)}>Start metadata writes</button><output aria-label="Completed metadata writes">{writes}</output><button onClick={()=>setArticles(current=>[{...base[100],id:'new-story',link:'https://example.test/new',title:'New synthetic report: world news',contentSnippet:'World news and world reporting.',tags:['World'],pubDate:new Date().toISOString()},...current])}>Publish new reporting</button><button onClick={()=>setArticles(current=>current.filter(article=>article.title!==document.querySelector('.discovery-lead h2')?.textContent))}>Withdraw selected fixture</button></div><output aria-label="Opened revision">{opened}</output><main style={{height:'100vh',overflow:'auto',padding:40,background:'var(--ge-bg-0)'}}><ForYouView query={query} onQuery={setQuery} articles={articles} onOpen={article=>setOpened(article.canonicalRevisionId||article.id)} onCoverage={()=>undefined} onAsk={()=>{}} onSave={()=>{}} onMarket={()=>{}} onBrowse={()=>{}} hasMore={false} loading={false} onMore={()=>{}}/></main></>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
