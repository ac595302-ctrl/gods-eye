import {notifyReaderSourceKept} from '../../unified-memory/runtime/worldMemoryInvalidation';
import {Suspense,useEffect,useRef,useState,type RefObject} from 'react';
import { lazy } from '../../../platform/lazyView';
import {windowOf} from '../../../platform/windows/ownerWindow';
import {Bookmark,Check,Send} from 'lucide-react';
import type {Article} from '../../../store/useNewsStore';
import {useAppStore} from '../../../store/useAppStore';
import {intelRuntimeClient} from '../../../application/clients/intelRuntimeClient';
import type {NewsReference} from '../../../shared/newsHandoff';
import {newsReference} from '../../../shared/newsReferences';
import type {NewsPassageRequest,ReaderSourceReceipt} from '../../../shared/readerSource';
import {keptReaderSource,lookUpReaderSource,READER_SOURCE_KEPT,readerSourceKey,rememberReaderSource,retainReaderSource} from '../../../shared/readerSourceClient';
import {renderedArticlePictures} from '../../../shared/articlePictures';
const NewsSendDialog=lazy(()=>import('../../global-feed/ui/NewsSendDialog'));

/** Source retention and navigation only. Analysis retains its existing automatic
 * write path; this action never creates an analysis or an independent copy. Analyze also keeps the source
 * (keepAnalyzedSource); its receipt shows here as saved. */
export default function ReaderSourceActions({article,articleRoot}:{article:Article;articleRoot:RefObject<HTMLDivElement|null>}){
 const [retained,setRetained]=useState<Article|null>(null),[receipt,setReceipt]=useState<ReaderSourceReceipt|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[selection,setSelection]=useState(''),[send,setSend]=useState<{article:Article;passage?:NewsPassageRequest;pictures:string[]}|null>(null);
 const owner=useRef<AbortController|null>(null),captured=useRef('');
 const identity=[article.link||article.url,article.canonicalArticleId,article.canonicalRevisionId].join('|');
 useEffect(()=>{const known=newsReference(article),kept=keptReaderSource(known?readerSourceKey(known):identity),look=new AbortController();setRetained(null);setReceipt(kept);setError('');setSelection('');setSend(null);setBusy(false);
  // Receipts live for one session; after a restart Memory says whether this article was saved.
  if(known&&!kept)void lookUpReaderSource(known,look.signal).then(found=>{if(found&&!look.signal.aborted)setReceipt(found);}).catch(()=>undefined);
  return()=>{look.abort();owner.current?.abort();owner.current=null;};},[identity]);
 const readSelection=()=>{const root=articleRoot.current,selected=windowOf(root).getSelection();if(!root||!selected?.anchorNode||!selected.focusNode||!root.contains(selected.anchorNode)||!root.contains(selected.focusNode))return '';return selected.toString().trim();};
 useEffect(()=>{
  const kept=(event:Event)=>{const detail=(event as CustomEvent<{reference:NewsReference;receipt:ReaderSourceReceipt}>).detail,current=newsReference(retained||article);
   if(current&&detail?.reference?.articleId===current.articleId&&detail.reference.revisionId===current.revisionId)setReceipt(detail.receipt);};
  window.addEventListener(READER_SOURCE_KEPT,kept);return()=>window.removeEventListener(READER_SOURCE_KEPT,kept);
 },[identity,retained]);
 useEffect(()=>{const change=()=>setSelection(readSelection());const doc=articleRoot.current?.ownerDocument??document;doc.addEventListener('selectionchange',change);return()=>doc.removeEventListener('selectionchange',change);},[articleRoot]);
 const ensureRecord=async(signal:AbortSignal)=>{
  const current=retained||article;if(newsReference(current))return current;
  const result=await intelRuntimeClient.automaticallyProjectCanonicalNewsArticles([current],current.category||'WORLD',signal,true);
  signal.throwIfAborted();const next=result.articles[0]as Article|undefined;
  if(!next||!newsReference(next)||!['promoted','reused'].includes(result.outcomes[0]?.status||''))throw Error(result.outcomes[0]?.message||'This source needs review in Global Feed before it can be sent.');
  setRetained(next);return next;
 };
 const act=async(destination:'save'|'send')=>{
  owner.current?.abort();const controller=new AbortController();owner.current=controller;setBusy(true);setError('');
  const quote=captured.current||readSelection();captured.current='';
  try{
   if(quote.length>8000&&destination==='send')throw Error('Select a passage of up to 8,000 characters. Nothing has been cut off.');
   const current=await ensureRecord(controller.signal),reference=newsReference(current)as NewsReference;
   if(destination==='save'||quote){const saved=await retainReaderSource(reference,controller.signal);if(!newsReference(article))rememberReaderSource(identity,saved);if(!controller.signal.aborted){setReceipt(saved);notifyReaderSourceKept(saved.sourceId);}}
   controller.signal.throwIfAborted();
   if(destination==='send')setSend({article:current,...(quote?{passage:{...reference,text:quote}}:{}),pictures:renderedArticlePictures(articleRoot.current,window.location.origin)});
  }catch(reason){if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'The source action failed.');}
  finally{if(owner.current===controller){owner.current=null;setBusy(false);}}
 };
 return <div className="reader-source-actions">
  <button type="button" className="ge-btn" disabled={busy} aria-label={busy?'Saving…':receipt?'Saved article':'Save article'} onClick={()=>receipt?useAppStore.getState().openWindow('database','Unified Files',{objectId:receipt.objectId}):void act('save')} title={receipt?'Open this saved source in Unified Files':'Keep the publisher text and media with this article. No AI call.'}>{receipt?<Check size={15}/>:<Bookmark size={15}/>} {busy?'Saving…':receipt?'Saved':'Save'}</button>
  <button type="button" className="ge-btn" disabled={busy} onPointerDown={()=>{captured.current=readSelection();}} onClick={()=>void act('send')}><Send size={15}/>{selection?'Send passage…':'Send to…'}</button>
  {error&&<p role="alert">{error}</p>}
  {send&&<Suspense fallback={<span role="status">Opening destinations…</span>}><NewsSendDialog articles={[send.article]} passage={send.passage} pictures={send.pictures} origin="article-reader" onClose={()=>setSend(null)}/></Suspense>}
 </div>;
}
