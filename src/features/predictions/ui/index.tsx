import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Loader2,Settings2,X} from 'lucide-react';
import {refusedRead,useKeptState} from '../../../platform/keptState';
import {isTextOrNull,oneOf,useRememberedState} from '../../../platform/rememberedPlace';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import LightArt from '../../../shared/ui/LightArt';
import {PictureHeader,SwitchRow} from '../../../shared/ui/hubParts';
import {moveRecordsToTrash,restoreFromTrash} from '../../recycle-bin/ui/memoryTrashClient';
import {predictionsClient,type Attention,type Job,type Settings,type Summary,type TrackRecord} from './client';
import {BrierBars,CalibrationChart,StatedProbabilities} from './PredictionVisuals';
import {AskView,keepQuestion,type Draft,type Kept} from './AskView';
import {followRun} from './followRun';
import {RunLine} from './RunLine';
import {RunProgress} from './RunProgress';
import {noteRun,openRuns,seeRun,showRun,useRuns} from './runs';
import {PredictionList} from './PredictionList';
import {PredictionDetail} from './PredictionDetail';
import {bandLabel,dateLabel,percent} from './words';
import './predictions.css';

/** Predictions (owner, 20 Dec 2026: it "didn't look great or easy to use"). Three places in one row of tabs: ask a
 * question about the future, the predictions that were made, and how good they were. One question is enough to ask; the
 * answer, its reasons and its sources are canonical Memory records. */
type View='ask'|'mine'|'record';
/** draftQuestion/subjectQuery/draftHorizon come from other surfaces (Intel Search "Predict this", Feed light outlook): a draft only, nothing runs. */
type LaunchData=Draft&{subjectId?:string;subjectLabel?:string;predictionId?:string};
export default function Predictions({launchData}:{launchData?:LaunchData}){
 const [list,setList]=useKeptState<Summary[]|null>('predictions:list',null),[listError,setListError]=useState(''),[attention,setAttention]=useKeptState<Attention|null>('predictions:attention',null);
 // Its place comes back after another feature was open (owner, 6 Dec 2026: every feature keeps its last view).
 const explicit=Boolean(launchData&&Object.keys(launchData).length);
 const [selected,setSelected]=useRememberedState<string|null>('predictions:selected',launchData?.predictionId||null,isTextOrNull,explicit);
 const [view,setView]=useRememberedState<View>('predictions:view',launchData?.predictionId?'mine':'ask',oneOf(['ask','mine','record'] as const),explicit);
 const [settingsOpen,setSettingsOpen]=useState(false),[refresh,setRefresh]=useState(0);
 // Runs keep going when the person leaves; coming back finds them, the one that was shown and those in the line above.
 const kept=useRuns(),runs=openRuns(kept),shownRun=runs.find(item=>item.job.jobId===kept.shown);
 useEffect(()=>{const owner=new AbortController();predictionsClient.active(owner.signal).then(value=>{for(const job of value.jobs||(value.job?[value.job]:[]))if(job.status==='running'){noteRun(job);followRun(job);}}).catch(()=>{});return()=>owner.abort();},[]);
 // A run that ended has made a new record: the list and its answer are read again.
 const ended=runs.filter(item=>item.job.status!=='running').map(item=>item.job.jobId).join(','),endedBefore=useRef(ended);
 useEffect(()=>{if(endedBefore.current===ended)return;endedBefore.current=ended;setRefresh(value=>value+1);},[ended]);
 useEffect(()=>{const owner=new AbortController();
  predictionsClient.list(owner.signal).then(value=>{setList(value.predictions);setListError('');}).catch(error=>{if(owner.signal.aborted)return;if(refusedRead(error))setList(null);setListError(error.message);});
  // The zero-model watch: forecasts whose settle date passed, that have new evidence, or whose tripwires may have been hit.
  predictionsClient.attention(owner.signal).then(setAttention).catch(error=>{if(!owner.signal.aborted&&refusedRead(error))setAttention(null);});
  return()=>owner.abort();},[refresh]);
 // A new launch while this window is already open (Predict from a record, "Predict this", "Open prediction"):
 // show that draft or prediction instead of keeping the previous screen. A draft is never sent by itself.
 const launchKey=[launchData?.predictionId,launchData?.subjectId,launchData?.draftQuestion,launchData?.subjectQuery,launchData?.draftHorizon,launchData?.relatedQuery,JSON.stringify(launchData?.draftOutcomes),JSON.stringify(launchData?.price),JSON.stringify(launchData?.story),JSON.stringify(launchData?.outlookItem)].map(value=>value||'').join('\u0001');
 // A draft made here ("Start from", a question a story raises) takes the place of the launch's own; "Start again" clears both.
 const [draft,setDraft]=useState<{key:number;value:Draft|null}|null>(null),firstLaunch=useRef(launchKey);
 useEffect(()=>{if(firstLaunch.current===launchKey)return;firstLaunch.current=launchKey;
  if(launchData?.predictionId){setSelected(launchData.predictionId);setView('mine');setRefresh(value=>value+1);}
  else if(launchKey.replace(/\u0001/g,'')){setDraft(null);showRun(null);setView('ask');}
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[launchKey]);
 const page=useRef<HTMLDivElement>(null);
 const start=useCallback((value:Draft|null)=>{setDraft(current=>({key:(current?.key||0)+1,value}));page.current?.scrollTo?.({top:0});},[]);
 // Opening a prediction also refreshes the list, so its signals (new evidence, updates) stay current.
 const open=(id:string)=>{setSelected(id);setView('mine');setRefresh(value=>value+1);page.current?.scrollTo?.({top:0});};
 const started=(job:Job,asked:Kept)=>{noteRun(job,asked);followRun(job);showRun(job.jobId);start(null);};
 // A run that made nothing gives its question back.
 const askAgain=(run:NonNullable<typeof shownRun>)=>{const asked=(run.asked||{text:run.job.question?.text||'',day:run.job.question?.horizon?.slice(0,10),closed:run.job.question?.outcomes}) as Kept;seeRun(run.job.jobId);keepQuestion(asked);setDraft(current=>({key:(current?.key||0)+1,value:null}));};
 const answer=(jobId:string,predictionId:string)=>{seeRun(jobId);open(predictionId);};
 const line=runs.filter(item=>view!=='ask'||item!==shownRun);
 // A prediction goes to the Recycle Bin at one press and comes back at one more (owner, 23 Dec 2026: nothing here could be deleted).
 const [removed,setRemoved]=useState<{text:string;sourceIds:string[]}|null>(null);
 const remove=(question:string,recordIds:string[])=>{setRemoved(null);
  void moveRecordsToTrash(recordIds).then(done=>{setRemoved({text:done.moved.length?`“${question}” is in the Recycle Bin.`:'This prediction could not be moved. Another feature keeps its record.',sourceIds:done.moved.map(item=>item.sourceId)});if(done.moved.length)setSelected(null);setRefresh(value=>value+1);},
   error=>setRemoved({text:error instanceof Error?error.message:'The prediction could not be deleted.',sourceIds:[]}));};
 const undo=()=>{const ids=removed?.sourceIds||[];setRemoved(null);void restoreFromTrash({ids}).catch(error=>setRemoved({text:error instanceof Error?error.message:'The prediction could not be restored.',sourceIds:[]})).then(()=>setRefresh(value=>value+1));};
 const show=(next:View)=>{setRemoved(null);if(next==='mine')setSelected(null);
  // "Ask" while a run is shown opens the question field; the run goes to the line above it.
  if(next==='ask'&&view==='ask')showRun(null);
  // Reports go on arriving while this page is open: another section reads what needs attention again.
  if(next!==view)setRefresh(value=>value+1);
  setView(next);page.current?.scrollTo?.({top:0});};
 const handed:Draft|undefined=draft?draft.value||undefined:launchData,subject=!draft&&launchData?.subjectId?{id:launchData.subjectId,label:launchData.subjectLabel||launchData.subjectId,kind:'',subtype:'',description:''}:null;
 const waiting=attention?.items.length||0;
 return <div className="predictions-host"><div className="predictions-app">
  <header className="predictions-top">
   <h1 className="sr-only">Predictions</h1>
   <nav className="ge-tabs" aria-label="Predictions sections">
    <button type="button" className="ge-tab" aria-current={view==='ask'?'page':undefined} onClick={()=>show('ask')}>Ask</button>
    <button type="button" className="ge-tab" aria-current={view==='mine'?'page':undefined} onClick={()=>show('mine')}>Your predictions{!!list?.length&&<small className="ge-figure">{list.length}</small>}</button>
    <button type="button" className="ge-tab" aria-current={view==='record'?'page':undefined} onClick={()=>show('record')}>Track record</button>
   </nav>
   <div className="predictions-top-end">
    {waiting>0&&!(view==='mine'&&!selected)&&<button type="button" className="predictions-waiting" onClick={()=>show('mine')}><b className="ge-figure">{waiting}</b> {waiting===1?'needs':'need'} attention</button>}
    <SettingsMenu open={settingsOpen} onOpen={setSettingsOpen}/>
   </div>
  </header>
  <main ref={page} className="predictions-main">
   {/* The question stays while another tab is open, so an unsent one is never lost. */}
   {view!=='record'&&<RunLine ask={view==='ask'} runs={line} list={list||[]} onShow={id=>{showRun(id);setView('ask');}} onAnswer={answer}/>}
   {view==='ask'&&shownRun&&<RunProgress key={shownRun.job.jobId} initial={shownRun.job} onAskAnother={()=>showRun(null)} onAskAgain={()=>askAgain(shownRun)} onDone={result=>{if(result?.predictionId)answer(shownRun.job.jobId,result.predictionId);else seeRun(shownRun.job.jobId);}}/>}
   <div hidden={view!=='ask'||Boolean(shownRun)}><AskView key={`${launchKey}:${draft?.key||0}`} initialSubject={subject} initialDraft={handed} onStart={start} onReset={()=>start(null)} onRun={started}/></div>
   {view==='mine'&&removed&&<p className="predictions-removed" role="status"><span>{removed.text}</span>{removed.sourceIds.length>0&&<button type="button" className="ge-btn ge-btn-small" onClick={undo}>Undo</button>}</p>}
   {view==='mine'&&(selected?<PredictionDetail onDelete={remove} key={selected} predictionId={selected} onOpen={open} onBack={()=>show('mine')} onChanged={()=>setRefresh(value=>value+1)}/>
    :<PredictionList list={list} error={listError} attention={attention} onOpen={open} onAsk={()=>show('ask')} onDelete={remove}/>)}
   {view==='record'&&<TrackRecordPanel refresh={refresh} list={list||[]} onAsk={()=>show('ask')}/>}
  </main>
 </div></div>;
}

/** The track record, in the main area: what happened to settled forecasts, as charts with their counts and as tables. */
function TrackRecordPanel({refresh,list,onAsk}:{refresh:number;list:Summary[];onAsk():void}){
 const [record,setRecord]=useKeptState<TrackRecord|null>('predictions:record',null),[error,setError]=useState('');
 useEffect(()=>{const owner=new AbortController();predictionsClient.trackRecord(owner.signal).then(setRecord).catch(cause=>{if(owner.signal.aborted)return;if(refusedRead(cause))setRecord(null);setError(cause.message);});return()=>owner.abort();},[refresh]);
 if(record&&!record.predictions)return <section className="predictions-record" aria-label="Track record"><PictureHeader className="predictions-none" art="leaves" at="50% 30%" title="No score yet" lead={`When the day of a question comes, its answer is scored here. After ${record.minimumSample} scored answers, the record shows how good the forecasts are.`}><button type="button" className="ge-btn ge-btn-primary" onClick={onAsk}>Ask a question</button></PictureHeader></section>;
 return <section className="predictions-record" aria-label="Track record">
  <div className="predictions-record-lead ge-card ge-card-clear">
   <LightArt className="predictions-lead-art" x={0.78} y={0.12} strength={0.55}/>
   <header className="predictions-section-head"><h2>Track record</h2><p>What happened to the questions that settled, scored against what each forecast said.</p></header>
   {error&&<p className="predictions-error" role="alert">{error}</p>}
   {!record&&!error&&<p className="predictions-muted ge-late" role="status"><Loader2 className="predictions-spin" size={14} aria-hidden="true"/>Reading the track record…</p>}
   {record&&<>
    <div className="predictions-stats">
     <div><strong className="ge-figure">{record.predictions}</strong><span>predictions</span></div>
     <div><strong className="ge-figure">{record.resolved}</strong><span>settled</span></div>
     <div><strong className="ge-figure">{record.resolved?percent(record.correct/record.resolved):'—'}</strong><span>correct{record.resolved?` (${record.correct} of ${record.resolved})`:''}</span></div>
     <div><strong className="ge-figure">{record.brier.mean??'—'}</strong><span>Brier score{record.brier.n?` (n=${record.brier.n}; guessing ${record.brier.baseline})`:''}</span></div>
    </div>
    {!record.sufficient&&<p className="predictions-note">Too few to judge yet: {record.resolved} of the {record.minimumSample} settled predictions that these numbers need. A lower Brier score is better; beside it is the score of an even guess.</p>}
   </>}
  </div>
  {record&&<>
   {record.brier.n>0&&<div className="predictions-chart-grid"><CalibrationChart record={record}/><BrierBars record={record}/></div>}
   <StatedProbabilities list={list}/>
   {record.resolved>0&&<div className="predictions-chart-grid">
    <div className="predictions-card ge-card"><table className="predictions-table"><caption>By band</caption><thead><tr><th>Band</th><th>Resolved</th><th>Correct</th></tr></thead><tbody>
     {['high','medium','low'].filter(band=>record.bands[band]).map(band=><tr key={band}><td>{bandLabel[band]}</td><td>{record.bands[band].n}</td><td>{percent(record.bands[band].correct/record.bands[band].n)}</td></tr>)}</tbody></table></div>
    {record.brier.n>0&&<div className="predictions-card ge-card"><table className="predictions-table"><caption>By stated probability</caption><thead><tr><th>Stated probability</th><th>Average stated</th><th>Resolved</th><th>Happened</th></tr></thead><tbody>
     {record.calibration.filter(bin=>bin.n).map(bin=><tr key={bin.range}><td>{bin.range}</td><td>{typeof bin.stated==='number'?percent(bin.stated):'Not reported'}</td><td>{bin.n}</td><td>{percent(bin.hitRate)}</td></tr>)}</tbody></table></div>}
   </div>}
  </>}
 </section>;
}

function SettingsMenu({open,onOpen}:{open:boolean;onOpen(next:boolean):void}){
 const [settings,setSettings]=useState<Settings|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),root=useRef<HTMLDivElement>(null),ownerWindow=useOwnerWindow();
 // A number is saved when its field is left, so closing leaves it first: a removed field is never left.
 const shut=useCallback(()=>{const at=ownerWindow.document.activeElement as HTMLElement|null;if(at&&root.current?.contains(at))at.blur();onOpen(false);},[onOpen,ownerWindow]);
 // Escape or a press outside closes the panel.
 useEffect(()=>{if(!open)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape')shut();},press=(event:PointerEvent)=>{if(root.current&&!event.composedPath().includes(root.current))shut();};
  ownerWindow.addEventListener('keydown',close);ownerWindow.addEventListener('pointerdown',press,true);return()=>{ownerWindow.removeEventListener('keydown',close);ownerWindow.removeEventListener('pointerdown',press,true);};},[open,shut,ownerWindow]);
 useEffect(()=>{if(!open)return;const owner=new AbortController();predictionsClient.settings(owner.signal).then(setSettings).catch(cause=>{if(!owner.signal.aborted)setError(cause.message);});return()=>owner.abort();},[open]);
 const save=async(input:Parameters<typeof predictionsClient.saveSettings>[0])=>{setBusy(true);setError('');try{setSettings(await predictionsClient.saveSettings(input));}catch(cause){setError((cause as Error).message);}finally{setBusy(false);}};
 // Saved whole, not per key: saving each key turned a typed 30 into 5. Out of range shows the nearest allowed number.
 const numberField=(saved:number,min:number,max:number,commit:(next:number)=>void)=><input key={saved} type="number" min={min} max={max} defaultValue={saved}
  onBlur={event=>{const field=event.currentTarget,next=field.value===''?saved:Math.max(min,Math.min(max,Math.round(Number(field.value))));field.value=String(next);if(next!==saved)commit(next);}}
  onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/>;
 return <div ref={root} className="predictions-settings-menu"><button type="button" className="predictions-icon-button" aria-label="Predictions settings" title="Settings" aria-expanded={open} onClick={()=>open?shut():onOpen(true)}><Settings2 size={17} strokeWidth={1.5} aria-hidden="true"/></button>
  {open&&<section className="predictions-settings" aria-label="Predictions settings">
   <header><h2>Settings</h2><button type="button" className="predictions-icon-button" aria-label="Close settings" onClick={shut}><X size={16} strokeWidth={1.5} aria-hidden="true"/></button></header>
   {error&&<p className="predictions-error" role="alert">{error}</p>}
   {!settings&&!error&&<p className="predictions-muted ge-late" role="status"><Loader2 className="predictions-spin" size={14} aria-hidden="true"/>Reading the settings…</p>}
   {settings&&<>
    <ul>
     <SwitchRow title="Three separate forecasts" text="The question is asked three times, from the outside, from the evidence and against itself. You get the average and how far they are apart. It uses more of your model allowance." checked={settings.forecast?.samples===3} disabled={busy} onChange={on=>void save({samples:on?3:1})}/>
     <SwitchRow title="Cloud models may read local-only evidence" text={<>Sources that are marked sensitive or restricted never leave this computer.{settings.cloud.changedAt?` Changed ${dateLabel(settings.cloud.changedAt)}.`:''}</>} checked={settings.cloud.allowed} disabled={busy} onChange={on=>void save({cloudAllowed:on})}/>
    </ul>
    <label className="predictions-field-inline"><span>Predictions a day<small>{settings.usage.runs} used today. Checking evidence does not count.</small></span>{numberField(settings.limits.runsPerDay,1,200,runsPerDay=>void save({runsPerDay}))}</label>
    <label className="predictions-field-inline"><span>Stop when your model allowance is below<small>In percent of what is left.</small></span>{numberField(settings.limits.minimumRemainingPercent,5,90,minimumRemainingPercent=>void save({minimumRemainingPercent}))}</label>
   </>}
  </section>}</div>;
}
