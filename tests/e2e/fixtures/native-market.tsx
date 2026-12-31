import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import AskFeedPane from '../../../src/features/global-feed/ui/AskFeedPane';
import './appStyles';
function Fixture(){
  const [opened,setOpened]=useState('');
  const label=location.search.includes('complete')?'Completed native Luna research · captured public history and coverage-labelled source receipts · not live or causal analysis':'Actual Luna UI-only composition · captured public 2024 history; earlier full research attempt timed out · not live or causal analysis';
  return <div style={{height:'100dvh',display:'flex',flexDirection:'column',background:'#07131f',color:'#d1e0eb'}}><header style={{padding:'8px 18px',fontSize:12}}>{label}<output aria-label="Opened market source">{opened}</output></header><div className="ask-feed-layout" style={{flex:1,minHeight:0}}><div className="ask-feed-pane-slot" data-open="true" data-expanded="true"><AskFeedPane active expanded onToggleExpanded={()=>{}} selected={[]} availableStories={[]} desk="stock" stockContext={{symbol:'TSLA',watchlist:[]}} onStockSymbol={()=>{}} onRemove={()=>{}} onClear={()=>{}} onClose={()=>{}} onOpenStory={article=>setOpened(article.title)} onAddStory={()=>{}}/></div></div></div>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
