import React,{useEffect,useRef,useState} from 'react';
import {FolderOpen,Trash2,X} from 'lucide-react';
import type {SystemFile} from '../../../hooks/useFileSystem';
import {memoTime,type EchoPassage} from './echoTranscript';
import {listEchoMemos,watchMemoExpiry} from '../runtime/echoMemoRead';
import type {EchoMemoListRow,EchoMemoReadRef} from '../../../shared/echoMemoRead';
import {listenForMemoryChanges,invalidatedSources} from '../../unified-memory/runtime/worldMemoryInvalidation';

interface Props{files:SystemFile[];onClose:()=>void;onOpenCanonical:(ref:EchoMemoReadRef)=>void;onFiles:(ref?:EchoMemoReadRef)=>void;onOpen:(file:SystemFile)=>void;/** Empty when it is in Trash, else why it stays. */onDelete:(file:SystemFile)=>Promise<string>;onUndo:(file:SystemFile)=>Promise<string>}
const savedAt=(time:number)=>time?new Date(time).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Time not recorded';
const memoName=(file:SystemFile)=>String((file.data as any)?.subject||file.name).replace(/^EchoMemo_/,'').replace(/\.json$/,'');
const passagesOf=(file:SystemFile):EchoPassage[]=>Array.isArray((file.data as any)?.passages)?(file.data as any).passages:[];
const contents=(file:SystemFile)=>{const data=file.data as any,count=passagesOf(file).length;return [count?`${count} ${count===1?'passage':'passages'}`:'',data?.review?'findings':'',data?.original?'recording':''].filter(Boolean).join(' · ')||'No transcript';};

/** Saved memos, readable before they are opened: what was found, then the transcript with its times. */
export default function SavedMemos({files,onClose,onOpen,onOpenCanonical,onFiles,onDelete,onUndo}:Props){
 const [canonical,setCanonical]=useState<EchoMemoListRow[]>([]),[nextPage,setNextPage]=useState<number|null>(null),[listProblem,setListProblem]=useState(''),[loading,setLoading]=useState(false),[inaccessible,setInaccessible]=useState(0);
 const catalogOwner=useRef<AbortController|null>(null);
 const readPage=async(offset=0)=>{
  catalogOwner.current?.abort();const c=new AbortController();catalogOwner.current=c;setLoading(true);setListProblem('');
  try{
   const page=await listEchoMemos(offset,c.signal);
   if(c.signal.aborted||catalogOwner.current!==c)return;
   setCanonical(current=>offset?[...new Map([...current,...page.items].map(row=>[row.recordId,row])).values()]:page.items);
   setNextPage(page.next);setInaccessible(current=>offset?current+page.inaccessible:page.inaccessible);
  }catch{if(!c.signal.aborted&&catalogOwner.current===c){setListProblem('Saved Memory memos could not be read.');setCanonical([]);setNextPage(null);}}
  finally{if(!c.signal.aborted&&catalogOwner.current===c)setLoading(false);}
 };
 useEffect(()=>{
  const refresh=(event:Event)=>{
   const ids=invalidatedSources(event);
   if(ids&&!ids.some(id=>id.startsWith('wm_app_data_files_')))return;
   setCanonical([]);void readPage();
  };
  void readPage();const release=listenForMemoryChanges();window.addEventListener('world-memory:invalidated',refresh);
  return()=>{catalogOwner.current?.abort();release();window.removeEventListener('world-memory:invalidated',refresh);};
 },[]);
 useEffect(()=>watchMemoExpiry(canonical.reduce((first,row)=>row.expiresAt?Math.min(first,Date.parse(row.expiresAt)):first,Infinity),
  ()=>setCanonical(items=>items.filter(row=>!row.expiresAt||Date.parse(row.expiresAt)>Date.now()))),[canonical]);
 // One known exact compatibility copy and canonical edition share a row.
 // A diverging local copy remains visible as its own recovery entry.
 const localFiles=files;
 const localDigests=new Map(files.filter(file=>file.memoryLifecycle?.state==='live'&&file.memoryLifecycle.matchesLocal).map(file=>['wm_app_data_files_'+file.id,file.memoryLifecycle!.bodyDigest]));
 const remote=canonical.filter(row=>localDigests.get(row.sourceId)!==row.bodyDigest);

 const [gone,setGone]=useState<SystemFile|null>(null),[problem,setProblem]=useState(''),[busy,setBusy]=useState('');
 const working=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const act=async(item:SystemFile,restore:boolean)=>{
  if(working.current)return;working.current=true;setBusy(restore?'Restoring memo…':'Confirming move to Trash…');setProblem('');
  try{
   const why=await (restore?onUndo(item):onDelete(item));
   if(!mounted.current)return;
   setProblem(why);if(!why){if(restore){setPicked(item.id);setGone(null);}else setGone(item);}
  }catch(error){if(mounted.current)setProblem(error instanceof Error?error.message:'Could not confirm the change. The local copy is kept.');}
  finally{working.current=false;if(mounted.current)setBusy('');}
 };
 const [picked,setPicked]=useState<string|null>(null),close=useRef<HTMLButtonElement>(null);
 const canonicalFile=remote.find(row=>'retained:'+row.recordId===picked)||(!localFiles.length?remote[0]:undefined);
 const matched=canonical.find(row=>'retained:'+row.recordId===picked&&localDigests.get(row.sourceId)===row.bodyDigest);
 const file=canonicalFile?null:localFiles.find(item=>item.id===picked||matched?.sourceId==='wm_app_data_files_'+item.id)||localFiles[0]||null,data=file?.data as any,passages=file?passagesOf(file):[];
 const count=localFiles.length+remote.length;
 useEffect(()=>{const back=close.current?.ownerDocument.activeElement as HTMLElement|null;close.current?.focus();return()=>back?.focus?.();},[]);
 return <div className="echo-saved" role="dialog" aria-modal="true" aria-label="Saved memos" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose();}}}>
  <div className="echo-saved-shade" onClick={onClose}/>
  <aside className={count||loading||listProblem||inaccessible?undefined:'is-empty'}>
   <header><h2>Saved memos{count>0&&<small className="ge-figure">{count}{nextPage!=null?'+':''}</small>}</h2><button ref={close} type="button" className="ge-btn ge-btn-icon" aria-label="Close saved memos" onClick={onClose}><X/></button></header>
   {busy&&<p className="echo-saved-gone" role="status">{busy}</p>}
   {problem?<p className="echo-saved-gone" role="alert">{problem}</p>:gone&&<p className="echo-saved-gone" role="status">“{memoName(gone)}” is in Trash. <button type="button" className="echo-link" disabled={!!busy} onClick={()=>void act(gone,true)}>Undo</button></p>}
   {listProblem&&<p role="alert" className="echo-saved-gone">{listProblem} <button type="button" className="echo-link" onClick={()=>void readPage()}>Retry</button></p>}
   {inaccessible>0&&<p className="echo-saved-gone">Other retained records may be available in Unified Files. <button type="button" className="echo-link" onClick={()=>onFiles()}>Open Unified Files</button></p>}
   {loading&&<p role="status" className="echo-saved-gone">Reading saved memos…</p>}
   {count||nextPage!=null?<div className="echo-saved-body">
    <ul>{localFiles.map(item=><li key={item.id}><button type="button" aria-pressed={item.id===file?.id} onClick={()=>setPicked(item.id)}><b>{memoName(item)}</b><span>{savedAt(item.timestamp)}</span><span>{contents(item)}</span></button></li>)}
     {remote.map(row=><li key={'retained:'+row.recordId}><button type="button" aria-pressed={row.recordId===canonicalFile?.recordId} onClick={()=>setPicked('retained:'+row.recordId)}><b>{row.title}</b><span>{savedAt(row.savedAt)}</span><span>Retained memo</span></button></li>)}
     {nextPage!=null&&<li><button type="button" disabled={loading} onClick={()=>void readPage(nextPage)}>More saved memos</button></li>}
    </ul>
    {canonicalFile&&<section><div className="echo-saved-title"><h3>{canonicalFile.title}</h3><button type="button" className="ge-btn ge-btn-primary" onClick={()=>onOpenCanonical({recordId:canonicalFile.recordId,sourceId:canonicalFile.sourceId,namespace:canonicalFile.namespace,pin:canonicalFile.pin})}>Open memo</button></div><div className="echo-saved-read"><p>Open the retained edition, with its saved transcript, checked passages and available recording.</p><button type="button" className="echo-link" onClick={()=>onFiles(canonicalFile)}>Open existing record in Unified Files</button></div></section>}
    {file&&<section>
     <div className="echo-saved-title"><h3>{memoName(file)}</h3><button type="button" className="ge-btn ge-btn-icon" aria-label={`Move ${memoName(file)} to Trash`} title="Move to Trash" disabled={!!busy} onClick={()=>void act(file,false)}><Trash2/></button><button type="button" className="ge-btn ge-btn-primary" disabled={!!busy||file.memoryLifecycle?.state==='trashed'||file.memoryLifecycle?.state==='deleted'||file.memoryLifecycle?.state==='unavailable'||file.memoryLifecycle?.revision!=null&&!file.memoryLifecycle.matchesLocal} onClick={()=>onOpen(file)}>Open memo</button></div>
     {file.memoryLifecycle?.state==='trashed'&&<p role="status">Memory moved this memo to Trash. Retry the move to reconcile this local copy.</p>}
     {file.memoryLifecycle?.state==='deleted'&&<p role="status">Memory deleted this edition. Its local recovery copy remains.</p>}
     {file.memoryLifecycle?.state==='unavailable'&&<p role="status">Memory could not confirm access to this memo.</p>}
     <div className="echo-saved-read">
      {data?.review?.summary&&<p className="echo-summary">{data.review.summary}</p>}
      {data?.review?.findings?.length>0&&<><h4>Findings</h4><ul>{data.review.findings.map((finding:any,index:number)=><li key={index}>{finding.text}</li>)}</ul></>}
      {passages.length>0&&<><h4>Transcript</h4>{passages.map(passage=><p key={passage.id}><span className="ge-figure">{passage.end?memoTime(passage.start):'Typed'}</span>{passage.text||'No words in this passage.'}</p>)}</>}
      {!passages.length&&!data?.review&&<p className="echo-saved-none">{data?.analysis?'Saved by an earlier engine. Open it to read its transcript and analysis.':data?.original?'Only the recording is saved. Open it to prepare a transcript.':'This memo has no transcript yet.'}</p>}
     </div>
    </section>}
   </div>:!loading&&!listProblem&&!inaccessible&&<div className="echo-saved-empty"><FolderOpen/><p>No saved memos yet.</p><span>Save memo keeps the recording, transcript and findings here.</span></div>}
  </aside>
 </div>;
}
