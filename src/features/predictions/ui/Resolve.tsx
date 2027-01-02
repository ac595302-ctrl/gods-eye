import React,{useRef,useState} from 'react';
import {ChevronDown,X} from 'lucide-react';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {predictionsClient,type Member,type Outcome} from './client';
import {dateLabel} from './words';
import {useEvidenceSearch} from './useEvidenceSearch';

const searchSettlingSources=async(query:string,signal:AbortSignal)=>(await predictionsClient.sources(query,signal)).sources;
export function Resolve({predictionId,outcomes,members,open=false,onChanged}:{predictionId:string;outcomes:Outcome[];members:Member[];open?:boolean;onChanged():void}){
 const [outcome,setOutcome]=useState(''),[source,setSource]=useState<{sourceId:string;title:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [query,setQuery]=useState(''),[focused,setFocused]=useState(false),input=useRef<HTMLInputElement>(null),root=useRef<HTMLDivElement>(null),ownerWindow=useOwnerWindow();
 const words=source?'':query.trim(),search=useEvidenceSearch(words,searchSettlingSources,220,ownerWindow);
 const found=words.length>=2&&search.state.status==='ready'?search.state.items:[];
 const options=!focused?[]:words.length>=2?found:!words?members.map(item=>({sourceId:item.sourceId,title:item.title,createdAt:item.knownAt})):[];
 const navigate=(event:React.KeyboardEvent)=>{if(event.key==='Escape'){event.stopPropagation();input.current?.focus();setFocused(false);return;}if(!['ArrowDown','ArrowUp'].includes(event.key))return;if(!focused){setFocused(true);ownerWindow.requestAnimationFrame(()=>root.current?.querySelector<HTMLButtonElement>('button[data-search-result]')?.focus());event.preventDefault();return;}
  const buttons=Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button[data-search-result]')||[]);if(!buttons.length)return;event.preventDefault();const index=buttons.indexOf(event.target as HTMLButtonElement),next=event.key==='ArrowDown'?(index+1)%buttons.length:(index<=0?buttons.length-1:index-1);buttons[next].focus();};
 const save=async()=>{if(!source)return;setBusy(true);setError('');try{await predictionsClient.resolve(predictionId,outcome,source.sourceId);onChanged();}catch(cause){setError((cause as Error).message);}finally{setBusy(false);}};
 return <details className="predictions-card ge-card" open={open||undefined}><summary>Record the outcome<ChevronDown size={15} strokeWidth={1.5} aria-hidden="true"/></summary>
  <p className="predictions-note">When the day comes, choose what happened and the source that shows it. Every version of this forecast is scored with it.</p>
  <div className="predictions-row">
   <label className="predictions-field"><span>What happened</span><select value={outcome} onChange={event=>setOutcome(event.target.value)}><option value="">Choose…</option>{outcomes.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
   <div className="predictions-field"><span>Source that settles it</span>
    {source?<div className="predictions-subject-chip"><span><strong>{source.title}</strong></span><button type="button" className="predictions-icon-button" aria-label="Change source" onClick={()=>setSource(null)}><X size={14} aria-hidden="true"/></button></div>
     :<div className="predictions-subject-search" ref={root} onKeyDown={navigate} onFocus={()=>setFocused(true)} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setFocused(false);}}><input ref={input} aria-label="Find the settling source" placeholder="Search Memory for the report that settles it…" value={query} onClick={()=>setFocused(true)} onChange={event=>{setFocused(true);setQuery(event.target.value);}}/>
      {words.length>=2&&search.state.status==='loading'&&<p className="predictions-muted" role="status">Searching Memory…</p>}
      {words.length>=2&&search.state.status==='failed'&&<p className="predictions-error" role="alert">Memory could not be searched. <button type="button" className="predictions-link" onClick={search.retry}>Try again</button></p>}
      {words.length>=2&&search.state.status==='ready'&&!found.length&&<p className="predictions-note">No matching source found.</p>}
      {options.length>0&&<div className="predictions-subject-results" aria-label="Sources">{options.map(item=>
       <button key={item.sourceId} data-search-result type="button" onClick={()=>{setSource({sourceId:item.sourceId,title:item.title});setQuery('');}}><strong>{item.title}</strong><span>{dateLabel(item.createdAt)}</span></button>)}</div>}
     </div>}
   </div>
  </div>
  {error&&<p className="predictions-error" role="alert">{error}</p>}
  <div className="predictions-actions"><button type="button" className="ge-btn ge-btn-primary" disabled={!outcome||!source||busy} onClick={()=>void save()}>Save outcome</button></div>
 </details>;
}
