import React,{Suspense,useEffect,useMemo,useRef,useState} from 'react';
import { lazy } from '../../../../platform/lazyView';
import {Calculator,BarChart3,BookOpen,ChevronDown,Database,Globe,Image as ImageIcon,LoaderCircle,Network,Newspaper,Search,Sparkles,type LucideIcon} from 'lucide-react';
import {startVisibilityOwnedInterval} from '../../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import type {ResearchAgentActivity,ResearchCitation,ResearchTrace} from '../../../../shared/externalResearch';
import type {ResearchProgress} from '../../../../shared/researchProgress';
import ProgramReceipt from './ProgramReceipt';
import {activityInWords,collapseSteps,formatClock,formatDuration,RUN_CARD_SURFACES,runFlow,runPhaseLabel,runSegments,runSteps,stepLabel,type RunCardSurface,type RunSegment,type RunStepTimes} from './runCardModel';

const StageFlowChart=lazy(()=>import('../../../../components/flow/StageFlowChart'));
const TOOL_ICONS:Array<[RegExp,LucideIcon]>=[[/^feed_/,Newspaper],[/^(neural_|investigation_)/,Network],[/^(memory_|unified_memory)/,Database],[/^run_program/,Calculator],[/web_search/,Globe],[/media|image/,ImageIcon],[/market|quote|history|strategy/,BarChart3],[/search/,Search],[/read/,BookOpen]];
const toolIcon=(tool:string)=>TOOL_ICONS.find(([pattern])=>pattern.test(tool))?.[1]??Sparkles;
const STATE_LABELS:Record<ResearchTrace['state'],string>={running:'Running',completed:'Done',failed:'Failed',cancelled:'Stopped'};
const RECENT_STEPS=3,SOURCE_CHIPS=4;
const sourceSite=(citation:ResearchCitation)=>{try{return citation.url?new URL(citation.url).hostname.replace(/^www\./,''):'';}catch{return '';}};
const sourceTitle=(citation:ResearchCitation)=>citation.title?.trim()||sourceSite(citation)||'Untitled source';

function StepDetail({segment,onClose}:{segment:RunSegment;onClose():void}){
 const {step}=segment,Icon=toolIcon(step.tool);
 return <div className="research-run-detail" data-testid="run-step-detail">
  <header><Icon size={14} aria-hidden="true"/><strong>{step.summary}</strong><button type="button" aria-label="Close step details" onClick={onClose}>×</button></header>
  <dl>
   <div><dt>Started</dt><dd>+{formatClock(segment.startOffsetMs)}</dd></div>
   <div><dt>Took</dt><dd>{formatDuration(segment.durationMs)}</dd></div>
   <div><dt>Share</dt><dd>{Math.round(segment.share*100)}%</dd></div>
   <div><dt>State</dt><dd data-state={step.state}>{STATE_LABELS[step.state]}</dd></div>
  </dl>
  {step.error?<p>{step.error}</p>:typeof step.itemCount==='number'?<p>{step.itemCount} {step.itemCount===1?'item':'items'} returned</p>:null}
  {step.program&&<ProgramReceipt program={step.program}/>}
 </div>;
}

/** One run, built from the events the engine reported. It is the one place for a run's progress, steps and sources (owner,
 * 13 Nov: no separate activity strip or source/tool lists). While it works: what it does now, the last steps and the newest
 * sources. When it is done: its time and steps in the row under the answer; every step and source opens from there.
 * It only reads the run; Stop is in the message bar and decisions stay in the panel's own approval controls. */
export default function ResearchRunCard({surface,state,traces,stepTimes,startedAt,finishedAt,progress,citations,citedCount,warned=false,agents,pendingRequests=0,onReview,onOpenCitation,details}:{
 surface:RunCardSurface;state:'running'|'completed'|'failed'|'cancelled';traces:ResearchTrace[];stepTimes?:RunStepTimes;startedAt:number;finishedAt?:number;
 progress?:ResearchProgress;citations:ResearchCitation[];agents?:ResearchAgentActivity[];pendingRequests?:number;onReview?():void;
 onOpenCitation?(citation:ResearchCitation):void;details?:React.ReactNode;
 /** How many of the retrieved sources the finished answer cites. A retrieved source is not a cited one. */
 citedCount?:number;
 /** A check of the answer has something to say; it stands under the answer in words. */
 warned?:boolean;
}){
 const running=state==='running',presentation=RUN_CARD_SURFACES[surface];
 const [chartOpen,setChartOpen]=useState(false),[detailsOpen,setDetailsOpen]=useState(false),[folded,setFolded]=useState(false),[pointed,setPointed]=useState<string|null>(null),[held,setHeld]=useState<string|null>(null);
 const [now,setNow]=useState(()=>Date.now());
 const ownerWindow = useOwnerWindow();
 useEffect(()=>{if(!running)return;setNow(Date.now());const timer=startVisibilityOwnedInterval(()=>setNow(Date.now()),1000,{ownerWindow});return()=>timer.stop();},[running]);
 // Progress arrives every few seconds; the clock keeps moving from its latest report.
 const reportedAt=useRef({progress,at:now});
 if(reportedAt.current.progress!==progress)reportedAt.current={progress,at:Date.now()};
 const clockNow=running?Math.max(now,Date.now()):finishedAt??now;
 const elapsedMs=running&&progress?progress.elapsedMs+Math.max(0,now-reportedAt.current.at):clockNow-startedAt;
 const steps=useMemo(()=>runSteps(traces,stepTimes),[traces,stepTimes]);
 const segments=useMemo(()=>runSegments(steps,startedAt,clockNow),[steps,startedAt,clockNow]);
 const flow=useMemo(()=>chartOpen?runFlow(steps,clockNow):{stages:[],items:[],links:[]},[chartOpen,steps,clockNow]);
 const measure=presentation.measure({traces,citations,agentCount:agents?.length??0});
 const needsYou=running&&pendingRequests>0;
 const activeStep=[...steps].reverse().find(step=>step.state==='running');
 const ActiveIcon=activeStep?toolIcon(activeStep.tool):LoaderCircle;
 const recent=collapseSteps(steps.filter(step=>step.state!=='running')).slice(-RECENT_STEPS).reverse();
 const selected=segments.find(segment=>segment.step.id===(pointed??held));
 // Sources are counted as retrieved: finding a page is not confirming or citing it. A finished answer adds how many it cites.
 const stepCount=Math.max(steps.length,traces.length),counts=`${citations.length} ${citations.length===1?'source':'sources'} retrieved${state==='completed'&&citedCount!==undefined?`, ${citedCount} cited`:''} · ${stepCount} ${stepCount===1?'step':'steps'}`;
 // The newest four, each once, keyed by what it is: a chip keeps its place (and focus) when another source arrives.
 const newest=[...new Map(citations.slice(-SOURCE_CHIPS*2).map(citation=>[`${citation.provider}:${citation.id}`,citation] as const)).entries()].slice(-SOURCE_CHIPS).reverse();
 const toggle=(open:boolean)=>{setDetailsOpen(open);if(!open){setChartOpen(false);setHeld(null);setPointed(null);}};
 const all=(stepCount>0||citations.length>0)&&<button type="button" className="research-run-log" aria-expanded={detailsOpen} onClick={()=>toggle(!detailsOpen)}>{detailsOpen?'Hide details':'All steps and sources'}</button>;

 return <section className="research-run-card" aria-label={presentation.title+' run'} data-surface={surface} data-state={needsYou?'needs-you':state} data-testid="research-run-card">
  {/* The status region holds the phase and the latest activity only; the clock beside it changes every second and is not announced. */}
  {running?<div className="research-run-current">
   <span className="research-run-icon">{activeStep?<ActiveIcon size={16} strokeWidth={1.7} aria-hidden="true"/>:<LoaderCircle size={16} strokeWidth={1.7} className="research-spin" aria-hidden="true"/>}</span>
   <div role="status" aria-label="Research progress">
    <strong>{needsYou?(pendingRequests===1?'Waiting for your answer':`Waiting for ${pendingRequests} answers`):progress?runPhaseLabel(surface,progress.phase):'Starting'}</strong>
    {progress&&<small>{activityInWords(progress,folded?[]:recent)}</small>}
   </div>
   {needsYou&&onReview&&<button type="button" className="ge-btn ge-btn-small ge-btn-primary" onClick={onReview}>Review</button>}
   <span className="research-run-clock" title={progress?.limitMs!==undefined?`Stops after ${Math.round(progress.limitMs/60000)} minutes`:undefined}>{formatClock(elapsedMs)}</span>
   <button type="button" className="research-run-fold" aria-label={folded?'Expand run details':'Collapse run details'} aria-expanded={!folded} onClick={()=>setFolded(value=>!value)}><ChevronDown size={15} aria-hidden="true"/></button>
  </div>:state==='completed'?<>
   {!warned&&<span className="research-outcome-completed sr-only" role="status">Completed</span>}
   {details&&<button type="button" className="research-end-button research-run-took" aria-expanded={detailsOpen} aria-label={`${detailsOpen?'Hide details':'All steps and sources'}, ${formatDuration(elapsedMs)}`} onClick={()=>toggle(!detailsOpen)}>
    <span>{formatDuration(elapsedMs)}{stepCount>0&&<> · {stepCount} {stepCount===1?'step':'steps'}</>}</span><ChevronDown size={14} aria-hidden="true"/></button>}
  </>:<p className="research-run-line">
   <em>{state==='failed'?'Failed':'Stopped'}</em> after {formatDuration(elapsedMs)}<span> · {[measure,counts].filter(Boolean).join(' · ')}</span>{details&&all}
  </p>}
  {running&&!folded&&<>
   {recent.length>0&&<ul className="research-run-recent">
    {recent.map(step=>{const Icon=toolIcon(step.tool);return <li key={step.id} data-state={step.state}><Icon size={14} strokeWidth={1.7} aria-hidden="true"/><span>{stepLabel(step)}</span>{step.endedAt&&step.endedAt-step.startedAt>=1000&&<time>{formatDuration(step.endedAt-step.startedAt)}</time>}</li>;})}
   </ul>}
   {/* New sources show while the run works; afterwards the answer lists what it cites, and the details have every source. */}
   {newest.length>0&&onOpenCitation&&<ul className="research-run-sources" aria-label="Newest retrieved sources, relevance not confirmed">
    {newest.map(([key,citation])=><li key={key}><button type="button" onClick={()=>onOpenCitation(citation)} title={sourceSite(citation)||undefined}>
     <span className="research-run-source-title">{sourceTitle(citation)}</span>{sourceSite(citation)&&sourceSite(citation)!==sourceTitle(citation)&&<small>{sourceSite(citation)}</small>}
    </button></li>)}
   </ul>}
   {(measure||citations.length>0||stepCount>0)&&<p className="research-run-line"><span>{[measure,counts].filter(Boolean).join(' · ')}</span>{details&&all}</p>}
  </>}
  {detailsOpen&&details&&<div className="research-run-details" data-testid="research-run-details">
   {state==='completed'&&<p className="research-run-line">{[measure,counts].filter(Boolean).join(' · ')}</p>}
   {segments.length>1&&<div className="research-run-bar" role="group" aria-label="Run steps" onPointerLeave={()=>setPointed(null)}>
    {segments.map(segment=><button key={segment.step.id} type="button" style={{flexGrow:Math.max(segment.share,.04)}} data-state={segment.step.state} data-selected={selected?.step.id===segment.step.id||undefined}
      aria-label={`${segment.step.summary}, ${STATE_LABELS[segment.step.state]}, ${formatDuration(segment.durationMs)}`} aria-pressed={held===segment.step.id}
      onPointerEnter={()=>setPointed(segment.step.id)} onFocus={()=>setPointed(segment.step.id)} onBlur={()=>setPointed(null)} onClick={()=>setHeld(current=>current===segment.step.id?null:segment.step.id)}/>)}
   </div>}
   {selected&&<StepDetail segment={selected} onClose={()=>{setHeld(null);setPointed(null);}}/>}
   {details}
   {steps.length>1&&<button type="button" className="research-run-log" aria-expanded={chartOpen} onClick={()=>setChartOpen(value=>!value)}>{chartOpen?'Hide chart':'Chart'}</button>}
   {chartOpen&&<div className="research-run-chart"><Suspense fallback={<p role="status">Loading chart…</p>}><StageFlowChart ariaLabel="Run chart" legend={['done','running','failed']} {...flow}/></Suspense><small>Lines show which steps came first, not that one depended on another.</small></div>}
  </div>}
 </section>;
}
