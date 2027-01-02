import ReadProblem from '../../../shared/ui/ReadProblem';
import {notify} from '../../../platform/notifications/notify';
import React,{Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import ActionStateIcon from '../../../shared/ui/ActionStateIcon';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {isHTMLElement,isNode} from '../../../platform/dom/realmSafe';
import { lazy } from '../../../platform/lazyView';
import {Globe2,ArrowUp,Paperclip,Square,X,Boxes,ChevronUp,ChevronDown,WandSparkles,Trash2,Save,Maximize2,Minimize2,ArrowLeft,Library,ChevronRight} from 'lucide-react';
import ReaderResearchControl from '../../article-reader/ui/ReaderResearchControl';
import type {ResearchSelection} from '../../ask-ai/runtime/researchSelection';
import {sceneCount,type NodeScene} from '../../../components/nodeEngine/nodeScene';
import {EXAMPLE_RNA,readRnaReferenceFile,readSequence,rnaScene} from '../../../components/nodeEngine/translators/rnaScene';
import {matchScene,passNetworkScene,tacticsScene} from '../../../components/nodeEngine/translators/soccerScene';
import {parseObj,parseStl} from '../../../components/nodeEngine/translators/objectScene';
import {mapRecordsScene,routeRequest,type MapNodeLike} from '../../../components/nodeEngine/translators/routeRequest';
import {f22Spec,rubberDuckSpec,softCanopyTreeSpec} from '../../../components/nodeEngine/translators/goldenObjects';
import {suspensionBridgeSpec,turbofanSpec} from '../../../components/nodeEngine/translators/turbofanSpec';
import {MAX_SPEC_NODES,DEFAULT_BUILD_NODES,nodeSceneSpecSchema,type NodeSceneSpec,type NodeMemoryScope} from '../../../shared/nodeSceneSpec';
import {modelSceneSubset,nodeBuildSourceBlockSchema,type NodeBuildSourceBlock} from '../../../shared/nodeBuildSourceAccess';
import {useAppStore} from '../../../store/useAppStore';
import {tableScene} from './nodeTableScene';
import {readNodeConstruct as keptSpecFromRecord,type BuildInputOriginal} from '../../../shared/nodeConstruct';
import type {NodeConstructLaunch} from '../../../shared/nodeConstructLocator';
import {listRetainedAppRecords,receiveAppRecord} from '../../../platform/memory/adapter/appDataReceiver';
import {writeAppMemoryItem} from '../../../platform/memory/adapter/appDataAdapter';
import './nodeStudio.css';
import type {NeuralGraphEngineHandle} from './neuralGraphEngine';
import NeuralBuildPresentation from './NeuralBuildPresentation';
import type {BuildFrameStage} from './buildFrameStage';
import type {TimelapseOptions,TimelapseSubject} from './buildTimelapse';
import type {TimelapseStatus} from './TimelapsePanel';
import type {BuildArrival} from '../../../components/nodeEngine/timelapse/schedule';
import {LiveNodeBuild} from './liveNodeBuild';
import {contactCheckForModel,contactDetail,contactNote,type PartContactReport} from '../../../components/nodeEngine/partContact';
import {mapRecordConstruct, MAX_RECORD_LAYOUT} from './mapRecordConstruct';
import {useSavedConstructAccess} from './useSavedConstructAccess';
import {verifyCaptureReadAccess} from './captureReadAccess';
import {verifyConstructReadAccess,sceneReadIds} from './constructReadAccess';
import {watchConstructSave} from './watchConstructSave';
import {NodeBuildDrafts,type NodeBuildWorkspaceHandle,type NodeBuildWorkspaceDraft} from './nodeBuildDrafts';
import {BuiltConstructScenes} from './builtConstructScenes';
import {readBuildResponse,type BuildProgress} from './readBuildResponse';
import {buildEndedOnScreen,buildHidden,buildInput,buildOfMap,buildShown,continueBuild,isBuildTaken,openBuildStream,removeBuild,stopBuild,takeBuild,type BuildInputView} from '../runtime/buildJobs';
import {advanceStage,fitNote,fitReportForModel,fitStageDetail,initialStages,sdfWork,type BuildStage} from './buildStages';
import type {FitReport} from '../../../components/nodeEngine/fit/fitToReference';
import {FIT_PART_PREFIX} from '../../../shared/referencePaint';
import {captureSceneRender,captureSceneViews,captureCompletedScene,referenceImage} from './captureSceneRender';
import type {BuildMeasurement} from '../../../shared/measuredSurface';
import {BUILD_EXPORTS,exportBuild,type BuildExportKind,type ExportConstruct} from './exportBuild';
import {listenForMemoryChanges,isSeenMedia} from '../../unified-memory/runtime/worldMemoryInvalidation';
import {verifyCsvExportAccess} from './csvExportAccess';
import {hasDataNodes} from '../../../components/nodeEngine/exportNodesCsv';
import {isMapRecordScene,MAP_RECORDS_SOURCE,placeRecordsOnShape,scaleSpecToCount,shapeCapacity,SHAPED_RECORDS_SOURCE,viewShapeFrame} from '../../../components/nodeEngine/translators/recordShape';
import {readConstructBand} from './neuralPresentationFrame';
import {splatFormatOf} from '../../../components/nodeEngine/splat/splatFormats';
import {readCaptureFile} from '../../../components/nodeEngine/splat/readCaptureFile';
import {defaultCaptureOrient,splatCaptureSchema} from '../../../components/nodeEngine/splat/splatCapture';
import {captureNodeScene,type SampledSplats} from '../../../components/nodeEngine/splat/sampleCapture';
import {describePartChanges,partChanges} from '../../../shared/nodeSceneDiff';
import {sampleCaptureInBackground} from '../../../components/nodeEngine/splat/sampleCaptureClient';
import {retainOriginal} from '../../../platform/workspace/client/originalClient';
import {ORIGINAL_MAX_BYTES} from '../../../platform/workspace/shared/originals';

import {buildInBackground,packSceneInBackground} from '../../../components/nodeEngine/buildInBackground';
import type {LocalSceneRecipe,NodeSceneSnapshot} from '../../../shared/nodeSceneSnapshot';
import {startVisibilityOwnedInterval} from '../../../utils/visibilityScheduler';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import SceneComposerOutliner,{type SelectedMapNodeEditTarget} from './SceneComposerOutliner';
import {
 addConstructToScene,
 canRedoScene,
 canUndoScene,
 orientCaptureInScene,
 composeBuiltConstructScenes,
 composedSceneParentRecordIds,
 computeEffectiveCanonicalPositions,
 createEmptySceneHistory,
 createSceneHistoryFromConstruct,
 groupCanonicalRecordsIntoConstruct,
 leaveConstructScene,
 MAX_COMPOSED_CONSTRUCTS,
 moveCanonicalNodePresentation,
 redoSceneEdit,
 refineConstructInScene,
 removeConstructFromScene,
 resetCanonicalNodePresentation,
 selectActiveConstruct,
 summarizeSceneForAnalysis,
 transformConstructInScene,
 undoSceneEdit,
 ungroupConstructInScene,
 type ComposedConstruct,
 type SceneEditorHistory,
} from '../../../shared/neuralSceneComposition';
import {mapRecordObjectId} from '../../../components/nodeEngine/translators/routeRequest';
import {sourceMetadataAnchor} from '../../../shared/worldMetadataAnchor';
import { useRunningWork } from '../../../platform/sessions/runningWork';
const ConstructPlacementPanel=lazy(()=>import('./ConstructPlacementPanel'));
const TimelapsePanel=lazy(()=>import('./TimelapsePanel'));
const MAX_FILE_BYTES=60_000_000,MAX_EVIDENCE_TEXT=6000,MAX_MAP_EVIDENCE=20;
/** How many saved constructs the Build library lists, newest first. */
const KEPT_SHOWN=100;
/** The part of a file the model reads, ending at a whole line (or word), never inside a row. */
function wholeLineExcerpt(text:string,max:number){
 if(text.length<=max)return text;
 const cut=text.lastIndexOf('\n',max);if(cut>max/2)return text.slice(0,cut);
 const space=text.lastIndexOf(' ',max);return text.slice(0,space>max/2?space:max);
}
const USABLE_FILES='It reads pictures, scenes (.json), 3D models (.obj, .stl), captures (.ply, .splat, .spz), RNA structures (.dbn), tables (.csv, .tsv) and text files.';
/** A file's text, or null when the file is not text (a PDF, an archive, a document container). Only its first bytes are
 * read to decide, so a large file of another kind is refused at once. Spreadsheet programs write UTF-16 tables. */
async function readableText(file:File):Promise<string|null>{
 const head=new Uint8Array(await file.slice(0,4096).arrayBuffer());
 const wide=head[0]===0xff&&head[1]===0xfe?'utf-16le':head[0]===0xfe&&head[1]===0xff?'utf-16be':'';
 if(wide)return new TextDecoder(wide).decode(await file.arrayBuffer());
 if(head.includes(0)||new TextDecoder('latin1').decode(head.subarray(0,5))==='%PDF-')return null;
 return file.text();
}
/** The request box's smallest height: about five lines. */
const COMPOSER_MIN=120,COMPOSER_FLOOR=44;
// Build's settings chips (owner, 5 Dec 2026: "refine and align/better size" the Build controls). A chip opens its menu
// from anywhere on it, not only from the value; the node limit reads with digit groups.
const openFieldMenu=(event:React.MouseEvent<HTMLLabelElement>)=>{
 const select=event.currentTarget.querySelector('select');
 if(!select||select.disabled||event.target===select)return;
 event.preventDefault();select.focus();
 try{select.showPicker();}catch{/* focus alone still lets the keyboard choose */}
};
const groupedDigits=(value:string)=>/^\d+$/.test(value)?Number(value).toLocaleString():value;
// The node limit always shows digit groups, also while it is edited: swapping the text on focus lost a select-all,
// so typing added to the old number (browser test, 5 Dec 2026). The caret is put back after the same digit as soon
// as the new text is drawn, before the next key can arrive.
function GroupedDigitsInput({value,onDigits,...rest}:{value:string;onDigits:(digits:string)=>void}&Omit<React.InputHTMLAttributes<HTMLInputElement>,'value'|'onChange'|'type'|'inputMode'>){
 const field=useRef<HTMLInputElement>(null),caret=useRef<number|null>(null);
 useLayoutEffect(()=>{
  const input=field.current,before=caret.current;caret.current=null;
  if(!input||before===null||input.ownerDocument.activeElement!==input)return;
  let position=0,seen=0;
  while(position<input.value.length&&seen<before){if(/\d/.test(input.value[position]))seen++;position++;}
  input.setSelectionRange(position,position);
 });
 return <input {...rest} ref={field} type="text" inputMode="numeric" value={groupedDigits(value)} onChange={event=>{
  const input=event.target,digits=input.value.replace(/\D/g,'');
  if(digits!==value)caret.current=input.value.slice(0,input.selectionStart??input.value.length).replace(/\D/g,'').length;
  onDigits(digits);
 }}/>;
}
const sceneEdges=(scene:NodeScene)=>Math.floor((scene.formations[0]?.links?.length??scene.links?.length??0)/2);
const OPEN_MATCH={name:'2018 World Cup final, France v Croatia',path:'/api/node-engine/open-match/8658'};
type Attached={id:string;title:string;text:string;original?:BuildInputOriginal};
/** The reference picture a completed build used: the composer's picture until Save keeps its original (F-165). */
type UsedReference={title:string;image?:object;original?:BuildInputOriginal};
// The file behind each attachment or reference picture of this page session, until Save keeps it whole in the
// originals store. Weak, so a removed attachment releases its file; module-level, so a tab switch keeps it.
const buildInputFiles=new WeakMap<object,File>();

/** One box for anything. What the app can build exactly, it builds for free. Everything else goes to the
 * model, only when asked, and comes back as a scene description the app checks and builds itself. */
/** What the drawn captures show: full Gaussians with or without view-dependent colour (the capture decides). */
const captureDetail=(scenes:NodeScene[])=>{const full=scenes.filter(item=>item.cloud?.splat?.gaussians);if(!full.length)return ', base colour only';
 const degree=Math.max(...full.map(item=>item.cloud!.splat!.gaussians!.shDegree));return degree?` as full Gaussians, view-dependent colour (degree ${degree})`:' as full Gaussians, base colour (no view-dependent colour stored)';};
/** What a Build run was asked to do, kept with its job so that a later screen finishes it in the same way. */
type BuildRunSettings={pass:number;reviews:number;shaping:boolean;refining:boolean;target:string|null;adding:boolean;exclusions:string[];maxNodes:number;coordinates:'map'|'source';request:string;model:string;effort:string;useMemory:boolean;picture:boolean};
type BuildRunInput={job:{id:string;startedAt:number};run:BuildRunSettings;body:Record<string,any>};
/** A Build that this map tab has on the server, found when the tab opens. */
export type FoundBuild={view:BuildInputView}|{id:string;withdrawn:string};
const runOf=(view:BuildInputView):BuildRunSettings=>{
 const {body}=view,kept=(view.screen as {run?:BuildRunSettings}|undefined)?.run;if(kept)return kept;
 // A tab too large to keep with its Build: what the request itself says.
 const pass=Number(body.qualityReview)||0;
 return {pass,reviews:pass,shaping:Boolean(body.recordShape),refining:Boolean(body.previousScene),target:null,adding:false,exclusions:[],maxNodes:Number(body.maxNodes)||DEFAULT_BUILD_NODES,coordinates:'source',request:String(body.request||''),model:String(body.model||''),effort:String(body.effort||''),useMemory:body.useMemory===true,picture:false};
};
/** The unfinished or finished Build that this tab offers, with what each button does. */
type BuildOffer={kind:'interrupted'|'waiting'|'withdrawn';text:string;id:string;input?:BuildRunInput};
/** What a kept draft must read again before it may show. A draft without any of it has nothing to wait for. */
const draftReads=(draft:NodeBuildWorkspaceDraft|undefined)=>{const built=draft?.construct;return {
 records:built?[...(built.memoryRecordIds||[]),...(built.layoutRecordIds||[]),...(built.composedScene?composedSceneParentRecordIds(built.composedScene):[])]:sceneReadIds(draft?.freeScene).filter(id=>id!==draft?.attached?.id),
 captures:built?.composedScene?.constructs.flatMap(c=>c.capture?[c.capture]:[])||[]};};
/** The island as it was last drawn. While access is checked it keeps that place, so the map above does not move. */
let lastIsland={height:0,line:true};
function Studio({foundBuild,startWith,showNames=false,onNamedScene,onClearanceChange,engine,mapReady,cameraLocked,visible=true,onClose,onOpen,open,onSceneActive,onSceneSummaryChange,selectedEntity,mapNodes,mapLinks,memoryScope,nodeConstruct,initialRefinePrompt,launchPicture,workspaceId,drafts,workspaceHandle,onSaved}:{foundBuild?:FoundBuild|null;startWith?:NodeBuildWorkspaceDraft;onClearanceChange?:(height:number)=>void;engine:React.MutableRefObject<NeuralGraphEngineHandle|null>;mapReady:boolean;cameraLocked:boolean;visible?:boolean;memoryScope?:NodeMemoryScope;workspaceId:string;drafts:NodeBuildDrafts;workspaceHandle:React.MutableRefObject<NodeBuildWorkspaceHandle|null>;onSaved(value:NodeConstructLaunch|undefined):void;onSceneSummaryChange?(summary:string):void;selectedEntity?:{id:string;name:string;metadata?:Record<string,unknown>}|null;nodeConstruct?:NodeConstructLaunch;initialRefinePrompt?:string;launchPicture?:import('../../../shared/lensLaunch').BuildPicture;onClose():void;onOpen():void;open:boolean;onSceneActive(active:boolean,nodes?:number,links?:number):void;mapNodes:readonly MapNodeLike[];mapLinks:readonly {source?:unknown;target?:unknown}[];
 /** The map's Labels setting, and the request to turn it on for a construct read by its names (F-160). */
 showNames?:boolean;onNamedScene?():void}){
 const [initialDraft]=useState(()=>startWith||drafts.get(workspaceId));
 const [restoreAttempt,setRestoreAttempt]=useState(0);
 const [restoreGate,setRestoreGate]=useState(()=>{const reads=draftReads(initialDraft);return initialDraft?.construct?.saved||reads.records.length||reads.captures.length?'checking':'allowed';});
 // An unsaved draft of the very construct this tab would reopen wins over reopening its saved copy.
 const draftWins=Boolean(initialDraft?.construct?.unsavedChanges&&initialDraft.construct.saved&&nodeConstruct?.action==='open'&&nodeConstruct.sourceId===initialDraft.construct.saved.sourceId);
 const [sceneHistory,setSceneHistoryState]=useState<SceneEditorHistory>(()=>initialDraft?.sceneHistory||createEmptySceneHistory());
 const sceneHistoryRef=useRef(sceneHistory);
 const [refiningConstructId,setRefiningConstructId]=useState<string|null>(null);
 // A model build that is added beside the scene's constructs instead of replacing the scene.
 const [addingConstruct,setAddingConstruct]=useState(false);
 const confirmRef=useRef<HTMLDivElement>(null),focusAfterAccess=useRef(false);
 const builtScenesCache=useRef(new BuiltConstructScenes());
 const setSceneHistory=(update:SceneEditorHistory|((previous:SceneEditorHistory)=>SceneEditorHistory))=>{
  const previous=sceneHistoryRef.current;
  const next=typeof update==='function'?update(previous):update;
  if(next===previous)return next;
  builtScenesCache.current.updateHistory(previous,next);
  sceneHistoryRef.current=next;setSceneHistoryState(next);
  return next;
 };
 useEffect(()=>()=>builtScenesCache.current.clear(),[]);
 // Whether the live run builds a new construct (true) or revises the one on screen: a refine, an addition, a review pass.
 const liveIsNew=useRef(false);
 // The contact check of the last finished object scene, keyed by that scene's spec: a review or refinement of the same
 // scene sends its floating pieces to the model (partContact.ts).
 const lastContact=useRef<{key:string;report:PartContactReport}|null>(null);
 const baseMapPositions=useRef(new Map<string,[number,number,number]>());
 const appliedCanonicalBases=useRef(new Map<string,[number,number,number]>());
 useEffect(()=>{
  for(const node of mapNodes){
   const id=mapRecordObjectId(node);
   if(id&&!baseMapPositions.current.has(id)&&[node.x,node.y,node.z].every(Number.isFinite)){
    baseMapPositions.current.set(id,[Number(node.x),Number(node.y),Number(node.z)]);
   }
  }
 },[mapNodes]);
 const savedPointer=useRef<NodeConstructLaunch|undefined>(nodeConstruct||initialDraft?.construct?.saved);
 const [placementOpen,setPlacementOpen]=useState(false);
 const openWindow=useAppStore(state=>state.openWindow);
 const [request,setRequest]=useState(initialRefinePrompt||initialDraft?.draft||''),[scene,setScene]=useState<NodeScene|null>(null),[spec,setSpec]=useState<NodeSceneSpec|null>(null),[problem,setProblem]=useState(''),[note,setNote]=useState(''),[needsModel,setNeedsModel]=useState(false);
 const canAddConstruct=()=>{
  if(sceneHistoryRef.current.present.constructs.length<MAX_COMPOSED_CONSTRUCTS)return true;
  setProblem(`A scene can hold up to ${MAX_COMPOSED_CONSTRUCTS} constructs. Remove one before adding another.`);
  return false;
 };
 // The count the map drew for this scene (buried overlap is not drawn), so the panel and the toolbar give one number.
 const [drawnCount,setDrawnCount]=useState<{scene:NodeScene;count:number}|null>(null);
 // The spend confirmation can open above the fold of the scrolling island: bring it into view and
 // put focus on its action, so pressing Enter after a refine never looks like nothing happened.
 useEffect(()=>{if(!needsModel)return;const box=confirmRef.current;box?.scrollIntoView?.({block:'nearest'});box?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();},[needsModel]);
 const cancelMode=()=>{setRefining(false);setRefiningConstructId(null);setAddingConstruct(false);setNeedsModel(false);setNote('');};
 const [localRecipe,setLocalRecipe]=useState<LocalSceneRecipe|null>(null),[packedSnapshot,setPackedSnapshot]=useState<NodeSceneSnapshot|null>(null);
 const memoryScopeKey=JSON.stringify(memoryScope||{});
 const previousMemoryScope=useRef(memoryScopeKey);
 useEffect(()=>{if(previousMemoryScope.current!==memoryScopeKey){previousMemoryScope.current=memoryScopeKey;if(useMemory&&!attachedRun.current)stopRun();setNeedsModel(false);if(scene&&useMemory)setNote('Memory filters changed. The existing construct is preserved; the next build uses the new scope.');}},[memoryScopeKey]);
 const [engaged,setEngaged]=useState(false);
 const [expandedPrompt,setExpandedPrompt]=useState(false);
 const [saveState,setSaveState]=useState<'unsaved'|'saving'|'saved'|'error'>('unsaved');
 const libraryId=React.useId();
 const [libraryOpen,setLibraryOpen]=useState(false);
 const [libraryTab,setLibraryTab]=useState<'examples'|'saved'>('examples');
 const [liveBuild,setLiveBuild]=useState<LiveNodeBuild|null>(null);
 const liveOwner=useRef<LiveNodeBuild|null>(null);
 useEffect(()=>()=>liveOwner.current?.dispose(),[]);
 const [coordinateSpace,setCoordinateSpace]=useState<'map'|'source'|undefined>();
 const [layoutRecordIds,setLayoutRecordIds]=useState<string[]|undefined>();
 const [usedMemoryIds,setUsedMemoryIds]=useState<string[]>([]);
 const [usedRequest,setUsedRequest]=useState(''),[usedAttachment,setUsedAttachment]=useState<Attached|null>(null),[usedReference,setUsedReference]=useState<UsedReference|null>(null);
 const [usedEvidence,setUsedEvidence]=useState<string[]>([]),[usedModel,setUsedModel]=useState(''),[usedEffort,setUsedEffort]=useState('');
 const [selection,setSelection]=useState<ResearchSelection|null>(initialDraft?.selection||null),[running,setRunning]=useState(false),[attached,setAttached]=useState<Attached|null>(null),[useMemory,setUseMemory]=useState(Boolean(initialRefinePrompt)),[kept,setKept]=useState('');
 useEffect(()=>{if(initialRefinePrompt){setRequest(initialRefinePrompt);setUseMemory(true);onOpen();}},[initialRefinePrompt]);
 // An attached file is cited by its own evidence id (for example 'firms.csv'). It is local session content, not a
 // Memory record, so it has no grant to recheck; asking Memory for it hid every Build that combined an attachment with
 // Unified Memory ('Saved source access could not be verified'). Every Memory record is still rechecked.
 const sourceIds=useMemo(()=>{const local=new Set([usedAttachment?.id,attached?.id].filter(Boolean));
  return [...new Set([...sceneReadIds(scene).filter(id=>!local.has(id)),...usedMemoryIds,...(layoutRecordIds||[]),
  ...sceneHistory.present.constructs.flatMap(c=>[...(c.memberRecordIds||[]),...(c.sharedAssetRef?[c.sharedAssetRef.recordId]:[])])])];},
  [scene,usedMemoryIds,layoutRecordIds,sceneHistory.present.constructs,usedAttachment,attached]);
 const captureDependencies=sceneHistory.present.constructs.flatMap(c=>c.capture?[c.capture]:[]);
 // Records read live in this session: the map's own records (the map just read them under the current read policy)
 // and the Memory records the last live build read. Their first check runs silently; reopened or restored work waits.
 const liveBuildReads=useRef<string[]|null>(null);
 const mapRecordIds=useMemo(()=>{
  const ids=new Set<string>();
  for(const node of mapNodes){const id=mapRecordObjectId(node);if(id)ids.add(id);}
  return ids;
 },[mapNodes]);
 const liveReadIds=useMemo(()=>liveBuildReads.current===usedMemoryIds&&usedMemoryIds.length?new Set([...mapRecordIds,...usedMemoryIds]):mapRecordIds,[mapRecordIds,usedMemoryIds]);
 const {blocked:sourceAccessBlocked,pending:sourceAccessPending,recheck:recheckSavedAccess,remember:rememberReadAccess}=useSavedConstructAccess(savedPointer.current,Boolean(scene||captureDependencies.length),sourceIds,captureDependencies,liveReadIds);
 const accessPending=!sourceAccessBlocked&&(sourceAccessPending||restoreGate==='checking');
 const accessBlocked=sourceAccessBlocked||(accessPending?'Checking source access…':restoreGate==='blocked'?'This session draft is hidden until its sources are available.':'');
 // Retained captures drawn beside the constructs (node roadmap §4). Each original streams once, in a worker, into an
 // even sample kept for this session (at most three); moving or scaling a capture only re-places that sample. Nothing
 // is read while source access is unchecked or blocked, and a capture is never model input.
 const captureSamples=useRef(new Map<string,SampledSplats>()),sceneRef=useRef<NodeScene|null>(null);sceneRef.current=scene;
 const [liveContext,setLiveContext]=useState<NodeScene|null>(null);
 useEffect(()=>{if(!liveBuild)setLiveContext(null);},[liveBuild]);
 const [captureScenes,setCaptureScenes]=useState<NodeScene[]>([]),[captureNote,setCaptureNote]=useState('');
 const placedCaptures=sceneHistory.present.constructs.filter(c=>c.capture&&c.visible);
 const captureKey=JSON.stringify(placedCaptures.map(c=>[c.constructId,c.capture!.originalId,c.capture!.sha256,c.capture!.orient,c.offset,c.scale,c.label]));
 useEffect(()=>{
  if(!placedCaptures.length){if(captureScenes.length&&!sceneRef.current)onSceneActive(false);setCaptureScenes([]);setCaptureNote('');return;}
  if(accessBlocked)return;
  const owner=new AbortController();
  void (async()=>{
   const scenes:NodeScene[]=[],failed:string[]=[];
   for(const c of placedCaptures){
    const capture=c.capture!,key=`${capture.originalId}:${capture.sha256}:${capture.orient}`;
    let sample=captureSamples.current.get(key);
    if(!sample){
     setCaptureNote(`Reading ${capture.name}…`);
     try{sample=await sampleCaptureInBackground(capture,owner.signal,share=>setCaptureNote(`Reading ${capture.name} · ${Math.round(share*100)}%`));}
     catch(reason){if(owner.signal.aborted)return;failed.push(`${capture.name}: ${reason instanceof Error?reason.message:'it could not be read'}`);continue;}
     captureSamples.current.set(key,sample);
     if(!sample.drawn){failed.push(`${capture.name}: no visible splats`);continue;}
     while(captureSamples.current.size>3)captureSamples.current.delete(captureSamples.current.keys().next().value!);
    }
    scenes.push(captureNodeScene(capture,sample,{offset:c.offset as [number,number,number],scale:c.scale,label:c.label}));
   }
   if(owner.signal.aborted)return;
   setCaptureScenes(scenes);setCaptureNote(failed.length?`Not drawn · ${failed.join(' · ')}`:'');
   // A scene of captures alone is still an active Build view: the map hands its renderer over to it.
   if(scenes.length&&!sceneRef.current)onSceneActive(true,!mapNodes.length?scenes.reduce((sum,item)=>sum+sceneCount(item),0):0,0);
  })();
  return()=>owner.abort();
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[captureKey,accessBlocked]);
 useEffect(()=>{
  if(accessBlocked)return;onSceneSummaryChange?.(summarizeSceneForAnalysis(sceneHistory.present));
 },[sceneHistory.present,onSceneSummaryChange,accessBlocked]);
 useEffect(()=>{
  if(accessBlocked)return;const handle=engine.current;if(!handle?.applyPositions)return;
  const presentation=sceneHistory.present;
  const effective=computeEffectiveCanonicalPositions(presentation,baseMapPositions.current);
  const nextBases=new Map<string,[number,number,number]>();
  for(const id of effective.keys()){
   const base=appliedCanonicalBases.current.get(id)||presentation.nodeOverrides[id]?.originalPosition||baseMapPositions.current.get(id);
   if(base)nextBases.set(id,base);
  }
  // Undo, deletion and hiding all remove placements from the same scene
  // state. Restore the underlying records when their last edit disappears.
  for(const [id,base] of appliedCanonicalBases.current){
   if(!effective.has(id))effective.set(id,base);
  }
  appliedCanonicalBases.current=nextBases;
  if(effective.size)handle.applyPositions(effective);
 },[sceneHistory.present.nodeOverrides,sceneHistory.present.constructs,engine,accessBlocked]);

 const [cycleLabel,setCycleLabel]=useState('');
 const owner=useRef<AbortController|null>(null),composer=useRef<HTMLTextAreaElement>(null),sceneIdentity=useRef<string>(crypto.randomUUID());
 // A model Build belongs to the server (../runtime/buildJobs.ts): it goes on when this tab, this feature or this window
 // goes, and the sidebar names it there. Everything else here (an export, a fit, the reviews that need this screen) stops
 // with the screen, so the app asks first.
 const runJob=useRef<{id:string;owned:boolean;received:boolean}|null>(null),heldJob=useRef<string|null>(null),attachedRun=useRef(false),runStarted=useRef<number|null>(null);
 const [onServer,setOnServer]=useState(false),[offer,setOffer]=useState<BuildOffer|null>(null);
 const stopRun=(why='Stopped')=>{const job=runJob.current;if(job&&!job.received){runJob.current=null;void stopBuild(job.id);}owner.current?.abort(new DOMException(why,'AbortError'));};
 /** The result left this map (saved, cleared or replaced): the server need not keep it. */
 const dropHeldBuild=()=>{const id=heldJob.current;heldJob.current=null;if(id)void removeBuild(id);};
 /** Geometry of an interrupted Build stays on the map until something else is shown. */
 const dropPartial=()=>{if(running||!liveOwner.current)return;liveOwner.current.dispose();liveOwner.current=null;setLiveBuild(null);};
 useRunningWork(running&&(!onServer||Boolean(cycleLabel)),{label:onServer?'Visual reviews of a Neural Map Build':'Neural Map Build',feature:'neural-map',stop:()=>stopRun('Stopped before leaving')});
 useEffect(()=>{if(!focusAfterAccess.current||running||accessBlocked||!open)return;const frame=requestAnimationFrame(()=>{if(composer.current&&!composer.current.disabled){composer.current.focus();focusAfterAccess.current=false;}});return()=>cancelAnimationFrame(frame);},[running,accessBlocked,open]);
 const saveWatcher=useRef<AbortController|null>(null);
 useEffect(()=>()=>saveWatcher.current?.abort(),[]);
 const [diagnostic,setDiagnostic]=useState(''),[refining,setRefining]=useState(false),[nodeBudget,setNodeBudget]=useState(initialDraft?.budget||String(DEFAULT_BUILD_NODES));
 // Parallel builders for a new construct. Refinements and evidence-backed builds stay one run.
 const [agents,setAgents]=useState(1);
 const [visualReviews,setVisualReviews]=useState(0);
 // The Build's real stages (buildStages.ts): block-in, shape, fit passes, detail reviews, paint, final.
 const [stages,setStages]=useState<BuildStage[]>([]);
 const presentedScene=useRef<NodeScene|null>(null);
 // Timelapse export (backlog Part L): the presentation lends its renderer through stageRef; a fresh build's part
 // arrival times are kept for the scene object they built.
 const stageRef=useRef<BuildFrameStage|null>(null),arrivalLog=useRef<{scene:NodeScene;parts:readonly BuildArrival[];startedAt:number;finishedAtMs:number}|null>(null),exportingTimelapse=useRef(false);
 const [timelapseOpen,setTimelapseOpen]=useState(false),[timelapse,setTimelapse]=useState<TimelapseStatus|null>(null);
 useEffect(()=>{setTimelapse(null);if(!scene)setTimelapseOpen(false);},[scene]);
 const [sourceBlock,setSourceBlock]=useState<NodeBuildSourceBlock|null>(null),[approvedExclusions,setApprovedExclusions]=useState<string[]>([]);
 useEffect(()=>{setSourceBlock(null);setApprovedExclusions([]);},[request,memoryScopeKey,useMemory,layoutRecordIds?.join('\u001f')]);
 const maxNodes=Number(nodeBudget),validBudget=Number.isInteger(maxNodes)&&maxNodes>=100&&maxNodes<=MAX_SPEC_NODES;
 useEffect(()=>()=>{owner.current?.abort(new DOMException('Detached','AbortError'));if(runJob.current)buildHidden(runJob.current.id);},[]);
 const ownerWindow=useOwnerWindow(),island=useRef<HTMLButtonElement>(null),wasOpen=useRef(open);
 useEffect(()=>{if(wasOpen.current&&!open&&!ownerWindow.document.querySelector('[role=dialog][aria-modal=true]'))island.current?.focus();wasOpen.current=open;},[open]);
 const [progress,setProgress]=useState<BuildProgress>({stage:'ready',message:'Ready'}),[elapsed,setElapsed]=useState(0);
 const [updates,setUpdates]=useState<string[]>([]);
 const progressUpdate=(next:BuildProgress)=>{setProgress(previous=>next.stage==='preparing'?next:{...previous,...next,sourceCount:next.sourceCount??previous.sourceCount,characters:next.characters??previous.characters});// A line already listed is not repeated, so alternating status lines never push out what was searched.
 setUpdates(previous=>previous.includes(next.message)?previous:[...previous.slice(-5),next.message]);};
 const shown=useScreenShown();
 useEffect(()=>{if(!running||!shown)return;const started=runStarted.current??Date.now();setElapsed(Math.max(0,Math.floor((Date.now()-started)/1000)));const timer=startVisibilityOwnedInterval(()=>setElapsed(Math.floor((Date.now()-started)/1000)),1000,{ownerWindow});return()=>timer.stop();},[running,shown]);
 // Opening Build puts the caret in it. A map that opens with Build already there leaves the focus where the reader has it.
 const openedHere=useRef(open);
 useEffect(()=>{if(open&&!openedHere.current&&!ownerWindow.document.querySelector('[role=dialog][aria-modal=true]'))composer.current?.focus();openedHere.current=open;},[open,ownerWindow]);
 // A very short stage can still leave the island's last row under its edge: a soft fade says there is more (F-320).
 const markMoreBelow=(panel:HTMLElement)=>panel.toggleAttribute('data-more-below',panel.scrollHeight-panel.clientHeight-panel.scrollTop>2);
 const fitComposer=()=>{
  const area=composer.current,panel=area?.closest<HTMLElement>('.node-studio'),stage=panel?.closest('[data-neural-workspace], [data-neural-stage]');
  if(!area||!panel||!stage||!visible)return;
  const bounds=stage.getBoundingClientRect(),viewport=ownerWindow.visualViewport;
  const visibleTop=viewport?.offsetTop??0,visibleBottom=visibleTop+(viewport?.height??ownerWindow.innerHeight);
  const height=Math.max(0,Math.min(bounds.bottom,visibleBottom)-Math.max(bounds.top,visibleTop));
  if(!height)return;
  if(panel.hasAttribute('data-line')){area.style.height='';return;}
  panel.style.setProperty('--build-stage-height',height+'px');
  panel.style.setProperty('--build-dock-offset',Math.max(0,bounds.bottom-visibleBottom)+'px');
  // Owner, 25 Nov 2026: the request box was too short. It starts at five lines; beside the options column (the wide
  // layout) it fills that column's height, so the box never leaves an empty band under it.
  area.style.height=COMPOSER_MIN+'px';
  // F-320: on a short stage (a small window or a docked panel) the box gives up lines, down to two, before the
  // model and node-limit options go under a scroll.
  const overflow=expandedPrompt?0:Math.max(0,panel.scrollHeight-panel.clientHeight);
  const minimum=Math.max(COMPOSER_FLOOR,COMPOSER_MIN-overflow);
  const controls=panel.scrollHeight-area.offsetHeight;
  const side=panel.querySelector<HTMLElement>('.node-build-side'),footer=area.closest('footer');
  // Read with the box at its smallest: the row stretches the column to the box, so a tall box measured itself and never
  // gave up its lines.
  area.style.height=COMPOSER_FLOOR+'px';
  const beside=side&&footer&&getComputedStyle(side).display!=='contents'?side.offsetHeight-(footer.offsetHeight-area.offsetHeight):0;
  const floor=Math.max(minimum,beside);
  const limit=Math.max(floor,Math.min(expandedPrompt?560:320,height-controls-34));
  area.style.height='0px';
  const wanted=Math.max(floor,area.scrollHeight);
  area.style.height=Math.min(wanted,limit)+'px';
  area.style.overflowY=wanted>limit?'auto':'hidden';
  markMoreBelow(panel);
 };
 const fitComposerRef=useRef(fitComposer);fitComposerRef.current=fitComposer;
 // The island floats over the bottom of the map. Tell the stage how much of its height the island
 // covers, so stage content such as the empty map's Load action stays above it (F-200).
 const islandRef=useRef<HTMLElement>(null);
 useLayoutEffect(()=>{
  const panel=islandRef.current,stage=panel?.closest<HTMLElement>('[data-neural-workspace], [data-neural-stage]');
  if(!panel||!stage)return;
  if(!visible){stage.style.removeProperty('--build-island-clearance');onClearanceChange?.(0);return;}
  const measure=()=>{const covered=stage.getBoundingClientRect().bottom-panel.getBoundingClientRect().top;const clearance=Math.max(0,Math.round(covered)+12);stage.style.setProperty('--build-island-clearance',clearance+'px');onClearanceChange?.(clearance);if(!accessBlocked)lastIsland={height:panel.offsetHeight,line:panel.hasAttribute('data-line')};};
  measure();const observer=new ResizeObserver(measure);observer.observe(panel);observer.observe(stage);
  return()=>{observer.disconnect();stage.style.removeProperty('--build-island-clearance');onClearanceChange?.(0);};
 },[visible,open,onClearanceChange,accessBlocked]);
 // Also when a part of the island comes or goes: at its largest height the island itself does not change size, and the
 // request box stood over the Stop button's place (21 Dec 2026).
 useLayoutEffect(()=>{if(open&&visible)fitComposer();},[request,open,visible,expandedPrompt,libraryOpen,running,stages.length,Boolean(progress.characters),offer,needsModel,problem,note]);
 useEffect(()=>{
  if(!open||!visible||libraryOpen)return;
  const panel=composer.current?.closest('.node-studio'),stage=panel?.closest('[data-neural-workspace], [data-neural-stage]');
  if(!panel||!stage)return;
  const resize=()=>fitComposerRef.current(),observer=new ResizeObserver(resize);
  observer.observe(stage);observer.observe(panel);
  ownerWindow.addEventListener('resize',resize);ownerWindow.visualViewport?.addEventListener('resize',resize);
  return()=>{observer.disconnect();ownerWindow.removeEventListener('resize',resize);ownerWindow.visualViewport?.removeEventListener('resize',resize);};
 },[open,visible,libraryOpen,ownerWindow]);
 const [keptScenes,setKeptScenes]=useState<{id:string;title:string;sourceId:string;namespace:string}[]>([]);
 const [keptMore,setKeptMore]=useState(false),[keptRead,setKeptRead]=useState<'reading'|'done'|'failed'>('reading'),[keptTry,setKeptTry]=useState(0);
 useEffect(()=>{
  const reader=new AbortController();setKeptRead('reading');
  // The newest KEPT_SHOWN, and whether there are more (18 Dec 2026: the newest 20 only, counted as "20 saved" however
  // many were kept). Every saved construct is in Unified Files.
  void listRetainedAppRecords('node-scenes',{limit:KEPT_SHOWN+1,signal:reader.signal}).then(refs=>{
   if(reader.signal.aborted)return;
   setKeptScenes(refs.slice(0,KEPT_SHOWN).map(ref=>({id:ref.recordId,title:ref.title,sourceId:ref.sourceId,namespace:ref.namespace})));setKeptMore(refs.length>KEPT_SHOWN);setKeptRead('done');
  }).catch(()=>{if(!reader.signal.aborted)setKeptRead('failed');});
  return()=>reader.abort();
 },[kept,keptTry]);
 const rebuildComposedHistory=async(nextHistory:SceneEditorHistory,external?:AbortSignal,previous?:SceneEditorHistory)=>{
  const work=builtScenesCache.current.begin(external);
  const {signal}=work;
  try{
   signal.throwIfAborted();
   const procedural=nextHistory.present.constructs.filter(c=>c.spec&&c.visible);
   if(!procedural.length){
    if(nextHistory.present.constructs.some(c=>c.spec||c.capture)||previous?.present.constructs.some(c=>c.spec||c.capture)){
     setScene(null);setSpec(null);setLocalRecipe(null);setPackedSnapshot(null);
     onSceneActive(false);
    }
    return;
   }
   const entries:Array<{construct:ComposedConstruct;scene:NodeScene}>=[];
   for(const c of procedural){
    const spec=c.spec!,specKey=JSON.stringify(spec),cached=builtScenesCache.current.get(c.constructId);
    const built=cached?.specKey===specKey?cached.scene:await builtScenesCache.current.getOrBuild(c.constructId,specKey,signal,owner=>buildInBackground({kind:'spec',spec},owner));
    entries.push({construct:c,scene:built});
   }
   signal.throwIfAborted();
   const composed=composeBuiltConstructScenes(entries,nextHistory.present.title);
   if(composed){
    setScene(composed);
    setSpec(procedural.length===1&&nextHistory.present.constructs.length===1&&Object.keys(nextHistory.present.nodeOverrides).length===0?procedural[0].spec!:null);
    setLocalRecipe(null);
    setPackedSnapshot(null);
    setSaveState('unsaved');
    onSceneActive(true,!mapNodes.length?sceneCount(composed):0,0);
    return composed;
   }
  }finally{work.finish();}
 };
 const applySceneEdit=(updater:(prev:SceneEditorHistory)=>SceneEditorHistory)=>{
  const previous=sceneHistoryRef.current,next=setSceneHistory(updater);
  if(next===previous)return;
  setSaveState('unsaved');
  void rebuildComposedHistory(next,undefined,previous).catch(reason=>{
   if(!(reason instanceof DOMException&&reason.name==='AbortError'))setProblem(reason instanceof Error?reason.message:'The scene edit could not be drawn.');
  });
 };
 // An explicit open frames the construct once, even over the entity graph (NeuralBuildPresentation frameOnOpen).
 const [openFrame,setOpenFrame]=useState(''),openCount=useRef(0);
 const frameOpened=()=>setOpenFrame(sceneIdentity.current+':'+(++openCount.current));
 const openKept=async(item:{id:string;sourceId:string;namespace:string},refine=false)=>{
  if(running)return;const controller=new AbortController();owner.current=controller;setLibraryOpen(false);setRunning(true);progressUpdate({stage:'sources',message:'Opening saved construct'});setProblem('');
  try{
   await verifyConstructReadAccess([item.id],AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
   const received=await receiveAppRecord({recordId:item.id,sourceId:item.sourceId,namespace:item.namespace,title:''},keptSpecFromRecord,controller.signal);
   if(received.status!=='received')throw Error(received.status==='unsupported'?'This record has no usable scene.':received.message);
   const read=received.value;
   const sourcePrefix='wm_app_data_node-scenes_node-scene:';
   if(!item.sourceId.startsWith(sourcePrefix)||!item.sourceId.slice(sourcePrefix.length))throw Error('The retained scene has no supported source identity.');
   if(read.composedScene){
    const restoredHistory:SceneEditorHistory={past:[],present:read.composedScene,future:[]};
    setSceneHistory(restoredHistory);
    await rebuildComposedHistory(restoredHistory,controller.signal);
    savedPointer.current={recordId:item.id,sourceId:item.sourceId,namespace:item.namespace,action:'open'};
    sceneIdentity.current=item.sourceId.slice(sourcePrefix.length);
    setUsedEvidence(read.evidenceIds);setUsedMemoryIds(read.memoryRecordIds);setLayoutRecordIds(read.layoutRecordIds);setCoordinateSpace(read.coordinateSpace);setUsedModel(read.model||'');setUsedEffort(read.effort||'');
    if(read.model)setSelection({version:1,engine:'codex',model:read.model,effort:read.effort||''});
    setUseMemory(Boolean(read.memoryRecordIds.length||read.layoutRecordIds?.length));
    setUsedRequest(read.request);setUsedAttachment(read.attachmentExcerpt||null);setUsedReference(read.referencePicture?{title:read.referencePicture.title,original:{originalId:read.referencePicture.originalId,sha256:read.referencePicture.sha256,bytes:read.referencePicture.bytes}}:null);setRequest(refine?'':read.request);setAttached(read.attachmentExcerpt||null);
    const activeSpecConstruct=read.composedScene.constructs.find(c=>c.constructId===read.composedScene?.activeConstructId&&c.spec)||read.composedScene.constructs.find(c=>c.spec);
    if(refine&&activeSpecConstruct){setRefining(true);setRefiningConstructId(activeSpecConstruct.constructId);}else{setRefining(false);setRefiningConstructId(null);}
    setSaveState('saved');setAddingConstruct(read.composedScene.constructs.some(c=>c.capture));onSaved(savedPointer.current);recheckSavedAccess();frameOpened();
    if(refine)focusAfterAccess.current=true;
    return;
   }
   const built=await buildInBackground(read.snapshot?{kind:'snapshot',snapshot:read.snapshot}:{kind:'spec',spec:read.spec!,evidenceIds:read.layoutRecordIds||read.memoryRecordIds.concat(read.evidenceIds),model:read.model,sourceCoordinates:Boolean(read.coordinateSpace)},controller.signal);
   if(!show(built,'',read.spec||null,false,read.snapshot?.recipe||null))return;
   if(read.spec&&!read.layoutRecordIds){
    const cid='construct-'+item.sourceId.slice(sourcePrefix.length).slice(0,24);
    builtScenesCache.current.set(cid,{specKey:JSON.stringify(read.spec),scene:built});
    setSceneHistory(createSceneHistoryFromConstruct({constructId:cid,label:read.spec.title,visible:true,locked:false,offset:[0,0,0],scale:1,spec:read.spec,sharedAssetRef:{recordId:item.id,sourceId:item.sourceId,namespace:item.namespace}},read.spec.title));
   }
   setPackedSnapshot(read.snapshot||null);if(read.snapshot&&refine)setNote('This saved calculation opens with all its views. AI refinement is available for procedural constructs; it cannot rewrite this calculation yet.');
   savedPointer.current={recordId:item.id,sourceId:item.sourceId,namespace:item.namespace,action:'open'};sceneIdentity.current=item.sourceId.slice(sourcePrefix.length);frameOpened();setUsedEvidence(read.evidenceIds);setUsedMemoryIds(read.memoryRecordIds);setLayoutRecordIds(read.layoutRecordIds);setCoordinateSpace(read.coordinateSpace);setUsedModel(read.model||'');setUsedEffort(read.effort||'');if(read.model)setSelection({version:1,engine:'codex',model:read.model,effort:read.effort||''});setUseMemory(Boolean(read.memoryRecordIds.length||read.layoutRecordIds?.length));setUsedRequest(read.request);setUsedAttachment(read.attachmentExcerpt||null);setUsedReference(read.referencePicture?{title:read.referencePicture.title,original:{originalId:read.referencePicture.originalId,sha256:read.referencePicture.sha256,bytes:read.referencePicture.bytes}}:null);setRequest(refine?'':read.request);setAttached(read.attachmentExcerpt||null);setRefining(refine&&!read.snapshot);const draft=initialDraft?.construct;if(draft?.saved?.sourceId===item.sourceId&&nodeConstruct?.action!=='refine'){setRequest(draft.draft);setRefining(draft.refining&&!read.snapshot);setAttached(initialDraft?.attached||null);if(initialDraft?.selection)setSelection(initialDraft.selection);}setSaveState('saved');onSaved(savedPointer.current);recheckSavedAccess();if(refine)focusAfterAccess.current=true;
  }catch(reason){if(!controller.signal.aborted)setProblem(`That scene couldn't be read back. ${reason instanceof Error?reason.message:''}`);}
  finally{setRunning(false);owner.current=null;}
 };
  useEffect(()=>{if(sourceAccessBlocked){owner.current?.abort(new DOMException('Detached','AbortError'));setNeedsModel(false);}},[sourceAccessBlocked]);
 const hasComposedMultiScene=sceneHistory.present.constructs.length>1||sceneHistory.present.constructs.some(c=>c.capture||c.memberRecordIds?.length||c.offset.some(v=>v!==0)||c.scale!==1)||Object.keys(sceneHistory.present.nodeOverrides).length>0;
 const snapshot=():NodeBuildWorkspaceDraft=>({draft:request,budget:nodeBudget,sceneHistory,...(selection?{selection}:{}),...(attached?{attached}:{}),...(scene?.source==='Records loaded on this Neural Map'&&!hasComposedMultiScene?{mapRecords:true}:hasComposedMultiScene?{construct:{composedScene:sceneHistory.present,identity:sceneIdentity.current,request:usedRequest,draft:request,refining,budget:nodeBudget,...(layoutRecordIds?{layoutRecordIds}:{}),evidenceIds:usedEvidence,memoryRecordIds:usedMemoryIds,model:usedModel,effort:usedEffort,...(usedAttachment?{attachmentExcerpt:usedAttachment}:{}),...(usedReference?.original?{referencePicture:{title:usedReference.title,...usedReference.original}}:{}),...(savedPointer.current?{saved:savedPointer.current,unsavedChanges:saveState!=='saved'}:{})}}:spec||packedSnapshot?{construct:{...(packedSnapshot?{snapshot:packedSnapshot}:{spec:spec!}),identity:sceneIdentity.current,...(coordinateSpace?{coordinateSpace}:{}),request:usedRequest,draft:request,refining,budget:nodeBudget,...(layoutRecordIds?{layoutRecordIds}:{}),evidenceIds:usedEvidence,memoryRecordIds:usedMemoryIds,model:usedModel,effort:usedEffort,...(usedAttachment?{attachmentExcerpt:usedAttachment}:{}),...(usedReference?.original?{referencePicture:{title:usedReference.title,...usedReference.original}}:{}),...(savedPointer.current?{saved:savedPointer.current,unsavedChanges:saveState!=='saved'}:{})}}:scene?scene.source==='Records loaded on this Neural Map'?{mapRecords:true}:{freeScene:scene,...(localRecipe?{freeRecipe:localRecipe}:{})}:{})});
 const clear=()=>{restoreShapedRecords(scene);stopRun('Cleared');dropHeldBuild();liveOwner.current?.dispose();liveOwner.current=null;setLiveBuild(null);saveWatcher.current?.abort();saveWatcher.current=null;onSaved(undefined);drafts.delete(workspaceId);savedPointer.current=undefined;sceneIdentity.current=crypto.randomUUID();builtScenesCache.current.clear();setSceneHistory(createEmptySceneHistory());setRefiningConstructId(null);setScene(null);setSpec(null);setLocalRecipe(null);setPackedSnapshot(null);setLayoutRecordIds(undefined);setUsedMemoryIds([]);setUsedEvidence([]);setUsedAttachment(null);setUsedReference(null);setRefining(false);setRunning(false);setProblem('');setKept('');setSaveState('unsaved');setRestoreGate('allowed');setNote(spec||scene&&scene.source!==MAP_RECORDS_SOURCE?'Cleared from this map. Saved constructs remain in Unified Memory.':'');onSceneActive(false);};
 // Leaving the feature unmounts this host without a tab switch: keep the same session draft a tab switch
 // would keep, under the same conditions (never mid-build or mid-save). Source-linked
 // drafts stay in bounded session memory and must pass fresh access checks before restoration.
 const leaveDraft=useRef<()=>void>(()=>{});
 leaveDraft.current=()=>{if(saveWatcher.current||running&&!runJob.current&&!exportingTimelapse.current||accessBlocked)return;drafts.put(workspaceId,snapshot());};
 useEffect(()=>()=>leaveDraft.current(),[]);
 workspaceHandle.current={clear,prepareLeave:(closing=false)=>{if(saveWatcher.current){setProblem('Finishing the save to Unified Memory. This tab remains available.');onOpen();return false;}if(running&&(closing||!runJob.current)){setProblem(closing?'A Build is at work in this map. Stop it, or wait until it is done, before you delete the map.':'Finish or stop the current build before switching map tabs.');onOpen();return false;}if(closing){dropHeldBuild();if(offer)void removeBuild(offer.id);}if(accessBlocked)return true;if(!drafts.put(workspaceId,snapshot())&&!runJob.current){setProblem('The session draft budget is full. Save and clear a construct before opening another map.');onOpen();return false;}return true;}};
 useEffect(()=>{onSceneActive(false);
  // The map's own saved construct wins over an older session draft: it opens through openKept (the nodeConstruct effect below), which
  // checks its access itself. The draft gate must not stay 'checking', or Build shows only that status and the scene
  // never returns after leaving Neural Map (retest sweep, 17 Nov; regression from d6977109).
  if(nodeConstruct&&!draftWins){setRestoreGate('allowed');return;}
  if(!initialDraft)return;const controller=new AbortController();owner.current=controller;
  // A saved construct with no newer work reopens from Unified Memory (its access is rechecked there). One with
  // unsaved changes (a refinement not yet saved) restores this session's draft and keeps the saved identity,
  // so leaving the map never silently discards a result; Save then updates the same construct.
  const restored=initialDraft.construct;if(restored?.saved&&!restored.unsavedChanges){setRestoreGate('allowed');void openKept({id:restored.saved.recordId,sourceId:restored.saved.sourceId,namespace:restored.saved.namespace},restored.refining);return;}
  const restore=async()=>{
  const {records,captures}=draftReads(initialDraft);
  if(records.length||captures.length||restored?.saved){
   setRestoreGate('checking');
   await verifyConstructReadAccess(records,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),fetch,restored?.saved);
   await verifyCaptureReadAccess(captures,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
   controller.signal.throwIfAborted();rememberReadAccess(records);
  }
  setRestoreGate('allowed');
  setAttached(initialDraft.attached||null);
  // Unsaved changes to a saved construct: after the draft is shown, point it back at its saved identity.
  const keepSavedIdentity=()=>{if(restored?.saved&&!controller.signal.aborted){savedPointer.current=restored.saved;onSaved(restored.saved);setSaveState('unsaved');}};
  if(restored){
   if(restored.composedScene){
    const restoredHist:SceneEditorHistory={past:[],present:restored.composedScene,future:[]};
    setSceneHistory(restoredHist);
    sceneIdentity.current=restored.identity;setRequest(restored.draft);setRefining(restored.refining);setUsedRequest(restored.request);setUsedAttachment(restored.attachmentExcerpt||null);setUsedReference(restored.referencePicture?{title:restored.referencePicture.title,original:{originalId:restored.referencePicture.originalId,sha256:restored.referencePicture.sha256,bytes:restored.referencePicture.bytes}}:null);setUsedEvidence(restored.evidenceIds);setUsedMemoryIds(restored.memoryRecordIds);setLayoutRecordIds(restored.layoutRecordIds);setUsedModel(restored.model||'');setUsedEffort(restored.effort||'');
    // Source access was confirmed above. An edit may supersede this geometry
    // before it finishes, so the saved identity must already belong to it.
    keepSavedIdentity();
    try{await rebuildComposedHistory(restoredHist,controller.signal);}
    catch(reason){if(!(reason instanceof DOMException&&reason.name==='AbortError'))throw reason;}
   }else{
    setRunning(true);progressUpdate({stage:'geometry',message:'Restoring this map’s construct'});void buildInBackground(restored.snapshot?{kind:'snapshot',snapshot:restored.snapshot}:{kind:'spec',spec:restored.spec!,evidenceIds:restored.layoutRecordIds||restored.memoryRecordIds.concat(restored.evidenceIds),model:restored.model,sourceCoordinates:Boolean(restored.coordinateSpace)},controller.signal).then(built=>{if(controller.signal.aborted)return;show(built,'',restored.spec||null,false,restored.snapshot?.recipe||null);setPackedSnapshot(restored.snapshot||null);sceneIdentity.current=restored.identity;setRequest(restored.draft);setRefining(restored.refining);setUsedRequest(restored.request);setUsedAttachment(restored.attachmentExcerpt||null);setUsedReference(restored.referencePicture?{title:restored.referencePicture.title,original:{originalId:restored.referencePicture.originalId,sha256:restored.referencePicture.sha256,bytes:restored.referencePicture.bytes}}:null);setUsedEvidence(restored.evidenceIds);setUsedMemoryIds(restored.memoryRecordIds);setLayoutRecordIds(restored.layoutRecordIds);setCoordinateSpace(restored.coordinateSpace);setUsedModel(restored.model||'');setUsedEffort(restored.effort||'');keepSavedIdentity();}).catch(reason=>{if(!controller.signal.aborted)setProblem(reason.message);}).finally(()=>{if(!controller.signal.aborted)setRunning(false);});
   }
  }
  else if(initialDraft.freeScene)show(initialDraft.freeScene,'',null,false,initialDraft.freeRecipe||null);
  };
  void restore().catch(error=>{if(!controller.signal.aborted){setRestoreGate('blocked');setProblem(error instanceof Error?error.message:'Source access could not be verified.');}});
  return()=>controller.abort();
 },[restoreAttempt]);
 const restoredRecordDraft=useRef(false);
 useEffect(()=>{if(initialDraft?.mapRecords&&!restoredRecordDraft.current&&mapNodes.length){restoredRecordDraft.current=true;show(mapRecordsScene(mapNodes,mapLinks,true));}},[mapNodes,mapLinks]);
 useEffect(()=>{if(scene?.source==='Records loaded on this Neural Map'&&!running){const next=mapRecordsScene(mapNodes,mapLinks,true);try{const layout=next&&next.nodes.length<=MAX_RECORD_LAYOUT?mapRecordConstruct(next):undefined;if(layout&&JSON.stringify(layout.spec)===JSON.stringify(spec)&&JSON.stringify(layout?.layoutRecordIds)===JSON.stringify(layoutRecordIds))return;setSpec(layout?.spec||null);setLayoutRecordIds(layout?.layoutRecordIds);setNote('');}catch(error){setSpec(null);setLayoutRecordIds(undefined);setNote(error instanceof Error?error.message:'This layout cannot be saved.');}saveWatcher.current?.abort();saveWatcher.current=null;setSaveState('unsaved');setScene(next);onSceneActive(Boolean(next),!mapNodes.length&&next?sceneCount(next):0,0);}},[mapNodes,mapLinks]);
 const openedLaunch=useRef('');
 useEffect(()=>{if(!nodeConstruct)return;const key=JSON.stringify(nodeConstruct);if(openedLaunch.current===key)return;openedLaunch.current=key;if(draftWins&&!scene)return;if(scene&&savedPointer.current?.sourceId===nodeConstruct.sourceId&&nodeConstruct.action==='open')return;onOpen();void openKept({id:nodeConstruct.recordId,sourceId:nodeConstruct.sourceId,namespace:nodeConstruct.namespace},nodeConstruct.action==='refine');},[nodeConstruct]);
 /** The scene that a Build has just finished; showing it does not replace that Build. */
 const runScene=useRef<NodeScene|null>(null);
 const show=(next:NodeScene|null,message='',source:NodeSceneSpec|null=null,preserveIdentity=false,recipe:LocalSceneRecipe|null=null)=>{
  if(sceneHistory.present.constructs.some(c=>c.capture)&&next&&!source&&!preserveIdentity){setProblem('This local translator cannot be added to a capture scene yet. Save and clear this scene first; its original file stays in Memory.');return false;}
  if(!validBudget){setProblem('Choose a node budget from 100 to 10,000,000.');return false;}
  if(next&&sceneCount(next)>maxNodes){setProblem(`This construct needs ${sceneCount(next).toLocaleString()} nodes. Raise the node budget to show it.`);return false;}
  if(scene!==next&&next?.source!==SHAPED_RECORDS_SOURCE)restoreShapedRecords(scene);
  if(next&&!source&&!preserveIdentity)setSceneHistory(leaveConstructScene);
  let layout:ReturnType<typeof mapRecordConstruct>|undefined,layoutProblem='';
  // A layout save limit is not a loading error. Keep the composer at rest
  // until the operator chooses Build and needs to see that limit.
  if(next?.source==='Records loaded on this Neural Map'&&next.nodes.length<=MAX_RECORD_LAYOUT){try{layout=mapRecordConstruct(next);source=layout.spec;}catch(error){layoutProblem=error instanceof Error?error.message:'This layout cannot be saved.';}}
  // Map records are always in map coordinates, including a map too large to save as a layout (it was drawn 100× too
  // large before) and records placed on a shape.
  setCoordinateSpace(layout||isMapRecordScene(next)?'map':undefined);setLayoutRecordIds(layout?.layoutRecordIds);if(layout)setUseMemory(true);
  dropPartial();
  if(!preserveIdentity){if(next!==runScene.current)dropHeldBuild();saveWatcher.current?.abort();saveWatcher.current=null;onSaved(undefined);sceneIdentity.current=crypto.randomUUID();savedPointer.current=undefined;setUsedEvidence([]);setUsedMemoryIds([]);setUsedModel('');setUsedEffort('');setUsedRequest('');setUsedAttachment(null);setUsedReference(null);}setRefining(false);onSceneActive(Boolean(next),!mapNodes.length&&next?sceneCount(next):0,0);setSaveState('unsaved');setLibraryOpen(false);setScene(next);setSpec(source);setLocalRecipe(recipe);setPackedSnapshot(null);setProblem(next?'':message||'That couldn\'t be built.');setNeedsModel(false);setNote(layoutProblem);setKept('');return true;
 };
 useEffect(()=>{if(open&&mapReady&&!scene&&!running&&mapNodes.length&&!nodeConstruct&&!initialDraft?.construct)show(mapRecordsScene(mapNodes,mapLinks,true));},[open,mapReady,mapNodes,mapLinks]);
 const evidence=useMemo(()=>attached?[attached]:[],[attached]);
 // Constructs that can be exported as solids: the composed scene's constructs, or the single construct shown.
 // Several constructs are exported as the screen arranges them, so each carries the fit its built scene was drawn with.
 const exportableAsShown=():ExportConstruct[]=>{const placed=sceneHistory.present.constructs.filter(c=>c.spec);
  return exportable.map((item,index)=>{const construct=placed[index],built=construct&&builtScenesCache.current.get(construct.constructId),fit=built&&built.specKey===JSON.stringify(construct.spec)?built.scene.formations[0]?.fit:undefined;return fit?{...item,fit}:item;});};
 // A print export can take a while for a large construct: it runs as a stoppable task (Stop ends it), in short steps.
 const exportNow=async(kind:BuildExportKind)=>{
  const controller=new AbortController();owner.current=controller;setRunning(true);setProblem('');progressUpdate({stage:'geometry',message:'Preparing the export'});
  try{const result=await exportBuild(kind,exportableAsShown(),(canSaveComposed?sceneHistory.present.title:scene?.title)||'construct',{signal:controller.signal,onProgress:message=>progressUpdate({stage:'geometry',message})});setNote(result+(captures.length?` ${captures.length} capture${captures.length===1?' was':'s were'} left out: captures are not CAD or mesh geometry.`:''));}
  catch(error){if(controller.signal.aborted)setNote('Export stopped. No file was written.');else setProblem(error instanceof Error?error.message:'The export failed.');}
  finally{if(owner.current===controller){owner.current=null;setRunning(false);}}
 };
 const timelapseSubject=(handleScene:NodeScene):TimelapseSubject=>{
  const saved=saveState==='saved'?savedPointer.current:undefined,log=arrivalLog.current?.scene===handleScene?arrivalLog.current:null;
  return {construct:{id:sceneIdentity.current,title:(canSaveComposed?sceneHistory.present.title:handleScene.title)||'construct',saved:Boolean(saved),...(saved?{recordId:saved.recordId,sourceId:saved.sourceId}:{}),...(usedModel?{model:usedModel}:{})},
   sourceIds,simulation:localRecipe?.translator==='cloth',...(log?{arrivals:{parts:log.parts,startedAt:log.startedAt,finishedAtMs:log.finishedAtMs}}:{})};
 };
 const exportTimelapse=async(options:TimelapseOptions)=>{
  const stage=stageRef.current,handle=engine.current;
  if(!scene||!handle||!stage||stage.scene!==scene||presentedScene.current!==scene){setTimelapse({problem:'The construct is still being drawn. Try again in a moment.'});return;}
  const controller=new AbortController();owner.current=controller;exportingTimelapse.current=true;setRunning(true);setProblem('');setNote('');setTimelapse({fraction:0});
  setProgress(previous=>({...previous,stage:'geometry',message:'Preparing the timelapse'}));setUpdates([]);
  try{
   const {renderBuildTimelapse,downloadTimelapse}=await import('./buildTimelapse');
   const file=await renderBuildTimelapse({stage,engine:handle,options,subject:timelapseSubject(scene),signal:controller.signal,onProgress:(message,fraction)=>{setProgress(previous=>({...previous,stage:'geometry',message}));if(fraction!==undefined)setTimelapse({fraction});}});
   downloadTimelapse(file);setTimelapse({file});
  }catch(error){setTimelapse(controller.signal.aborted?{message:'Export stopped. No file was written.'}:{problem:error instanceof Error?error.message:'The timelapse could not be exported.'});}
  finally{exportingTimelapse.current=false;if(owner.current===controller){owner.current=null;setRunning(false);}}
 };
 const saveTimelapseFile=async()=>{
  const file=timelapse?.file;if(!file||timelapse?.saving)return;
  setTimelapse({file,saving:true});
  try{
   const {saveTimelapse}=await import('./timelapseMemory');
   const result=await saveTimelapse(file,AbortSignal.timeout(180_000));
   setTimelapse(current=>current?.file!==file?current:'recordId' in result?{file,saved:{recordId:result.recordId},message:'Saved to Unified Memory, linked to the construct and its records.'}:{file,message:result.pending});
  }catch(error){setTimelapse(current=>current?.file!==file?current:{file,problem:error instanceof Error?error.message:'The video could not be saved.'});}
 };
 // F-145: a scene whose nodes stand for supplied data (table rows, records, observations) also exports as a table:
 // one row per data node with its evidence id and every arrangement's position. Sampled surface nodes are never rows.
 const dataExport=useMemo(()=>hasDataNodes(scene),[scene]);
 const exportDataNodes=async()=>{
  if(!scene)return;
  const controller=new AbortController();owner.current=controller;setRunning(true);setProblem('');progressUpdate({stage:'sources',message:'Checking export permissions'});
  const hosts=isMapRecordScene(scene)?new Set([ownerWindow,window]):new Set<Window>();
  const release=hosts.size?listenForMemoryChanges():undefined;
  const changed=(event:Event)=>{if(!isSeenMedia(event))controller.abort();};
  for(const host of hosts)host.addEventListener('world-memory:invalidated',changed);
  try{
   const {nodesToCsv}=await import('../../../components/nodeEngine/exportNodesCsv');
   const check=await verifyCsvExportAccess(scene,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
   const table=nodesToCsv(scene);check();
   const name=`${(scene.title||'nodes').replace(/[^\w\- ]+/g,'').trim().replace(/\s+/g,'-').slice(0,80)||'nodes'}.csv`;
   const url=URL.createObjectURL(new Blob([table.csv],{type:'text/csv'})),link=ownerWindow.document.createElement('a');
   try{link.href=url;link.download=name;ownerWindow.document.body.appendChild(link);check();link.click();}
   finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),30_000);}
   setNote(`Exported ${table.rows.toLocaleString()} data nodes as CSV, ${table.withEvidence.toLocaleString()} with an evidence id, with positions for each arrangement. Sampled surface nodes are not included.`);}
  catch(error){if(controller.signal.aborted)setNote('Export stopped. No file was written.');else setProblem(error instanceof Error?error.message:'The CSV export failed.');}
  finally{
   for(const host of hosts)host.removeEventListener('world-memory:invalidated',changed);
   release?.();
   if(owner.current===controller){owner.current=null;setRunning(false);}
  }
 };
 const exportable=useMemo<ExportConstruct[]>(()=>{const composed=sceneHistory.present.constructs.filter(c=>c.spec).map(c=>({spec:c.spec!,offset:c.offset,scale:c.scale}));return composed.length?composed:spec&&spec.parts.length?[{spec}]:[];},[sceneHistory.present.constructs,spec]);
 // A reference picture the model looks at (dropped, pasted or picked). Dropping or pasting needs no
 // native file panel, which can stall on macOS 26.
 const [reference,setReference]=useState<{label:string;mime:'image/jpeg';data:string;preview:string}|null>(null);
 const takeImage=async(file:File)=>{
  if(running)return;setProblem('');
  try{const image=await referenceImage(file);buildInputFiles.set(image,file);setReference(image);setNote(`${file.name} is attached as a reference picture. Describe what to build from it.`);}
  catch(error){setProblem(error instanceof Error?error.message:'That picture could not be read.');}
 };
 // A picture sent from Lens attaches once per hand-over; the request is filled in only when the composer is empty.
 const launchedPicture=useRef('');
 useEffect(()=>{
  if(!launchPicture||launchedPicture.current===launchPicture.url)return;
  launchedPicture.current=launchPicture.url;onOpen();
  const owner=new AbortController();
  void import('../../../shared/lensLaunch').then(({fetchHandedPicture})=>fetchHandedPicture(launchPicture,owner.signal)).then(file=>{if(owner.signal.aborted)return;setRequest(current=>current||launchPicture.request);return takeImage(file);}).catch(error=>{if(!owner.signal.aborted)setProblem(error instanceof Error?error.message:'That picture could not be read.');});
  return()=>{owner.abort();launchedPicture.current='';};
 },[launchPicture?.url]);
 // F-449: every file the paperclip takes can also be dropped anywhere on Build, or pasted into the box. While a drag is
 // still over the page the browser names no file, only that files are coming ('Files'), so a drag of text keeps its
 // normal place in the box.
 const [dropping,setDropping]=useState(false);
 const dragsFiles=(event:React.DragEvent)=>Array.from(event.dataTransfer?.types||[]).includes('Files');
 const pastedFile=(list:DataTransferItemList|null|undefined)=>{const files=Array.from(list||[]).flatMap(item=>{const file=item.kind==='file'?item.getAsFile():null;return file?[file]:[];});
  return files.find(file=>file.type.startsWith('image/')||splatFormatOf(file.name))||files[0]||null;};
 const takeDrop=async(event:React.DragEvent)=>{
  const entries=Array.from(event.dataTransfer.items||[]).filter(item=>item.kind==='file').map(item=>item.webkitGetAsEntry?.()||null),files=Array.from(event.dataTransfer.files||[]);
  setDropping(false);
  if(!open){setEngaged(true);onOpen();}
  const at=files.findIndex((_file,index)=>!entries[index]?.isDirectory);
  if(at<0){setProblem(files.length?'Build reads one file, not a folder. Drop a file from inside it.':'That could not be read as a file. Save it to this computer first, then add it.');return;}
  if(running){setNote('Build is working. Add the file when it is done, or stop it first.');return;}
  await readFile(files[at]);
  if(files.length>1)setNote(current=>`Build reads one file at a time: ${files[at].name} was used.${current?` ${current}`:''}`);
 };
 const dropZone={
  onDragEnter:(event:React.DragEvent)=>{if(!dragsFiles(event))return;event.preventDefault();event.stopPropagation();setDropping(true);},
  onDragOver:(event:React.DragEvent)=>{if(!dragsFiles(event))return;event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';},
  onDragLeave:(event:React.DragEvent)=>{if(!dragsFiles(event)||isNode(event.relatedTarget)&&event.currentTarget.contains(event.relatedTarget))return;setDropping(false);},
  onDrop:(event:React.DragEvent)=>{if(!dragsFiles(event))return;event.preventDefault();event.stopPropagation();void takeDrop(event);},
 };
 // The server splits only a fresh construct with no evidence; anything else stays one run, and the text says so.
 const agentRuns=agents>1&&!refining&&!refiningConstructId&&!layoutRecordIds?.length&&!useMemory&&!evidence.length?agents:1;
 // Canvas review is currently qualified for one standalone illustration only. Never send unrelated
 // private map pixels or silently repeat evidence discovery to polish an image.
 const canReview=!sceneHistory.present.constructs.some(c=>c.capture)&&!useMemory&&!evidence.length&&!mapNodes.length&&!usedMemoryIds.length&&!layoutRecordIds?.length&&sceneHistory.present.constructs.length<=1&&!addingConstruct;
 const reviewRuns=canReview?visualReviews:0;
 /** Why the loaded records cannot go to the model as a layout ('' when they can): more than 200 records, or items
  * without a Memory id. Such a map is transformed by shape instead: no record is sent, none is left out. */
 const recordShapeReason=(records:NodeScene|null)=>{if(!records)return '';try{mapRecordConstruct(records);return '';}catch(error){return error instanceof Error?error.message:'This map cannot be sent.';}};
 /** The records to place, with the map's own layout as "As connected". Records already on a shape keep their saved
  * map layout (the map's nodes now sit on the shape). */
 const recordsToPlace=()=>scene?.source===SHAPED_RECORDS_SOURCE?{...scene,source:MAP_RECORDS_SOURCE,formations:scene.formations.slice(1)}:mapRecordsScene(mapNodes,mapLinks,true);
 /** Records placed on a shape go back to their map layout when that scene is cleared or replaced. Moving map nodes
  * saves the map's layout, so leaving them on the shape would change the operator's map. */
 const restoreShapedRecords=(shaped:NodeScene|null)=>{
  const original=shaped?.source===SHAPED_RECORDS_SOURCE?shaped.formations.find(formation=>formation.id==='network'):undefined;
  if(!shaped||!original)return;
  const back=new Map<string,[number,number,number]>();
  shaped.nodes.forEach((node,index)=>back.set(node.ref.id,[original.positions[index*3],original.positions[index*3+1],original.positions[index*3+2]]));
  engine.current?.applyPositions?.(back);
 };
 const shapeMode = useMemo(() => {
  if (!isMapRecordScene(scene) || refiningConstructId) return false;
  // A large view always uses the shape path. Do not rebuild three complete
  // formations just to discover that it exceeds the layout request bound.
  const count = scene?.source === SHAPED_RECORDS_SOURCE ? scene.nodes.length : mapNodes.length;
  // show() and the map refresh already validated this exact presentation.
  // A user action still reads the current records and rechecks their grants.
  if(scene?.source===MAP_RECORDS_SOURCE&&layoutRecordIds?.length===count&&spec)return false;
  return count > MAX_RECORD_LAYOUT || Boolean(recordShapeReason(recordsToPlace()));
 }, [scene, mapNodes, mapLinks, refiningConstructId, layoutRecordIds, spec]);
 /** Exact local translators run free; other requests need an explicit model run. */
 const build=()=>{
  if(accessBlocked)return;
  const text=request.trim();
  if(!text||running)return;
  if(!validBudget){setProblem('Choose a node budget from 100 to 10,000,000.');return;}
  setProblem('');
  const addBesideCapture=sceneHistory.present.constructs.some(c=>c.capture)&&!refiningConstructId&&!refining;
  if((addingConstruct||addBesideCapture)&&!canAddConstruct())return;
  if(addBesideCapture)setAddingConstruct(true);
  if(!refining&&!addingConstruct){
   const sequence=readSequence(text);
   if(sequence){void heavy({kind:'rna',recipe:{version:1,translator:'rna',name:'Pasted sequence',sequence}});return;}
  }
  const exact=refining||addingConstruct?null:routeRequest(text);
  if(exact){show(exact);return;}
  // A map the model can read (1–200 records, each with a Memory id) is refined with its records. Any other map is
  // still transformed: the model designs the shape from the request and the app places every record on it.
  if(!scene&&mapNodes.length){const current=mapRecordsScene(mapNodes,mapLinks,true);if(!current)return;show(current);if(!recordShapeReason(current)){setRefining(true);setUseMemory(true);}}
  setNeedsModel(true);setNote('');
 };
 const latestSnapshot=useRef(snapshot);latestSnapshot.current=snapshot;
 /** What must survive a reload with the run: the tab's unsaved work without its undo steps, and the run's own settings.
  * A 3D model or a table that was drawn from a file is not in it: its file is. */
 const jobScreen=(run:BuildRunSettings)=>{
  const {freeScene:_scene,freeRecipe:_recipe,sceneHistory:history,...draft}=latestSnapshot.current();
  return {draft:{...draft,...(history&&!draft.construct?.composedScene?{sceneHistory:{past:[],present:history.present,future:[]}}:{})},run};
 };
 /** Runs a Build, or goes on with one that the server has (`resume`): both finish through the same steps. */
 const buildWithModel=async(resume?:BuildRunInput)=>{
  if(!selection&&!resume){setProblem('Choose a model first.');return;}
  const run:BuildRunSettings=resume?.run??{pass:0,reviews:reviewRuns,shaping:shapeMode,refining,target:refiningConstructId,adding:addingConstruct,exclusions:approvedExclusions,maxNodes,coordinates:coordinateSpace==='map'?'map':'source',request:request.trim(),model:selection!.model,effort:selection!.effort,useMemory,picture:Boolean(reference)};
  if(run.adding&&!sceneHistoryRef.current.present.constructs.some(c=>c.constructId===run.target)&&!canAddConstruct())return;
  // The picture of an earlier page comes back from what the run was given.
  const sentPicture=resume&&run.picture&&Array.isArray(resume.body.images)?resume.body.images.at(-1) as {label:string;mime:'image/jpeg';data:string}|undefined:undefined;
  const picture=resume?sentPicture?{...sentPicture,preview:`data:${sentPicture.mime};base64,${sentPicture.data}`}:reference&&run.picture?reference:null:reference;
  const given:Array<{id:string;title:string;text:string}>=resume?Array.isArray(resume.body.evidence)?resume.body.evidence:[]:evidence;
  // Nothing paid starts by itself: the reviews after an attached pass wait for the person.
  const lastPass=resume?run.pass:run.reviews,{coordinates}=run;
  let currentLayout:ReturnType<typeof mapRecordConstruct>|undefined;
  // Shape mode: only the request text (and a reference picture or attachment the operator added) goes to the model.
  const shaping=run.shaping;
  if(isMapRecordScene(scene)&&!run.target&&!shaping){try{const current=mapRecordsScene(mapNodes,mapLinks,true);if(current)currentLayout=mapRecordConstruct(current);}catch(error){setProblem(error instanceof Error?error.message:'The current map cannot be supplied.');return;}}
  const targetConstruct=run.target?sceneHistory.present.constructs.find(c=>c.constructId===run.target):null;
  const fullPreviousSpec=shaping?null:targetConstruct?.spec||(currentLayout?.spec||spec);
  const previousSpecForModel=fullPreviousSpec&&run.exclusions.length?modelSceneSubset(fullPreviousSpec,run.exclusions):fullPreviousSpec;
  const controller=new AbortController();owner.current=controller;
  let live:LiveNodeBuild|null=null,completed=false,lastSpec=previousSpecForModel,keepPartial=false,unkept='',changedRecords=0;
  let currentInput:BuildRunInput|undefined=resume;
  let currentHistory=sceneHistory,targetId=targetConstruct?.constructId;
  let currentMemoryIds=(currentLayout?.layoutRecordIds||layoutRecordIds||usedMemoryIds).filter(id=>!run.exclusions.includes(id));
  let completedScene:NodeScene|null=null,lastFit:FitReport|null=null;
  liveOwner.current?.dispose();liveOwner.current=null;setOffer(null);attachedRun.current=Boolean(resume);runStarted.current=resume?.job.startedAt??Date.now();
  if(resume&&picture&&!reference)setReference(picture);
  setLiveBuild(null);setRunning(true);setProblem('');setNeedsModel(false);setLibraryOpen(false);setUpdates([]);setDiagnostic('');setStages([]);
  try{
   for(let pass=run.pass;pass<=lastPass;pass++){
    const attach=resume&&pass===run.pass?resume:undefined;
    controller.signal.throwIfAborted();
    const stage=pass?`Visual review ${pass}/${run.reviews}`:'Initial build';setCycleLabel(lastPass>pass||pass&&!attach?stage:'');
    progressUpdate({stage:'preparing',message:attach?'Opening this map’s Build':pass?`${stage} · inspecting the completed render`:'Preparing build'});
    const sendsScene=!shaping&&(pass>0||((run.refining||Boolean(targetConstruct)||Boolean(layoutRecordIds?.length))&&Boolean(lastSpec)));
    const render=attach?null:pass&&completedScene
     ?await captureCompletedScene(()=>engine.current,()=>presentedScene.current===completedScene,controller.signal)
     // A drawn capture would appear in the render, and capture content is never model input: no render is sent then.
     :sendsScene&&!run.exclusions.length&&!captureScenes.length?captureSceneViews(engine.current,controller.signal)||await captureSceneRender(engine.current,1024,controller.signal):null;
    controller.signal.throwIfAborted();
    liveIsNew.current=!sendsScene&&!targetConstruct&&!run.adding;
    // A refinement streams at its construct's place, fitted as it was; an addition at the offset it will take. The
    // other visible constructs stay on screen while it streams (owner, 22 Nov: refining no longer blanks the scene).
    const placed=sceneHistory.present.constructs.filter(c=>c.spec&&c.visible);
    const fitOf=(id:string)=>{const fit=builtScenesCache.current.get(id)?.scene.formations[0]?.fit;return fit?{scale:fit.scale,centre:[...fit.centre] as [number,number,number]}:undefined;};
    const placement=!shaping&&targetConstruct&&placed.length>1?{offset:[...targetConstruct.offset] as [number,number,number],scale:targetConstruct.scale,fit:fitOf(targetConstruct.constructId)}
     :!shaping&&run.adding&&placed.length?{offset:[sceneHistory.present.constructs.length*3.2,0,0] as [number,number,number],scale:1}:undefined;
    const others=placement?placed.filter(c=>c.constructId!==targetConstruct?.constructId).flatMap(c=>{const built=builtScenesCache.current.get(c.constructId);return built&&built.specKey===JSON.stringify(c.spec)?[{construct:c,scene:built.scene}]:[];}):[];
    setLiveContext(others.length?composeBuiltConstructScenes(others,sceneHistory.present.title):null);
    // A single object construct built from a reference picture is fitted to it after each model pass (K.2).
    const fitting=Boolean(picture)&&!shaping&&!placement&&!run.adding&&!captureScenes.length;
    if(!pass||attach)setStages(pass?advanceStage(initialStages({reference:fitting,reviews:run.reviews}),'detail','active',`review ${pass}/${run.reviews}`):initialStages({reference:fitting,reviews:lastPass}));else setStages(current=>advanceStage(current,'detail','active',`review ${pass}/${run.reviews}`));
    live=new LiveNodeBuild(run.maxNodes,run.model,placement);liveOwner.current=live;
    let activeLive=live;
    const update=(next:BuildProgress)=>progressUpdate({...next,message:run.reviews?`${stage} · ${next.message}`:next.message});
    if(render)update({stage:'preparing',message:'Attached the actual scene render'});
    // A reference photo is measured on this computer first: each face becomes a measured surface the model places
    // and builds around (measuredSurface.ts). No face, or a failed measurement, leaves the build as it was.
    let measurements:BuildMeasurement[]=attach&&Array.isArray(attach.body.measurements)?attach.body.measurements:[];
    if(!pass&&picture&&!attach){
     update({stage:'preparing',message:'Measuring faces in the reference photo'});
     try{const {measureFaces}=await import('../../../components/nodeEngine/measure/measureFaces');measurements=await measureFaces(picture,controller.signal);}
     catch(error){controller.signal.throwIfAborted();update({stage:'preparing',message:`Faces could not be measured (${error instanceof Error?error.message:'unknown error'}); the model works from the photo alone`});}
     controller.signal.throwIfAborted();
     if(measurements.length)update({stage:'preparing',message:`Measured ${measurements.length===1?'1 face':`${measurements.length} faces`} in the reference photo; the model builds around ${measurements.length===1?'it':'them'}`});
    }
    // Floating pieces measured in the scene being reviewed or refined (only when it is that same scene).
    const contactCheck=sendsScene&&lastSpec&&lastContact.current?.report.floatingTotal&&lastContact.current.key===JSON.stringify(lastSpec)?contactCheckForModel(lastContact.current.report,lastSpec.units):undefined;
    // Shape mode: the model is told how many records its surface will carry (they become the shape's dots).
    const shapeRecords=shaping&&!pass?recordsToPlace()?.nodes.length:undefined;
    const settings:BuildRunSettings={...run,pass,target:pass?targetId??null:run.target,refining:run.refining||pass>0};
    const asked=attach?attach.body:{model:run.model,effort:run.effort,request:run.request,evidence:given,useMemory:run.useMemory&&!shaping,...(!pass&&agentRuns>1&&!shaping?{agents}:{}),...(pass?{qualityReview:pass}:{}),...(pass&&lastFit?{referenceFit:fitReportForModel(lastFit)}:{}),...(contactCheck?{contactCheck}:{}),...(run.useMemory&&!shaping?{memoryScope}:{}),maxNodes:run.maxNodes,...(render||picture?{images:[...(render?[render]:[]),...(picture?[{label:picture.label,mime:picture.mime,data:picture.data}]:[])]}:{}),...(sendsScene&&lastSpec?{previousScene:lastSpec,previousMemoryIds:currentMemoryIds}:{}),...(measurements.length?{measurements}:{}),...(shapeRecords?{recordShape:{records:shapeRecords}}:{})};
    const jobId=attach?.job.id??crypto.randomUUID(),mine={id:jobId,owned:false,received:false};runJob.current=mine;
    currentInput={job:{id:jobId,startedAt:runStarted.current},run:settings,body:asked};
    const open=(after:number,signal:AbortSignal)=>openBuildStream(jobId,after,signal);
    const response=attach?await open(0,controller.signal):await fetch('/api/connectors/research/node-scene',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/x-ndjson'},signal:controller.signal,body:JSON.stringify({...asked,job:{id:jobId,workspaceId,screen:jobScreen(settings)}})});
    // In shape mode the streamed parts are not drawn over the map: the records themselves take the finished shape.
    const body=await readBuildResponse(response,update,controller.signal,async event=>{if(shaping)return;await activeLive.accept(event,controller.signal);
     const arrived=activeLive.arrivals.length;if(arrived)setStages(current=>pass?advanceStage(current,'detail','active',`review ${pass}/${run.reviews} · ${arrived} parts rewritten`):advanceStage(current,'block-in','active',`${arrived} part${arrived===1?'':'s'} placed`));
     if(activeLive.chunks.length&&liveOwner.current===activeLive){setLiveBuild(activeLive);onSceneActive(true,mapNodes.length?0:activeLive.validator.count,0);}},{
      started:job=>{mine.owned=true;changedRecords=job.changedRecords||0;setOnServer(job.state==='running');buildShown(job);},
      reset:()=>{activeLive.dispose();live=activeLive=new LiveNodeBuild(run.maxNodes,run.model,placement);liveOwner.current=activeLive;setLiveBuild(null);},
      notKept:reason=>{unkept=reason==='full'?'The disk of this computer is full':'This computer could not store the Build';},
      reopen:open});
    mine.received=true;setOnServer(false);if(mine.owned)buildEndedOnScreen(jobId,{state:'done',title:typeof body.spec?.title==='string'?body.spec.title:undefined});
    if(!response.ok){setDiagnostic(typeof body.diagnostic?.preview==='string'?body.diagnostic.preview:'');throw Object.assign(Error(body?.error?.message||body?.error||`The model answered ${response.status}.`),{sourceBlock:body.sourceBlock});}
    const checked=nodeSceneSpecSchema.parse(body.spec);
    const resolvedIds:Array<string>=Array.isArray(body.evidence)?body.evidence.map((row:{id:string})=>row.id):given.map(row=>row.id);
    if(shaping){
     const records=recordsToPlace();if(!records)throw Error('No records are loaded on this map.');
     update({stage:'geometry',message:`Placing ${records.nodes.length.toLocaleString()} records on the shape`});
     // Sample the shape with about twice as many positions as records (some are buried where parts overlap), once more if short.
     let target=records.nodes.length*2+500,shape=await buildInBackground({kind:'spec',spec:scaleSpecToCount(checked,target)},controller.signal);
     const capacity=shapeCapacity(shape);
     if(capacity<records.nodes.length){target=Math.ceil(target*records.nodes.length/Math.max(1,capacity)*1.3);shape=await buildInBackground({kind:'spec',spec:scaleSpecToCount(checked,target)},controller.signal);}
     // Drawn where the operator is looking: facing the camera, filling the free area above the Build panel. The camera does not move.
     const camera=engine.current?.camera?.() as {position?:{x:number;y:number;z:number}}|undefined,orbit=(engine.current?.controls?.() as {target?:{x:number;y:number;z:number}}|null|undefined)?.target,view=engine.current?.canvas?.() as HTMLCanvasElement|undefined;
     const frame=camera?.position&&orbit&&view?.clientHeight?viewShapeFrame([camera.position.x,camera.position.y,camera.position.z],[orbit.x,orbit.y,orbit.z],view.clientWidth/view.clientHeight,readConstructBand(view)):undefined;
     const placed=placeRecordsOnShape(records,shape,checked.title,frame);
     controller.signal.throwIfAborted();if(liveOwner.current!==activeLive)return;
     activeLive.dispose();live=null;liveOwner.current=null;setLiveBuild(null);
     runScene.current=placed;if(!show(placed))return;
     completed=true;keepFinished(mine);setUsedModel(run.model);setUsedEffort(run.effort);setUsedRequest(run.request);
     setNote(`Placed all ${records.nodes.length.toLocaleString()} loaded records on “${checked.title}”. Records and links are unchanged; the shape is an illustration. Choose As connected to return. Only your request${picture?' and reference picture':''}${given.length?' and attachment':''} went to the model.${runNotes(body,resume,0,unkept)}`);
     return;
    }
    update({stage:'geometry',message:'Assembling scene geometry'});
    const work=sdfWork(checked);
    if(!pass)setStages(current=>advanceStage(current,'block-in','done',`${work.parts} part${work.parts===1?'':'s'}${work.blobs?` · ${work.blobs.toLocaleString()} clay blobs`:''}`));
    setStages(current=>advanceStage(current,'shape',work.strokes?'active':'skipped',work.strokes?`applying ${work.strokes} sculpt strokes`:'no sculpt strokes'));
    const built=await activeLive.finish(checked,resolvedIds,controller.signal,true,true);
    controller.signal.throwIfAborted();if(liveOwner.current!==activeLive)return;
    if(work.strokes)setStages(current=>advanceStage(current,'shape','done',`${work.strokes} strokes in ${work.sculptParts} part${work.sculptParts===1?'':'s'}`));
    // Fit to the reference (K.2): estimate its camera, add or carve clay in bounded measured passes, then project it.
    // Runs on the model's own scene each pass; the fitted scene becomes the next history step (Undo returns).
    let fitted:{spec:NodeSceneSpec;scene:NodeScene;report:FitReport}|null=null,fitSkipped='';
    if(fitting){
     const measuredBuild=measurements.length>0||checked.parts.some(part=>part.shape==='mesh');
     fitSkipped=measuredBuild?'the faces in the picture are measured surfaces':checked.points.some(point=>point.evidenceId)?'records keep their own positions':checked.space!=='object'?'not an object scene':'';
     if(!fitSkipped){
      try{
       setStages(current=>advanceStage(current,'fit','active','separating the picture\'s subject'));update({stage:'geometry',message:'Separating the reference picture\'s subject from its background'});
       const [{analyseReference,workerFitCompute},{fitToReference}]=await Promise.all([import('../../../components/nodeEngine/fit/analyseReference'),import('../../../components/nodeEngine/fit/fitToReference')]);
       const analysis=await analyseReference({mime:picture!.mime,data:picture!.data,label:picture!.label},controller.signal);controller.signal.throwIfAborted();
       fitted=await fitToReference({spec:checked,scene:built,reference:analysis,maxNodes:run.maxNodes,signal:controller.signal,compute:workerFitCompute(controller.signal),
        build:next=>activeLive.finish(next,resolvedIds,controller.signal,true),
        onStage:step=>{update({stage:'geometry',message:step.message});setStages(current=>step.stage==='paint'?advanceStage(advanceStage(current,'fit','done',current.find(item=>item.key==='fit')?.detail||''),'paint','active','projecting'):advanceStage(current,'fit','active',step.pass?`pass ${step.pass}/${step.passes}${step.iou!==undefined?` · IoU ${step.iou.toFixed(3)}`:''}`:step.message));}});
       controller.signal.throwIfAborted();if(liveOwner.current!==activeLive)return;
       lastFit=fitted.report;const report=fitted.report;
       setStages(current=>advanceStage(advanceStage(current,'fit','done',fitStageDetail(report)),'paint','done',`${report.painted.toLocaleString()} of ${report.surface.toLocaleString()} nodes`));
      }catch(error){controller.signal.throwIfAborted();fitSkipped=error instanceof Error?error.message.replace(/\.$/,''):'the fit could not run';fitted=null;}
     }
     if(fitSkipped)setStages(current=>advanceStage(advanceStage(current,'fit','skipped',fitSkipped),'paint','skipped',fitSkipped));
    }
    const shownSpec=fitted?.spec??checked,shownScene=fitted?.scene??built;
    // Measured on the model's own scene, which is what a review or refinement sends back (fit parts excluded).
    lastContact.current=built.contact?{key:JSON.stringify(shownSpec),report:built.contact}:null;
    // Geometry that is read again arrives at once: its times say nothing about the build.
    if(liveIsNew.current&&!attach)arrivalLog.current={scene:built,parts:[...activeLive.arrivals],startedAt:activeLive.startedAt,finishedAtMs:Math.round(activeLive.elapsedMs())};
    setLiveBuild(null);
    if(targetId){
     builtScenesCache.current.set(targetId,{specKey:JSON.stringify(shownSpec),scene:shownScene});
     currentHistory=refineConstructInScene(currentHistory,targetId,checked,checked.title);
     if(fitted)currentHistory=refineConstructInScene(currentHistory,targetId,fitted.spec,checked.title);
     setSceneHistory(currentHistory);
     completedScene=await rebuildComposedHistory(currentHistory,controller.signal)||built;
     // The next message keeps refining the same construct (owner, 22 Nov: follow-ups must not rewrite it from scratch).
     setRefining(true);if(pass>=lastPass&&!checked.points.some(point=>point.evidenceId))setRequest('');
    }else if(run.adding&&currentHistory.present.constructs.length){
     targetId='construct-'+crypto.randomUUID().slice(0,12);
     const nextHistory=addConstructToScene(currentHistory,{constructId:targetId,label:checked.title,spec:checked});
     if(nextHistory===currentHistory)throw Error(`A scene can hold up to ${MAX_COMPOSED_CONSTRUCTS} constructs. Remove one before adding another.`);
     builtScenesCache.current.set(targetId,{specKey:JSON.stringify(checked),scene:built});
     currentHistory=nextHistory;
     setSceneHistory(currentHistory);completedScene=await rebuildComposedHistory(currentHistory,controller.signal)||built;
     setAddingConstruct(false);if(!checked.points.some(point=>point.evidenceId)){setRefining(true);setRefiningConstructId(targetId);}setNote(`Added “${checked.title}” to this scene. Existing constructs are unchanged.`);
    }else{
     setAddingConstruct(false);
     runScene.current=shownScene;if(!show(shownScene,'',shownSpec,run.refining||run.pass>0))return;
     targetId='construct-'+sceneIdentity.current.slice(0,24);
     builtScenesCache.current.set(targetId,{specKey:JSON.stringify(shownSpec),scene:shownScene});
     currentHistory=createSceneHistoryFromConstruct({constructId:targetId,label:checked.title,visible:true,locked:false,offset:[0,0,0],scale:1,spec:checked},checked.title);
     if(fitted)currentHistory=refineConstructInScene(currentHistory,targetId,fitted.spec,checked.title);
     setSceneHistory(currentHistory);completedScene=shownScene;setCoordinateSpace(coordinates);
     // Follow-up messages refine an object construct; leaving Refining (its ×) starts a new scene. A record scene
     // stays in build mode: a new subject typed over records must not be grafted onto them.
     // The sent prompt is cleared, as in a chat composer, so Enter cannot resend the build text as a refinement.
     if(!shaping&&!checked.points.some(point=>point.evidenceId)){setRefining(true);if(pass>=lastPass)setRequest('');}
    }
    completed=true;keepFinished(mine);lastSpec=shownSpec;setSourceBlock(null);setApprovedExclusions([]);
    setStages(current=>advanceStage(pass?advanceStage(current,'detail',pass>=lastPass?'done':'active',`${pass}/${run.reviews} reviews`):current,'final','done',`${sceneCount(shownScene).toLocaleString()} nodes${built.contact?` · ${contactDetail(built.contact)}`:''}`));
    currentMemoryIds=Array.isArray(body.memoryRecordIds)?body.memoryRecordIds:currentMemoryIds;
    liveBuildReads.current=currentMemoryIds;setUsedEvidence(resolvedIds);setUsedMemoryIds(currentMemoryIds);setUsedModel(run.model);setUsedEffort(run.effort);setUsedRequest(run.request);setUsedAttachment(given.length?attached??given[0]:null);
    // A new picture is this build's reference; a refinement without one keeps the picture its geometry came from.
    setUsedReference(current=>picture?{title:buildInputFiles.get(picture)?.name||picture.label,image:picture}:fullPreviousSpec&&(run.refining||targetConstruct)?current:null);
    activeLive.dispose();live=null;liveOwner.current=null;
    if(pass<lastPass)update({stage:'geometry',message:'Completed checkpoint · preparing visual review'});
    else if(run.reviews&&!resume)setNote(`Build and ${run.reviews} visual review${run.reviews===1?'':'s'} finished. Review the result; each pass is available through Undo. Save when ready.`);
    else if(run.useMemory)setNote(`${resolvedIds.length} model-eligible source records supplied.${run.exclusions.length?` ${run.exclusions.length} excluded records stayed on the map and were not sent to the model. No map screenshot was sent.`:''} Missing evidence stays missing.`);
    // Say what the refinement kept, read from the result (owner, 22 Nov: refinements should keep the original).
    if(fullPreviousSpec&&!shaping&&(run.refining||targetConstruct)){const report=describePartChanges(partChanges(fullPreviousSpec,checked));setNote(current=>current?`${report} ${current}`:report);}
    // Values the model set just outside a shape's limits, and a scene over the node budget (scaled to fit), were
    // corrected by the server and named, not discarded (27 Nov 2026).
    const adjusted=Array.isArray(body.adjustments)?(body.adjustments as unknown[]).filter((item):item is string=>typeof item==='string'):[];
    if(adjusted.length)setNote(current=>`${current?`${current} `:''}The app corrected ${adjusted.length} out-of-range value${adjusted.length===1?'':'s'} in the model's reply: ${adjusted.slice(0,3).join('; ')}${adjusted.length>3?'; and more':''}.`);
    // The fit to the reference, last, so the review and refinement notes above never replace it.
    if(fitted)setNote(current=>`${current?`${current} `:''}${fitNote(fitted!.report)}`);
    else if(fitSkipped)setNote(current=>`${current?`${current} `:''}The construct was not fitted to the reference picture: ${fitSkipped}.`);
    else if(!picture&&fullPreviousSpec&&(fullPreviousSpec.paint||fullPreviousSpec.parts.some(part=>part.id.startsWith(FIT_PART_PREFIX))))setNote(current=>`${current?`${current} `:''}The earlier fit to the reference picture was not redone because the picture is no longer attached; attach it again to fit this version.`);
    // Floating pieces, once the last pass has run (an earlier review pass sends them to the next one instead).
    const contactText=pass>=lastPass?contactNote(built.contact,checked.units):'';
    if(contactText)setNote(current=>`${current?`${current} `:''}${contactText}`);
    const told=runNotes(body,resume,changedRecords,unkept);if(told)setNote(current=>`${current}${told}`.trim());
   }
  }catch(reason){
   const ended=reason as {interrupted?:boolean;sameConversation?:boolean;withdrawn?:boolean;lost?:boolean;stopped?:boolean};
   const mine=runJob.current,message=reason instanceof Error?reason.message:'The scene could not be written.';
   if(mine?.owned&&!controller.signal.aborted&&!ended.lost)buildEndedOnScreen(mine.id,{state:ended.interrupted?'interrupted':mine.received?'done':'failed',error:message});
   if(mine?.owned&&!controller.signal.aborted&&ended.interrupted){
    keepPartial=Boolean(live?.chunks.length);
    setOffer({kind:'interrupted',id:mine.id,input:currentInput,text:`${message} ${live?.chunks.length?`The ${live.chunks.length===1?'part':`${live.chunks.length} parts`} received so far ${live.chunks.length===1?'is':'are'} on the map; this is not a finished scene.`:'No geometry had arrived.'} ${ended.sameConversation?'Continue goes on in the same model conversation':'Continue starts it again from your request'} and uses your Codex plan.`});
    return;
   }
   if(mine?.owned&&ended.withdrawn){setOffer({kind:'withdrawn',id:mine.id,text:message});return;}
   if(mine?.owned&&(ended.lost||mine.received&&!completed)&&(!controller.signal.aborted||(controller.signal.reason as {message?:string}|undefined)?.message==='Stopped')){
    setOffer({kind:'waiting',id:mine.id,input:currentInput,text:ended.lost?message:controller.signal.aborted?'Stopped. The scene that the model wrote is kept with this map.':`${message} The scene that the model wrote is kept with this map.`});
    if(ended.lost)buildHidden(mine.id);
    return;
   }
   // It ended on the server too: the reason is on the screen, and nothing is left to go on from.
   if(mine?.owned&&resume&&!controller.signal.aborted&&!mine.received)void removeBuild(mine.id);
   if(ended.stopped){setNote('Stopped. The previous completed scene is preserved.');return;}
   const blocked=nodeBuildSourceBlockSchema.safeParse((reason as {sourceBlock?:unknown})?.sourceBlock);
   if(blocked.success){setSourceBlock(blocked.data);setApprovedExclusions([]);}
   if(!controller.signal.aborted){setProblem(message+(completed&&!(reason instanceof Error&&reason.message.includes('preserved'))?' Your last completed scene is preserved.':''));const rejected=(reason as {diagnostic?:{preview?:string}})?.diagnostic?.preview;if(rejected)setDiagnostic(rejected);}
   else if(controller.signal.reason instanceof Error&&controller.signal.reason.name!=='AbortError')setProblem(controller.signal.reason.message);
   // Clearing the map aborts the run too; its own note ("Cleared…") must not be replaced by "Stopped…".
   else if((controller.signal.reason as {message?:string}|undefined)?.message!=='Cleared')setNote(completed?'Stopped. Your last completed pass is preserved and can be saved.':'Stopped. The previous completed scene is preserved.');
  }finally{
   if(!keepPartial){live?.dispose();liveOwner.current=null;setLiveBuild(null);}
   runJob.current=null;runStarted.current=null;attachedRun.current=false;setOnServer(false);
   if(!completed&&!keepPartial)onSceneActive(Boolean(scene),!mapNodes.length&&scene?sceneCount(scene):0,0);
   setCycleLabel('');setRunning(false);if(owner.current===controller)owner.current=null;
  }
 };
 /** The finished scene is on this map: the server keeps it until it is saved, cleared or replaced. */
 const keepFinished=(job:{id:string;owned:boolean})=>{if(!job.owned)return;takeBuild(job.id);heldJob.current=job.id;};
 /** What the person must know about a run that this screen did not see from start to end. */
 const runNotes=(body:{note?:unknown;kept?:unknown},resume:BuildRunInput|undefined,changed:number,unkept:string)=>[
  typeof body.note==='string'?body.note:'',
  changed?`${changed===1?'One record':`${changed} records`} that this Build used changed since it started; the scene shows ${changed===1?'it':'them'} as ${changed===1?'it was':'they were'}.`:'',
  resume&&resume.run.reviews>resume.run.pass?`${resume.run.reviews-resume.run.pass===1?'One visual review':`${resume.run.reviews-resume.run.pass} visual reviews`} did not run, because a review needs this map on the screen.`:'',
  body.kept===false?`${unkept||'This computer could not store the Build'}, so this scene is here only while the app is open. Make room, then save it.`:''].filter(Boolean).map(text=>` ${text}`).join('');
 // The Build of this tab that a reload, another feature or a closed window left: this screen attaches to it. The tab's own
 // scene comes first, because a refinement changes that scene. Nothing here starts a model.
 const attachedFound=useRef('');
 useEffect(()=>{
  if(!foundBuild||running||accessBlocked||restoreGate!=='allowed')return;
  const id='view' in foundBuild?foundBuild.view.job.id:foundBuild.id;if(attachedFound.current===id)return;
  if(!('view' in foundBuild)){attachedFound.current=id;setOffer({kind:'withdrawn',id,text:foundBuild.withdrawn});onOpen();return;}
  const {view}=foundBuild,run=runOf(view),restores=Boolean(initialDraft?.construct);
  if(isBuildTaken(id)&&view.job.state==='done'){attachedFound.current=id;heldJob.current=id;return;}
  if(restores&&!scene&&!problem||run.shaping&&!mapNodes.length)return;
  attachedFound.current=id;onOpen();
  void buildWithModel({job:view.job,run,body:view.body});
 },[foundBuild,running,accessBlocked,restoreGate,scene,problem,mapNodes.length]);
 const continueOffer=async()=>{
  if(!offer?.input||running)return;
  const {id,input,kind}=offer;setProblem('');
  if(kind==='interrupted'){
   setRunning(true);progressUpdate({stage:'preparing',message:'Checking the sources of this Build'});
   try{input.job={id,startedAt:(await continueBuild(id)).job.startedAt};}
   catch(error){setRunning(false);const withdrawn=(error as {status?:number}).status===403,text=error instanceof Error?error.message:'This Build could not go on.';if(withdrawn){dropPartial();setOffer({kind:'withdrawn',id,text});}else setProblem(text);return;}
  }
  await buildWithModel(input);
 };
 // What the Build made so far exists only there: Remove asks once, and says so when the server still keeps it.
 const [removing,setRemoving]=useState(false);
 useEffect(()=>setRemoving(false),[offer]);
 const removeOffer=async()=>{if(!offer)return;if(offer.kind!=='withdrawn'&&!removing){setRemoving(true);return;}
  if(!await removeBuild(offer.id)){setRemoving(false);setProblem('This Build could not be removed: the app\u2019s server did not answer. Try again.');return;}
  setProblem('');setOffer(null);dropPartial();onSceneActive(Boolean(scene),!mapNodes.length&&scene?sceneCount(scene):0,0);setNote('');composer.current?.focus();};
 const heavy=async(job:Parameters<typeof buildInBackground>[0])=>{
  if(job.kind==='spec'&&sceneHistoryRef.current.present.constructs.some(c=>c.capture)&&!canAddConstruct())return;
  const controller=new AbortController();owner.current=controller;setLibraryOpen(false);setRunning(true);setProblem('');progressUpdate({stage:'geometry',message:'Constructing geometry'});
  try{
   const built=await buildInBackground(job,controller.signal);if(controller.signal.aborted)return;
   if(job.kind==='spec'&&sceneHistory.present.constructs.some(c=>c.capture)){
    if(!canAddConstruct())return;
    const cid='construct-'+crypto.randomUUID(),next=addConstructToScene(sceneHistoryRef.current,{constructId:cid,label:job.spec.title,spec:job.spec});
    builtScenesCache.current.set(cid,{specKey:JSON.stringify(job.spec),scene:built});setSceneHistory(next);
    await rebuildComposedHistory(next,controller.signal);setAddingConstruct(false);setNote('Added beside the retained capture. Capture bytes are not sent to a model.');return;
   }
   show(built,'',job.kind==='spec'?job.spec:null,false,job.kind==='cloth'?{version:1,translator:'cloth'}:job.kind==='rna'?job.recipe:null);
   if(job.kind==='spec'){
    const cid='construct-'+sceneIdentity.current.slice(0,24);
    builtScenesCache.current.set(cid,{specKey:JSON.stringify(job.spec),scene:built});
    setSceneHistory(createSceneHistoryFromConstruct({constructId:cid,label:job.spec.title,visible:true,locked:false,offset:[0,0,0],scale:1,spec:job.spec},job.spec.title));
   }
  }
  catch(reason){setProblem(reason instanceof Error?reason.message:'That scene could not be built.');}
  finally{setRunning(false);owner.current=null;}
 };
 const importCapture=async(file:File)=>{
  if(!canAddConstruct())return;
  const controller=new AbortController();owner.current=controller;setRunning(true);setProblem('');setLibraryOpen(false);
  progressUpdate({stage:'sources',message:'Reading capture header'});
  try{
   const header=await readCaptureFile(file,controller.signal);
   if(header.count>200_000_000)throw Error('Captures are limited to 200 million splats. No file was uploaded.');
   progressUpdate({stage:'sources',message:'Keeping the complete capture original'});
   const original=await retainOriginal(file,controller.signal);controller.signal.throwIfAborted();
   const capture=splatCaptureSchema.parse({originalId:original.id,sha256:original.sha256,bytes:original.bytes,name:original.name,format:header.format,splatCount:header.count,bounds:header.bounds,orient:defaultCaptureOrient(header)});
   const id='capture-'+crypto.randomUUID();
   if(!canAddConstruct())return;
   setSceneHistory(previous=>addConstructToScene(previous,{constructId:id,label:file.name.slice(0,160),capture}));
   setSaveState('unsaved');setAddingConstruct(true);setRefining(false);setRefiningConstructId(null);setNeedsModel(false);
   setNote(`${file.name} is retained as a capture construct. Save to Unified Memory to keep this scene. Its complete file stays local and is drawn here as sampled splats. Captures are excluded from CAD and mesh exports.`);
   onOpen();
  }catch(error){if(!controller.signal.aborted)setProblem(error instanceof Error?error.message:'This capture could not be imported.');else setNote('Capture import stopped. No scene construct was added.');}
  finally{if(owner.current===controller){owner.current=null;setRunning(false);}}
 };
 const readFile=async(file?:File)=>{
  if(!file||running)return;
  setProblem('');
  if(splatFormatOf(file.name)){await importCapture(file);return;}
  if(file.size>MAX_FILE_BYTES){setProblem('That file is over 60 MB.');return;}
  const name=file.name,lower=name.toLowerCase();
  if(file.type.startsWith('image/')||/\.(png|jpe?g|webp|gif|heic|heif)$/.test(lower)){await takeImage(file);return;}
  try{
   if(lower.endsWith('.obj')){const {mesh,skipped}=parseObj(await file.text());await heavy({kind:'mesh',mesh,name});if(skipped)setNote(`${skipped} malformed faces were left out.`);return;}
   if(lower.endsWith('.stl')){await heavy({kind:'mesh',mesh:parseStl(await file.arrayBuffer()),name});return;}
   const text=await readableText(file);
   if(text===null){setProblem(`Build can't use ${name}. ${USABLE_FILES}`);return;}
   if(!text.trim()){setProblem(`${name} is empty.`);return;}
   if(lower.endsWith('.dbn')){
    await heavy({kind:'rna',recipe:{version:1,translator:'rna',name,...readRnaReferenceFile(text)}});return;
   }
   const sequence=readSequence(text);
   if(sequence){await heavy({kind:'rna',recipe:{version:1,translator:'rna',name,sequence}});return;}
   if(lower.endsWith('.json')){
    let value:unknown;try{value=JSON.parse(text);}catch{setProblem('That JSON file can\'t be read.');return;}
    const match=matchScene(value,name,name);if(match){show(match);return;}
    const written=nodeSceneSpecSchema.safeParse(value);if(written.success){await heavy({kind:'spec',spec:written.data});return;}
   }
   const next:Attached={id:name,title:name,text:wholeLineExcerpt(text,MAX_EVIDENCE_TEXT)};buildInputFiles.set(next,file);setAttached(next);
   // A table drawn straight from the file has that file as its input, so Save keeps it with the construct.
   if(/\.(csv|tsv)$/.test(lower)){const table=tableScene(text,name);if(table&&show(table,'',null,false,{version:1,translator:'table',name:name.slice(0,400)})){setUsedAttachment(next);setNote(`${name} also stays attached, so a model can use it if you ask for something else.`);return;}}
   setNote(`${name} is attached${text.length>next.text.length?`. A model reads its first ${next.text.length.toLocaleString()} characters; Save keeps the complete file`:''}. Describe what to build from it.`);
  }catch(reason){setProblem(reason instanceof Error?reason.message:'That file couldn\'t be read.');}
 };
 const openMatch=async(kind:'passes'|'network')=>{
  setLibraryOpen(false);setRunning(true);setProblem('');
  try{
   const response=await fetch(OPEN_MATCH.path);
   if(!response.ok)throw Error(`StatsBomb answered ${response.status}.`);
   const events=await response.json();
   show(kind==='network'?passNetworkScene(events,OPEN_MATCH.name):matchScene(events,OPEN_MATCH.name),'That match has no passes to draw.');
  }catch(reason){setProblem(`The match couldn't be read. ${reason instanceof Error?reason.message:''}`);}
  finally{setRunning(false);}
 };
 const captures=sceneHistory.present.constructs.flatMap(c=>c.capture?[c.capture]:[]);
 // Timelapse export is offered for engine constructs; map record layouts and capture scenes are not supported yet.
 const timelapsable=Boolean(scene&&!isMapRecordScene(scene)&&!captures.length);
 const canSaveComposed=hasComposedMultiScene&&sceneHistory.present.constructs.length>0;
 const keep=async()=>{
  if(accessBlocked||(!scene&&!canSaveComposed)||(!spec&&!localRecipe&&!canSaveComposed)||saveState==='saving')return;
  const savingIdentity=sceneIdentity.current,controller=new AbortController();owner.current=controller;setSaveState('saving');setProblem('');
  try{
   let savedSpec=spec;
   if(scene?.source==='Records loaded on this Neural Map'&&!canSaveComposed){const current=mapRecordsScene(mapNodes,mapLinks,true);if(current)savedSpec=mapRecordConstruct(current).spec;}
   const groupedMemberIds=[...new Set([...sceneHistory.present.constructs.flatMap(c=>c.memberRecordIds||[]),...Object.keys(sceneHistory.present.nodeOverrides)])].slice(0,200);
   let geometry:{spec:NodeSceneSpec}|{constructVersion:2;snapshot:NodeSceneSnapshot}|{constructVersion:3|4;composedScene:typeof sceneHistory.present};
   if(canSaveComposed)geometry={constructVersion:captures.length?4:3,composedScene:sceneHistory.present};
   else if(savedSpec)geometry={spec:savedSpec};
   else{setRunning(true);progressUpdate({stage:'geometry',message:'Preparing the complete construct for Memory'});geometry={constructVersion:2,snapshot:packedSnapshot||await packSceneInBackground(scene!,localRecipe!,controller.signal)};}
   if(controller.signal.aborted||sceneIdentity.current!==savingIdentity)return;
   const baseTitle=canSaveComposed?sceneHistory.present.title:scene!.title;
   const title=`Node scene, ${baseTitle}`.replace(/:/g,' -');
   const effectiveParents=composedSceneParentRecordIds(sceneHistory.present,[...(layoutRecordIds||[]),...usedMemoryIds,...groupedMemberIds]);
   // F-165: the build's inputs are kept whole in the originals store and attached to this record, so the complete
   // file, not only the excerpt the model read, travels with the construct, its policy and its recovery. An input
   // already kept (a reopened construct, an earlier save) is referenced again, never uploaded twice.
   const keepInput=async(kept:BuildInputOriginal|undefined,file:File|undefined,label:string):Promise<BuildInputOriginal|undefined>=>{
    if(kept||!file)return kept;
    setKept(`Keeping the complete ${label}…`);
    const original=await retainOriginal(file,controller.signal);controller.signal.throwIfAborted();
    return {originalId:original.id,sha256:original.sha256,bytes:original.bytes};
   };
   const attachmentOriginal=usedAttachment?await keepInput(usedAttachment.original,buildInputFiles.get(usedAttachment),`attached file ${usedAttachment.title}`):undefined;
   const pictureOriginal=usedReference?await keepInput(usedReference.original,usedReference.image&&buildInputFiles.get(usedReference.image),'reference picture'):undefined;
   if(controller.signal.aborted||sceneIdentity.current!==savingIdentity)return;
   // A table view is saved only with its complete file; without it the view could not be checked or rebuilt.
   if(localRecipe?.translator==='table'&&!canSaveComposed&&!savedSpec&&!attachmentOriginal)throw Error('The table file is no longer attached, so this view cannot be saved with its original. Attach the file again.');
   const savedAttachment:Attached|null=usedAttachment?{id:usedAttachment.id,title:usedAttachment.title,text:usedAttachment.text,...(attachmentOriginal?{original:attachmentOriginal}:{})}:null;
   const savedReference:UsedReference|null=usedReference?{title:usedReference.title,...(pictureOriginal?{original:pictureOriginal}:{})}:null;
   const originalIds=[...new Set([...captures.map(c=>c.originalId),...(attachmentOriginal?[attachmentOriginal.originalId]:[]),...(pictureOriginal?[pictureOriginal.originalId]:[])])];
   if(savedAttachment!==usedAttachment){if(usedAttachment&&savedAttachment)buildInputFiles.delete(usedAttachment);setUsedAttachment(savedAttachment);setAttached(current=>current===usedAttachment?savedAttachment:current);}
   if(savedReference?.original&&!usedReference?.original)setUsedReference(savedReference);
   const content={...geometry,...(originalIds.length?{originalIds}:{}),title,summary:canSaveComposed?`Composed scene of ${sceneHistory.present.constructs.length} independent constructs.`:savedSpec?.summary||scene!.legend,...(coordinateSpace?{coordinateSpace}:{}),...(canSaveComposed&&groupedMemberIds.length?{layoutRecordIds:groupedMemberIds}:layoutRecordIds?{layoutRecordIds}:{}),request:usedRequest,basis:canSaveComposed?{kind:'illustration' as const,note:'Composed scene with independent constructs; presentation grouping never merges canonical entities.'}:scene!.basis,evidenceIds:usedEvidence,memoryRecordIds:usedMemoryIds,model:usedModel||undefined,effort:usedEffort||undefined,...(savedAttachment?{attachmentExcerpt:savedAttachment}:{}),...(savedReference?.original?{referencePicture:{title:savedReference.title,...savedReference.original}}:{})};
   const expected=keptSpecFromRecord({content});
   if(!expected)throw Error('The complete construct references cannot be saved in this format. No record was changed.');
   saveWatcher.current?.abort();
   const watcher=watchConstructSave({sourceId:`wm_app_data_node-scenes_node-scene:${savingIdentity}`,expected,isCurrent:()=>sceneIdentity.current===savingIdentity,
    verified:pointer=>{dropHeldBuild();savedPointer.current=pointer;onSaved(pointer);if('snapshot' in geometry)setPackedSnapshot(geometry.snapshot);setSaveState('saved');setKept('Saved to Unified Memory. Available in saved constructs.');},pending:setKept,unverified:()=>setSaveState('error')});
   saveWatcher.current=watcher;
   watcher.signal.addEventListener('abort',()=>{if(saveWatcher.current===watcher)saveWatcher.current=null;},{once:true});
   // Memory is the owner. The compatibility UI cache has a 1 MiB item bound;
   // it must not prevent the shared adapter's complete referenced-original path.
   // No second retained construct copy is written to localStorage.
   setKept('Saving to Unified Memory…');
   try{await writeAppMemoryItem('node-scenes',{id:`node-scene:${savingIdentity}`,type:'node_scene',scope:`node-scene:${savingIdentity}`,timestamp:Date.now(),content},{memory:{bodyStorage:'source',record:'node_construct',parentRecordIds:effectiveParents.length?effectiveParents:undefined,labels:['Neural Map','Node scene'],titleFields:['content.title']}},undefined,controller.signal);if(!watcher.signal.aborted)setKept('Kept, and on its way to Unified Memory.');}
   catch(error){watcher.abort();if(saveWatcher.current===watcher)saveWatcher.current=null;throw error;}
  }catch(error){if(!controller.signal.aborted&&sceneIdentity.current===savingIdentity){setSaveState('error');setProblem(error instanceof Error?error.message:'This construct could not be saved.');}}
  finally{if(owner.current===controller){setRunning(false);owner.current=null;if(controller.signal.aborted&&sceneIdentity.current===savingIdentity){setSaveState('unsaved');setKept('Save stopped before verification. Your construct is preserved.');}}}
 };
 const selectedMapNodeTarget=useMemo<SelectedMapNodeEditTarget|null>(()=>{
  if(!selectedEntity)return null;
  const canonicalId=String(selectedEntity.metadata?.canonicalObjectId||selectedEntity.metadata?.worldMemoryNodeId||selectedEntity.id);
  const liveNode=mapNodes.find(n=>mapRecordObjectId(n)===canonicalId||String(n.id)===selectedEntity.id);
  const pos:[number,number,number]=liveNode&&[liveNode.x,liveNode.y,liveNode.z].every(Number.isFinite)?[Number(liveNode.x),Number(liveNode.y),Number(liveNode.z)]:baseMapPositions.current.get(canonicalId)||[0,0,0];
  const anchor=sourceMetadataAnchor(selectedEntity.metadata);
  return {objectId:canonicalId,label:selectedEntity.name,position:pos,isDataPositioned:Boolean(anchor.coordinate)};
 },[selectedEntity,mapNodes]);
 const loadedCanonicalRecordIds=useMemo(()=>{
  const ids:string[]=[];
  for(const id of mapRecordIds){if(ids.length===200)break;ids.push(id);}
  return ids;
 },[mapRecordIds]);
 // Build rests as one line: its name, the message box, the model and Build. Touching it opens the rest (owner, 18 Dec
 // 2026); work in progress, an attachment, a question or a construct of its own keeps it open.
 const canReplaySceneEdit=canUndoScene(sceneHistory)||canRedoScene(sceneHistory);
 const oneLine=open&&!engaged&&!running&&!libraryOpen&&!expandedPrompt&&!placementOpen&&!timelapseOpen&&!needsModel&&!problem&&!note&&!diagnostic&&!sourceBlock&&!offer&&!attached&&!reference&&!refining&&!addingConstruct&&!canReplaySceneEdit&&!request.trim()&&!captures.length&&(scene?isMapRecordScene(scene)&&!canSaveComposed:!spec);
 useLayoutEffect(()=>{if(open&&visible)fitComposerRef.current();},[oneLine]);
 // A check keeps the island's last place and form; its words and buttons are seen only when it lasts (loadingSkeleton.css).
 if(accessBlocked)return <section ref={islandRef} className="node-studio" data-open data-line={accessPending&&lastIsland.line||undefined} style={{...(accessPending&&lastIsland.height?{minHeight:lastIsland.height}:{}),...(visible?{}:{display:'none'})}} aria-label="Build"><header><h2><Boxes size={16}/>Build</h2></header><p className={accessPending?'ge-late':undefined} role="status">{accessBlocked}</p>{problem&&<p role="alert">{problem}</p>}<div className={accessPending?'node-studio-access ge-late':'node-studio-access'}><button type="button" className="ge-btn" disabled={running} onClick={()=>{const saved=savedPointer.current;if(saved)void openKept({id:saved.recordId,sourceId:saved.sourceId,namespace:saved.namespace});else if(restoreGate==='blocked')setRestoreAttempt(value=>value+1);else recheckSavedAccess();}}>Retry source access</button><button type="button" className="ge-btn" onClick={clear}>Clear from this map</button></div></section>;
 return <>
  <NeuralBuildPresentation showNames={showNames} onNamedScene={onNamedScene} engine={engine} scene={liveBuild?liveContext:scene} run={liveBuild} runEnded={Boolean(liveBuild)&&!running} mapNodes={mapNodes} captures={captureScenes} sourceCoordinates={coordinateSpace==='map'} cloth={localRecipe?.translator==='cloth'} tactics={localRecipe?.translator==='tactics'} cameraLocked={cameraLocked} presentationId={sceneIdentity.current} newConstruct={liveIsNew.current} frameOnOpen={openFrame} open={visible} onReady={value=>{presentedScene.current=value;}} onDraw={(count,label,links,reused)=>{onSceneActive(Boolean(scene||liveBuild||captureScenes.length),count,links);if(scene&&!liveBuild)setDrawnCount({scene,count:count+reused});if(liveBuild&&running)progressUpdate({stage:'placing',message:`Placed ${label}`,nodeCount:count});}} onFailure={message=>{setProblem(message);owner.current?.abort(new DOMException('Detached','AbortError'));}} onOpenRecord={objectId=>openWindow('files','Unified Files',{objectId})} stageRef={stageRef}/>
  <section ref={islandRef} className="node-studio" style={visible?undefined:{display:'none'}} onScroll={event=>markMoreBelow(event.currentTarget)} data-open={open||undefined} data-line={oneLine||undefined} onFocusCapture={event=>{if(event.target===composer.current)setEngaged(true);}} data-expanded-prompt={expandedPrompt||undefined} data-placing={(placementOpen&&savedPointer.current)?'':undefined} data-dropping={dropping||undefined} {...dropZone} aria-label="Build" onKeyDown={event=>{if(event.key==='Escape'&&open){event.stopPropagation();onClose();}if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'&&open&&!running){if(!(isHTMLElement(event.target)&&event.target.closest('input,textarea,[contenteditable=true]'))){event.preventDefault();applySceneEdit(prev=>event.shiftKey?redoSceneEdit(prev):undoSceneEdit(prev));}}}}>
  {!open?<button ref={island} type="button" className="node-build-island" onClick={()=>{setEngaged(true);onOpen();}}><Boxes size={17}/><strong>Build</strong><span role={running?'status':undefined}>{running?`${elapsed}s · ${liveBuild?`${liveBuild.validator.count.toLocaleString()} nodes · `:''}${progress.message}`:scene?scene.title:captureScenes.length?captureScenes.map(item=>item.title).join(' + '):'Describe a construct or a data view…'}</span><ChevronUp size={15}/></button>:<>
  <header><h2><Boxes size={16}/>Build</h2><p>{liveBuild?.header?.title||(canSaveComposed?sceneHistory.present.title:scene?.title)||''}</p>{((scene&&(spec||localRecipe))||canSaveComposed||dataExport||timelapsable)&&<div className="node-build-save">{saveState==='saved'&&savedPointer.current&&<button type="button" className="ge-btn ge-btn-small" aria-expanded={placementOpen} title="Place this construct on World Map at a source record's recorded place or a place you choose" onClick={()=>setPlacementOpen(value=>!value)}><Globe2 size={13}/><span>Place on World Map</span></button>}{((scene&&(spec||localRecipe))||canSaveComposed)&&<><span role="status">{saveState==='saved'?'Saved':saveState==='saving'?'Saving…':saveState==='error'?'Save failed':'Unsaved · this session'}</span><button type="button" className="ge-btn ge-btn-small" aria-label="Save to Unified Memory" data-action-state={saveState==='saved'?'done':undefined} aria-busy={saveState==='saving'||undefined} disabled={running||Boolean(liveBuild)||saveState==='saving'||saveState==='saved'} onClick={()=>void keep()}><ActionStateIcon state={saveState==='saving'?'busy':saveState==='saved'?'done':'idle'}><Save size={13}/></ActionStateIcon><span>Save to Unified Memory</span></button></>}{(exportable.length>0||dataExport||timelapsable)&&<select className="ge-btn ge-btn-small node-build-export" aria-label={exportable.length?'Export for 3D printing or CAD':dataExport?'Export data nodes':'Export'} value="" disabled={running} onChange={event=>{const kind=event.target.value;event.target.value='';if(kind==='timelapse')setTimelapseOpen(true);else if(kind==='csv')void exportDataNodes();else if(kind)void exportNow(kind as BuildExportKind);}}><option value="">Export…</option>{exportable.length>0&&BUILD_EXPORTS.map(item=><option key={item.kind} value={item.kind}>{item.label}</option>)}{dataExport&&<option value="csv">CSV · data nodes with evidence IDs</option>}{timelapsable&&<option value="timelapse">Timelapse · MP4 or GIF…</option>}</select>}</div>}<button type="button" aria-label={oneLine?'Open Build':'Collapse Build'} title={oneLine?'Model, agents, limits, scene parts and saved constructs':undefined} onClick={oneLine?()=>{setEngaged(true);composer.current?.focus();}:onClose}>{oneLine?<ChevronUp size={16}/>:<ChevronDown size={17}/>}</button></header>
  {timelapseOpen&&scene&&timelapsable&&!libraryOpen&&<Suspense fallback={<p className="node-studio-note" role="status">Opening timelapse export…</p>}><TimelapsePanel scene={scene} captures={captureScenes.length} simulation={localRecipe?.translator==='cloth'} timedArrivals={arrivalLog.current?.scene===scene} running={running} status={timelapse} onExport={options=>void exportTimelapse(options)} onSave={()=>void saveTimelapseFile()} onOpenRecord={objectId=>openWindow('files','Unified Files',{objectId})} onClose={()=>setTimelapseOpen(false)}/></Suspense>}
  {placementOpen&&savedPointer.current&&<Suspense fallback={<p className="construct-placement construct-placement-opening" role="status">Opening placement…</p>}><ConstructPlacementPanel recordId={savedPointer.current.recordId} title={(liveBuild?.header?.title||(canSaveComposed?sceneHistory.present.title:scene?.title)||'Construct').slice(0,160)} sourceRecordIds={sourceIds} onClose={()=>setPlacementOpen(false)}/></Suspense>}
  {captures.length>0&&!libraryOpen&&<p className="node-capture-status" role="status">{`${captures.length} retained capture${captures.length===1?'':'s'}${captureScenes.length?` · ${captureScenes.reduce((sum,item)=>sum+(item.cloud?.part.length||0),0).toLocaleString()} splats drawn${captureDetail(captureScenes)}`:''}${captureNote?` · ${captureNote}`:''}`}. Captures are excluded from CAD and mesh exports and are never sent to a model.{captures.some(c=>c.bytes>ORIGINAL_MAX_BYTES)?' Backup archives currently omit captures over 32 MiB; keep a separate copy.':''}</p>}
  {running&&<div className="node-build-live" role="status"><span className="node-build-pulse"/><strong>{progress.message}</strong>{cycleLabel&&<small>{cycleLabel}</small>}<time>{elapsed}s</time>{progress.sourceCount!==undefined&&<small>{progress.sourceCount} sources</small>}{progress.characters!==undefined&&<small>{progress.characters.toLocaleString()} characters received</small>}{stages.length>0&&<ol className="node-build-stages" aria-label="Build stages">{stages.map(item=><li key={item.key} data-state={item.state}><strong>{item.label}</strong>{item.detail&&<span>{item.state==='skipped'?`skipped: ${item.detail}`:item.detail}</span>}</li>)}</ol>}<details><summary>Updates</summary><ol>{updates.map((update,index)=><li key={index}>{update}</li>)}</ol></details></div>}
  {!running&&libraryOpen&&<section className="node-build-library" aria-label="Construct library">
   <div className="node-library-heading"><button type="button" className="node-library-back" onClick={()=>{setLibraryOpen(false);requestAnimationFrame(()=>composer.current?.focus());}}><ArrowLeft size={14}/>Back to Build</button><span>Choose a starting point</span></div>
   <div className="node-library-tabs" role="tablist" aria-label="Construct collections" onKeyDown={event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?'examples':event.key==='End'?'saved':libraryTab==='examples'?'saved':'examples';setLibraryTab(next);event.currentTarget.ownerDocument.getElementById(libraryId+'-'+next+'-tab')?.focus();}}}><button type="button" role="tab" id={libraryId+'-examples-tab'} aria-selected={libraryTab==='examples'} tabIndex={libraryTab==='examples'?0:-1} aria-controls={libraryId+'-examples'} onClick={()=>setLibraryTab('examples')}>Examples</button><button type="button" role="tab" id={libraryId+'-saved-tab'} aria-selected={libraryTab==='saved'} tabIndex={libraryTab==='saved'?0:-1} aria-controls={libraryId+'-saved'} onClick={()=>setLibraryTab('saved')}>Saved{keptScenes.length?` · ${keptScenes.length}`:''}</button></div>
   <div className="node-studio-stage">
   {libraryTab==='examples'?<div role="tabpanel" id={libraryId+'-examples'} aria-labelledby={libraryId+'-examples-tab'}>
    <p className="node-library-description">Free local examples. Each names what its geometry represents.</p>
    <fieldset className="node-studio-examples" disabled={running}>
     <button type="button" onClick={()=>show(rnaScene(EXAMPLE_RNA,'Human beta-globin, start of the coding sequence'),'',null,false,{version:1,translator:'rna',sequence:EXAMPLE_RNA,name:'Human beta-globin, start of the coding sequence'})}><b>mRNA</b><span>Human beta-globin: read and folded, base by base</span></button>
     <button type="button" disabled={running} onClick={()=>void openMatch('network')}><b>Soccer, how they really played</b><span>Who combined with whom in the 2018 World Cup final</span></button>
     <button type="button" disabled={running} onClick={()=>void openMatch('passes')}><b>Soccer, every pass</b><span>All passes of that final, one dot each</span></button>
     <button type="button" onClick={()=>show(tacticsScene([4,3,3],[4,4,2],'4-3-3 against 4-4-2'),'',null,false,{version:1,translator:'tactics',home:[4,3,3],away:[4,4,2],name:'4-3-3 against 4-4-2'})}><b>Soccer tactics</b><span>4-3-3 against 4-4-2, on a true-scale pitch</span></button>
     <button type="button" onClick={()=>void heavy({kind:'spec',spec:rubberDuckSpec()})}><b>Rubber duck</b><span>A small object: about 1,000 nodes</span></button>
     <button type="button" onClick={()=>void heavy({kind:'spec',spec:softCanopyTreeSpec()})}><b>Gaussian splats</b><span>A tree whose canopy is soft, sorted splats</span></button>
     <button type="button" onClick={()=>void heavy({kind:'spec',spec:f22Spec()})}><b>F-22 outline</b><span>A large object: about 100,000 nodes</span></button>
     <button type="button" onClick={()=>void heavy({kind:'spec',spec:turbofanSpec()})}><b>3D object</b><span>A turbofan engine, built part by part</span></button>
     <button type="button" onClick={()=>void heavy({kind:'spec',spec:suspensionBridgeSpec()})}><b>3D structure</b><span>A suspension bridge, and how its load travels</span></button>
     <button type="button" onClick={()=>void heavy({kind:'cloth'})}><b>3D simulation</b><span>A cloth falling over a sphere, computed step by step</span></button>
     {mapNodes.length>0&&<button type="button" onClick={()=>show(mapRecordsScene(mapNodes,mapLinks,true))}><b>This map</b><span>{mapNodes.length.toLocaleString()} {mapNodes.length===1?'record, as a node':'records, as nodes'}</span></button>}
    </fieldset>
   </div>:<div role="tabpanel" id={libraryId+'-saved'} aria-labelledby={libraryId+'-saved-tab'} className="node-studio-kept">
    {keptScenes.length?keptScenes.map(item=><button type="button" key={item.id} onClick={()=>void openKept(item)}><Boxes size={15}/><span>{item.title}</span><ChevronRight size={14}/></button>):keptRead==='done'?<p>No saved constructs yet. Save your current work to Unified Memory to reopen it here.</p>:keptRead==='reading'?<p role="status">Reading your saved constructs…</p>:null}
    {keptRead==='failed'&&<ReadProblem onRetry={()=>setKeptTry(count=>count+1)}>{keptScenes.length?'The newest saved constructs could not be read.':'Your saved constructs could not be read. They are safe in Unified Memory.'}</ReadProblem>}
    {keptMore&&<p>These are the newest {keptScenes.length}. Every saved construct is in Unified Files.</p>}
    <button type="button" onClick={()=>openWindow('files','Unified Files',{origin:'node-scenes'})}>All saved constructs in Unified Files ↗</button>
   </div>}
   </div>
  </section>}
  {scene&&!spec&&!localRecipe&&!canSaveComposed&&!running&&!isMapRecordScene(scene)&&<p className="node-studio-note">Saving this view needs its original dataset retained first. Local examples and procedural constructs can be saved to Unified Memory.</p>}
  {!oneLine&&!running&&!problem&&!note&&scene?.source===MAP_RECORDS_SOURCE&&scene.nodes.length>MAX_RECORD_LAYOUT&&
    <p className="node-studio-note">To save a layout, use Filter to narrow this map to {MAX_RECORD_LAYOUT} records or fewer.</p>}
  {(problem||note)&&<p className={problem?'node-studio-problem':'node-studio-note'} role={problem?'alert':'status'}>{problem||note}</p>}
  {offer&&!running&&!needsModel&&<div className="node-studio-confirm node-build-offer" role="group" aria-label="This map's Build"><p role="status">{removing?'Remove what this Build made? It is not saved and cannot come back.':offer.text}</p>
   {removing&&<button type="button" className="ge-btn" onClick={()=>setRemoving(false)}>Keep it</button>}
   {offer.kind!=='withdrawn'&&!removing&&<button type="button" className="ge-btn" onClick={()=>void continueOffer()}>{offer.kind==='interrupted'?'Continue':'Show the scene'}</button>}
   <button type="button" className="ge-btn" onClick={()=>void removeOffer()}>Remove</button></div>}
  {diagnostic&&<details className="node-build-diagnostic"><summary>Inspect rejected model reply</summary><pre>{diagnostic}</pre></details>}
  {sourceBlock&&!running&&!needsModel&&<div className="node-studio-confirm" role="group" aria-label="Model source access"><p>{sourceBlock.blockedIds.length} of {sourceBlock.total} records cannot be sent under the current cloud-model permissions or filters. Keep those records on the map and choose an eligible subset, or change the map filters. Source permissions stay in force.</p><details><summary>Review unavailable records</summary><ul>{sourceBlock.blockedIds.map(id=><li key={id}><button type="button" className="ge-btn ge-btn-small" onClick={()=>openWindow('files','Unified Files',{objectId:id})}>{spec?.points.find(p=>p.evidenceId===id)?.label||'Inspect source record'}</button></li>)}</ul></details><button type="button" className="ge-btn" disabled={sourceBlock.blockedIds.length>=sourceBlock.total||!layoutRecordIds?.length} onClick={()=>{setApprovedExclusions(sourceBlock.blockedIds);setProblem('');setNeedsModel(true);}}>Use {sourceBlock.total-sourceBlock.blockedIds.length} eligible records only</button></div>}
  {needsModel&&<div ref={confirmRef} className="node-studio-confirm" role="group" aria-label="Build with a model">
   {approvedExclusions.length>0&&<p>{sourceBlock!.total-approvedExclusions.length} of {sourceBlock!.total} records selected for this model request. {approvedExclusions.length} excluded records remain on the map; their text and the map screenshot will not be sent.</p>}
   {shapeMode?<p>Arrange {(scene?.nodes.length||mapNodes.length).toLocaleString()} loaded records into a shape. One Codex request designs it{reference?' from your reference picture':''}{evidence.length?' and attachment':''}; no record text or map picture is sent. Every record keeps its type and links. You can return to As connected.</p>:
   <p>The app can't build this exactly, so a model would write the scene. It uses your Codex plan and {agentRuns>1?`runs ${agentRuns+1} times: one plan, then ${agentRuns} builders in parallel (at most 3 at once).`:'runs once.'}{reviewRuns>0?` Then ${reviewRuns} sequential visual audit/correction runs inspect the actual render. Up to ${(agentRuns>1?agentRuns+1:1)+reviewRuns} model calls total, plus their web searches. Stop preserves the last completed pass. No guaranteed quality score.`:''}{useMemory?` It gets the loaded map records and up to ${MAX_MAP_EVIDENCE} additional matching Unified Memory records within the 200-record context limit${evidence.length?' and your attachment':''}, read first without a model under the current map filters.`:evidence.length?' It gets your attachment.':' With no evidence, the result is an illustration, not data.'}</p>}

   <button type="button" className="ge-btn" disabled={!selection||!validBudget} onClick={()=>void buildWithModel()}>Build scene</button>
   <button type="button" className="ge-btn" onClick={()=>setNeedsModel(false)}>Not now</button>
  </div>}
  {/* The composer and its side controls share one body: side by side on a wide stage, so Build
      grows across the map instead of up into it; stacked on a narrow one. */}
  {!libraryOpen&&<div className="node-build-body">
   <footer>
    <label className="node-studio-icon node-studio-file" title="Attach a file, or drop it on Build"><Paperclip size={15}/><input type="file" aria-label="Attach a file" disabled={running} onChange={event=>{void readFile(event.target.files?.[0]);event.target.value='';}}/></label>
    <textarea ref={composer} rows={1} value={request} disabled={running} onPaste={event=>{const file=pastedFile(event.clipboardData?.items);if(file){event.preventDefault();void readFile(file);}}} aria-label="What should the nodes build?" placeholder={addingConstruct?'Describe the new construct to add…':refining?'Describe what to improve in this construct…':oneLine?'Describe a construct or a data view…':'Describe a construct, a data view, or what to explore…'} onChange={event=>setRequest(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();build();}}}/>
    <button type="button" className="node-studio-icon node-compose-expand" aria-label={expandedPrompt?'Reduce prompt editor':'Expand prompt editor'} aria-pressed={expandedPrompt} onClick={()=>{setExpandedPrompt(value=>!value);composer.current?.focus();}}>{expandedPrompt?<Minimize2 size={14}/>:<Maximize2 size={14}/>}</button>
    {reference&&<button type="button" className="node-studio-chip" aria-label="Remove the reference picture" onClick={()=>setReference(null)}><img src={reference.preview} alt="" width={18} height={18} style={{objectFit:'cover',borderRadius:4}}/>Reference<X size={11}/></button>}
    {attached&&<button type="button" className="node-studio-chip" aria-label={`Remove ${attached.title}`} onClick={()=>setAttached(null)}>{attached.title}<X size={11}/></button>}
    <label className="node-studio-toggle"><input type="checkbox" checked={useMemory} disabled={running||Boolean(layoutRecordIds?.length||usedMemoryIds.length)} onChange={event=>setUseMemory(event.target.checked)}/>Use Unified Memory</label>
    {!scene&&!running&&mapNodes.length>0&&<button type="button" className="ge-btn ge-btn-small" onClick={()=>show(mapRecordsScene(mapNodes,mapLinks,true))}>Arrange {mapNodes.length.toLocaleString()} loaded records</button>}
    {(refining||addingConstruct)&&<button type="button" className="node-studio-chip" aria-label="Cancel refine or new construct" title="Leave this mode" onClick={cancelMode}>{addingConstruct?'New construct':refiningConstructId?`Refining: ${sceneHistory.present.constructs.find(c=>c.constructId===refiningConstructId)?.label||'construct'}`:'Refining'}<X size={11}/></button>}
    {spec&&<><button type="button" className="ge-btn ge-btn-small" disabled={running} onClick={()=>{setRefining(true);setAddingConstruct(false);setRequest('');setNote('Refining the current construct. Describe what to change, then press Enter.');composer.current?.focus();}}><WandSparkles size={12}/>Refine</button></>}{scene&&<button type="button" className="node-studio-icon" disabled={running} onClick={clear} aria-label="Clear construct"><Trash2 size={14}/></button>}
    {running?<button type="button" className="node-studio-send ge-composer-send" aria-label="Stop" onClick={()=>stopRun()}><Square size={13}/></button>:<button type="button" className="node-studio-send ge-composer-send" aria-label="Build" disabled={!request.trim()} onClick={build}><ArrowUp size={15}/></button>}
   </footer>
   <div className="node-build-side">
   {!running&&!libraryOpen&&(scene||mapNodes.length>0||sceneHistory.present.constructs.length>0||canReplaySceneEdit)&&<SceneComposerOutliner
    history={sceneHistory}
    selectedMapNode={selectedMapNodeTarget}
    loadedRecordIds={loadedCanonicalRecordIds}
    running={running}
    onCaptureOrientation={(cid,orient)=>applySceneEdit(previous=>orientCaptureInScene(previous,cid,orient))}
    onSelectConstruct={cid=>setSceneHistory(prev=>selectActiveConstruct(prev,cid))}
    onUndo={()=>applySceneEdit(undoSceneEdit)}
    onRedo={()=>applySceneEdit(redoSceneEdit)}
    onTransformConstruct={(cid,patch)=>applySceneEdit(prev=>transformConstructInScene(prev,cid,patch))}
    onAddConstructPreset={(label,presetSpec)=>{
     if(!canAddConstruct())return;
     const cid='construct-'+crypto.randomUUID().slice(0,12);
     applySceneEdit(prev=>addConstructToScene(prev,{constructId:cid,label,spec:presetSpec}));
    }}
    onGroupLoadedRecords={(label,ids)=>{
     if(!canAddConstruct())return;
     const cid='group-'+crypto.randomUUID().slice(0,12);
     applySceneEdit(prev=>groupCanonicalRecordsIntoConstruct(prev,{constructId:cid,label,memberRecordIds:ids}));
    }}
    onUngroupConstruct={cid=>applySceneEdit(prev=>ungroupConstructInScene(prev,cid,baseMapPositions.current))}
    onEditConstructSpec={(cid,next)=>applySceneEdit(prev=>refineConstructInScene(prev,cid,next))}
    onRemoveConstruct={cid=>applySceneEdit(prev=>removeConstructFromScene(prev,cid))}
    onNewConstruct={()=>{
     if(!canAddConstruct())return;
     setAddingConstruct(true);setRefining(false);setRefiningConstructId(null);setRequest('');
     setNote('Describe a new construct, then press Enter. It is added to this scene; existing constructs stay.');
     composer.current?.focus();
    }}
    onRefineConstruct={construct=>{
     setAddingConstruct(false);
     setRefining(true);
     setRefiningConstructId(construct.constructId);
     setRequest('');
     setNote(`Refining only “${construct.label}”. Other constructs in this scene stay unchanged.`);
     composer.current?.focus();
    }}
    onMoveSelectedNode={pos=>{
     if(!selectedMapNodeTarget)return;
     const orig=baseMapPositions.current.get(selectedMapNodeTarget.objectId)||selectedMapNodeTarget.position;
     applySceneEdit(prev=>moveCanonicalNodePresentation(prev,{objectId:selectedMapNodeTarget.objectId,position:pos,originalPosition:orig,isDataPositioned:selectedMapNodeTarget.isDataPositioned}));
    }}
    onResetSelectedNode={objectId=>applySceneEdit(prev=>resetCanonicalNodePresentation(prev,objectId).history)}
   />}
    <div className="node-build-options"><ReaderResearchControl key={sceneIdentity.current} selectionWorkspace="Neural Map" onSelection={setSelection} initialSelection={selection||undefined} contextLabel="Build model and reasoning" disabled={running}/>
     <label className="node-build-field" title="Split a new construct across parallel model runs. Each builder is one more run of your Codex plan." onClick={openFieldMenu}><span>Agents</span><select aria-label="Parallel builders" value={agents} disabled={running} onChange={event=>setAgents(Number(event.target.value))}>{[1,2,3,4].map(count=><option key={count} value={count}>{count}</option>)}</select><ChevronDown size={13} aria-hidden="true"/></label>
     <label className="node-build-field" title="Optional extra model calls, each inspecting the completed render. Available for one standalone illustration; source-backed maps keep their existing model-use scope." onClick={openFieldMenu}><span>Visual reviews</span><select aria-label="Visual review passes" value={reviewRuns} disabled={running||!canReview} onChange={event=>setVisualReviews(Number(event.target.value))}><option value={0}>Off</option><option value={1}>1 pass</option><option value={3}>3 passes</option></select><ChevronDown size={13} aria-hidden="true"/></label>
     <label className="node-build-field"><span>Node limit</span><GroupedDigitsInput aria-label="Node limit" title="From 100 to 10,000,000 nodes" value={nodeBudget} disabled={running} onDigits={setNodeBudget}/></label>
    </div>
    {/* The count and the library share the column's last row, level with the composer's own actions. */}
    {(liveBuild||scene||!running)&&<div className="node-build-foot">
     {liveBuild?<span className="node-build-count">{liveBuild.validator.count.toLocaleString()} nodes received · provisional</span>:scene&&<span className="node-build-count" title={drawnCount?.scene===scene&&drawnCount.count<sceneCount(scene)?`${(sceneCount(scene)-drawnCount.count).toLocaleString()} more nodes lie inside other solids and are not drawn.`:undefined}>{(drawnCount?.scene===scene?drawnCount.count:sceneCount(scene)).toLocaleString()} nodes{sceneEdges(scene)?` · ${sceneEdges(scene).toLocaleString()} edges`:''}</span>}
     {!running&&!libraryOpen&&<button type="button" className="node-library-trigger" aria-expanded={false} onClick={()=>setLibraryOpen(true)}><Library size={14}/><span>Examples & saved constructs</span>{keptScenes.length>0&&<small>{keptMore?`The newest ${keptScenes.length} saved`:`${keptScenes.length} saved`}</small>}<ChevronUp size={14}/></button>}
    </div>}
   </div>
  </div>}
  {kept&&<p className="node-studio-note" role="status">{kept}</p>}
 </>}</section></>;
}
/** Neural Map's Build. When its map tab has a Build on the server, the screen attaches to it; after a reload the tab's
 * unsaved scene comes back with it first (one small read when a tab opens, and nothing at rest). */
export default function NodeStudio(props:Omit<React.ComponentProps<typeof Studio>,'foundBuild'|'startWith'>){
 const {workspaceId,drafts}=props,[found,setFound]=useState<{build:FoundBuild;draft?:NodeBuildWorkspaceDraft}|null>(null);
 useEffect(()=>{
  const owner=new AbortController(),hadDraft=Boolean(drafts.get(workspaceId));
  void (async()=>{
   // A read that fails just now is tried again: a kept Build must not stay unseen, because the next one replaces it.
   const again=async<T,>(read:()=>Promise<T>)=>{for(const pause of [1_000,4_000])try{return await read();}catch(error){owner.signal.throwIfAborted();const status=(error as {status?:number}).status;if(status&&status<500)throw error;await new Promise(done=>setTimeout(done,pause));owner.signal.throwIfAborted();}return read();};
   const job=await again(()=>buildOfMap(workspaceId,owner.signal));if(!job||owner.signal.aborted)return;
   try{
    const view=await again(()=>buildInput(job.id,owner.signal)),draft=(view.screen as {draft?:NodeBuildWorkspaceDraft}|undefined)?.draft;
    if(!owner.signal.aborted)setFound({build:{view},...(draft&&!hadDraft?{draft}:{})});
   }catch(error){if(!owner.signal.aborted&&(error as {status?:number}).status===403)setFound({build:{id:job.id,withdrawn:error instanceof Error?error.message:'A record of this Build is no longer available.'}});}
  })().catch(()=>{if(!owner.signal.aborted)notify({featureId:'neural-map',level:'warning',passing:true,title:'This map could not be checked for a Build',message:'A Build that was at work goes on. Open the map again to see it.'});});
  return()=>owner.abort();
 },[workspaceId,drafts]);
 return <Studio key={found?.draft?'restored':'open'} {...props} foundBuild={found?.build} startWith={found?.draft}/>;
}
