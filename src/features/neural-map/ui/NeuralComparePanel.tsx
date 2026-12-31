import { isPlaceQuery } from '../../../shared/placePath';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import {useEffect,useRef,useState} from 'react';
import {Search,X,UserRound,FileText,Hash,AlignLeft} from 'lucide-react';
import type {MemoryProvenanceFilter} from '../../../shared/memoryProvenance';
import type {MemoryGraphSelection} from '../../../shared/memoryGraphSelection';
import {useNeuralDiscovery} from './useNeuralDiscovery';
import './memorySourceFilter.css';
export type NeuralCompareSelection=MemoryGraphSelection & {key:string;label:string};
type Tab='people'|'topics'|'text'|'articles';
const tabs:[Tab,string][]=[['people','People & entities'],['topics','Topics'],['text','Keywords'],['articles','Articles']];
export default function NeuralComparePanel({initial,sourceIds,provenance,busy,error,onApply,onClose,onReviewIdentity}:{initial:NeuralCompareSelection[];sourceIds?:string[];provenance?:MemoryProvenanceFilter;busy:boolean;error?:string;onApply(value:NeuralCompareSelection[]):void;onClose():void;onReviewIdentity(query:string):void}){
 const [selected,setSelected]=useState(initial),[query,setQuery]=useState(''),[debounced,setDebounced]=useState(''),[tab,setTab]=useState<Tab>('people');
 const input=useRef<HTMLInputElement>(null),ownerWindow=useOwnerWindow();
 useEffect(()=>{input.current?.focus();return()=>ownerWindow.document.getElementById('neural-compare-toggle')?.focus();},[ownerWindow]);
 useEffect(()=>{const timer=setTimeout(()=>setDebounced(query.trim()),180);return()=>clearTimeout(timer);},[query]);
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!busy){event.stopPropagation();onClose();}};ownerWindow.addEventListener('keydown',key);return()=>ownerWindow.removeEventListener('keydown',key);},[busy,onClose,ownerWindow]);
 const discovery=useNeuralDiscovery(debounced,query.trim()===debounced,sourceIds,provenance);
 const toggle=(value:NeuralCompareSelection)=>setSelected(current=>current.some(item=>item.key===value.key)?current.filter(item=>item.key!==value.key):current.length<8?[...current,value]:current);
 const records=discovery.data.records.filter(record=>tab==='people'?record.kind==='entity':record.kind!=='entity');
 const term=query.trim(), place=isPlaceQuery(term), textScope=place?term:'text:'+term;
 const addText=()=>{if(term.length>=2 && (!place||!term.endsWith(':')))toggle({key:textScope,query:textScope,label:(place?'Place':'Text')+' · '+term});};
 return <section role="dialog" aria-label="Compare map scopes" className="memory-source-filter neural-compare-panel">
  <header><div><h3>Compare</h3><p>Choose people, topics or text scopes. Show their recorded neighborhoods together; a shared path does not establish causation.</p></div><button disabled={busy} type="button" aria-label="Close comparison" onClick={onClose}><X size={16}/></button></header>
  <div className="neural-compare-selection" aria-label="Comparison draft"><div><strong>{selected.length}/8 selected</strong><button type="button" disabled={busy||!selected.length} onClick={()=>setSelected([])}>Clear selection</button></div>{selected.map(item=><span key={item.key}><b title={item.label}>{item.label}</b><button disabled={busy} type="button" aria-label={'Remove '+item.label+' from comparison draft'} onClick={()=>toggle(item)}><X size={13}/></button></span>)}{!selected.length&&<p>Add a person or scope below. Articles are a separate choice.</p>}</div>
  <div role="tablist" aria-label="Comparison scope type" className="neural-compare-tabs">{tabs.map(([id,label])=><button type="button" role="tab" aria-selected={tab===id} key={id} disabled={busy} onClick={()=>setTab(id)}>{label}</button>)}</div>
  <label className="neural-compare-search"><Search size={16}/><input ref={input} aria-label="Find comparison scope" maxLength={200} value={query} disabled={busy} placeholder={tab==='people'?'Find a person or entity…':tab==='topics'?'Find a recorded topic…':tab==='articles'?'Find an article…':'Add an exact phrase…'} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(tab==='text')addText();}}}/></label>
  <div className="neural-compare-results">
   {tab==='text'?<><p>Search a phrase or enter place:Cuba to compare reporting across locations.</p><button type="button" disabled={busy||term.length<2||place&&term.endsWith(':')||selected.length>=8&&!selected.some(item=>item.query===textScope)} onClick={addText}><AlignLeft size={16}/><span>Add {place?'place':'phrase'} “{term}”</span></button></>:tab==='topics'?discovery.data.topics.map(topic=><button type="button" key={topic.slug} disabled={busy||selected.length>=8&&!selected.some(item=>item.query===topic.query)} aria-pressed={selected.some(item=>item.query===topic.query)} onClick={()=>toggle({key:'topic:'+topic.slug,query:topic.query,label:'Topic · '+topic.label})}><Hash size={16}/><span><strong>{topic.label}</strong><small>Recorded topic classifications</small></span></button>):records.map(record=><button type="button" key={record.id} disabled={busy||selected.length>=8&&!selected.some(item=>item.objectId===record.id)} aria-pressed={selected.some(item=>item.objectId===record.id)} onClick={()=>toggle({key:'record:'+record.id,objectId:record.id,label:(record.kind==='entity'?'':'Article · ')+record.label})}>{record.kind==='entity'?<UserRound size={16}/>:<FileText size={16}/>}<span><strong>{record.label}</strong><small>{record.subtype==='person'?'Person':record.kind==='entity'?'Entity': 'Article / retained record'} · {record.basis}</small></span></button>)}
   {discovery.loading&&tab!=='text'&&<LoadingSkeleton label="Searching retained Memory" count={4} height={40} />}
   {discovery.failed&&tab!=='text'&&<p role="alert">Search unavailable. Change the search to retry; your draft is preserved.</p>}
   {!discovery.loading&&!discovery.failed&&tab!=='text'&&query.trim().length>=2&&!(tab==='topics'?discovery.data.topics.length:records.length)&&<p>No retained {tab==='people'?'person or entity':tab==='topics'?'topic':'article'} matches this scope.</p>}
   {tab==='people'&&<button type="button" disabled={busy} onClick={()=>onReviewIdentity(query.trim())}>Review missing person names in the catalog</button>}
  </div>
  {error&&<p role="alert">{error}</p>}
  <footer><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="button" disabled={busy||!selected.length} onClick={()=>onApply(selected)}>{busy?'Loading…':'Show connections'}</button></footer>
  <small>Current evidence filters apply to every choice. Only retained links are drawn, within the node cap.</small>
 </section>;
}
