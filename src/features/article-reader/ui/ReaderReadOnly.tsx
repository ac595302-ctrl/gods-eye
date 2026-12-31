import {useReaderExpiry} from './useReaderExpiry';
import React,{useEffect,useRef,useState} from 'react';
import {ExternalLink} from 'lucide-react';
import WindowBase from '../../../components/ui/WindowBase';
import {useAppStore} from '../../../store/useAppStore';
import {listenForMemoryChanges,invalidatedSources,isSeenMedia,isReaderSourceKept} from '../../unified-memory/runtime/worldMemoryInvalidation';
import {readerAddress,readerLaunchKey,type ReaderLaunchMode} from '../runtime/readerLaunchIdentity';
import {readOnlyReader,type ReaderReadOnlyView} from '../runtime/readOnlyReader';
import {useReaderFocus} from './useReaderFocus';
import {useReaderPlace,ReaderPlaceBar,ReaderNext} from './ReaderPlace';

type Mode=Extract<ReaderLaunchMode,{kind:'retained'|'retained-source'|'unbound'|'exact'}>;
/** A retained/existing link can be read without conferring model or source-save
 * permission. Same Reader window, navigation and typography; no research tools. */
export default function ReaderReadOnly({windowId,data,mode}:{windowId:string;data:Record<string,any>;mode:Mode}){
 const focus=mode.kind==='exact'&&typeof data.focusSentence==='string'?data.focusSentence.slice(0,1200):undefined;
 const key=readerLaunchKey(data)+JSON.stringify(focus||''),root=useRef<HTMLDivElement>(null);
 const [state,setState]=useState<{key:string;view?:ReaderReadOnlyView;error?:string}>({key:''});
 const [attempt,setAttempt]=useState(0),owner=useRef<AbortController|null>(null);
 const navigation=useReaderPlace(windowId,data,root);
 const current=state.key===key?state:undefined;
 const currentRef=useRef(current);currentRef.current=current;
 useReaderExpiry(current?.view?.expiresAt,()=>{
   owner.current?.abort();
   setState({key,error:'Source access has expired. Review this record in Unified Files.'});
 });
 const openFiles=(objectId?:string)=>useAppStore.getState().openWindow('files','Unified Files',objectId?{objectId}:{});
 useEffect(()=>{
  const refresh=(preserve=false)=>{
   owner.current?.abort();const c=new AbortController();owner.current=c;
   if(!preserve)setState({key});
   void readOnlyReader(mode,c.signal,undefined,focus).then(view=>{
    if(!c.signal.aborted&&owner.current===c)setState({key,view});
   }).catch(error=>{if(!c.signal.aborted&&owner.current===c)setState({key,error:error instanceof Error?error.message:'The saved source is unavailable.'});});
  };
  const change=(event:Event)=>{
   if(isSeenMedia(event))return;
   const ids=invalidatedSources(event);
   if(ids&&currentRef.current?.view?.sourceId&&!ids.includes(currentRef.current.view.sourceId))return;
   if(mode.kind==='exact'&&ids&&(mode.sourceId?!ids.includes(mode.sourceId):!ids.some(id=>id.startsWith('wm_news_'))))return;
   if(mode.kind==='unbound'&&(!mode.articleId||currentRef.current?.view?.label.startsWith('Current publisher page')))return;
   if(mode.kind==='retained-source'){const ids=invalidatedSources(event);if(ids&&!ids.includes(mode.sourceId))return;}
   if(mode.kind==='retained'&&mode.locator.sourceId){
    const ids=invalidatedSources(event);if(ids&&!ids.includes(mode.locator.sourceId))return;
   }
   refresh(isReaderSourceKept(event));
  };
  refresh();
  const release=listenForMemoryChanges();window.addEventListener('world-memory:invalidated',change);
  return()=>{owner.current?.abort();release();window.removeEventListener('world-memory:invalidated',change);};
 },[key,attempt]);
 const view=current?.view;
 useReaderFocus(root,{figure:data.focusFigure,sentence:data.focusSentence,passage:data.focusPassage?.text},view?.paragraphs.join('\n'),!!view);
 // A generic Memory record's link only becomes an external action after the
 // selected source read has checked it. Public history/news links remain
 // user-clickable even when their earlier edition is unavailable.
 const url=view?.url||((mode.kind==='unbound'||mode.kind==='exact'&&mode.readOnly)?readerAddress(mode.url):null);
 const filesId=view?.objectId||(mode.kind==='retained'?mode.locator.recordId:mode.kind==='exact'?mode.objectId:undefined);
 return <WindowBase windowId={windowId} title="Article Reader" className="article-reader-window" contentClassName="!overflow-hidden overscroll-none">
  <div className="article-reader reader-preserved flex flex-col h-full font-sans text-(--ge-ink-2)">
   <div className="reader-toolbar"><div className="reader-publisher"><strong>{view?.publisher||'Source'}</strong></div>
    <div className="reader-toolbar-actions">
     {url&&<a className="ge-btn ge-btn-small" href={url} target="_blank" rel="noopener noreferrer">Publisher page <ExternalLink size={14}/></a>}
     <button type="button" className="ge-btn ge-btn-small" onClick={()=>openFiles(filesId)}>Unified Files</button>
    </div>{navigation.place&&<ReaderPlaceBar place={navigation.place} onOpen={navigation.open}/>}
   </div>
   <div ref={root} className="reader-article flex-1 overflow-y-auto custom-scrollbar">
    <div className="max-w-2xl mx-auto w-full">
     {view&&<h1 className="reader-article-title">{view.title}</h1>}
     {view?<><div className="reader-edition" role="status">
       <span>{view.label}</span>
       <span>{view.partial?'Excerpt · Read only':'Read only'}</span>
      </div>
      <div className="prose whitespace-pre-wrap">{view.paragraphs.map((paragraph,index)=><p key={index}>{paragraph}</p>)}</div>
      {navigation.place&&<ReaderNext place={navigation.place} onOpen={navigation.open} articleRoot={root}/>}</>
      :current?.error?<div className="ge-start" role="alert"><h2>Source unavailable</h2><p>{current.error}</p><button type="button" className="ge-btn" onClick={()=>setAttempt(value=>value+1)}>Check again</button></div>
      :<p role="status" className="reader-note">Checking source access…</p>}
    </div>
   </div>
  </div>
 </WindowBase>;
}
