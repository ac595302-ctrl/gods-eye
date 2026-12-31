import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import SceneSurface from '../../../src/features/ask-ai/ui/SceneSurface';
import ResearchAnswer from '../../../src/features/ask-ai/ui/research/ResearchAnswer';
import type {ResearchWorkspaceSnapshot} from '../../../src/features/ask-ai/ui/research/ResearchPanel';
import type {ResearchEvent} from '../../../src/shared/externalResearch';
import ReportDocument from '../../../src/features/report-studio/ui/ReportDocument';
import {buildReportPdf} from '../../../src/features/report-studio/runtime/exportReport';
import {splitAnswerVisuals} from '../../../src/features/ask-ai/runtime/answerVisuals';
import './appStyles';
import './sceneSurfaceHost.css';
import '../../../src/features/ask-ai/ui/research/research.css';
function Fixture(){
  const report=location.search.includes('report');
  const feed=location.search.includes('feed');
  const shared=location.search.includes('shared');
  const composition=location.search.includes('composition');
  const refined=location.search.includes('refined');
  const [snapshot,setSnapshot]=useState<ResearchWorkspaceSnapshot|null>(null),[error,setError]=useState(''),[opened,setOpened]=useState(''),[chat,setChat]=useState(false);
  useEffect(()=>{const owner=new AbortController();void fetch('/output/ask-ai-repair/native/'+(report?'report':feed?'feed':refined?'neural-ui-refined':composition?'neural-shared-ui':shared?'neural-shared':'neural')+'.json',{signal:owner.signal}).then(response=>{if(!response.ok)throw Error('Explicit native qualification is not available.');return response.json();}).then(({events}:{events:ResearchEvent[]})=>{const final=[...events].reverse().find(event=>event.type==='completed');if(final?.type!=='completed'||final.state!=='completed')throw Error('Native qualification has no accepted final result.');const view=[...events].reverse().find(event=>event.type==='view');setSnapshot({turns:[{id:'native-qualification',engine:'codex',question:feed?'How Artemis I unfolded':'Supplied fictional qualification evidence',answer:final.answer,state:'completed',streamedText:'',citations:events.flatMap(event=>event.type==='citation'?[event.citation]:[]),traces:events.flatMap(event=>event.type==='trace'?[event.trace]:[]),agents:events.flatMap(event=>event.type==='agent'&&event.agent.state==='completed'?[event.agent]:[]),view:view?.type==='view'?view.view:undefined}],conversation:null,running:false,model:'Luna · real native output',effort:'xhigh',mode:'default',mediaMode:'rich',plugins:0,attachments:0,pendingRequests:0});}).catch(failure=>{if(!owner.signal.aborted)setError(failure.message);});return()=>owner.abort();},[report,feed,refined,composition,shared]);
  const turn=snapshot?.turns[0],title=turn?.answer.match(/^#\s+(.+)$/m)?.[1]||'Harbor Laboratory · fictional qualification';
  return <div style={{height:'100dvh',padding:16,display:'flex',flexDirection:'column',gap:10,background:'#05111f',color:'#c0d5e4'}}><header style={{fontSize:11,display:'flex',justifyContent:'space-between'}}><span>Real signed-in Codex output · fictional qualification evidence, not live reporting</span><span data-testid="opened-source">{opened}</span>{report&&turn&&<button onClick={()=>void buildReportPdf({version:1,id:'3118501b-630e-4c11-a36c-c1e4bd6c9eee',title,question:turn.question,answer:turn.answer,citations:turn.citations,createdAt:1,updatedAt:Date.now()}).then(pdf=>pdf.save('native-report-qualification.pdf'))}>Export verified PDF</button>}</header>{error&&<p role="alert">{error}</p>}{snapshot&&turn&&(report?<div style={{flex:1,minHeight:0}}><ReportDocument title={title} answer={turn.answer} citations={turn.citations} updatedAt={Date.now()} agents={turn.agents} onOpenCitation={citation=>setOpened(citation.id)}/></div>:<div className="ask-scene-surface" data-chat-open={chat} style={{flex:1}}><SceneSurface snapshot={snapshot} title="Neural Map · Actual Codex reconstruction" onBack={()=>setChat(value=>!value)} onOpenCitation={citation=>setOpened(citation.id)}/><section className="research-panel"><div className="research-body"><div className="research-chat-canvas"><div className="research-panel-scroll"><article className="research-turn"><ResearchAnswer text={splitAnswerVisuals(turn.answer).text} citations={turn.citations} onOpenCitation={citation=>setOpened(citation.id)}/></article></div><form className="research-composer"><div className="research-composer-box"><textarea aria-label="Qualification draft" placeholder="Follow-up draft · no model call in this preview"/><div className="research-composer-footer"><small>Preview controls are local; no new AI request is sent.</small></div></div></form></div></div></section></div>)}</div>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
