import { launchIntelSearchInvestigation } from '../../intel-search/runtime/execution/intelSearchBridge';

import '../../ask-ai/ui/research/research.css';
import type {DateOptions} from '../contracts/statedDate';
import {artifactContextSchema,type ArtifactContext} from '../../../shared/investigationContext';
import InvestigationPin from '../../investigations/ui/InvestigationPin';
import { Suspense, useCallback, useEffect, useRef, useState} from 'react';
import {OpenInAnalytics} from './openHere';
import { lazy } from '../../../platform/lazyView';
import {ArrowLeft, Calculator, Check, ChevronLeft, ChevronRight, DatabaseZap, FileText, FolderOpen, History, PanelLeft, Plus, Search, ShieldCheck, Sparkles, Square, Table2, X} from 'lucide-react';
import {intakeClient} from './intakeClient';
import {useScreenShown} from '../../../platform/sessions/screenShown';
import {followIntake} from './followIntake';
import {comparableTable} from './sourceTables';
import {pastedSourceName, pastedTableFormat, type PastedTableFormat} from '../contracts/pastedTable';
import {INTAKE_FORMATS, INTAKE_BINARY_EXTENSIONS, type IntakeCandidate, type IntakeDetail, type IntakeSource, type IntakeUnit} from '../contracts/intake';
import {researchClient} from '../../ask-ai/ui/research/researchClient';

import type {ResearchModel} from '../../../shared/externalResearch';
import {isResearchEngineValidated} from '../../../shared/researchDiscovery';
import {useAppStore} from '../../../store/useAppStore';
import {SourceLanding, SourceLibrary} from './SourceLibrary';




import {keepPane, openingPane, savedReportFiles, sourceStateLabel, sourceUnitLabel, unitLocation, type Pane, type SourceFocus} from './sourcePresentation';
import {useFileSystem} from '../../../hooks/useFileSystem';
import UniversalHandoffMenu from '../../unified-memory/ui/UniversalHandoffMenu';
import './analyticsWorkbench.css';
import { MemoryControl } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { useRunningWork } from '../../../platform/sessions/runningWork';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';

const SourcePreview=lazy(()=>import('./SourcePreview'));
const SourcePreparation=lazy(()=>import('./SourcePreparation'));
const SourceManagement=lazy(()=>import('./SourceManagement'));
const CandidateReview=lazy(()=>import('./CandidateReview'));
const CatalogModelControl=lazy(()=>import('../../ask-ai/ui/research/CatalogModelControl'));
const TaskRunCard=lazy(()=>import('../../ask-ai/ui/research/TaskRunCard'));
const SourceCompare=lazy(()=>import('./SourceCompare'));
const SourceCalculation=lazy(()=>import('./SourceCalculation'));
const SourceLinkDialog=lazy(()=>import('./SourceLinkDialog'));
const DerivedOutput=lazy(()=>import('./DerivedOutput'));
const VerifiedAnalyticsOutput=lazy(()=>import('./DerivedOutput').then(module=>({default:module.VerifiedAnalyticsOutput})));
const WorkflowOutput=lazy(()=>import('./WorkflowOutput'));
const OutputLibrary=lazy(()=>import('./OutputLibrary'));
const Reports=lazy(()=>import('./SavedAnalyticsReports'));
const loadLiveDatasets = () => import('./datasets/LiveDatasets');
const LiveDatasets=lazy(loadLiveDatasets);
const preferenceKey='analytics-source-view-v1';
const readPreference=()=>{try{return JSON.parse(localStorage.getItem(preferenceKey)||'{}');}catch{return {};}};
type View='library'|'workspace'|'datasets'|'reports'|'outputs';
type Preview=IntakeDetail&{counts:Record<string,number>;identityImpact:{existing:number;new:number};expectedGraphRevision:number};
const activeState=(source?:IntakeSource)=>Boolean(source&&['extracting','mapping','structuring'].includes(source.status));

type AnalyticsProps={datasetId?:string;datasetOpen?:number;/** The dataset's section to open on (a Sheet's Use in). */datasetTab?:string;datasetTemplate?:string;sourceId?:string;unitId?:string;quote?:string;expectedSourceRevision?:string;artifactContext?:ArtifactContext;analyticsOutput?:unknown;analyticsWorkflow?:unknown;/** Each new value opens the source again, or the Outputs tab. */sourceOpen?:number;outputsAt?:number};
const isOutput=(value:AnalyticsProps)=>value.analyticsWorkflow!==undefined||value.analyticsOutput!==undefined||artifactContextSchema.safeParse(value.artifactContext).success;
/** One kept result, by the way it was launched: a workflow's, a checked one, or a calculation's or chart's receipt. */
function OutputView({launch,...ways}:{launch:AnalyticsProps;onLibrary():void;onBack?():void}){
  if(launch.analyticsWorkflow!==undefined)return <Suspense fallback={<p role="status">Verifying workflow output…</p>}><WorkflowOutput launch={launch.analyticsWorkflow} {...ways}/></Suspense>;
  if(launch.analyticsOutput!==undefined)return <Suspense fallback={<p role="status" className="ge-late">Checking the saved result…</p>}><VerifiedAnalyticsOutput launch={launch.analyticsOutput} {...ways}/></Suspense>;
  const artifact=artifactContextSchema.parse(launch.artifactContext);
  return <Suspense fallback={<p role="status">Opening the saved result…</p>}><DerivedOutput key={artifact.artifactId} context={artifact} {...ways}/></Suspense>;
}
export default function Analytics(props:AnalyticsProps={}){
  const [library,setLibrary]=useState(false),[here,setHere]=useState<{launch:AnalyticsProps;back:boolean}|null>(null),[source,setSource]=useState<AnalyticsProps|null>(null),[outputsAt,setOutputsAt]=useState(0);
  useEffect(()=>{setLibrary(false);setHere(null);setSource(null);},[props.analyticsOutput,props.analyticsWorkflow,props.artifactContext?.artifactId,props.sourceId,props.datasetId,props.datasetOpen]);
  // A result opened from inside lies over the sources, which keep their table, form and place. Its exact input leads back.
  const openHere=useCallback((data:Record<string,unknown>,back?:boolean)=>{
    if(isOutput(data as AnalyticsProps))setHere(current=>({launch:data as AnalyticsProps,back:back??Boolean(current?.back)}));
    else {setHere(null);setSource({...data as AnalyticsProps,sourceOpen:Date.now()});}
  },[]);
  if(isOutput(props))return library?<Suspense fallback={<p role="status">Opening the saved results…</p>}><OutputLibrary onOpen={()=>setLibrary(false)}/></Suspense>:<OutputView launch={props} onLibrary={()=>setLibrary(true)}/>;
  return <OpenInAnalytics.Provider value={openHere}>
    <div style={{display:here?'none':'contents'}}><SourceAnalytics {...props} {...source} outputsAt={outputsAt}/></div>
    {here&&<OutputView launch={here.launch} onLibrary={()=>{setHere(null);setOutputsAt(Date.now());}} onBack={here.back?()=>setHere(null):undefined}/>}
  </OpenInAnalytics.Provider>;
}
function SourceAnalytics({datasetId:initialDatasetId,datasetOpen,datasetTab,datasetTemplate,sourceId:initialSourceId,unitId:initialUnitId,quote:initialQuote,expectedSourceRevision,sourceOpen,outputsAt}:AnalyticsProps) {
  const [preference]=useState(readPreference);
  // Intake listings have no reusable permission token. Reopen with just the
  // selected ID and let the current listing authorize every picker title.
  const screenShown=useScreenShown();
  const canList=useRef(screenShown);

  const [sources,setSources]=useState<IntakeSource[]>([]),[selectedId,setSelectedId]=useState(initialSourceId||preference.sourceId||'');
  const [sourceListState,setSourceListState]=useState<'loading'|'ready'|'error'>('loading');
  const [sourceListError,setSourceListError]=useState('');
  const [view,setView]=useState<View>(initialDatasetId||datasetTemplate||!initialSourceId&&preference.view==='datasets'?'datasets':initialSourceId||preference.sourceId&&preference.view!=='library'?'workspace':'library');
  // A file dropped on Live data starts a live dataset, not an Analytics source.
  // The live-data view owns its last bounded list while this workspace remains open.
  const datasetList = useRef<import('./datasets/LiveDatasets').DatasetSnapshot | null>(null);
  const [datasetDrop,setDatasetDrop]=useState<File|null>(null);
  useEffect(()=>{if(initialDatasetId||datasetTemplate)setView('datasets');},[initialDatasetId,datasetTemplate,datasetOpen]);
  const {files:savedFiles}=useFileSystem(),hasReports=savedReportFiles(savedFiles).length>0;
  // Reports without a saved report falls back to Sources.
  const shown:View=view==='reports'&&!hasReports?'library':view;
  const needsSources=screenShown&&(shown==='workspace'||shown==='library');
  canList.current=needsSources;
  const [visitedDatasets,setVisitedDatasets]=useState(shown==='datasets');
  useEffect(()=>{if(shown==='datasets')setVisitedDatasets(true);},[shown]);
  const [visualPage,setVisualPage]=useState(1);
  const [dateOptions,setDateOptions]=useState<DateOptions>({language:'en',numericOrder:'reject'});
  const [pane,setPane]=useState<Pane>('source'),[detail,setDetail]=useState<IntakeDetail|null>(null),[units,setUnits]=useState<IntakeUnit[]>([]),[offset,setOffset]=useState(0);
  const [unfollowed,setUnfollowed]=useState(false);
  const [query,setQuery]=useState(''),[pageQuery,setPageQuery]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState('');
  useRunningWork(Boolean(busy),{label:busy||'Analytics intake',feature:'analytics'});
  const [selectedCandidate,setSelectedCandidate]=useState(''),[evidenceUnit,setEvidenceUnit]=useState<IntakeUnit|undefined>();
  const [focusVersion,setFocusVersion]=useState(0),[linkedFocus,setLinkedFocus]=useState<SourceFocus|undefined>(),[dateFocus,setDateFocus]=useState<SourceFocus|undefined>(),[linkedLocation,setLinkedLocation]=useState('');
  const appliedAnchor=useRef('');
  const pendingRecognition=useRef<{sourceId:string;oldCount:number;page:number}|null>(null);
  const selectionCache=useRef(new Map<string,IntakeUnit>());
  const [selectedUnits,setSelectedUnits]=useState<string[]>([]),[preview,setPreview]=useState<Preview|null>(null),[showLibrary,setShowLibrary]=useState(false);
  const [linkOpen,setLinkOpen]=useState(false);
  const [pasteOpen,setPasteOpen]=useState(false),[pasteTitle,setPasteTitle]=useState(''),[pasteText,setPasteText]=useState(''),[pasteAs,setPasteAs]=useState<PastedTableFormat|'text'|null>(null),[dragging,setDragging]=useState(false);
  const [identifierKind,setIdentifierKind]=useState('none'),[identifierColumn,setIdentifierColumn]=useState(0);
  const [column,setColumn]=useState(0),[entityType,setEntityType]=useState('organization'),[descriptionColumn,setDescriptionColumn]=useState('none');
  const [models,setModels]=useState<ResearchModel[]>([]),[model,setModel]=useState(preference.model||''),[effort,setEffort]=useState(preference.effort||'xhigh'),[nativeReady,setNativeReady]=useState(false),[modelError,setModelError]=useState('');
  const mounted=useRef(true),inFlight=useRef(false),readGeneration=useRef(0),listGeneration=useRef(0),listRequest=useRef<AbortController|null>(null),listRefreshTimer=useRef<ReturnType<typeof setTimeout>|null>(null),selectedIdRef=useRef(selectedId),uploadController=useRef<AbortController|null>(null),files=useRef<HTMLInputElement>(null);
  selectedIdRef.current=selectedId;
  const selectedUnitsRef=useRef(selectedUnits);selectedUnitsRef.current=selectedUnits;
  const openWindow=useAppStore(state=>state.openWindow);
  const importAnchor=useRef<HTMLButtonElement>(null),pasteReturnFocus=useRef<HTMLElement|null>(null);
  const source=detail?.source.id===selectedId?detail.source:undefined;
  const preparedRecord=source?.admission&&!source.admission.withdrawnAt?detail?.preparedRecord:undefined;
  const candidates=source?detail!.candidates:[],candidate=candidates.find(item=>item.id===selectedCandidate);
  const active=activeState(source),modelEntry=models.find(item=>item.id===model);
  const modelAllowed=nativeReady&&Boolean(modelEntry)&&modelEntry!.efforts.includes(effort);
  const reviewAvailable=Boolean(candidates.length||source?.admission||source?.error||active);
  const refresh=useCallback(async(propagate=false)=>{
    if(!mounted.current||!canList.current)return;
    if(listRefreshTimer.current!==null){clearTimeout(listRefreshTimer.current);listRefreshTimer.current=null;}
    listRequest.current?.abort();
    const controller=new AbortController(),generation=++listGeneration.current;
    listRequest.current=controller;
    setSources([]);
    setSourceListState('loading');
    setSourceListError('');
    try{
      const value=await intakeClient.list(AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]));
      if(mounted.current&&canList.current&&!controller.signal.aborted&&generation===listGeneration.current){
        if (!Array.isArray(value.sources)) throw Error('Sources could not be read.');
        setSources(value.sources);setSourceListState('ready');
      }
    }catch(reason){
      if(mounted.current&&canList.current&&!controller.signal.aborted&&generation===listGeneration.current){
        setSources([]);
        setSourceListError(reason instanceof Error?reason.message:'Sources could not be read.');
        setSourceListState('error');
        if(propagate)throw reason;
      }
    }
  },[]);

  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;uploadController.current?.abort();};},[]);
  useEffect(()=>{
    if(!needsSources){
      setSources([]);
      setSourceListState('loading');
      return;
    }
    void refresh();
    const invalidate=()=>{
      setSources([]);
      listRequest.current?.abort();++listGeneration.current;setSourceListState('loading');setSourceListError('');
      if(listRefreshTimer.current===null)listRefreshTimer.current=setTimeout(()=>{listRefreshTimer.current=null;void refresh();},80);
    };
    window.addEventListener('world-memory:invalidated',invalidate);
    return()=>{
      listRequest.current?.abort();
      window.removeEventListener('world-memory:invalidated',invalidate);
      if(listRefreshTimer.current!==null)clearTimeout(listRefreshTimer.current);
      listRefreshTimer.current=null;
    };
  },[refresh,needsSources]);
  useEffect(()=>{if(initialSourceId){selectedIdRef.current=initialSourceId;setSelectedId(initialSourceId);setView('workspace');}},[initialSourceId,sourceOpen]);
  useEffect(()=>{if(outputsAt)setView('outputs');},[outputsAt]);
  useEffect(()=>{try{localStorage.setItem(preferenceKey,JSON.stringify({sourceId:selectedId,model,effort,view}));}catch{}},[selectedId,model,effort,view]);
  useEffect(()=>{
    const generation=++readGeneration.current,controller=new AbortController();
    setDateFocus(undefined);setDateOptions({language:'en',numericOrder:'reject'});pendingRecognition.current=null;selectionCache.current.clear();setVisualPage(1);setOffset(0);setPreview(null);setSelectedCandidate('');setEvidenceUnit(undefined);setSelectedUnits([]);setUnits([]);setPageQuery('');setLinkedFocus(undefined);setLinkedLocation('');setColumn(0);setDescriptionColumn('none');setIdentifierKind('none');setIdentifierColumn(0);setPane(openingPane(selectedId));
    setDetail(null);
    if(!selectedId)return()=>controller.abort();
    void intakeClient.detail(selectedId,controller.signal).then(value=>{if(!controller.signal.aborted&&generation===readGeneration.current){setDetail(value);setDateOptions(value.candidates.find(item=>item.entityType==='event')?.dateOptions||{language:'en',numericOrder:'reject'});if(expectedSourceRevision&&value.source.sourceRevision!==expectedSourceRevision)setError('The file has changed since the investigation saved its place here. Look at it before you go on.');setPane(openingPane(selectedId,value.source));}}).catch(reason=>{if(!controller.signal.aborted)setError(reason.message);});
    return()=>controller.abort();
  },[selectedId]);
  useEffect(()=>{const pending=pendingRecognition.current;if(pending&&source?.id===pending.sourceId&&source.unitCount>pending.oldCount&&!active){setOffset(Math.floor(pending.oldCount/25)*25);setPageQuery('');}},[source?.id,source?.unitCount,active]);
  useEffect(()=>{
    if(!source?.unitCount)return;const controller=new AbortController(),generation=readGeneration.current;
    void intakeClient.units(source.id,offset,controller.signal).then(value=>{if(controller.signal.aborted||generation!==readGeneration.current)return;setUnits(value.units);const pending=pendingRecognition.current,newUnits=pending&&pending.sourceId===source.id&&source.unitCount>pending.oldCount?value.units.filter(unit=>unit.ordinal>=pending.oldCount):undefined;selectionCache.current=new Map([...selectionCache.current].filter(([id])=>selectedUnitsRef.current.includes(id)));for(const unit of value.units)selectionCache.current.set(unit.id,unit);if(newUnits?.length)pendingRecognition.current=null;}).catch(reason=>{if(!controller.signal.aborted)setError(reason.message);});
    return()=>controller.abort();
  },[source?.id,source?.unitCount,offset]);
  useEffect(()=>{
    if(!initialUnitId||!source?.unitCount||source.id!==initialSourceId)return;
    const anchor=source.id+':'+initialUnitId+':'+(initialQuote||'');if(appliedAnchor.current===anchor)return;
    const controller=new AbortController(),id=source.id;
    void intakeClient.unit(id,initialUnitId,controller.signal).then(({unit})=>{
      if(controller.signal.aborted||selectedIdRef.current!==id)return;appliedAnchor.current=anchor;
      const quote=typeof initialQuote==='string'&&initialQuote.length<=1200?initialQuote:'';
      // A result quotes a whole table row, which is the record's text: that marks the record, not one cell.
      const supported=quote&&(unit.values&&!unit.text.includes(quote)?unit.values.some(value=>typeof value==='string'&&value.includes(quote)):unit.text.includes(quote));
      setLinkedFocus(supported?{unitId:unit.id,quote}:undefined);setSelectedCandidate('');setEvidenceUnit(unit);setOffset(Math.floor(unit.ordinal/25)*25);setPageQuery('');setPane('source');setView('workspace');setFocusVersion(value=>value+1);setLinkedLocation('Linked source location · '+unitLocation(unit));
      if(quote&&!supported)setError('The linked quote is not in this source. The source is open.');
    }).catch(reason=>{if(!controller.signal.aborted)setError(reason.message);});return()=>controller.abort();
  },[initialSourceId,initialUnitId,initialQuote,source?.id,source?.unitCount,sourceOpen]);
  useEffect(()=>{
    if(!source||!active)return;const controller=new AbortController(),generation=readGeneration.current;let timer:ReturnType<typeof setTimeout>,asked=0;setUnfollowed(false);
    const poll=async()=>{try{const value=await intakeClient.detail(source.id,controller.signal);if(generation!==readGeneration.current)return;setDetail(value);setSources(current=>current.map(item=>item.id===source.id?value.source:item));asked=0;setUnfollowed(false);if(activeState(value.source))timer=setTimeout(poll,1500);}
      // One answer that does not come is asked for again, each time a little later; the reading itself goes on at the server.
      catch{if(controller.signal.aborted)return;asked+=1;if(asked>1)setUnfollowed(true);timer=setTimeout(poll,Math.min(20_000,1500*2**asked));}};
    timer=setTimeout(poll,1200);return()=>{clearTimeout(timer);controller.abort();};
  },[source?.id,active]);
  // The server reads on when this page closes; its end is told to a person who left.
  useEffect(()=>{if(source&&active)followIntake(source,()=>void intakeClient.action(source.id,'cancel').catch(()=>undefined));},[source?.id,active]);
  useEffect(()=>{if(source)keepPane(source.id,pane);},[source?.id,pane]);
  const loadModels=async(signal?:AbortSignal)=>{
    try{if(mounted.current)setModelError('');const result=await researchClient.getEngines(signal,false,'codex');if(!mounted.current||signal?.aborted)return;
      const codex=result.engines.find(item=>item.id==='codex'),available=codex?.models||[];setNativeReady(isResearchEngineValidated(codex));setModels(available);
      setModel(value=>available.some(item=>item.id===value)?value:available.find(item=>/luna/i.test(item.id))?.id||available[0]?.id||'');
      if(!isResearchEngineValidated(codex))setModelError('Codex is not connected. You can still choose the fields yourself.');
    }catch{if(mounted.current&&!signal?.aborted){setNativeReady(false);setModelError('Codex did not answer. Try to connect again.');}}
  };
  useEffect(()=>{if(!source?.unitCount&&source?.format!=='image'&&!source?.pageCount)return;const controller=new AbortController();void loadModels(controller.signal);return()=>controller.abort();},[Boolean(source?.unitCount||source?.format==='image'||source?.pageCount)]);
  useEffect(()=>{if(modelEntry&&!modelEntry.efforts.includes(effort))setEffort(modelEntry.efforts.includes('xhigh')?'xhigh':modelEntry.defaultEffort||modelEntry.efforts[0]);},[modelEntry?.id]);
  const ownerWindow=useOwnerWindow();
  useEffect(()=>{const close=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!inFlight.current){setPasteOpen(false);setLinkOpen(false);}};ownerWindow.addEventListener('keydown',close);return()=>ownerWindow.removeEventListener('keydown',close);},[ownerWindow]);

  useEffect(()=>{if(!pasteOpen&&!linkOpen&&pasteReturnFocus.current){if(pasteReturnFocus.current.isConnected)pasteReturnFocus.current.focus();else importAnchor.current?.focus();pasteReturnFocus.current=null;}},[pasteOpen,linkOpen]);
  const run=async(name:string,operation:()=>Promise<void>)=>{
    if(inFlight.current)return;inFlight.current=true;setBusy(name);setError('');
    try{await operation();}catch(reason){if(mounted.current)setError((reason as Error).message);}finally{inFlight.current=false;if(mounted.current)setBusy('');}
  };
  const choose=(id:string)=>{selectedIdRef.current=id;setSelectedId(id);setView('workspace');setError('');setPreview(null);};
  const openPaste=()=>{pasteReturnFocus.current=ownerWindow.document.activeElement as HTMLElement;setPasteOpen(true);};
  const browse=()=>{files.current?.click();};
  const importLink=(url:string,name:string)=>void run('Downloading linked original',async()=>{const controller=new AbortController();uploadController.current=controller;const value=await intakeClient.fromLink({url,...(name.trim()?{name:name.trim()}:{})},controller.signal);controller.signal.throwIfAborted();if(!mounted.current)return;setLinkOpen(false);choose(value.source.id);await refresh(true);});
  const upload=async(selection:FileList|null)=>{
    if(!selection?.length)return;
    await run('Saving the file',async()=>{const controller=new AbortController();uploadController.current=controller;
      for(const file of Array.from(selection)){
        if(file.size>6*1024*1024)throw Error('Local intake accepts up to 6 MiB per file.');
        const extension=file.name.split('.').at(-1)?.toLowerCase();
        if(!(INTAKE_BINARY_EXTENSIONS as readonly string[]).includes(extension||'')&&!INTAKE_FORMATS.some(item=>(item.extensions as readonly string[]).includes(extension||'')))throw Error(`${file.name} needs a qualified reader. Choose PDF, images, Office, ZIP/TAR, CSV/TSV, flat JSON or UTF-8 text/code.`);
        const data=await file.arrayBuffer();controller.signal.throwIfAborted();
        let body:unknown;
        if((INTAKE_BINARY_EXTENSIONS as readonly string[]).includes(extension||'')){const bytes=new Uint8Array(data);let binary='';for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));body={name:file.name,mime:extension==='pdf'?'application/pdf':extension==='png'?'image/png':['jpg','jpeg'].includes(extension||'')?'image/jpeg':extension==='webp'?'image/webp':'application/octet-stream',dataBase64:btoa(binary)};}
        else body={name:file.name,mime:file.type||'text/plain',text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data)};
        const result=await intakeClient.create(body,controller.signal);controller.signal.throwIfAborted();
        if(mounted.current)choose(result.source.id);
      }await refresh(true);
    });if(files.current)files.current.value='';
  };
  // Cells copied from a spreadsheet, or a pasted export, start as a table; the operator sees the choice and can keep text.
  const pasteFormat=pasteAs??(pasteOpen?pastedTableFormat(pasteText):null)??'text';
  const retainText=()=>run('Saving the text',async()=>{
    const controller=new AbortController();uploadController.current=controller;
    const name=pastedSourceName(pasteTitle,pasteFormat),mime=pasteFormat==='csv'?'text/csv':pasteFormat==='tsv'?'text/tab-separated-values':'text/plain';
    const result=await intakeClient.create({name,mime,text:pasteText},controller.signal);
    if(!mounted.current||controller.signal.aborted)return;setPasteOpen(false);setPasteText('');setPasteTitle('');setPasteAs(null);choose(result.source.id);await refresh(true);
  });
  const inspect=async(item:IntakeCandidate)=>{
    const id=selectedIdRef.current,value=await intakeClient.unit(id,item.unitId);
    if(!mounted.current||selectedIdRef.current!==id)return;setSelectedCandidate(item.id);setEvidenceUnit(value.unit);setOffset(Math.floor(value.unit.ordinal/25)*25);setPageQuery('');setPane('review');setView('workspace');
  };
  const act=async(action:string,body:unknown={})=>{
    const id=selectedIdRef.current;if(['map','structure','recognize','review','retry'].includes(action))setPreview(null);
    const result=await intakeClient.action(id,action,body);
    if(mounted.current&&selectedIdRef.current===id){
      if(result.source&&result.candidates){setDetail(result);if(['map'].includes(action)&&result.candidates.length)await inspect(result.candidates[0]);}
      else if(result.source&&['withdraw','restore'].includes(action)){
        const current=await intakeClient.detail(id);
        if(mounted.current&&selectedIdRef.current===id)setDetail(current);
      }else if(result.source)setDetail(current=>current?.source.id===id?{...current,source:result.source}:current);
    }await refresh(true);
  };
  const decide=(item:IntakeCandidate,value:'accepted'|'held'|'rejected',targetObjectId?:string)=>void run('Saving review decision',()=>act('review',{sourceRevision:source!.sourceRevision,proposalRevision:source!.proposalRevision,decisions:[{id:item.id,decision:value,...(targetObjectId?{targetObjectId}:{})}]}));
  const checkImpact=()=>void run('Checking Memory impact',async()=>{const id=selectedIdRef.current,value=await intakeClient.preview(id);if(mounted.current&&selectedIdRef.current===id){setPreview(value);setPane('review');}});
  const admit=()=>void run('Adding reviewed records',async()=>{
    if(!preview)return;const id=preview.source.id;
    await intakeClient.action(id,'admit',{sourceRevision:preview.source.sourceRevision,proposalRevision:preview.source.proposalRevision,expectedGraphRevision:preview.expectedGraphRevision});
    const value=await intakeClient.detail(id);if(mounted.current&&selectedIdRef.current===id){setPreview(null);setDetail(value);const firstAccepted=value.candidates.find(item=>item.decision==='accepted');if(firstAccepted)await inspect(firstAccepted);}await refresh(true);
  });
  useEffect(()=>{if(pane==='review'&&!candidate&&candidates.length&&!active&&!busy)void inspect(candidates[0]);},[pane,source?.proposalRevision,selectedCandidate,active,busy]);
  // Every record when the limits allow it, else the page on screen.
  const selectAll=()=>void run('Selecting records',async()=>{
    const all:IntakeUnit[]=source!.unitCount<=30?[]:[...units];
    for(let at=0;source!.unitCount<=30&&at<source!.unitCount;){const page=(await intakeClient.units(source!.id,at)).units;if(!page.length)break;all.push(...page);at+=page.length;}
    const chosen:string[]=[];
    for(const unit of all){selectionCache.current.set(unit.id,unit);const next=[...chosen,unit.id];if(next.length>30||new TextEncoder().encode(JSON.stringify(next.map(value=>selectionCache.current.get(value)))).length>80000)break;chosen.push(unit.id);}
    setSelectedUnits(chosen);
  });
  const calculable=Boolean(source&&source.unitCount>0&&(source.headers.length>0||source.format==='office'&&/\.xlsx$/i.test(source.name)));
  // The question is written by the person; the original file is attached to it and nothing starts by itself.
  const askAbout=()=>source&&launchIntelSearchInvestigation({source:'Analytics',scope:'feature',title:source.name,prompt:`About the attached file “${source.name}”: `,files:[{url:`/api/analytics/sources/${source.id}/original`,name:source.name}]});
  const toggleSelection=(id:string,checked:boolean)=>{setSelectedUnits(current=>{const next=checked?[...new Set([...current,id])]:current.filter(value=>value!==id);if(next.length>30||new TextEncoder().encode(JSON.stringify(next.map(value=>selectionCache.current.get(value)))).length>80000){setError('Select at most 30 passages within 80 KiB. The original stays saved.');return current;}return next;});};
  const changePane=(next:Pane)=>{setPane(next);if(next==='review'&&!candidate&&candidates.length)void run('Locating source evidence',()=>inspect(candidates[0]));};
  const libraryVisible=showLibrary&&sources.length>1;
  const listProps={sources,query,setQuery,choose,browse,paste:openPaste,link:()=>{pasteReturnFocus.current=ownerWindow.document.activeElement as HTMLElement;setLinkOpen(true);},busy:Boolean(busy)};
  const pagination=<div className="analytics-source-pagination"><button aria-label="Previous source units" disabled={offset===0||Boolean(busy)} onClick={()=>{setOffset(value=>Math.max(0,value-25));setPageQuery('');}}><ChevronLeft size={15}/></button><span>{source?.unitCount?`${offset+1}–${Math.min(offset+25,source.unitCount)} of ${source.unitCount}`:active?'Extracting':'No text passages'}</span><button aria-label="Next source units" disabled={!source||offset+25>=source.unitCount||Boolean(busy)} onClick={()=>{setOffset(value=>value+25);setPageQuery('');}}><ChevronRight size={15}/></button></div>;

  // Which rows or passages go to a model. It stands in the bar of the table it belongs to.
  const selection=source&&!source.admission&&source.unitCount>0&&pane!=='review'&&pane!=='calculate'?<div className="analytics-selection-summary" aria-label="Rows for Codex" title="Only checked rows or passages go to Codex">
    <button disabled={busy!==''||active||!units.length} onClick={selectAll}>{source.unitCount<=30?`Select all ${source.unitCount}`:'Select this page'}</button><span>{selectedUnits.length} selected</span>{selectedUnits.length>0&&<button aria-label="Clear selection" disabled={busy!==''||active} onClick={()=>setSelectedUnits([])}>Clear</button>}
  </div>:null;
  return <section className={'analytics-workbench'+(dragging?' is-dragging':'')} aria-label="Analytics source workbench"
    onDragOver={event=>{if(event.dataTransfer.types.includes('Files')){event.preventDefault();setDragging(true);}}}
    onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setDragging(false);}}
    onDrop={event=>{event.preventDefault();setDragging(false);if(view==='datasets'){const file=event.dataTransfer.files[0];if(file)setDatasetDrop(file);return;}void upload(event.dataTransfer.files);}}>
    <header className="analytics-workbench-header"><h1 className="sr-only">Analytics</h1><nav className="ge-tabs" aria-label="Analytics workspace">
      <button type="button" className="ge-tab" aria-pressed={shown==='library'||shown==='workspace'} onClick={()=>{void refresh();setView('library');}}>Sources</button>
      <button type="button" className="ge-tab" aria-pressed={shown==='datasets'} onClick={()=>setView('datasets')}>Live data</button>
      {hasReports&&<button type="button" className="ge-tab" aria-pressed={shown==='reports'} onClick={()=>setView('reports')}>Reports</button>}
      <button type="button" className="ge-tab" aria-pressed={shown==='outputs'} onClick={()=>setView('outputs')}>Outputs</button>
    </nav>
      {/* Import adds sources, so it shows on Sources only; after the tabs, so switching tabs never moves them. */}{sources.length>0&&(shown==='library'||shown==='workspace')&&<button ref={importAnchor} className="analytics-secondary analytics-import-button" disabled={Boolean(busy)} onClick={browse}><Plus size={16}/>Import files</button>}
      <input ref={files} type="file" multiple accept={[...INTAKE_BINARY_EXTENSIONS.map(extension=>'.'+extension),...INTAKE_FORMATS.flatMap(item=>item.extensions.map(extension=>'.'+extension))].join(',')} onChange={event=>void upload(event.target.files)} hidden/>
      <MemoryControl featureId="analytics" />
    </header>
    {error&&<div role="alert" className="analytics-operation-error"><span>{error}</span><button aria-label="Dismiss source error" onClick={()=>setError('')}><X size={15}/></button></div>}
    {unfollowed&&active&&<div className="analytics-operation-status" role="status">The progress shown here is not up to date: the app’s service does not answer at the moment. It is asked again by itself.</div>}
    {busy&&<div className="analytics-operation-status" role="status">{busy}…</div>}
    {(visitedDatasets||shown==='datasets')&&<div style={{display:shown==='datasets'?'contents':'none'}}><Suspense fallback={<div className="analytics-source-wait" role="status">Opening live data…</div>}><LiveDatasets isActive={shown==='datasets'} snapshot={datasetList} droppedFile={datasetDrop} onDropHandled={()=>setDatasetDrop(null)} openDatasetId={initialDatasetId} openTab={datasetTab} openToken={datasetOpen} openTemplate={datasetTemplate}/></Suspense></div>}
    {shown==='datasets'?null:shown==='outputs'?<Suspense fallback={<div className="analytics-source-wait">Opening the saved results…</div>}><OutputLibrary/></Suspense>:shown==='reports'?<Suspense fallback={<div className="analytics-source-wait">Opening saved reports…</div>}><Reports/></Suspense>:
      shown==='library'||!selectedId? sourceListState==='error'?<div className="analytics-source-wait" role="alert"><p>{sourceListError}</p><button className="analytics-secondary" onClick={()=>void refresh()}>Try again</button></div>:sourceListState!=='loading'&&sources.length?<SourceLibrary {...listProps}/>:<SourceLanding {...listProps} pending={sourceListState==='loading'}/>:
      !source?<div className="analytics-source-wait"><p>{error?'This source could not be opened.':'Opening the source…'}</p><button className="analytics-text-button" onClick={()=>setView('library')}><ArrowLeft size={15}/>Return to sources</button></div>:
      <Suspense fallback={<div className="analytics-source-wait" role="status">Opening the source…</div>}><div className="analytics-working-source">
        <div className="analytics-source-topline"><div className="analytics-source-title"><h2>{source.name}</h2><p>{source.format.toUpperCase()} · {source.pageCount?`${source.pageCount} pages · ${source.unitCount} passages`: `${source.unitCount.toLocaleString()} ${sourceUnitLabel(source)}`}{source.headers.length>0?` · ${source.headers.length} fields`:''} · {sourceStateLabel(source)}{source.originHost?' · '+source.originHost:''}</p>{linkedLocation&&<small className="analytics-linked-location">{linkedLocation}</small>}</div>
          <InvestigationPin context={{kind:'analytics',title:source.name,sourceId:source.id,sourceRevision:source.sourceRevision,evidenceRevision:source.evidenceRevision,...(candidate?{unitId:candidate.unitId,quote:candidate.quote}:linkedFocus?{unitId:linkedFocus.unitId,quote:linkedFocus.quote}:{}),withdrawn:Boolean(source.admission?.withdrawnAt)}}/>
          {preparedRecord&&<UniversalHandoffMenu key={preparedRecord.id} records={[preparedRecord]} origin="analytics" label="Use prepared source" className="analytics-secondary" destinations={['files','neural-map','intel-search','report-studio']}/>}
          <SourceManagement key={source.id} source={source} busy={Boolean(busy)||active} onAction={async action=>{await run(action==='restore'?'Restoring contribution':action==='withdraw'?'Withdrawing source':'Removing the source',async()=>{await act(action,{sourceRevision:source.sourceRevision});if(action==='remove'){setSelectedId('');setDetail(null);setView('library');}});}}/>
        </div>
        {!source.admission&&active&&<div className="analytics-native-progress"><TaskRunCard surface="analytics" title="Codex preparation" status="Running" detail={source.progress}><button className="ge-btn ge-btn-small" disabled={Boolean(busy)} onClick={()=>void run('Stopping source work',()=>act('cancel'))}><Square/>Stop and keep the work</button></TaskRunCard></div>}
        {source.error&&pane!=='review'&&<div role="alert" className="analytics-operation-error">{source.error} The original file is saved.</div>}
        {sourceListState==='error'&&<div role="alert" className="analytics-operation-error"><span>{sourceListError}</span><button className="analytics-secondary" onClick={()=>void refresh()}>Try again</button></div>}
        <div className="analytics-source-stagebar">{sources.length>1&&<button className="analytics-icon-button" aria-label="Toggle source list" aria-pressed={showLibrary} onClick={()=>setShowLibrary(value=>!value)}><PanelLeft size={17}/></button>}
          <nav aria-label="Selected source workflow"><button aria-pressed={pane==='source'} onClick={()=>changePane('source')}>Source</button><button hidden={Boolean(source.admission)} aria-pressed={pane==='prepare'} onClick={()=>changePane('prepare')}>Prepare</button>{calculable&&<button aria-pressed={pane==='calculate'} onClick={()=>changePane('calculate')}>Calculate</button>}<button aria-pressed={pane==='review'} disabled={!reviewAvailable} onClick={()=>changePane('review')}>Review{candidates.length>0&&<span>{candidates.length}</span>}</button></nav>
          {sources.length>1&&<select className="analytics-narrow-source-switcher" aria-label="Source shown" value={selectedId} onChange={event=>choose(event.target.value)}>{sources.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>}
          {!source.admission&&(pane!=='review'||active||!candidates.length)&&<div className="analytics-native-tools" aria-label="Native Codex source assistance">
            <button type="button" className="analytics-secondary" disabled={active||Boolean(busy)} title="Opens Intel Search with this file attached; nothing starts by itself" onClick={askAbout}><Search size={15}/>Ask about it</button>
            <CatalogModelControl label="Analytics model and reasoning" loading={!models.length&&!modelError} engines={[]} engineIds={['codex']} engine={{id:'codex',installed:models.length>0,authenticated:nativeReady,models}} model={modelEntry||null} effort={effort} disabled={Boolean(busy)||active} error={modelError} onRetry={()=>void loadModels()} onEngine={()=>{}} onModel={setModel} onEffort={setEffort} onManage={()=>useAppStore.getState().openWindow('external-apps','External Apps')}/>
            <button className="analytics-secondary" hidden={active||!selectedUnits.length||pane==='review'&&candidates.length>0} disabled={!modelAllowed||!selectedUnits.length||Boolean(busy)||active||Boolean(source.admission)} onClick={()=>void run('Starting Codex',async()=>{setPane('review');await act('structure',{sourceRevision:source.sourceRevision,model,effort,dateOptions,unitIds:selectedUnits});})}>Propose records from selection ({selectedUnits.length})</button>
          </div>}
        </div>
        <div className={'analytics-source-layout pane-'+(pane==='calculate'?'prepare':pane)+(libraryVisible?' with-library':'')+(pane==='calculate'?' is-calculate':'')}>
          {libraryVisible&&<aside className="analytics-source-library" aria-label="Sources"><header>Sources <span>{sources.length}</span></header><div className="analytics-source-list">{sources.map(item=><button key={item.id} aria-pressed={selectedId===item.id} disabled={Boolean(busy)} onClick={()=>choose(item.id)}>{item.format==='text'?<FileText size={16}/>:<Table2 size={16}/>}<span><strong>{item.name}</strong><small>{sourceStateLabel(item)}</small></span></button>)}</div></aside>}
          <SourcePreview selection={selection} source={source} units={units} focus={dateFocus||(candidate?{unitId:candidate.unitId,quote:candidate.quote,column:candidate.column}:linkedFocus)} selected={selectedUnits} toggle={toggleSelection} query={pageQuery} setQuery={setPageQuery} active={active} focusVersion={focusVersion} pagination={source.unitCount>25?pagination:undefined} onPage={setVisualPage} reviewing={pane==='review'}/>
          {pane==='calculate'&&<aside className="analytics-preparation" aria-label="Calculate from this source"><header><h2>Totals and averages</h2></header><div className="analytics-preparation-scroll"><Suspense fallback={null}><SourceCalculation key={source.id} source={source} selected={selectedUnits} sample={units} expanded/>{sourceListState==='ready'&&comparableTable(source)&&<SourceCompare key={'compare-'+source.id} source={source}/>}</Suspense></div></aside>}
          {pane==='prepare'&&<SourcePreparation dateOptions={dateOptions} setDateOptions={setDateOptions} selectedUnits={selectedUnits} source={source} column={column} entityType={entityType} descriptionColumn={descriptionColumn} identifierKind={identifierKind} identifierColumn={identifierColumn} setIdentifierKind={setIdentifierKind} setIdentifierColumn={setIdentifierColumn} setColumn={setColumn} setEntityType={value=>{setEntityType(value);setIdentifierKind('none');}} setDescriptionColumn={setDescriptionColumn} busy={Boolean(busy)||active||Boolean(source.admission)} map={()=>void run('Building mapping preview',()=>act('map',{sourceRevision:source.sourceRevision,column,entityType,...(descriptionColumn==='none'?{}:{descriptionColumn:Number(descriptionColumn)}),...(identifierKind==='none'?{}:{identifier:{kind:identifierKind,column:identifierColumn}})}))} visualPage={visualPage} readAllowed={modelAllowed&&!active&&!busy&&!source.admission&&!source.visualPages?.includes(visualPage)} readVisual={()=>void run('Starting visual reading',async()=>{pendingRecognition.current={sourceId:source.id,oldCount:source.unitCount,page:visualPage};await act('recognize',{sourceRevision:source.sourceRevision,model,effort,page:visualPage});})} modelError={modelError} retryModels={()=>void loadModels()}/>}
          {pane==='review'&&<CandidateReview changed={value=>{if(selectedIdRef.current===value.source.id){setDetail(value);setPreview(null);}}} detail={detail!} candidate={candidate} evidenceUnit={evidenceUnit} preview={preview} busy={Boolean(busy)} active={active} locateDate={()=>void run('Showing date evidence',async()=>{if(!candidate?.eventDateEvidence)return;const id=source.id,{unit}=await intakeClient.unit(id,candidate.eventDateEvidence.unitId);if(!mounted.current||selectedIdRef.current!==id)return;setDateFocus({unitId:unit.id,quote:unit.text});setOffset(Math.floor(unit.ordinal/25)*25);setPageQuery('');setPane('source');setFocusVersion(value=>value+1);})} inspect={item=>{setDateFocus(undefined);void run('Locating source evidence',()=>inspect(item));}} decide={decide} locate={()=>void run('Showing source evidence',async()=>{if(candidate){setDateFocus(undefined);await inspect(candidate);if(mounted.current){setPane('source');setFocusVersion(value=>value+1);}}})} retry={()=>void run('Retrying source',()=>act('retry'))} checkImpact={checkImpact} admit={admit} back={()=>setPreview(null)} openMap={()=>openWindow('neural-map','Imported source map',{initialEntityId:source.admission!.objectIds[0],initialObjectIds:source.admission!.objectIds.slice(0,60),initialEntityLabel:source.name,initialIncludeNeighbours:true})}/>}
        </div>
      </div></Suspense>}
    {dragging&&<div className="analytics-drop-overlay" aria-hidden="true"><FolderOpen size={28}/>{view==='datasets'?<><strong>Drop to add live data</strong><span>CSV, TSV, JSON or Excel (.xlsx)</span></>:<><strong>Drop to add the file</strong><span>PDF, images, Office files, tables, text or an archive</span></>}</div>}
    {linkOpen&&<Suspense><SourceLinkDialog busy={Boolean(busy)} close={()=>setLinkOpen(false)} submit={importLink}/></Suspense>}
    {pasteOpen&&<div className="analytics-dialog-backdrop"><section role="dialog" aria-modal="true" aria-label="Add text source" className="analytics-paste-dialog" onKeyDown={event=>{if(event.key!=='Tab')return;const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input, textarea, select'));const first=controls[0],last=controls.at(-1);const active=event.currentTarget.ownerDocument.activeElement;if(event.shiftKey&&active===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&active===last){event.preventDefault();first?.focus();}}}><header><h2>Add a text source</h2><button className="analytics-icon-button" aria-label="Close text source" disabled={Boolean(busy)} onClick={()=>setPasteOpen(false)}><X size={18}/></button></header><label>Source name<input autoFocus value={pasteTitle} maxLength={160} placeholder="Research notes" onChange={event=>setPasteTitle(event.target.value)}/></label><label>Text<textarea aria-label="Original text" value={pasteText} placeholder="Paste notes, a transcript or spreadsheet cells…" onChange={event=>setPasteText(event.target.value)}/></label><label>Keep as<select aria-label="Keep as" value={pasteFormat} onChange={event=>setPasteAs(event.target.value as PastedTableFormat|'text')}><option value="text">Text</option><option value="csv">Table, comma-separated</option><option value="tsv">Table, tab-separated</option></select></label>{pasteFormat!=='text'&&<p className="analytics-paste-table-note">The first line names the columns. Each later line becomes a row you can profile, total and compare.</p>}<footer><small>Up to 6 MB</small><button className="analytics-primary" disabled={!pasteText.trim()||Boolean(busy)} onClick={()=>void retainText()}><Check size={15}/>{pasteFormat==='text'?'Save text':'Save table'}</button></footer></section></div>}
  </section>;
}
