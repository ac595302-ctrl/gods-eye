import {Suspense,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {oneOf,useRememberedState} from '../../../platform/rememberedPlace';
import { lazy } from '../../../platform/lazyView';
import {Bookmark,Box,ChevronDown,FileText,Globe2,ImagePlus,Scissors,Search,Share2,Sparkles,Square,Telescope,Workflow,X} from 'lucide-react';
import {USE_IN_WORKFLOW} from '../../automation/runtime/flowEntry';
import {startVisibilityOwnedInterval} from '../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import {useFileDrop} from '../../../hooks/useFileDrop';
import {NativePreparationControl,useNativePreparation} from '../../ask-ai/ui/research/NativePreparationControl';
import {LENS_CLOSENESS_LABELS,LENS_SOURCE_LABELS,isWhole,lensCloseness,type LensMatch} from '../contracts/lens';
import {offerPictures,pictureSignal,type LensOffer} from './lensSession';
import {activeRegion,addCutout,chooseLabel,clearDecision,closePicture,decisionKey,ensureStoredFinding,getLens,hasWork,keptMatches,leavePicture,loadStatus,matchesFor,openAddress,openFile,openOriginal,searchReferences,searchWeb,setLeaveGuard,setLens,startLookUp,stopLookUp,useLens} from './lensSession';
import {ENGINES,askIntelSearch,buildInNeuralMap,currentLabel,findingToWorkflow,openRecord,searchElsewhere,searchOnX,sendFinding,showOnWorldMap} from './lensActions';
import {saveFinding} from './lensMemory';
import PictureTray from './PictureTray';
import {retainCutout,pictureUrl,currentFinding} from './lensClient';
import AddToInvestigation from '../../investigations/ui/AddToInvestigation';
import {useInvestigationSubject} from '../../investigations/runtime/useInvestigationSubject';
import type {InvestigationItem} from '../../../shared/investigationRecord';
import MatchGrid from './MatchGrid';
import KeptMatches from './KeptMatches';
import {SectionHead} from '../../../shared/ui/hubParts';
import {askWhich} from '../../../shared/ui/askFirst';
import {notify} from '../../../platform/notifications/notify';
import PictureStage from './PictureStage';
import ReadingPanel from './ReadingPanel';
import StartView from './StartView';
import TextPanel from './TextPanel';
import WebResults,{webBridge} from './WebResults';
import LensMenu,{LENS_TABS,type LensTab as Tab} from './LensMenu';
import {excludeLookups,LOOKUP_REFUSAL,saveFollowUps,useLeadRuns} from './recordLeads';
import './lens.css';
import './lensPanels.css';

const SunCheck=lazy(()=>import('./SunCheck'));
const PlacePanel=lazy(()=>import('./PlacePanel'));
const FilePanel=lazy(()=>import('./FilePanel'));
/** Handoffs that this visit has opened: a window that is drawn again (moved to another screen) does not open them twice. */
const handled=new WeakSet<object>();

/** A menu button that closes on a choice, Escape or an outside press. */
function Menu({label,icon,children,disabled}:{label:string;icon:React.ReactNode;children(close:()=>void):React.ReactNode;disabled?:boolean}){
 const [open,setOpen]=useState(false),[up,setUp]=useState(false),root=useRef<HTMLSpanElement>(null);
 // A list with no room under it (the page's end, or the radio and window dock over it) opens above its button.
 useLayoutEffect(()=>{const span=root.current,list=span?.querySelector<HTMLElement>('.lens-menu-list'),page=span?.closest<HTMLElement>('.lens-page');
  if(!open||!span||!list||!page){setUp(false);return;}
  const view=span.ownerDocument.defaultView,dock=Number.parseFloat(view?getComputedStyle(span.ownerDocument.documentElement).getPropertyValue('--ge-dock-room'):'')||0;
  const end=Math.min(page.getBoundingClientRect().bottom,(view?.innerHeight??Infinity)-dock),top=page.getBoundingClientRect().top;
  setUp(list.getBoundingClientRect().bottom>end-8&&span.getBoundingClientRect().top-list.offsetHeight-6>top);},[open]);
 useEffect(()=>{if(!open)return;const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};const doc=root.current?.ownerDocument??document;doc.addEventListener('pointerdown',outside);return()=>doc.removeEventListener('pointerdown',outside);},[open]);
 return <span ref={root} className="lens-menu" onKeyDown={event=>{if(event.key==='Escape'&&open){event.stopPropagation();setOpen(false);root.current?.querySelector('button')?.focus();}}}>
  <button type="button" className="ge-btn" aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={()=>setOpen(value=>!value)}>{icon}{label}<ChevronDown/></button>
  {open&&<div className="lens-menu-list" role="menu" aria-label={label} data-up={up||undefined}>{children(()=>setOpen(false))}</div>}
 </span>;
}
function Elapsed({since}:{since:number}){
 const [now,setNow]=useState(Date.now());
 const ownerWindow = useOwnerWindow();
 useEffect(()=>{const clock=startVisibilityOwnedInterval(()=>setNow(Date.now()),1000,{ownerWindow});return()=>clock.stop();},[]);
 return <>{Math.max(0,Math.round((now-since)/1000))} s</>;
}
/** The subject without its background, to keep, download or build from. */
function CutOut({onClose}:{onClose():void}){
 const picture=useLens(state=>state.picture)!,region=useLens(activeRegion)!,[state,setState]=useState<'loading'|'ready'|'failed'|'saving'|'saved'>('loading'),[note,setNote]=useState('');
 const url=pictureUrl(picture.imageId,region.box,{cutout:true,edge:2048}),name=`${(currentLabel(getLens())||picture.name).replace(/\.[a-z0-9]+$/i,'')} cut-out.png`;
 const save=async()=>{setState('saving');try{const kept=await retainCutout(picture.imageId,region.box,name,pictureSignal(30_000));
  // The cut-out joins this picture's finding, so saving the finding links it (18 Dec 2026: it was kept unlinked).
  const joined=addCutout(picture.imageId,kept);
  if(!joined){notify({featureId:'lens',level:'info',title:'Cut-out saved in Unified Files',message:'Another picture is open now, so the cut-out is not linked to it.'});return;}
  setState('saved');setNote('Saved in Unified Files as its own file. Save the finding to link it to this picture. The original picture is unchanged.');}catch(error){setState('ready');setNote(error instanceof Error?error.message:'The cut-out was not saved.');}};
 return <div className="lens-cutout" role="dialog" aria-label="Cut out the subject">
  <div className="lens-cutout-view"><img src={url} alt="The subject without its background" hidden={state==='failed'} onLoad={()=>setState(current=>current==='loading'?'ready':current)} onError={()=>{setState('failed');setNote('No clear subject was found in this part of the picture. Draw a closer region and try again.');}}/>{state==='loading'&&<p className="lens-note" role="status">Lifting the subject…</p>}</div>
  {note&&<p className="lens-note" role="status">{note}</p>}
  <div className="lens-actions"><button type="button" className="ge-btn" disabled={state!=='ready'} onClick={()=>void save()}><Bookmark/>{state==='saving'?'Saving…':state==='saved'?'Saved':'Save file'}</button><a className="ge-btn" href={url} download={name} aria-disabled={state==='loading'||state==='failed'}>Download</a><button type="button" className="ge-btn" onClick={onClose}>Back to the picture</button></div>
 </div>;
}

export default function Lens({launchData}:{launchData?:unknown}){
 const picture=useLens(state=>state.picture),opening=useLens(state=>state.opening),error=useLens(state=>state.error),region=useLens(activeRegion),regionId=useLens(state=>state.regionId);
 const decision=useLens(state=>state.decisions[state.regionId]),memory=useLens(state=>state.memory[state.regionId]),references=useLens(state=>state.references[state.regionId]),web=useLens(state=>state.web[state.regionId]);
 const run=useLens(state=>state.lookUp),status=useLens(state=>state.status),saved=useLens(state=>state.saved),saving=useLens(state=>state.saving),saveNote=useLens(state=>state.saveNote);
 // Its place comes back after another feature was open (owner, 6 Dec 2026: every feature keeps its last view).
 const [tab,setTab]=useRememberedState<Tab>('lens:tab','matches',oneOf(LENS_TABS)),[phrase,setPhrase]=useState(''),[note,setNote]=useState(''),[useWeb,setUseWeb]=useState(true),[notice,setNotice]=useState(''),[cutting,setCutting]=useState(false),[webAsk,setWebAsk]=useState(0),[sent,setSent]=useState(false),markSent=useCallback(()=>setSent(true),[]);
 const followUps=useLens(state=>state.followUps);
 const leadRuns=useLeadRuns(),model=useNativePreparation(),root=useRef<HTMLDivElement>(null);
 const {isDragging,dropZoneProps}=useFileDrop({multiple:false,onFiles:async([file])=>{if(file)leavePicture(()=>void openFile(file));}});
 useEffect(()=>{void loadStatus();},[]);
 useEffect(()=>{setTab('matches');setWebAsk(0);setSent(false);setCutting(false);setNotice('');setPhrase('');setNote('');},[picture?.imageId]);
 useEffect(()=>{setPhrase(references?.query||decision?.label||'');setNotice('');},[regionId]);
 useEffect(()=>{if(references?.query)setPhrase(references.query);},[references?.query]);
 // A picture handed over by another feature opens once per handoff.
 const launchKey=JSON.stringify(launchData||null);
 useEffect(()=>{
  if(launchData&&typeof launchData==='object'){if(handled.has(launchData)&&getLens().picture)return;handled.add(launchData);}
  const launch=launchData&&typeof launchData==='object'?launchData as Record<string,unknown>:{},text=(value:unknown)=>typeof value==='string'&&value.length<=4000?value:undefined;
  // Several pictures at once (an article's pictures): shown as a set; the first opens, the rest wait.
  if(Array.isArray(launch.pictures)){
   const offers=launch.pictures.flatMap((item:unknown):LensOffer[]=>{const entry=item&&typeof item==='object'?item as Record<string,unknown>:{},url=text(entry.imageUrl);return url&&/^https?:/.test(url)?[{imageUrl:url,...(text(entry.title)?{title:text(entry.title)}:{}),...(text(entry.recordId)?{recordId:text(entry.recordId)}:{})}]:[];});
   if(offers.length){leavePicture(()=>void offerPictures(text(launch.title)||'Sent pictures',offers));return;}
  }
  if(text(launch.originalId))leavePicture(()=>void openOriginal(text(launch.originalId)!,text(launch.title),text(launch.recordId)));
  else if(text(launch.imageUrl)&&/^https?:/.test(text(launch.imageUrl)!))leavePicture(()=>void openAddress(text(launch.imageUrl)!,text(launch.title),text(launch.recordId)));
 },[launchKey]);
 useEffect(()=>{
  const paste=(event:ClipboardEvent)=>{
   if(event.defaultPrevented||!root.current?.getClientRects().length)return;
   const file=[...(event.clipboardData?.items||[])].find(item=>item.type.startsWith('image/'))?.getAsFile();
   if(file){event.preventDefault();leavePicture(()=>void openFile(new File([file],file.name&&file.name!=='image.png'?file.name:'Pasted picture',{type:file.type})));}
  };
  const doc=root.current?.ownerDocument??document;doc.addEventListener('paste',paste);return()=>doc.removeEventListener('paste',paste);
 },[]);
 const matches=useLens(state=>state.picture?state.regionId:'')?matchesFor(getLens(),regionId):[];
 const kept=picture?keptMatches(getLens(),regionId):[],keptIds=new Set(kept.map(match=>match.id)),others=matches.filter(match=>!keptIds.has(match.id)),ruledOut=new Set(decision?.rejected.map(item=>item.id));
 // Only what is measured as the same or close counts as a match in the picture's line.
 const found=kept.filter(match=>!ruledOut.has(match.id)&&['same','very close','close'].includes(lensCloseness(match))).length,compared=memory?.compared;
 const unread=Boolean(compared?.reading&&compared.total>compared.compared);
 const line=memory?.state==='failed'?'Your Memory could not be read':memory?.state!=='done'||!found&&compared?.reading?'Checking your Memory':found?`${found} ${found===1?'match':'matches'} in your Memory`:memory?.same?'This picture is in your Memory':compared&&!compared.total?'No pictures available for comparison':'Nothing in your Memory looks like this';
 const how=memory?.state!=='done'?undefined:compared&&!compared.total?'Lens compares recent saved pictures and the originals and news photos it can access.':`${compared?`Compared with ${compared.compared.toLocaleString()}${unread?` of ${compared.total.toLocaleString()}`:''} ${compared.compared===1&&!unread?'picture':'pictures'} on this computer.`:'Compared on this computer.'}${unread?' The rest are being read.':''}${sent?'':' Your picture was not sent.'}`;
 const suggestions=useMemo(()=>{
  const read=run.reading?.subjects.flatMap(item=>[item.label,...item.alternatives]).filter(item=>item.length<=48).slice(0,6)||[];
  return [...new Set([...read,...(web?.guesses||[]),...(picture?.labels.slice(0,6).map(item=>item.label)||[])].map(item=>item.trim()).filter(Boolean))].slice(0,10);
 },[run.reading,web?.guesses,picture]);
 const lensItem=(recordId:string):InvestigationItem=>({kind:'picture',title:(currentLabel(getLens())||picture?.name||'Lens finding').slice(0,500),subtitle:'Lens finding',objectId:recordId,from:'lens',...(picture?{thumb:picture.originalId?`/api/workspace/originals/${encodeURIComponent(picture.originalId)}/content`:pictureUrl(picture.imageId,undefined,{edge:480}),...(picture.originalId?{originalId:picture.originalId}:{})}:{})});
 useInvestigationSubject('lens','Open in Lens',picture&&!picture.localOnly&&saved&&saved.revisionKey===decisionKey(getLens())?lensItem(saved.recordId):null);
 const pin=useLens(state=>state.stored.pin),allowModel=useLens(state=>state.stored.allowModel);
 const [blocked,hide]=useState(''),[retry,recheck]=useState(0);
 useEffect(()=>{
  if(!picture||saving)return;
  const life=new AbortController(),doc=root.current?.ownerDocument??document,win=doc.defaultView??window;
  let turn=0,active:AbortController|undefined;
  const revoke=()=>{
   if(getLens().picture?.imageId!==picture.imageId||getLens().saving)return;
   if(getLens().lookUp.state==='running')stopLookUp();
   hide(picture.imageId);
  };
  const check=()=>{
   active?.abort();const run=++turn;
   if(doc.hidden){hide(picture.imageId);return;}
   const own=active=new AbortController();
   void currentFinding(picture.imageId,AbortSignal.any([own.signal,life.signal,AbortSignal.timeout(8_000)])).then(result=>{
    if(run===turn&&!life.signal.aborted&&getLens().picture?.imageId===picture.imageId&&!getLens().saving)
    {
     if(pin&&pin!==result.pin)return revoke();
     hide('');
     const current=getLens().stored;
     if(current.pin&&current.allowModel!==result.allowModel)setLens({stored:{...current,allowModel:result.allowModel}});
    }
   },()=>{if(run===turn&&!life.signal.aborted)revoke();});
  };
  if(picture.localOnly||pin||blocked===picture.imageId)check();
  const invalidate=()=>{hide(picture.imageId);check();};
  // Visibility changes already call check immediately to revalidate access.
  const interval=startVisibilityOwnedInterval(()=>{
   if(picture.localOnly||pin||getLens().memory[getLens().regionId]?.matches.length)check();
  },30_000,{ownerWindow:win,runOnResume:false});
  for(const host of new Set([window,win])){
   host.addEventListener('world-memory:invalidated',invalidate,{signal:life.signal});
   host.addEventListener('memory-adapter:changed',invalidate,{signal:life.signal});
  }
  doc.addEventListener('visibilitychange',check,{signal:life.signal});
  return ()=>{life.abort();active?.abort();interval.stop();};
 },[picture?.imageId,picture?.localOnly,pin,saving,retry]);
 const saveNow=useRef<()=>Promise<string|null>>(async()=>null),asking=useRef(false);
 // The question before unsaved work is left: save first, leave it, or stay. A press outside it stays.
 useEffect(()=>{
  const guard=(go:()=>void)=>{
   if(asking.current)return;asking.current=true;
   void askWhich({near:root.current,title:'This picture is not saved',detail:hasWork()?'What you found and chose for it will be lost if you go on.':'It will be gone if you go on.',yes:'Save to Memory',other:'Leave without saving',no:'Cancel'})
    .then(async answer=>{if(answer==='other'||answer==='yes'&&await saveNow.current())go();}).finally(()=>{asking.current=false;});
  };
  setLeaveGuard(guard);return()=>setLeaveGuard(null);
 },[]);
 if(!picture)return <div ref={root} className="lens-page" data-view="start" data-dragging={isDragging||undefined} {...dropZoneProps}><h1 className="sr-only">Lens</h1><PictureTray/><StartView/></div>;

 const key=decisionKey(getLens()),current=saved&&saved.revisionKey===key,label=currentLabel(getLens());
 const pendingLookups=followUps.some(item=>!item.recordId);
 const lookupRefused=pendingLookups&&saveNote===LOOKUP_REFUSAL;
 const save=async()=>{
  const belongs=()=>getLens().picture?.imageId===picture.imageId;
  if(!belongs()||getLens().saving)return null;
  setLens({saving:true,saveNote:''});
  try{
   // A finding kept for this picture joins the visit first, so saving never erases its earlier decisions.
   await ensureStoredFinding(AbortSignal.timeout(30_000));
   if(!belongs())return null;
   await saveFollowUps(leadRuns,pictureSignal(30_000));
   if(!belongs())return null;
   const result=await saveFinding(getLens(),pictureSignal(90_000));
   if(!belongs())return null;
   setLens({...(result.localOnly?{picture:{...getLens().picture!,localOnly:true}}:{}),saved:result,saveNote:'',stored:{state:'loaded',recordId:result.recordId,pin:result.pin,allowModel:result.allowModel}});
   return 'recordId' in result&&result.revisionKey===decisionKey(getLens())?result.recordId:null;
  }
  catch(reason){if(belongs())setLens({saveNote:reason instanceof Error?reason.message:'The finding was not saved.'});return null;}
  finally{if(belongs())setLens({saving:false});}
 };
 saveNow.current=save;
 const send=async(destination:'report-studio'|'neural-map'|'analytics')=>{
  const recordId=current?saved!.recordId:await save();
  if(!recordId||getLens().picture?.imageId!==picture.imageId||getLens().saved?.revisionKey!==decisionKey(getLens()))return;
  setNotice(destination==='report-studio'?'Opening Report Studio…':destination==='neural-map'?'Opening Neural Map…':'Opening Analytics…');
  try{await sendFinding(recordId,destination,pictureSignal(20_000));if(getLens().picture?.imageId===picture.imageId)setNotice('');}catch(reason){if(getLens().picture?.imageId!==picture.imageId)return;setNotice('');setLens({saveNote:reason instanceof Error?reason.message:'This finding could not be sent.'});}
 };
 if(blocked===picture.imageId)return <div ref={root} className="lens-page" data-view="start">
   <div className="lens-start"><div className="lens-start-in"><section className="lens-drop ge-card">
    <div className="lens-drop-copy">
     <h2 role="alert">Lens cannot confirm access to this picture.</h2>
     <p>Check the saved picture and its sources in Unified Files. If a record changed, close the picture and reopen it.</p>
     <div className="lens-actions">
      <button type="button" className="ge-btn" onClick={()=>recheck(value=>value+1)}>Retry</button>
      <button type="button" className="ge-btn ge-btn-primary" onClick={()=>leavePicture(closePicture)}>Close picture</button>
     </div>
    </div>
   </section></div></div></div>;
 if(picture.localOnly){
  const localTab=tab==='file'||tab==='place'?tab:'reading';
  const {place,text,stored}=getLens();
  const ready=stored.state==='loaded'||stored.state==='none';
  return <div ref={root} className="lens-page" data-view="saved" {...dropZoneProps}>
   <header className="lens-top"><h1 className="sr-only">Lens</h1><p className="lens-top-name">{picture.name}</p>
    <div className="lens-top-actions">
     <button type="button" className="ge-btn" onClick={()=>leavePicture(closePicture)}><ImagePlus/>New picture</button>
     {saved&&<button type="button" className="ge-btn" onClick={()=>openRecord(saved.recordId)}>View in Files</button>}
     <button type="button" className="ge-btn ge-btn-primary" disabled={saving||Boolean(current)||!ready||run.state==='running'} onClick={()=>void save()}><Bookmark/>{saving?'Saving…':current?'Saved in Memory':saved?'Save changes':'Save to Memory'}</button>
    </div>
   </header>
   <PictureTray/>
   <p className="lens-notice" role="status">{error||stored.message||(!ready?'Checking your saved finding…':saveNote.startsWith('Reopened with')?'':saveNote)}{' '}
    {stored.state==='failed'&&<button className="ge-btn" onClick={()=>void ensureStoredFinding(pictureSignal(15_000))}>Retry</button>}
    {allowModel?'A new reading sends only the picture to the model. Saved notes stay here.':'Local access only. Web searches and transfers are unavailable for this picture.'}</p>
   <div className="lens-body">
    <section className="lens-left" aria-label="Picture">
     <div className="lens-stage-card ge-card"><PictureStage/></div>
     {allowModel&&<div className="lens-actions">
      <NativePreparationControl value={model} disabled={run.state==='running'}/>
      {run.state==='running'?<button type="button" className="ge-btn" onClick={stopLookUp}><Square/>Stop reading</button>:
       <button type="button" className="ge-btn" disabled={!model.ready||saving} onClick={()=>void startLookUp({model:model.model,effort:model.effort||undefined,web:false,note:''})}>Read picture with model</button>}
      <p role="status">{run.state==='running'?'Reading…':run.error||run.problem||model.error}</p>
     </div>}
    </section>
    <section className="lens-right" aria-label="Findings">
     <LensMenu tab={localTab} onTab={setTab} found={0} others={0} webSent={false}/>
     <div className="lens-panel" role="tabpanel" id="lens-panel" aria-labelledby={`lens-tab-${localTab}`}>
      <Suspense fallback={<p className="lens-note">Opening…</p>}>
       {localTab==='file'?<FilePanel/>:localTab==='place'?place?<div className="lens-places">
        <section><h3>{place.name}</h3><p>{place.lat.toFixed(4)}, {place.lng.toFixed(4)} · {place.radiusKm} km</p>
         {place.evidence.map((item,i)=><p key={i}>{item}</p>)}</section><SunCheck key={place.id} place={place}/>
       </div>:<p className="lens-empty">No place saved for this picture.</p>:
       <div className="lens-reading">
        <section><h3>{region.name}</h3>
         {decision?.label&&<div className="lens-chosen"><div><strong>{decision.label}</strong>
          <small>{decision.match?LENS_SOURCE_LABELS[decision.match.source]:decision.basis==='ai'?'Model suggestion accepted by you':'Labelled by you'}</small></div>
          <button className="ge-btn ge-btn-small" onClick={()=>clearDecision()}>Undo</button></div>}
         <form className="lens-phrase" onSubmit={event=>{event.preventDefault();if(phrase.trim())chooseLabel(phrase,'operator');}}>
          <input aria-label="Label selected region" placeholder="Name this region" value={phrase} maxLength={160} onChange={event=>setPhrase(event.target.value)}/>
          <button type="submit" className="ge-btn" disabled={!ready||!phrase.trim()}>Use as label</button>
         </form>
         {decision?.rejected.map((item,i)=><p key={i}>Ruled out by you · {item.title}</p>)}
        </section>
        {run.reading&&<section><h3>Model reading · {run.model}</h3><p>{run.reading.summary}</p>
         {run.reading.subjects.map((item,i)=><p key={i}><strong>{item.label}</strong> · {item.why}</p>)}{run.answer&&<p>{run.answer}</p>}</section>}
        {text?.length?<section><h3>Words in the picture</h3>{text.map((line,i)=><p key={i}>{line.text}</p>)}</section>:null}
       </div>}
      </Suspense>
     </div>
    </section>
   </div>
  </div>;
 }
 const running=run.state==='running',stage=run.stage==='reading'?'Reading the picture':run.stage==='searching'?'Searching the web':'Comparing pages with the picture';
 const searching=references?.state==='running'||web?.state==='running';
 const lookUpNow=()=>{setTab('reading');void startLookUp({model:model.model,effort:model.effort||undefined,web:useWeb,note});},canLookUp=model.ready&&!running;
 const reading=memory?.state!=='done'&&memory?.state!=='failed'||Boolean(!found&&compared?.reading);
 const matchPanel=<div className="lens-match-panel">
  <div className="lens-memory" role="status" data-reading={reading||undefined}>
   <h2>{line}</h2>{how&&<p>{how}</p>}
   {reading&&<span className="lens-memory-bar" aria-hidden="true"><i style={compared?.total?{width:`${Math.max(4,Math.round(compared.compared/compared.total*100))}%`}:undefined} data-open={!compared?.total||undefined}/></span>}
  </div>
  <KeptMatches matches={kept} same={memory?.same}/>
  <SectionHead title="Other pictures" note="Public sources get only the words, not your picture"/>
  <form className="lens-phrase" onSubmit={event=>{event.preventDefault();void searchReferences(phrase);}}>
   <input aria-label="Find reference pictures for" value={phrase} onChange={event=>setPhrase(event.target.value)} placeholder="Name it to see reference pictures"/>
   <button type="submit" className="ge-btn" disabled={!phrase.trim()||references?.state==='running'}><Search/>Find pictures</button>
   <button type="button" className="ge-btn" disabled={!phrase.trim()} onClick={()=>chooseLabel(phrase,'operator')}>Use as label</button>
  </form>
  {suggestions.length>0&&<p className="lens-chips">{suggestions.map(item=><button key={item} type="button" aria-pressed={references?.query===item} onClick={()=>{setPhrase(item);void searchReferences(item);}}>{item}</button>)}</p>}
  {searching&&<p className="lens-note" role="status">{[references?.state==='running'&&`Finding pictures for “${references.query}” and comparing them`,web?.state==='running'&&'Searching the web by picture'].filter(Boolean).join(' · ')}…</p>}
  {[memory?.error,references?.error,web?.error].filter(Boolean).map(item=><p key={item} className="lens-error" role="alert">{item}</p>)}
  {references?.records?.length?<div className="lens-records" aria-label="In your Memory"><small>In your Memory</small>{references.records.map(record=><button key={record.recordId} type="button" onClick={()=>openRecord(record.recordId)}><strong>{record.title}</strong><span>{record.kind}</span></button>)}</div>:null}
  {references?.failed?.length?<p className="lens-note">Not available just now: {references.failed.map(item=>item.source).join(', ')}.</p>:null}
  <MatchGrid key={regionId} matches={others} empty={searching?undefined:'Name what you see, choose a suggestion, or use Look it up.'} onOpenRecord={openRecord}/>
 </div>;
 return <div ref={root} className="lens-page" data-dragging={isDragging||undefined} {...dropZoneProps}>
  <header className="lens-top">
   <h1 className="sr-only">Lens</h1><p className="lens-top-name">{picture.name}</p>
   <div className="lens-top-actions">
    <button type="button" className="ge-btn" onClick={()=>leavePicture(closePicture,true)}><ImagePlus/>New picture</button>
    <AddToInvestigation className="ge-btn" items={[]} disabled={saving} prepare={async()=>{const recordId=current?saved!.recordId:await save();if(!recordId)throw Error('Save the finding first: choose a label or a match.');return [lensItem(recordId)];}}/>
    <Menu label="Use it" icon={<Sparkles/>}>{close=><>
     <button type="button" role="menuitem" onClick={()=>{close();askIntelSearch();}}><Telescope/>Ask Intel Search</button>
     <button type="button" role="menuitem" onClick={()=>{close();setCutting(true);}} disabled={!picture.reader}><Scissors/>Cut out the subject</button>
     <button type="button" role="menuitem" onClick={()=>{close();buildInNeuralMap();}}><Box/>Build it in Neural Map</button>
     <button type="button" role="menuitem" onClick={()=>{close();void send('report-studio');}}><FileText/>Prepare a report</button>
     <button type="button" role="menuitem" onClick={()=>{close();void send('neural-map');}}><Share2/>Show with its records</button>
     <button type="button" role="menuitem" disabled={!label} title={label?undefined:'Name what you see first'} onClick={()=>{close();findingToWorkflow();}}><Workflow/>{USE_IN_WORKFLOW}</button>
    </>}</Menu>
    <button type="button" className="ge-btn ge-btn-primary" disabled={saving||Boolean(current)} onClick={()=>void save()}><Bookmark/>{saving?'Saving…':current?'Saved in Memory':saved?'Save changes':'Save to Memory'}</button>
   </div>
  </header>
  <PictureTray/>
  {pendingLookups&&<p className="lens-notice" role="status">
   <span>{lookupRefused?saveNote:'Saving links new public lookups to this picture and keeps them in Tactical Tools.'}</span>
   <button type="button" className="ge-btn ge-btn-small" disabled={saving} onClick={()=>excludeLookups()}>Leave out unshared lookups</button>
  </p>}
  {(notice||!lookupRefused&&saveNote||error)&&<p className="lens-notice" role="status">{notice||!lookupRefused&&saveNote||error}{current&&<button type="button" className="lens-link" onClick={()=>openRecord(saved!.recordId)}>Open the saved record</button>}<button type="button" className="lens-icon" aria-label="Dismiss" onClick={()=>{setNotice('');setLens({saveNote:'',error:''});}}><X size={13}/></button></p>}
  {opening&&<p className="lens-notice" role="status">Opening {opening}…</p>}
  <div className="lens-body">
   <section className="lens-left" aria-label="Picture">
    <div className="lens-stage-card ge-card">{cutting?<CutOut onClose={()=>setCutting(false)}/>:<PictureStage>{webBridge()?<button type="button" className="ge-btn lens-web-ask" title="Sends this picture to Google, Bing and Yandex" onClick={()=>{setTab('web');setWebAsk(value=>value+1);}}><Globe2/>Search the web</button>:<Menu label="Search the web" icon={<Globe2/>}>{close=><>
     {status?.webDetection?<button type="button" role="menuitem" onClick={()=>{close();setTab('matches');void searchWeb();}}>Google Web Detection, here in Lens</button>:null}
     {ENGINES.map(([name],index)=><button key={name} type="button" role="menuitem" onClick={()=>{close();void searchElsewhere(index).then(setNotice,reason=>setNotice(reason instanceof Error?reason.message:'The picture could not be copied.'));}}>{name}</button>)}
     <button type="button" role="menuitem" disabled={!label&&!phrase.trim()} onClick={()=>{close();searchOnX(label||phrase);}}>Posts with pictures on X</button>
     {!status?.webDetection&&<p>To search the web by picture inside Lens, add a Google Vision key in Settings.</p>}
    </>}</Menu>}</PictureStage>}</div>
    <form className="lens-ask ge-composer" onSubmit={event=>{event.preventDefault();if(running)return stopLookUp();lookUpNow();}}>
     <textarea rows={1} aria-label="What you already know about this picture" value={note} onChange={event=>setNote(event.target.value.slice(0,1200))} placeholder={isWhole(region.box)?'Anything you already know about this picture (optional)':`Anything you already know about ${decision?.label||'this part'} (optional)`}/>
     <div className="lens-ask-row ge-composer-row">
      <NativePreparationControl value={model} disabled={running}/>
      <button type="button" className="lens-toggle ge-composer-quiet" aria-pressed={useWeb} disabled={running} onClick={()=>setUseWeb(value=>!value)}><Globe2 size={14}/>Read the web too</button>
      <span className="lens-ask-state" role="status">{running?<>{stage} · <Elapsed since={run.startedAt}/>{run.searches.length?` · ${run.searches.length} ${run.searches.length===1?'search':'searches'}`:''}</>:run.state==='failed'?'':!model.ready&&model.error?'Connect Codex to use Look it up':''}</span>
      <button type="submit" className="ge-btn ge-btn-primary ge-composer-end" disabled={!running&&!model.ready}>{running?<><Square/>Stop</>:<><Search/>Look it up</>}</button>
     </div>
     {run.state==='failed'&&<p className="lens-error" role="alert">{run.error}</p>}
     {running&&run.searches.length>0&&<p className="lens-note lens-last-search">{run.searches.at(-1)}</p>}
    </form>
   </section>
   <section className="lens-right" aria-label="Findings">
    <LensMenu tab={tab} onTab={setTab} found={found} others={others.length} webSent={sent}/>
    {decision?.label&&<div className="lens-chosen">
     {decision.match&&<ChosenThumb match={decision.match}/>}
     <div><strong>{decision.label}</strong><small>{decision.basis==='match'&&decision.match?`You chose this from ${LENS_SOURCE_LABELS[decision.match.source]}${lensCloseness(decision.match)==='unmeasured'?'':` · ${LENS_CLOSENESS_LABELS[lensCloseness(decision.match)]}`}`:decision.basis==='ai'?'Read by the model, accepted by you':'Labelled by you'} · {region.name}</small></div>
     <button type="button" className="ge-btn ge-btn-small" onClick={()=>clearDecision()}>Undo</button>
    </div>}
    <WebResults key={picture.imageId} active={tab==='web'} ask={webAsk} label={label||phrase.trim()} onSent={markSent}/>
    <div className="lens-panel" role="tabpanel" id="lens-panel" aria-labelledby={`lens-tab-${tab}`} hidden={tab==='web'}>
     {tab==='web'?null:tab==='matches'?matchPanel:tab==='reading'?<ReadingPanel onTab={setTab} onLookUp={lookUpNow} ready={canLookUp}/>:tab==='text'?<TextPanel onTab={setTab}/>
      :<Suspense fallback={<p className="lens-empty" role="status">Opening…</p>}>{tab==='place'?<PlacePanel onMap={showOnWorldMap} onOpenRecord={openRecord} onLookUp={lookUpNow} ready={canLookUp}/>:<FilePanel/>}</Suspense>}
    </div>
   </section>
  </div>
 </div>;
}
function ChosenThumb({match}:{match:LensMatch}){
 const source=match.thumb?`/api/lens/thumbs/${match.thumb}`:match.originalId?`/api/lens/originals/${encodeURIComponent(match.originalId)}/thumb`:null;
 return source?<img src={source} alt="" onError={event=>{event.currentTarget.hidden=true;}}/>:null;
}
