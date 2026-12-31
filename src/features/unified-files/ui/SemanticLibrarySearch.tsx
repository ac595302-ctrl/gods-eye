import {noJson} from '../../../shared/noJson';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {FileAudio,FileImage,FileVideo,FileText,Paperclip,Settings2,X} from 'lucide-react';
import {intelRuntimeClient} from '../../../application/clients/intelRuntimeClient';

type Modality='text'|'image'|'audio'|'video';
interface Match{modality:Modality;locator:Record<string,unknown>;score:number}
interface Result{objectId:string|null;sourceId:string;score:number|null;matches:Match[];label?:string;lanes?:Array<'keyword'|'meaning'>}
interface SearchLanes{keyword:string;meaning:string;meaningError?:string}
type SetupStatus={state:'idle'|'downloading'|'initializing'|'ready'|'failed';progress?:{completedFiles:number;totalFiles:number;file?:string;fileBytes?:number;fileTotalBytes?:number};reason?:string};
interface Status{setup?:SetupStatus;controlsOnly?:boolean;sources?:number;vectorBackend?:string;counts?:Array<{modality:string;status:string;count:number}>;coverage?:Record<string,number>;settings:{enabled:boolean;allowModelDownload:boolean;autoIndex?:boolean;rerank?:boolean};autoIndex?:{state:string;reason?:string;lastReport?:{sources:number;indexed:number}}|null;runtime:{available:boolean;reason?:string;downloadRequired?:boolean;setupRequired?:boolean};indexing:boolean}

const ICONS={text:FileText,image:FileImage,audio:FileAudio,video:FileVideo};
const FILTERS:Array<{id:''|Modality;label:string}>=[{id:'',label:'All'},{id:'text',label:'Text'},{id:'image',label:'Images'},{id:'audio',label:'Audio'},{id:'video',label:'Video'}];
const seconds=(value:unknown)=>{const total=Math.round(Number(value)||0);return Math.floor(total/60)+':'+String(total%60).padStart(2,'0');};
function where(match:Match){
 const locator=match.locator;
 if(typeof locator.startSeconds==='number')return seconds(locator.startSeconds)+'–'+seconds(locator.endSeconds);
 if(locator.lead)return 'title and summary';
 if(typeof locator.chunkIndex==='number')return 'passage '+(Number(locator.chunkIndex)+1);
 return '';
}
async function json<T>(response:Response){const body=await response.json().catch(noJson);if(!response.ok)throw Error(body.error||'The semantic index did not respond.');return body as T;}

/** Meaning search over the Unified Memory embedding space: a text query, or an image,
 * audio or video file, finds records of any modality. Indexing runs only on request. */
export default function SemanticLibrarySearch({onSelect,query,submit,onKeywords,origin=''}:{onSelect:(objectId:string)=>void;query:string;submit:number;onKeywords?():void;origin?:string}){
 const [open,setOpen]=useState(false);
 const [status,setStatus]=useState<Status|null>(null);
 const [filter,setFilter]=useState<''|Modality>('');
 const [results,setResults]=useState<Result[]|null>(null);
 const [resultContext,setResultContext]=useState('');
 const [resultLanes,setResultLanes]=useState<SearchLanes|null>(null);
 const [busy,setBusy]=useState('');
 const [error,setError]=useState('');
 const owner=useRef<AbortController|null>(null);
 const fileInput=useRef<HTMLInputElement>(null);
 const statusRead=useRef<AbortController|null>(null);
 const [statusError,setStatusError]=useState('');
 const [readingCoverage,setReadingCoverage]=useState(false);
 const [setup,setSetup]=useState<SetupStatus|null>(null);
 const [startingSetup,setStartingSetup]=useState(false);
 const [setupError,setSetupError]=useState('');
 const setupWorking=startingSetup||setup?.state==='downloading'||setup?.state==='initializing';

 const refreshStatus=useCallback(async(controls=false)=>{
  statusRead.current?.abort();
  const reader=new AbortController();
  statusRead.current=reader;
  setReadingCoverage(!controls);
  setStatusError('');
  try{
   const url='/api/world-memory/embeddings/status'+(controls?'?controls=1':'');
   const signal=AbortSignal.any([reader.signal,AbortSignal.timeout(controls?8_000:30_000)]);
   const next=await json<Status>(await fetch(url,{credentials:'same-origin',cache:'no-store',signal}));
   if(!reader.signal.aborted){setStatus(next);if(next.setup)setSetup(next.setup);}
  }catch(reason){
   if(!reader.signal.aborted)setStatusError(reason instanceof Error?reason.message:'Search settings could not be read.');
  }finally{if(!reader.signal.aborted)setReadingCoverage(false);}
 },[]);
 useEffect(()=>{void refreshStatus(true);return()=>{statusRead.current?.abort();owner.current?.abort();};},[refreshStatus]);
 useEffect(()=>{if(open&&status?.controlsOnly&&!setupWorking)void refreshStatus();},[open,status?.controlsOnly,refreshStatus,setupWorking]);
 // Only poll while a server-owned installation is active. Coverage remains stable until it finishes.
 useEffect(()=>{
  if(setup?.state!=='downloading'&&setup?.state!=='initializing')return;
  const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
   try{
    const next=await json<SetupStatus>(await fetch('/api/world-memory/embeddings/setup',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])}));
    if(controller.signal.aborted)return;
    setSetupError('');setSetup(next);
    if(next.state!=='downloading'&&next.state!=='initializing'){void refreshStatus(!open);return;}
   }catch(reason){if(controller.signal.aborted)return;setSetupError(reason instanceof Error?reason.message:'Could not read model setup progress.');}
   timer=setTimeout(poll,1500);
  };
  timer=setTimeout(poll,1000);
  return()=>{controller.abort();clearTimeout(timer);};
 },[setup?.state,open,refreshStatus]);
 const lastSearch=useRef<(()=>void)|null>(null),activeOrigin=useRef(origin);
 useEffect(()=>{
  owner.current?.abort();owner.current=null;lastSearch.current=null;
  setResults(null);setResultContext('');setResultLanes(null);setSenses([]);setSpellings([]);setBusy('');setError('');
 },[query,filter]);
 // A submit may arrive while this deferred panel is still loading. The parent
 // resets the counter on a mode change, so a positive value is pending intent,
 // including on first mount; opening the panel alone never starts inference.
 useEffect(()=>{if(submit>0&&query.trim())void searchText();},[submit]);
 // An origin change repeats only a search already submitted for this exact draft.
 useEffect(()=>{if(activeOrigin.current===origin)return;activeOrigin.current=origin;lastSearch.current?.();},[origin]);

 const labelled=async(rows:Result[],signal:AbortSignal)=>{
  const ids=rows.filter(row=>!row.label).map(row=>row.objectId).filter((id):id is string=>Boolean(id));
  if(!ids.length)return rows;
  const page=await intelRuntimeClient.listWorldMemoryObjectsByIds(ids,signal);
  const names=new Map(page.objects.map(object=>[object.id,object.displayLabel]));
  return rows.flatMap(row=>row.label||!row.objectId?[row]:names.has(row.objectId)?[{...row,label:names.get(row.objectId)}]:[]);
 };
 const [senses,setSenses]=useState<Array<{label:string;count:number;asked:boolean}>>([]),[spellings,setSpellings]=useState<string[]>([]);
 const search=async(body:BodyInit,headers:Record<string,string>,label:string,context:string,filename?:string,text?:string)=>{
  owner.current?.abort();const controller=new AbortController();owner.current=controller;
  lastSearch.current=()=>void search(body,headers,label,context,filename,text);
  setBusy(label);setError('');setResults(null);setResultLanes(null);setSenses([]);setSpellings([]);onSelect('');
  const provenance=activeOrigin.current?{app:activeOrigin.current}:undefined;
  let semanticSettled=false;
  // Word matches can be read while the local model and its background vector reader are working.
  // They are displayed with their own status and never with a similarity value.
  if(text&&(!filter||filter==='text')){
   void (async()=>{
    try{
     const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(12_000)]);
     const page=await json<{hits:Array<{object:{id:string;displayLabel:string}}> }>(await fetch('/api/world-memory/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:text,mode:'keyword',policyProfile:'operator-catalog',limit:20,provenance}),credentials:'same-origin',signal}));
     if(!semanticSettled&&!controller.signal.aborted){
      setResultContext(context);setResultLanes({keyword:'used',meaning:'pending'});
      setResults(page.hits.map(hit=>({objectId:hit.object.id,label:hit.object.displayLabel,sourceId:'',score:null,matches:[],lanes:['keyword']})));
     }
    }catch{/* The meaning response or its explicit failure still owns the search. */}
   })();
  }
  try{
   const params=new URLSearchParams({limit:'20',...(filter?{modalities:filter}:{}),...(filename?{name:filename}:{}),...(activeOrigin.current?{origin:activeOrigin.current}:{})});
   const page=await json<{results:Result[];lanes?:SearchLanes;senses?:Array<{label:string;count:number;asked:boolean}>;spellings?:string[]}>(await fetch('/api/world-memory/embeddings/search?'+params,{method:'POST',headers,body,credentials:'same-origin',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30_000)])}));
   if(controller.signal.aborted)return;
   const rows=await labelled(page.results,controller.signal);
   if(!controller.signal.aborted){semanticSettled=true;setResultContext(context);setResultLanes(page.lanes??{keyword:'skipped',meaning:rows.length?'used':'empty'});setResults(rows);setSenses(page.senses?.length&&page.senses.length>1?page.senses:[]);setSpellings(Array.isArray(page.spellings)?page.spellings.slice(0,4):[]);}
  }catch(reason){if(!controller.signal.aborted){
   semanticSettled=true;
   const message=reason instanceof Error?reason.message:String(reason);
   setResultLanes(current=>current?{...current,meaning:'failed',meaningError:message}:null);
   setError(message);
  }}
  finally{if(owner.current===controller)setBusy('');}
 };
 const searchText=()=>{const text=query.trim();if(text)void search(JSON.stringify({text}),{'Content-Type':'application/json'},'Searching by meaning…',text,undefined,text);};
 const searchFile=(file:File)=>void search(file,{'Content-Type':file.type||'application/octet-stream'},'Searching with '+file.name+'…',file.name,file.name);
 const configure=async(change:{enabled?:boolean;allowModelDownload?:boolean;autoIndex?:boolean;rerank?:boolean})=>{
  owner.current?.abort();lastSearch.current=null;setResults(null);
  const controller=new AbortController();owner.current=controller;
  const enabled=change.enabled??status?.settings.enabled;
  setBusy(enabled?'Turning the index on…':'Turning the index off…');setError('');
  try{await json(await fetch('/api/world-memory/embeddings/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change),credentials:'same-origin',signal:controller.signal}));if(!controller.signal.aborted)await refreshStatus();}
  catch(reason){if(owner.current===controller)setError(reason instanceof Error?reason.message:String(reason));}finally{if(owner.current===controller)setBusy('');}
 };
 const indexNext=async()=>{
  owner.current?.abort();const controller=new AbortController();owner.current=controller;
  setBusy('Indexing records and source passages…');setError('');setResults(null);
  try{const {report}=await json<{report:{sources:number;indexed:number;skipped:number;failed:number;errors:string[]}}>(await fetch('/api/world-memory/embeddings/index',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({limit:25}),credentials:'same-origin',signal:controller.signal}));
   if(controller.signal.aborted)return;
   if(report.failed)setError(report.failed+' sources could not be indexed: '+report.errors[0]);await refreshStatus();}
  catch(reason){if(owner.current===controller)setError(reason instanceof Error?reason.message:String(reason));}finally{if(owner.current===controller)setBusy('');}
 };

 const startSetup=async()=>{
  setStartingSetup(true);setSetupError('');setError('');statusRead.current?.abort();
  try{
   const next=await json<SetupStatus>(await fetch('/api/world-memory/embeddings/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({consent:true}),credentials:'same-origin',signal:AbortSignal.timeout(8000)}));
   setSetup(next);
   if(next.state==='ready'||next.state==='failed')void refreshStatus(!open);
  }catch(reason){setSetupError(reason instanceof Error?reason.message:String(reason));void refreshStatus(!open);}
  finally{setStartingSetup(false);}
 };
 const stopSetup=async()=>{
  try{await json(await fetch('/api/world-memory/embeddings/setup/cancel',{method:'POST',credentials:'same-origin',signal:AbortSignal.timeout(8000)}));}
  catch(reason){setSetupError(reason instanceof Error?reason.message:String(reason));}
 };
 const indexed=status?.counts?.filter(row=>row.status==='indexed').reduce((sum,row)=>sum+row.count,0)||0;
 const enabled=Boolean(status?.settings.enabled);
 const failed=status?.coverage?.failed||0;
 const setupRequired=Boolean(status&&(!enabled||status.runtime.downloadRequired||!status.runtime.available));
 const setupProgress=setup?.progress;
 const downloadProgress=setupProgress?.file&&typeof setupProgress.fileBytes==='number'&&setupProgress.fileBytes>0?' · '+(setupProgress.fileBytes/1e6).toFixed(1)+' MB'+(setupProgress.fileTotalBytes?' of '+(setupProgress.fileTotalBytes/1e6).toFixed(1)+' MB':'')+' for current file':'';
 const setupMessage=setup?.state==='initializing'?'Initializing the local model and checking that it works…':setupProgress?'Preparing model files ('+setupProgress.completedFiles+' of '+setupProgress.totalFiles+')'+downloadProgress:'Starting local model setup…';
 return <section className="unified-semantic" aria-label="Search by meaning">
  <div className="unified-semantic-status" role="status"><span>{!status?(statusError?'Search settings unavailable':'Reading search settings…'):setupWorking?setupMessage:enabled&&setupRequired?'Local meaning search needs model setup. Keyword search remains available.':enabled?status.controlsOnly?'Search indexed records by meaning · local model':indexed+' indexed titles, passages and files · local model'+(status.coverage?.partial?' · '+status.coverage.partial+' long '+(status.coverage.partial===1?'source':'sources')+' partly indexed; index again to continue':'')+(failed?' · '+failed+' '+(failed===1?'source':'sources')+' could not be indexed at the last check':''): 'Meaning search is off. Keyword search remains available.'}</span>
   <span className="unified-semantic-actions"><button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}><Settings2 size={14}/>Search settings</button>
    {enabled&&<button type="button" onClick={()=>fileInput.current?.click()} disabled={Boolean(busy)||setupWorking||!status?.runtime.available}><Paperclip size={14}/>Search with a file</button>}
    {busy&&<button type="button" onClick={()=>{owner.current?.abort();owner.current=null;lastSearch.current=null;setResultLanes(current=>current?.meaning==='pending'?{...current,meaning:'stopped'}:current);setBusy('');}}><X size={14}/>Stop</button>}
   </span>
  </div>
  {statusError&&<p className="unified-semantic-note" role="alert">{statusError}<button type="button" onClick={()=>void refreshStatus(!open)}>Try again</button></p>}
  {setupError&&<p className="unified-semantic-note" role="alert">{setupError}<button type="button" onClick={()=>void refreshStatus(!open)}>Refresh setup status</button></p>}
  {open&&readingCoverage&&!setupWorking&&<p className="unified-semantic-note" role="status">Reading index coverage…</p>}
  {enabled&&!setupRequired&&!setupWorking&&!status?.controlsOnly&&indexed===0&&!busy&&<p className="unified-semantic-note" role="status">Meaning search has read nothing yet. Keyword search finds the saved records.{onKeywords&&<button type="button" onClick={onKeywords}>Search by keyword</button>}</p>}
  <input ref={fileInput} type="file" hidden accept="image/*,audio/*,video/*" onChange={event=>{const file=event.target.files?.[0];if(file)searchFile(file);event.target.value='';}}/>
  {open&&<div className="unified-semantic-body">
   <strong>Search by meaning</strong>
   <p className="unified-semantic-note">Find related text, images, audio and video on this computer.</p>
   {status&&(setupRequired||status.runtime.setupRequired||setup?.state==='failed')&&!setupWorking&&<>
    <p className="unified-semantic-note">One-time setup (about 500 MB if uncached). Existing files are reused.</p>
    {setup?.state==='failed'&&<p className="unified-library-error" role="alert">{setup.reason}</p>}
    {!status.runtime.available&&!status.runtime.downloadRequired&&<p className="unified-semantic-note">{status.runtime.reason}</p>}
    <button type="button" className="meaning-install" disabled={Boolean(busy)} onClick={()=>void startSetup()}>{setup?.state==='failed'?'Retry model setup':status.runtime.setupRequired||status.runtime.downloadRequired?enabled&&!setupRequired?'Download remaining media files':'Download model and enable meaning search':'Enable local meaning search'}</button>
   </>}
   {setupWorking&&<button type="button" disabled={startingSetup} onClick={()=>void stopSetup()}>Stop setup</button>}
   {setup?.state==='ready'&&!setupRequired&&!setupWorking&&<p className="unified-semantic-note" role="status">Local model ready. {status?.settings.autoIndex!==false?'Automatic indexing has been scheduled.':'You can start indexing manually.'}</p>}
   {enabled&&!setupWorking&&<label><input type="checkbox" checked={enabled} disabled={Boolean(busy)} onChange={event=>void configure({enabled:event.target.checked})}/>Enable local meaning search</label>}
   {enabled&&!setupWorking&&<label><input type="checkbox" checked={Boolean(status?.settings.allowModelDownload)} disabled={Boolean(busy)} onChange={event=>void configure({allowModelDownload:event.target.checked})}/>Allow additional model downloads</label>}
   {enabled&&!setupWorking&&<>
   <label><input type="checkbox" checked={Boolean(status?.settings.rerank)} disabled={!status||!enabled||setupWorking||setupRequired||Boolean(busy)} onChange={event=>void configure({rerank:event.target.checked})}/>Improve English ranking (optional 23 MB model)</label>
   <label><input type="checkbox" checked={status?.settings.autoIndex!==false} disabled={!status||!enabled||setupWorking||setupRequired||Boolean(busy)} onChange={event=>void configure({autoIndex:event.target.checked})}/>Index new and updated records automatically</label>
   {enabled&&!setupWorking&&!setupRequired&&status?.autoIndex&&<p className="unified-semantic-note" role="status">{status.autoIndex.state==='indexing'?'Indexing new and changed records in the background…':status.autoIndex.state==='up-to-date'?(failed?'Some sources could not be indexed.':status.coverage?.partial?'Some sources are only partly indexed.':'At the last check, automatic indexing was up to date.'):status.autoIndex.state==='off'?'Automatic indexing is off.':status.autoIndex.state==='unavailable'||status.autoIndex.state==='failed'?(status.autoIndex.reason||'Automatic indexing is paused.'):'Automatic indexing starts shortly.'}</p>}
   <button type="button" onClick={()=>void indexNext()} disabled={!enabled||setupWorking||setupRequired||Boolean(busy)||!status?.runtime.available}>Index up to 25 records and sources</button>
   </>}
   <details className="unified-semantic-note"><summary>What gets indexed?</summary>Only eligible retained sources are indexed. Unchanged content is reused; restricted or model-prohibited material is excluded. Records with over 400 supporting receipts require a longer policy check and are currently excluded from title and summary indexing. Unsupported files are reported.</details>
  </div>}
  {enabled&&<div className="unified-semantic-filters" role="group" aria-label="Result types">{FILTERS.map(item=><button type="button" key={item.id||'all'} aria-pressed={filter===item.id} onClick={()=>{if(filter!==item.id){onSelect('');setFilter(item.id);}}}>{item.label}</button>)}</div>}
  {busy&&<p className="unified-semantic-note" role="status">{busy}</p>}
  {/* The status line above already says search is off; other failures still show. */}
  {error&&!(status&&!enabled&&/index is off/i.test(error))&&<p className="unified-library-error" role="alert">{error}</p>}
  {results&&<p className="unified-semantic-note" role="status">{resultContext}{resultLanes?.meaning==='pending'?' · Keyword matches while meaning search runs':resultLanes?.meaning==='off'?' · Meaning search is off. Showing keyword matches.':resultLanes?.meaning==='empty'&&resultLanes.keyword==='used'?' · No current indexed meaning matches. Showing keyword matches.':resultLanes?.meaning==='failed'?' · Meaning search unavailable. Showing keyword matches.':resultLanes?.meaning==='stopped'?' · Showing keyword matches. Meaning search stopped.':''}</p>}
  {results&&resultLanes?.meaningError&&<p className="unified-semantic-note" role="status">{resultLanes.meaningError}</p>}
  {enabled&&results&&!busy&&spellings.length>0&&<p className="unified-semantic-note">Includes other spellings of {spellings.map(word=>`“${word}”`).join(', ')}.</p>}
  {/* Name senses: results for a longer, different name (Indian Premier League for Premier League) follow; offer it by name. */}
  {enabled&&results&&!busy&&senses.length>1&&<div className="unified-semantic-filters" role="group" aria-label="Different names"><span className="unified-semantic-note">Showing {senses[0].label} first. A different name:</span>{senses.slice(1).map(sense=><button type="button" key={sense.label} onClick={()=>void search(JSON.stringify({text:sense.label}),{'Content-Type':'application/json'},'Searching by meaning…',sense.label,undefined,sense.label)}>{sense.label} ({sense.count})</button>)}</div>}
  {results&&<ol className="unified-semantic-results">
   {!results.length&&!busy&&(status?.controlsOnly||indexed>0)&&<li className="unified-semantic-note">No current indexed records match. Check index coverage in Search settings.</li>}
   {results.map(result=><li key={result.objectId||result.sourceId}><button type="button" disabled={!result.objectId} onClick={()=>result.objectId&&onSelect(result.objectId)}>
    <strong>{result.label||'Unlinked source'}</strong>
    <span>{result.matches.map((match,index)=>{const Icon=ICONS[match.modality];return <em key={index}><Icon size={12} aria-hidden="true"/>{match.modality}{where(match)?' · '+where(match):''}</em>;})}<small>{typeof result.score==='number'?'Similarity '+result.score.toFixed(3):result.lanes?.includes('meaning')?'Meaning match':'Keyword match'}</small></span>
   </button></li>)}
  </ol>}
  {enabled&&results===null&&!busy&&<p className="unified-semantic-note">Enter a description above and press Search, or search with a media file. A result opens the record.</p>}
 </section>;
}
