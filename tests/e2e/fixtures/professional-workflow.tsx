import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import Flows from '../../../src/features/automation/ui/Flows';
import {useInvestigationLens} from '../../../src/features/investigations/ui/investigationScopeStore';
import IntelInvestigationPanel from '../../../src/features/intel-search/ui/IntelInvestigationPanel';
import {defaultIntelWorkflow} from '../../../src/shared/intelWorkflow';
import {conversationClient} from '../../../src/features/ask-ai/ui/research/conversationClient';
import {captureInvestigationReport} from '../../../src/shared/investigationReport';
import {useAppStore} from '../../../src/store/useAppStore';
import {useNewsStore} from '../../../src/store/useNewsStore';
import GlobalFeed from '../../../src/features/global-feed/ui';
import StockDesk from '../../../src/features/stock-desk/ui';
import ReportSession from '../../../src/features/report-studio/ui/ReportSession';
import ReportStudio from '../../../src/features/report-studio/ui/ReportStudio';
import Sidebar from '../../../src/components/layout/Sidebar';
import './appStyles';
function App(){const lens=useInvestigationLens(),[chat,setChat]=useState<any>(null),[captured,setCaptured]=useState<any>(null),[report,setReport]=useState(false);(window as any).professionalFixture={setChat,store:useAppStore,news:useNewsStore};const mode=new URLSearchParams(location.search).get('mode');return <MemoryRouter><div style={{height:'100vh',display:'flex',flexDirection:'column',background:'#06111d',color:'#bdd7e5'}}><small style={{position:'fixed',top:0,right:8,zIndex:20000,fontSize:9}}>Actual components · synthetic retained evidence · no account or live model requests</small>{report?<ReportSession optionsSlot={null} tabId="fixture-report" active libraryOpen={false} restoreLast={false} launchData={{investigationSnapshot:captured,question:chat.title}} revealToken={0} onOpenReport={()=>{}} onOpenLegacy={()=>{}} onSaved={()=>{}} onStatus={()=>{}} onCloseLibrary={()=>{}}/>:mode==='report'?<ReportStudio/>:mode==='automation'?<Flows slot={null}/>:mode==='sidebar'?<Sidebar/>:mode==='feed'?<div style={{display:'flex',flex:1,minHeight:0}}><Sidebar/><main style={{flex:1,minWidth:0}}><GlobalFeed/></main></div>:mode==='stock'?<StockDesk/>:<div style={{display:'flex',flex:1,minHeight:0}}><Sidebar/>{chat&&<div style={{maxWidth:650,overflow:'auto'}}><IntelInvestigationPanel onClose={()=>undefined} snapshot={{turns:chat.turns,conversation:chat,running:false,model:'fixture',effort:'high',mode:'default',mediaMode:'standard',plugins:0,attachments:0,pendingRequests:0}} graph={defaultIntelWorkflow()} tab="notes" onTab={()=>{}} onOpenCitation={()=>{}} onCanvas={()=>{}} onDraft={()=>{}} onRefresh={async()=>setChat(await conversationClient.read(chat.id))} onSave={async value=>setChat(await conversationClient.saveInvestigation(chat.id,value))} expanded/><button className="liquid-pill p-3" onClick={async()=>setCaptured(captureInvestigationReport(await conversationClient.read(chat.id)))}>Capture report evidence</button><output>{captured&&JSON.stringify(captured)}</output>{captured&&<button onClick={()=>setReport(true)}>Create sourced report</button>}</div>}</div>}</div></MemoryRouter>;}
createRoot(document.getElementById('root')!).render(<App/>);
