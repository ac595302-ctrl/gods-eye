import React,{useMemo,useRef} from 'react';import {createRoot} from 'react-dom/client';
import ResearchPanel from '../../../src/features/ask-ai/ui/research/ResearchPanel';
import {createResearchClient} from '../../../src/features/ask-ai/ui/research/researchClient';
import type {ResearchEvent} from '../../../src/shared/externalResearch';
import './appStyles';
import '../../../src/features/ask-ai/ui/research/answerDocument.css';

// Replays synthetic engine events through the real panel on a chosen surface. No model call.
const runId='e1ba7abc-6b30-48c8-95c8-3b7a2a43b942';
const params=new URLSearchParams(location.search);
const surface=params.get('surface')||'feed',scenario=params.get('scenario')||'finished';
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const step=(id:string,state:'running'|'completed'|'failed',summary:string,tool='feed_read',extra={}):ResearchEvent=>({type:'trace',trace:{id,tool,summary,state,...extra}});
const STEPS:Record<string,Array<[string,string,string,number]>>={
 feed:[['s1','Searched the feed for harbor reporting','feed_search',12],['s2','Read 3 harbor reports','feed_read',3]],
 intel:[['s1','Searched retained Memory','memory_search',8],['s2','Searched the feed','feed_search',12],['s3','Read 2 source articles','feed_read',2]],
 neural:[['s1','Searched the map scope','neural_search',20],['s2','Read 4 connected records','neural_read',4]],
 map:[['s1','Searched map evidence','feed_search',5],['s2','Read 2 place reports','feed_read',2]],
 report:[['s1','Searched sources for the report','feed_search',16],['s2','Read 5 source articles','feed_read',5]],
 stock:[['s1','Read source quote: AAPL','market_quote',1],['s2','Read qualified price history: AAPL','market_history',250],['s3','Read source quote: MSFT','market_quote',1]],
};
function Fixture(){
 const finish=useRef<()=>void>(()=>{});
 const client=useMemo(()=>({...createResearchClient(),runFeed:async(_request:unknown,signal:AbortSignal,emit:(event:ResearchEvent)=>void)=>{
  emit({type:'started',runId});
  emit({type:'progress',progress:{runId,phase:'searching',elapsedMs:75000,limitMs:600000,lastActivity:'Started: Searched the feed',quietMs:0}});
  for(const [id,summary,tool,itemCount] of STEPS[surface]||STEPS.feed){
   emit(step(id,'running',summary,tool));await pause(160);emit(step(id,'completed',summary,tool,{itemCount}));
  }
  emit({type:'citation',citation:{id:'1',provider:'news',remoteId:'1',title:'Harbor report'}});
  if(scenario==='failed-step'){emit(step('s9','running','Opened a removed page','codex_web_search'));await pause(80);emit(step('s9','failed','Opened a removed page','codex_web_search',{error:'The page is gone.'}));}
  if(scenario==='running'||scenario==='approval'){
   emit(step('live','running','Reading the port authority notice','feed_read'));
   emit({type:'progress',progress:{runId,phase:'reading',elapsedMs:80000,limitMs:600000,lastActivity:'Started: Reading the port authority notice',quietMs:0}});
   if(scenario==='approval')emit({type:'question',question:{id:'q1',questions:[{id:'harbor',header:'Harbor',question:'Which harbor do you mean?',options:null}]}});
   await new Promise<void>((resolve,reject)=>{signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});finish.current=resolve;});
  }
  emit({type:'completed',runId,state:'completed',answer:'The harbor reopened.'} as ResearchEvent);
 }}),[]);
 const feed={surface:(surface==='stock'||surface==='report'?'feed':surface) as 'feed',purpose:surface==='report'?'report' as const:undefined,runSurface:surface==='stock'?'stock' as const:undefined,selectedIds:[],context:null,sources:null,onClear(){}};
 return <main style={{height:'100vh',padding:20,background:'#06101d'}}><p style={{fontSize:12,color:'#a4bcc8'}}>Synthetic events through the real panel · no model request</p><ResearchPanel active feed={feed} expanded onClose={()=>{}} onManageGrants={()=>{}} onOpenCitation={()=>{}} client={client} visualPlacement="document" cohesiveAnswer/></main>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
