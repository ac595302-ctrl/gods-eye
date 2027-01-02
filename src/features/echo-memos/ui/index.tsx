import './echoMemos.css';
import { savedPassageSelection } from './echoSelections';
import TaskRunCard from '../../ask-ai/ui/research/TaskRunCard';
import React,{useEffect,useRef,useState} from 'react';
import {Upload,FolderOpen,Plus,Save,Download,Square,Play,ArrowLeft,ArrowUpRight,BookOpen,Check} from 'lucide-react';
import {useAppSession} from '../../../hooks/useAppSession';
import {useFileSystem} from '../../../hooks/useFileSystem';
import SavedMemos from './SavedMemos';
import {useFileDrop} from '../../../hooks/useFileDrop';
import {isSupportedEchoAudio} from './echoUpload';
import {retainOriginal,originalContentUrl} from '../../../platform/workspace/client/originalClient';
import {ORIGINAL_MAX_BYTES,type RetainedOriginal} from '../../../platform/workspace/shared/originals';
import {dictationTransport} from '../../../components/ai/dictationTransport';
import {needsSpeechModel} from '../../../platform/speech/client/speechClient';
import SpeechSetup from '../../../platform/speech/client/SpeechSetup';
import {NativePreparationControl,useNativePreparation,runNativePreparation} from '../../ask-ai/ui/research/NativePreparationControl';
import {echoAnalysisSchema,type EchoAnalysis} from '../../../shared/nativePreparation';
import {decodeMemoDataUrl,memoTime,transcribeMemo,type EchoPassage} from './echoTranscript';
import { MemoryControl, RelatedMemory } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import {relatedToMemo} from './echoRelated';
import { useRunningWork, type WorkEnd } from '../../../platform/sessions/runningWork';
import LightArt from '../../../shared/ui/LightArt';
import {readEchoMemo,checkEchoMemo,echoMemoAudioUrl} from '../runtime/echoMemoRead';
import {echoMemoReadRefSchema,type EchoMemoDisplay,type EchoMemoReadRef} from '../../../shared/echoMemoRead';
import {listenForMemoryChanges,invalidatedSources} from '../../unified-memory/runtime/worldMemoryInvalidation';
import {durableAppFileBuckets,useAppStore,type AppData} from '../../../store/useAppStore';
import {watchMemoExpiry} from '../runtime/echoMemoRead';
import {readEchoMemoState} from '../runtime/echoMemoLifecycle';
import {echoMemoBodyDigest} from '../runtime/echoMemoCompatibility';
interface EchoSession{analysis:any;audioSrc:string;original?:RetainedOriginal;mimeType:string;fileName:string;passages?:EchoPassage[];review?:EchoAnalysis;reviewModel?:string;reviewedPassages?:EchoPassage[];checked?:string[];memoScope?:string;[key:string]:unknown}
const empty:EchoSession={analysis:null,audioSrc:'',mimeType:'',fileName:'',passages:[]};
const UNDO_HINT=' Restore the previous memo. ';
/** A line drawing of a waveform for the empty recording card. It is decoration: its shape comes from a fixed formula,
 * not from any audio, and it leaves the card when a recording is chosen. */
const WAVE_BARS=Array.from({length:64},(_,index)=>{const taper=Math.sin(Math.PI*(index+.5)/64)**.7,height=Math.round((10+150*Math.abs(Math.sin(index*.43)*Math.sin(index*.137+.6)))*taper)+4;return {x:8+index*10,height};});
const WAVE=<svg className="echo-wave" viewBox="0 0 646 180" fill="none" aria-hidden="true"><path className="axis" d="M0 90h646"/>{WAVE_BARS.map(bar=><path key={bar.x} className={bar.height>96?'hi':undefined} d={`M${bar.x} ${90-bar.height/2}v${bar.height}`}/>)}</svg>;
export default function Echo({launchData}:{launchData?:unknown}={}){
 const [localSession,admitSession]=useAppSession<EchoSession>('echo',empty),[busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[saved,setSaved]=useState(false),[dropped,setDropped]=useState<EchoSession|null>(null),[speechNeeded,setSpeechNeeded]=useState('');
 const [retained,setRetained]=useState<EchoMemoDisplay|null>(null),[readingMemo,setReadingMemo]=useState(false),[checkingMemo,setCheckingMemo]=useState(false),[failedMemo,setFailedMemo]=useState<EchoMemoReadRef|null>(null);
 const playCheck=useRef<AbortController|null>(null),playPermit=useRef(false);
 const receivedOwner=useRef<AbortController|null>(null),retainedRef=useRef<EchoMemoDisplay|null>(null);
 retainedRef.current=retained;
 const launched=launchData&&typeof launchData==='object'?(launchData as {memoryMemo?:unknown}).memoryMemo:undefined;
 const launchKey=JSON.stringify(launched??null);
 const session:EchoSession=retained?{...empty,...retained.memo,fileName:retained.memo.fileName||retained.memo.subject||retained.ref.title}:localSession;
 const delivery=useRef<AbortController|null>(null);
 const stopRef=useRef(()=>{});
 const ending=useRef<WorkEnd|null>(null);
 useRunningWork(Boolean(busy),{label:busy.replace(/…$/,'')||'Echo Memos',feature:'echo',stop:()=>stopRef.current(),ended:()=>{const end=ending.current;ending.current=null;return end;}});
 const setSession=(next:EchoSession|((s:EchoSession)=>EchoSession))=>{if(retainedRef.current)return false;delivery.current?.abort();const receipt=admitSession(next);if(receipt.status==='rejected'){setNotice('This session exceeds local annotation storage. Your previous memo is unchanged. Download Source data or retain fewer transcript passages. Original audio is available in Unified Files → Originals.');return false;}return true;};
 const [playback,setPlayback]=useState(''),retainedAudio=useRef<{id:string;loading:Promise<Blob>}|null>(null);
 useEffect(()=>{
  retainedAudio.current=null;setPlayback('');
  if(retained&&(checkingMemo||retained.audio.state!=='available'))return;
  if(!session.original){if(!retained)setPlayback(session.audioSrc);return;}
  const c=new AbortController();let url='';
  const loading=fetch(retained?echoMemoAudioUrl(retained.ref):originalContentUrl(session.original.id),{signal:c.signal,cache:'no-store',
   headers:retained?.audio.state==='available'?{'X-Echo-Edition':retained.audio.grant}:undefined}).then(async response=>{
   if(!response.ok)throw Error('Retained recording is unavailable. Review the original in Unified Files.');
   return response.blob();
  });
  retainedAudio.current={id:session.original.id,loading};
  void loading.then(blob=>{if(!c.signal.aborted){url=URL.createObjectURL(blob);setPlayback(url);}}).catch(error=>{if(!c.signal.aborted)setNotice(error.message);});
  return()=>{c.abort();retainedAudio.current=null;if(url)URL.revokeObjectURL(url);};
 },[session.original?.id,session.audioSrc,retained?.ref.pin,retained?.audio.state,checkingMemo]);
 // Independent file permission can end before the transcript. Release just
 // the audio and leave the authorized text and the user's draft in place.
 const audioGrant=retained?.audio.state==='available'?retained.audio:null;
 useEffect(()=>{
  if(!audioGrant?.expiresAt||!retained)return;
  const at=Date.parse(audioGrant.expiresAt);
  const retire=()=>{
   const current=retainedRef.current;
   if(current?.ref.pin!==retained.ref.pin||current.audio.state!=='available'||current.audio.grant!==audioGrant.grant)return;
   const media=audio.current;
   media?.pause();
   media?.removeAttribute('src');
   media?.load();
   playPermit.current=false;
   playCheck.current?.abort();
   setRetained({...current,audio:{state:'unavailable',message:'Recording access expired. The transcript is still available.'}});
  };
  return watchMemoExpiry(at,retire);
 },[retained?.ref.pin,audioGrant]);
 const hasAudio=retained?retained.audio.state==='available':!!session.original||!!session.audioSrc;
 const native=useNativePreparation(),input=useRef<HTMLInputElement>(null),audio=useRef<HTMLAudioElement>(null),owner=useRef<AbortController|null>(null);
 const {files,saveFile,trashFile,restoreFile}=useFileSystem(true);
 const passages=session.passages||[],checked=session.checked||[],legacy=!!session.analysis&&!session.review;
 const stop=()=>{ending.current=null;owner.current?.abort();owner.current=null;setBusy('');};
 stopRef.current=stop;
 useEffect(()=>()=>{delivery.current?.abort();owner.current?.abort();receivedOwner.current?.abort();playCheck.current?.abort();},[]);
 const openInFiles=(ref?:EchoMemoReadRef)=>useAppStore.getState().openWindow('files','Unified Files',ref?{objectId:ref.recordId}:{},{width:1200,height:800});
 const returnFromMemo=()=>{receivedOwner.current?.abort();receivedOwner.current=null;setRetained(null);setReadingMemo(false);setCheckingMemo(false);setFailedMemo(null);playCheck.current?.abort();setNotice('Your local memo is available.');};
 const openRetained=async(ref:unknown)=>{
  delivery.current?.abort();receivedOwner.current?.abort();stop();playCheck.current?.abort();setRetained(null);setFailedMemo(null);setCheckingMemo(false);setNotice('');setReadingMemo(true);
  const c=new AbortController();receivedOwner.current=c;
  try{
   const display=await readEchoMemo(ref,c.signal);
   if(!c.signal.aborted&&receivedOwner.current===c){setRetained(display);setSaved(false);setNotice('');}
  }catch(error){if(!c.signal.aborted&&receivedOwner.current===c){const parsed=echoMemoReadRefSchema.safeParse(ref);setFailedMemo(parsed.success?parsed.data:null);setNotice(error instanceof Error?error.message:'The saved memo could not be read.');}}
  finally{if(receivedOwner.current===c){receivedOwner.current=null;setReadingMemo(false);}}
 };
 useEffect(()=>{
  if(launched)void openRetained(launched);
  return()=>{receivedOwner.current?.abort();};
 },[launchKey]);
 useEffect(()=>{
  if(!retained)return;
  let check:AbortController|null=null;
  const stopExpiry=watchMemoExpiry(retained.ref.expiresAt?Date.parse(retained.ref.expiresAt):Infinity,()=>{
   check?.abort();playCheck.current?.abort();audio.current?.pause();
   playPermit.current=false;setCheckingMemo(false);setRetained(null);setNotice('Access to this saved memo expired.');
  });
  const invalidate=(event:Event)=>{
   const current=retainedRef.current;if(!current)return;
   const ids=invalidatedSources(event);
   if(ids&&!ids.includes(current.ref.sourceId)&&!(current.audio.state==='available'&&ids.includes('wm_original:'+current.audio.id)))return;
   check?.abort();const c=new AbortController();check=c;
   audio.current?.pause();playPermit.current=false;playCheck.current?.abort();setCheckingMemo(true);
   void checkEchoMemo(current.ref,current.memo.original,c.signal).then(result=>{
    if(c.signal.aborted)return;
    if(!result.available){setRetained(null);setNotice('Saved memo access changed. Open it again in Unified Files.');return;}
    if(current.audio.state==='available'&&(result.audio!=='available'||result.grant!==current.audio.grant))setRetained({...current,audio:{state:'unavailable',message:'The recording is no longer available. Review it in Unified Files.'}});
   }).catch(()=>{if(!c.signal.aborted){setRetained(null);setNotice('Saved memo access could not be confirmed.');}})
     .finally(()=>{if(!c.signal.aborted)setCheckingMemo(false);});
  };
  const visibility=()=>{if(document.visibilityState==='hidden'){audio.current?.pause();playPermit.current=false;playCheck.current?.abort();setCheckingMemo(true);}else invalidate(new Event('world-memory:invalidated'));};
  const release=listenForMemoryChanges();window.addEventListener('world-memory:invalidated',invalidate);
  document.addEventListener('visibilitychange',visibility);
  return()=>{stopExpiry();check?.abort();playPermit.current=false;playCheck.current?.abort();release();window.removeEventListener('world-memory:invalidated',invalidate);document.removeEventListener('visibilitychange',visibility);};
 },[retained?.ref.pin]);
 const onAudioPlay=()=>{
  const current=retainedRef.current,element=audio.current;
  if(!current||!element)return;
  if(playPermit.current){playPermit.current=false;return;}
  element.pause();playCheck.current?.abort();const c=new AbortController();playCheck.current=c;
  void checkEchoMemo(current.ref,current.memo.original,c.signal).then(result=>{
   if(c.signal.aborted||retainedRef.current?.ref.pin!==current.ref.pin)return;
   if(!result.available){setRetained(null);setNotice('Saved memo access changed. Open it again in Unified Files.');return;}
   if(current.audio.state!=='available'||result.audio!=='available'||result.grant!==current.audio.grant){setRetained({...current,audio:{state:'unavailable',message:'The recording is no longer available. Review it in Unified Files.'}});return;}
   playPermit.current=true;void element.play().catch(()=>{playPermit.current=false;setNotice('Press Play to hear the recording.');});
  }).catch(()=>{if(!c.signal.aborted){setRetained(null);setNotice('Recording access could not be confirmed.');}});
 };
 const begin=()=>{owner.current?.abort();const c=new AbortController();owner.current=c;setNotice('');return c;};
 const upload=async(file:File)=>{if(retainedRef.current)return;if(!isSupportedEchoAudio(file)){setNotice('Choose a supported audio memo.');return;}const c=begin();setBusy('Keeping the recording…');try{if(file.size>ORIGINAL_MAX_BYTES)throw Error('Audio exceeds the 32 MiB original-file limit.');const original=await retainOriginal(file,c.signal);if(!c.signal.aborted)replace({...empty,original,mimeType:original.mimeType,fileName:original.name},'','Original recording retained locally. It is also available in Unified Files → Originals.');}catch(e){if(!c.signal.aborted)setNotice(e instanceof Error?e.message:'Could not open audio.');}finally{if(owner.current===c){owner.current=null;setBusy('');}}};
 const drop=useFileDrop({disabled:!!busy||!!retained||readingMemo,multiple:false,onFiles:async f=>{if(f[0])await upload(f[0]);}});
 const transcribe=async()=>{const c=begin();setSpeechNeeded('');setBusy('Preparing local transcription…');try{const cached=retainedAudio.current;let bytes:ArrayBuffer;if(session.original){if(!cached||cached.id!==session.original.id)throw Error('Retained recording is still opening. Try again when playback is ready.');bytes=await(await cached.loading).arrayBuffer();c.signal.throwIfAborted();}else bytes=decodeMemoDataUrl(session.audioSrc);const next=await transcribeMemo(bytes,dictationTransport(c.signal,{recording:true}),c.signal,setBusy);if(!c.signal.aborted){if(setSession(s=>({...s,passages:next,checked:next.map(p=>p.id)}))){ending.current={title:'The recording is written out',message:'Review the recognized words.'};const replaced=passages.some(p=>p.text.trim())||!!session.review;
      if(replaced)setDropped(session);
      setNotice('Review the recognized words before sending selected passages to Codex. Recording intervals are approximate.'+(replaced?UNDO_HINT:''));}}}catch(e){if(!c.signal.aborted){ending.current={title:'The recording could not be written out',message:e instanceof Error?e.message:undefined,failed:true};if(needsSpeechModel(e))setSpeechNeeded(e.message);else setNotice(e instanceof Error?e.message:'Local transcription failed.');}}finally{if(owner.current===c){owner.current=null;setBusy('');}}};
 const analyze=async()=>{const selected=passages.filter(p=>checked.includes(p.id)&&p.text.trim());if(!selected.length)return;const c=begin();setBusy('Codex is reviewing selected passages…');try{const value=echoAnalysisSchema.parse(await runNativePreparation({kind:'echo',model:native.model,effort:native.effort,passages:selected},c.signal));if(!c.signal.aborted){ending.current={title:'The analysis of your recording is ready'};setSession(s=>({...s,review:value,reviewModel:native.model,reviewedPassages:selected.map(p=>({...p}))}));}}catch(e){if(!c.signal.aborted){ending.current={title:'The analysis of your recording did not finish',message:e instanceof Error?e.message:undefined,failed:true};setNotice(e instanceof Error?e.message:'Codex analysis failed. Your previous review is unchanged.');}}finally{if(owner.current===c){owner.current=null;setBusy('');}}};
 const save=()=>{if(retainedRef.current)return;try{
  // One memo keeps one file: every later save revises it, with or without a recording.
  const scope=session.memoScope??'echo-memo:'+crypto.randomUUID();
  const prior=files.find(file=>file.scope===scope);
  if(session.memoScope&&!prior)throw Error('The saved memo identity is unavailable in this local cache. Open its existing record in Unified Files before creating a new memo.');
  delivery.current?.abort();
  const request=new AbortController();
  let item:AppData|undefined;
  const pending='Saved on this device in Unified Files. Confirming Unified Memory…';
  // An accepted local write and a queued capture are not proof that this
  // exact edition reached the canonical owner. Ignore superseded receipts.
  const confirm=async(error:Error|null)=>{
   if(request.signal.aborted||!item||delivery.current!==request)return;
   const expected=item;
   const finish=(message:string)=>{
    if(request.signal.aborted||delivery.current!==request||retainedRef.current)return;
    if(useAppStore.getState().storage.files?.find(row=>row.id===expected.id)!==expected)return;
    setNotice(current=>current===pending?message:current);
   };
   const local='Saved on this device in Unified Files. Unified Memory has not confirmed this edition.';
   if(error)return finish(error.message.startsWith('Saving to Memory is off')?'Saved on this device in Unified Files. Saving to Unified Memory is off.':local);
   try{
    const actual=await readEchoMemoState(expected.id,request.signal);
    const same=actual.state==='live'&&actual.revision===expected.timestamp&&actual.bodyDigest===await echoMemoBodyDigest(expected);
    finish(same?'Saved in Unified Files and confirmed in Unified Memory.':local);
   }catch{finish(local);}
  };
  const receipt=saveFile(`EchoMemo_${session.fileName||'Transcript'}.json`,'application/json',{version:2,subject:session.fileName,...session,timestamp:Date.now()},'ECHO MEMOS',{scope,onDelivered:error=>void confirm(error),projectToWorldMemory:false,memory:{...prior?.memoryContract,record:'memo',labels:['Echo memo'],...(!session.memoScope&&!prior?{policy:{allowedApplications:['files','echo']}}:{})}});if(receipt.status==='rejected')throw Error('This memo could not be added to Unified Files. Your recording and transcript remain here; download Source data to keep a complete copy.');
  item=useAppStore.getState().storage.files?.find(row=>row.id===receipt.itemId);
  if(!session.memoScope&&!setSession(s=>({...s,memoScope:scope})))return;
  const durable=durableAppFileBuckets()?.storage.files?.find(row=>row.id===receipt.itemId);
  if(!item||JSON.stringify(durable)!==JSON.stringify(item)){
   setNotice('This device could not confirm the Unified Files copy. Keep this memo open or download Source data before leaving.');return;
  }
  delivery.current=request;
  setNotice(pending);}catch(e){setNotice(e instanceof Error?e.message:'The memo could not be saved.');}};
 // Replacing the memo on screen (new, saved or a new recording) keeps unsaved words and findings one Undo away, also
 // through a second replacement of the still untouched memo.
 const work=(memo:any)=>JSON.stringify([memo?.passages||[],memo?.checked??null,memo?.review??null]);
 const replace=(next:EchoSession,done:string,plain='')=>{if(retainedRef.current)return false;const unsaved=(passages.some(p=>p.text.trim())||!!session.review)&&!files.some(f=>work(f.data)===work(session));stop();if(!setSession(next))return false;if(unsaved)setDropped(session);setNotice(unsaved||notice.endsWith(UNDO_HINT)?(done||plain)+UNDO_HINT:plain);return true;};
 const stale=!!session.review&&JSON.stringify(session.reviewedPassages)!==JSON.stringify(passages.filter(p=>session.reviewedPassages?.some(r=>r.id===p.id)));
 const selected=passages.filter(p=>checked.includes(p.id)).length,canKeep=hasAudio||passages.some(p=>p.text.trim())||!!session.review||!!session.analysis;
 const started=!!retained||hasAudio||passages.length>0||!!session.review||legacy||!!speechNeeded;
 const addPassage=()=>{if(retainedRef.current)return;const p={id:crypto.randomUUID(),start:0,end:0,text:''};setNotice('');setSession(s=>({...s,passages:[...(s.passages||[]),p],checked:[...(s.checked||[]),p.id]}));};
 // The wait shows at the part that waits: the recording, its transcript or the findings.
 const reviewing=busy.startsWith('Codex'),halt=()=>{stop();setNotice('Stopped. Your recording, transcript and earlier review are kept.');};
 const running=(title:string)=><div className="echo-running"><TaskRunCard surface="echo" title={title} status="Running" detail={busy}><button className="ge-btn ge-btn-small" onClick={halt}><Square/> Stop</button></TaskRunCard></div>;
 if(checkingMemo&&retained)return <div className="echo-frame"><p className="echo-notice" role="status">Checking saved memo access…</p></div>;
 return <div className="echo-frame"><div className="echo-page"><div className="echo-in">
  <LightArt className="echo-art" x={0.8} y={0.3}/>
  <h1 className="sr-only">Echo Memos</h1>
  <header className="echo-top">
   {retained?<><button type="button" className="ge-btn" onClick={returnFromMemo}><ArrowLeft/> Return to local memo</button>
    <div className="echo-top-actions"><button type="button" className="ge-btn" onClick={()=>openInFiles(retained.ref)}>Open in Unified Files <ArrowUpRight/></button></div></>:
   <div className="echo-top-actions"><MemoryControl featureId="echo" /><button className="ge-btn" onClick={()=>setSaved(true)}><FolderOpen/> Saved</button><button className="ge-btn" disabled={!!retained||readingMemo} onClick={()=>void replace({...empty},'Started a new memo.')}><Plus/> New memo</button></div>}
  </header>
  {readingMemo&&<p role="status" className="echo-notice">Opening saved memo…</p>}
  {failedMemo&&<p className="echo-notice"><button type="button" className="echo-link" onClick={()=>openInFiles(failedMemo)}>Open existing record in Unified Files</button></p>}
  {retained&&<section aria-labelledby="echo-recording-title" className="echo-edition ge-card ge-card-clear">
   <div className="echo-edition-meta"><span><BookOpen size={14}/>Saved edition</span><span>View only</span>
    <time className="ge-figure" dateTime={new Date(retained.ref.savedAt).toISOString()}>{new Date(retained.ref.savedAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</time>
   </div>
   <h2 id="echo-recording-title">{retained.memo.fileName||retained.memo.subject||(retained.ref.title==='EchoMemo_Transcript.json'?'Typed memo':retained.ref.title.replace(/^EchoMemo_/,'').replace(/\.json$/i,''))||'Saved memo'}</h2>
   {hasAudio&&<audio ref={audio} controls onPlay={onAudioPlay} src={playback||undefined} aria-label="Saved recording"/>}
  </section>}
  {retained?.audio.state==='unavailable'&&<p role="status" className="echo-stale">{retained.audio.message}</p>}
  {!retained&&<><input ref={input} type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.webm" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value='';}}/>
  <section className="echo-hero ge-card ge-card-clear" data-small={hasAudio||undefined} aria-labelledby="echo-recording-title" data-dragging={drop.isDragging||undefined} {...drop.dropZoneProps}>
   {!hasAudio&&WAVE}
   <div className="echo-hero-copy">
    <h2 id="echo-recording-title" data-file={session.fileName?true:undefined}>{session.fileName||'Drop a recording here'}</h2>
    {hasAudio?<audio ref={audio} controls onPlay={onAudioPlay} src={playback||undefined}/>:<p className="echo-hero-sub">Up to 25 minutes. The words are written out on this computer.</p>}
    <div className="echo-hero-actions"><button disabled={!!busy||!!retained||readingMemo} className={'ge-btn'+(hasAudio?'':' ge-btn-primary')} onClick={()=>input.current?.click()}><Upload/> {hasAudio?'Choose another':'Choose audio'}</button>{!started&&<button disabled={!!busy||!!retained||readingMemo} className="ge-btn" onClick={addPassage}>Add transcript passage</button>}</div>
    {busy&&!started&&running('Recording')}
   </div>
  </section></>}
  {notice&&<p role={/failed|unavailable|exceed|supported|could not/i.test(notice)?'alert':'status'} className="echo-notice">{notice}{dropped&&notice.endsWith(UNDO_HINT)&&<button type="button" className="echo-link" onClick={()=>{stop();if(setSession(dropped)){setDropped(null);setNotice('');}}}>Undo</button>}</p>}
  {/* The transcript and its findings appear with the first recording or passage. */}
  {started&&<div className="echo-grid" data-reading={!!retained||undefined} data-single={!!retained&&!session.review||undefined}>
   <section className="echo-card ge-card" aria-labelledby="echo-review-title">
    <header><h2 id="echo-review-title">{retained?"Transcript":"Review transcript"}{passages.length>0&&<small className="ge-figure">{selected===passages.length?`${passages.length} ${passages.length===1?'passage':'passages'}`:`${selected} of ${passages.length} selected`}</small>}</h2>
     {!retained&&<div className="echo-card-actions"><button disabled={!!busy||!!retained||!hasAudio} className="ge-btn" onClick={()=>void transcribe()}>Transcribe locally</button><button disabled={!!busy||!!retained||passages.length>=30} className="ge-btn" onClick={addPassage}>Add transcript passage</button></div>}
    </header>
    {!retained&&passages.length>0&&<p className="echo-lede">Correct what was misheard. Only the checked passages are read for findings.</p>}
    {busy&&!reviewing&&started&&running('Transcript')}
    {!retained&&speechNeeded&&<SpeechSetup reason={speechNeeded} onReady={()=>{setSpeechNeeded('');void transcribe();}}/>}
    {retained&&!passages.length&&<p className="echo-lede">This recording has no saved transcript.</p>}
    {!retained&&!passages.length&&!busy&&!speechNeeded&&<p className="echo-lede">{legacy?'The transcript of this older report is below. Add a passage to review it again.':'No transcript yet. Transcribe the recording, or add a passage by hand.'}</p>}
    {retained?passages.map((p,index)=><article key={p.id} className="echo-passage">
     <div className="echo-passage-head">
      {p.end&&hasAudio?<button className="echo-time ge-figure" onClick={()=>{if(audio.current){audio.current.currentTime=p.start;void audio.current.play().catch(()=>{});}}}><Play size={13}/>{memoTime(p.start)}–{memoTime(p.end)}</button>
       :<span className="echo-time ge-figure">{p.end?memoTime(p.start)+'–'+memoTime(p.end):'Typed passage '+(index+1)}</span>}
      {checked.includes(p.id)&&<span className="echo-checked"><Check size={12}/>Selected at save</span>}
     </div>
     <p>{p.text}</p>
    </article>):passages.map((p,index)=>{const typed=!p.end,name=typed?'typed passage '+(index+1):'passage '+memoTime(p.start);return <div key={p.id} className="echo-passage"><div className="echo-passage-head"><input aria-label={'Select '+name} type="checkbox" checked={checked.includes(p.id)} disabled={!!busy||!!retained} onChange={e=>{const on=e.target.checked;setSession(s=>({...s,checked:on?[...(s.checked||[]),p.id]:(s.checked||[]).filter(id=>id!==p.id)}));}}/>{typed?<span className="echo-time ge-figure">Typed passage {index+1}</span>:<button className="echo-time ge-figure" disabled={!hasAudio} onClick={()=>{if(audio.current){audio.current.currentTime=p.start;void audio.current.play();}}}><Play size={13}/>{memoTime(p.start)}–{memoTime(p.end)}</button>}</div><textarea aria-label={'Transcript '+(typed?name:memoTime(p.start))} value={p.text} maxLength={4000} readOnly={!!retained} disabled={!!busy} onChange={e=>{const text=e.target.value;setNotice('');setSession(s=>({...s,passages:(s.passages||[]).map(v=>v.id===p.id?{...v,text}:v)}));}}/></div>;})}
    {legacy&&<details className="echo-legacy"><summary>Historical analysis and transcript</summary><p>Preserved from the previous engine. It has not been rerun or independently verified.</p><pre>{JSON.stringify(session.analysis,null,2)}</pre></details>}
   </section>
   {(!retained||!!session.review)&&<section className="echo-card ge-card" aria-labelledby="echo-findings-title">
    <header><h2 id="echo-findings-title">Findings</h2></header>
    {!retained&&<p className="echo-lede">Codex reads the checked text only; the audio stays on this computer. Each finding quotes the passage it comes from.</p>}
    {!retained&&<div className="echo-run"><NativePreparationControl value={native} disabled={!!busy}/><button disabled={!!busy||!native.ready||!passages.some(p=>checked.includes(p.id)&&p.text.trim())} className="ge-btn ge-btn-primary" onClick={()=>void analyze()}>Analyze selected passages</button></div>}
    {reviewing&&running('Memo findings')}
    {stale&&<p role="alert" className="echo-stale">Transcript changed after this analysis. {retained?'Quotes refer to the earlier wording.':'Analyze again to update its findings.'}</p>}
    {session.review?<div className="echo-review"><p className="echo-summary">{session.review.summary}</p>{session.review.findings.map((f,i)=>{const p=session.reviewedPassages?.find(p=>p.id===f.passageId);return <article key={i}><p>{f.text}</p><blockquote>“{f.quote}”</blockquote>{!!p?.end&&hasAudio&&<button className="echo-link" onClick={()=>{if(audio.current){audio.current.currentTime=p.start;void audio.current.play();}}}><Play size={12}/>Play source interval</button>}</article>;})}{session.review.questions.length>0&&<h3>Open questions</h3>}{session.review.questions.map((q,i)=><p key={i} className="echo-question">{q}</p>)}<p className="echo-made">{session.reviewModel?'Prepared with '+session.reviewModel+'. ':''}Review the {hasAudio?'recording':'transcript'} before using findings.</p></div>:null}
    {!retained&&<footer className="echo-foot"><button disabled={!canKeep} className="ge-btn" onClick={save}><Save/> Save memo</button><button className="ge-btn" disabled={!canKeep} onClick={()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(session,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='echo-memo.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}><Download/> Source data</button>{session.original&&<a className="ge-btn" href={originalContentUrl(session.original.id,true)} download><Download/> Original audio</a>}{session.original&&<p>Source data holds the transcript and the findings. The audio is a download of its own.</p>}</footer>}
    {!retained&&(session.fileName||passages.length>0)&&<div className="echo-related"><RelatedMemory featureId="echo" query={[session.fileName,passages.slice(0,3).map(p=>p.text).join(' ')].filter(Boolean).join(' ').slice(0,500)} title="Related in Memory" limit={12} shown={6} keep={record=>relatedToMemo([session.fileName,...passages.map(p=>p.text)].join(' '),record)} /></div>}
   </section>}
  </div>}
 </div></div>{saved&&<SavedMemos files={files.filter(f=>f.sourceApp==='ECHO MEMOS'||f.sourceApp==='echo-memos')} onClose={()=>setSaved(false)} onOpenCanonical={ref=>void openRetained(ref)} onFiles={openInFiles} onOpen={file=>{if(retainedRef.current){setNotice('Return to your local memo before opening a local saved copy.');return;}if(replace({...empty,...file.data,fileName:file.data.subject??file.name,memoScope:file.scope,checked:savedPassageSelection(file.data.passages || [], file.data.checked)},'Opened the saved memo.'))setSaved(false);}} onDelete={f=>trashFile(f.id)} onUndo={f=>restoreFile(f.id)}/>}
 </div>;
}
