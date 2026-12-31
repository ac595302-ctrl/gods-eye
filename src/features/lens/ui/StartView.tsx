import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import {useEffect,useRef,useState} from 'react';
import {Bookmark,ClipboardPaste,ImageUp,Link2,Trash2} from 'lucide-react';

import {openAddress,openFile,openOriginal,setLens,useLens} from './lensSession';
import {isMacPlatform} from '../../../platform/studio/ui/StudioMenus';

interface Saved{originalId:string;title:string;recordId:string;at:string;pin:string}
interface NewsPicture{id:string;title:string;imageUrl:string;pin:string}
async function cards<T>(name:string,signal:AbortSignal):Promise<T[]>{
 const response=await fetch('/api/lens/'+name,{credentials:'same-origin',cache:'no-store',signal});
 if(!response.ok)throw Error('Memory is not available in Lens.');
 return (await response.json()).items;
}
async function trashPicture({recordId,pin}:Saved){
 const response=await fetch('/api/lens/findings/trash',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({recordId,pin})});
 if(!response.ok||!(await response.json()).moved)throw Error('This finding changed. Refresh the list before moving it to Trash.');
 window.dispatchEvent(new CustomEvent('world-memory:invalidated'));
}
export default function StartView(){
 const opening=useLens(state=>state.opening),error=useLens(state=>state.error),status=useLens(state=>state.status),input=useRef<HTMLInputElement>(null),savedList=useRef<HTMLElement>(null),addressButton=useRef<HTMLButtonElement>(null);
 const [attempt,retry]=useState(0);
 const [address,setAddress]=useState(''),[asking,setAsking]=useState(false),[saved,setSaved]=useState<Saved[]|null>(null),[trashError,setTrashError]=useState(''),[news,setNews]=useState<NewsPicture[]>([]),[problem,setProblem]=useState('');
 const [catalogError,setCatalogError]=useState('');
 useEffect(()=>{
  const doc=input.current?.ownerDocument??document,win=doc.defaultView??window,life=new AbortController();
  let active:AbortController|undefined;
  const refresh=()=>{
   active?.abort();
   if(doc.hidden){setSaved(null);setNews([]);return;}
   const request=active=new AbortController(),signal=AbortSignal.any([request.signal,AbortSignal.timeout(10_000)]);
   void Promise.all([cards<Saved>('findings',signal),cards<NewsPicture>('recent',signal)]).then(([items,recent])=>{
    if(!request.signal.aborted){setSaved(items);setNews(recent);setCatalogError('');}
   },()=>{
    if(!request.signal.aborted){setSaved([]);setNews([]);setCatalogError('Lens could not confirm access to saved pictures.');}
   });
  };
  const invalidate=()=>{setSaved(null);setNews([]);refresh();};
  refresh();
  // The visibility listener below already revokes access and reloads on resume.
  const timer=startVisibilityOwnedInterval(refresh,30_000,{ownerWindow:win,runOnResume:false});
  for(const host of new Set([window,win])){
   host.addEventListener('world-memory:invalidated',invalidate,{signal:life.signal});
   host.addEventListener('memory-adapter:changed',invalidate,{signal:life.signal});
  }
  doc.addEventListener('visibilitychange',invalidate,{signal:life.signal});
  return()=>{active?.abort();life.abort();timer.stop();};
 },[attempt]);
 const paste=async()=>{
  setProblem('');
  try{
   for(const item of await navigator.clipboard.read()){
    const type=item.types.find(value=>value.startsWith('image/'));
    if(type)return void openFile(new File([await item.getType(type)],'Pasted picture',{type}));
    if(item.types.includes('text/plain')){const text=(await (await item.getType('text/plain')).text()).trim();if(/^https?:\/\/\S+$/.test(text))return void openAddress(text);}
   }
   setProblem('The clipboard holds no picture or picture address.');
  }catch{setProblem(`The clipboard could not be read. Press ${isMacPlatform()?'⌘V':'Ctrl+V'} here instead.`);}
 };
 const shownNews=news.slice(0,12),more=Boolean(saved?.length)||shownNews.length>0;
 return <div className="lens-start">
  <div className="lens-start-in" data-more={more||undefined}>

   <div className="lens-lead">
    <section className="lens-drop ge-card ge-card-clear" aria-labelledby="lens-drop-title">
     <div className="lens-optics" aria-hidden="true"/>
     <div className="lens-drop-copy ge-over-art">
      <h2 id="lens-drop-title">Look up any picture</h2>
      <p>Drop a picture here or paste one. {status&&!status.reader?'Lens reads its file details and compares it with your Memory.':'Lens finds its subjects, words and file details on this computer.'} Nothing is sent until you start a search.</p>
      <div className="lens-actions">
       <button type="button" className="ge-btn ge-btn-primary" onClick={()=>input.current?.click()}><ImageUp/>Choose picture</button>
       <button type="button" className="ge-btn" onClick={()=>void paste()}><ClipboardPaste/>Paste</button>
       <button ref={addressButton} type="button" className="ge-btn" aria-expanded={asking} onClick={()=>setAsking(value=>!value)}><Link2/>Web address</button>
       {saved&&saved.length>0&&<button type="button" className="ge-btn" onClick={()=>{savedList.current?.scrollIntoView({block:'start'});savedList.current?.querySelector('button')?.focus({preventScroll:true});}}><Bookmark/>Saved pictures<span className="ge-figure">{saved.length}</span></button>}
      </div>
      {asking&&<form className="lens-address ge-field" onKeyDown={event=>{if(event.key!=='Escape')return;event.stopPropagation();setAsking(false);setProblem('');setLens({error:''});addressButton.current?.focus();}} onSubmit={event=>{event.preventDefault();if(address.trim())void openAddress(address.trim());}}><Link2 size={15} aria-hidden="true"/><input autoFocus aria-label="Picture web address" value={address} onChange={event=>setAddress(event.target.value)} placeholder="https://…/picture.jpg" inputMode="url"/><button type="submit" className="ge-btn ge-btn-small" disabled={!address.trim()}>Open</button></form>}
      <input ref={input} type="file" hidden accept="image/*,.heic,.heif,.avif,.tif,.tiff" onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void openFile(file);}}/>
      {opening&&<p className="lens-note" role="status">Opening {opening}…</p>}
      {catalogError&&<p className="lens-error" role="alert">{catalogError} <button type="button" className="ge-btn ge-btn-small" onClick={()=>retry(n=>n+1)}>Retry</button></p>}
      {(error||problem)&&<p className="lens-error" role="alert">{error||problem}</p>}
     </div>
    </section>
   </div>
   {saved&&saved.length>0&&<section ref={savedList} className="lens-saved" aria-labelledby="lens-saved-title"><h3 id="lens-saved-title">Saved pictures<small className="ge-figure">{saved.length}</small></h3><ul>{saved.map(item=><li key={item.recordId}><button type="button" className="lens-saved-trash" aria-label={`Move ${item.title} to Trash`} title="Move to Trash" onClick={()=>void trashPicture(item).then(()=>setSaved(list=>list?.filter(other=>other.recordId!==item.recordId)??null),reason=>setTrashError(reason instanceof Error?reason.message:'The picture could not be moved to Trash.'))}><Trash2 size={15} strokeWidth={1.6} aria-hidden="true"/></button><button type="button" onClick={()=>void openOriginal(item.originalId,item.title,item.recordId,item.pin)}><img src={`/api/lens/originals/${encodeURIComponent(item.originalId)}/thumb?${new URLSearchParams({record:item.recordId,pin:item.pin})}`} alt="" loading="lazy" onError={event=>{event.currentTarget.hidden=true;}}/><span>{item.title}</span></button></li>)}</ul>{trashError&&<p role="alert">{trashError}</p>}</section>}
   {shownNews.length>0&&<section className="lens-saved" aria-labelledby="lens-news-title"><h3 id="lens-news-title">From recent news</h3><ul>{shownNews.map(item=><li key={item.id}><button type="button" onClick={()=>void openAddress(item.imageUrl,item.title,item.id,item.pin)}><ImageUp aria-hidden="true"/><span>{item.title}</span></button></li>)}</ul></section>}
  </div>
 </div>;
}
