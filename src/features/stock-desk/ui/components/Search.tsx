import React,{useEffect,useId,useRef,useState} from 'react';
import {Search as SearchIcon,Loader2,X,ArrowUpRight,History} from 'lucide-react';
import {clearSearchHistory,recentSearches,recordSearch,removeSearch,searchHistoryDetail,setSearchHistoryEnabled,useSearchHistory} from '../../../unified-memory/searchHistory/searchHistory';
import {searchAssets,type SearchResult} from '../lib/api';
import AssetIdentity from './AssetIdentity';
import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import {isMacPlatform} from '../../../../platform/studio/ui/StudioMenus';

/** Instrument search. With `onCommand`, an empty field shows ⌘K, which opens the desk's command palette. */
export function Search({onSelect,onCommand}:{onSelect(symbol:string):void;onCommand?():void}){
  const [query,setQuery]=useState(''),[results,setResults]=useState<SearchResult[]>([]),[loading,setLoading]=useState(false),[open,setOpen]=useState(false),[active,setActive]=useState(-1),[error,setError]=useState('');
  const ownerWindow=useOwnerWindow(),root=useRef<HTMLDivElement>(null),owner=useRef(0),listId=useId(),debounced=query.trim().slice(0,64);
  const history=useSearchHistory(),[recentWanted,setRecentWanted]=useState(false),recent=open&&recentWanted&&!query.trim()?recentSearches('stock-desk','',6,history):[],[confirmClear,setConfirmClear]=useState(false);
  useEffect(()=>{
    const generation=++owner.current,controller=new AbortController();
    if(!debounced){setResults([]);setLoading(false);return;}
    setLoading(true);setError('');
    const timer=setTimeout(()=>{void searchAssets(debounced,controller.signal).then(data=>{
      if(controller.signal.aborted||generation!==owner.current)return;
      setResults((Array.isArray(data)?data:[]).filter(item=>/^[A-Z0-9.\-^=]{1,24}$/.test(item.symbol)).slice(0,8));setActive(-1);setOpen(true);
    }).catch(()=>{if(!controller.signal.aborted&&generation===owner.current){setResults([]);setError('Search is unavailable. Try again.');setOpen(true);}}).finally(()=>{if(!controller.signal.aborted&&generation===owner.current)setLoading(false);});},300);
    return()=>{clearTimeout(timer);controller.abort();};
  },[debounced]);
  useEffect(()=>{const doc=ownerWindow.document;const close=(event:MouseEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};doc.addEventListener('mousedown',close);return()=>doc.removeEventListener('mousedown',close);},[ownerWindow]);
  const choose=(symbol:string)=>{owner.current++;setOpen(false);setRecentWanted(false);setQuery('');setResults([]);setLoading(false);recordSearch('stock-desk',symbol);onSelect(symbol);};
  const show=open&&Boolean(query.trim()),showRecent=!show&&recent.length>0,rows=show?results.length:recent.length;
  return <div ref={root} className="stock-symbol-search">
    <div className="stock-symbol-input"><SearchIcon size={16}/><input type="text" role="combobox" aria-label="Search market instruments" aria-autocomplete="list" aria-expanded={show||showRecent} aria-controls={listId} aria-activedescendant={(show||showRecent)&&active>=0?`${listId}-${active}`:undefined} placeholder="Search symbols..." maxLength={64} value={query} onChange={event=>{if(event.target.value.trim().slice(0,64)!==query.trim().slice(0,64)){owner.current++;setResults([]);setActive(-1);}setQuery(event.target.value);setOpen(true);}} onFocus={()=>query.trim()&&setOpen(true)} onPointerDown={()=>{setRecentWanted(true);setOpen(true);}} onBlur={()=>setRecentWanted(false)} onKeyDown={event=>{
      if(event.key==='Escape'){event.preventDefault();setOpen(false);return;}
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();setOpen(true);if(!query.trim())setRecentWanted(true);setActive(index=>rows?(index<0?(event.key==='ArrowDown'?0:rows-1):(index+(event.key==='ArrowDown'?1:-1)+rows)%rows):-1);}
      if(event.key==='Enter'&&show&&results.length){event.preventDefault();choose(results[Math.max(0,active)].symbol);}
      if(event.key==='Enter'&&showRecent&&active>=0&&recent[active]){event.preventDefault();choose(recent[active].query);}
    }}/>{loading?<Loader2 size={15} className="animate-spin"/>:query?<button type="button" aria-label="Clear instrument search" onClick={()=>{owner.current++;setQuery('');setOpen(false);setResults([]);setLoading(false);}}><X size={14}/></button>:onCommand?<button type="button" className="stock-symbol-command" aria-label={`Commands (${isMacPlatform()?'⌘K':'Ctrl+K'})`} title="Commands: a symbol and a function, a section, ask, link or a saved view" onClick={onCommand}><kbd>{isMacPlatform()?'⌘K':'Ctrl+K'}</kbd></button>:<kbd>↵</kbd>}</div>
    {showRecent&&<div className="stock-symbol-results"><div className="stock-symbol-results-label">Recent searches</div><div role="listbox" id={listId} aria-label="Recent instrument searches">{recent.map((entry,index)=><div role="option" aria-selected={index===active} id={`${listId}-${index}`} key={entry.key} className="stock-symbol-recent" onMouseEnter={()=>setActive(index)} onMouseDown={event=>event.preventDefault()} onClick={()=>choose(entry.query)}><History size={15} aria-hidden="true"/><span><strong>{entry.query}</strong><small>{searchHistoryDetail(entry)}</small></span><button type="button" aria-label={`Remove ${entry.query} from search history`} title="Remove from search history" onClick={event=>{event.stopPropagation();removeSearch('stock-desk',entry.key);}}><X size={13} aria-hidden="true"/></button></div>)}</div>
      <div className="stock-symbol-history" onMouseDown={event=>event.preventDefault()}>{confirmClear?<><button type="button" onClick={()=>{clearSearchHistory('stock-desk');setConfirmClear(false);}}>Clear all Stock Desk searches</button><button type="button" onClick={()=>setConfirmClear(false)}>Keep</button></>:<><button type="button" onClick={()=>setConfirmClear(true)}>Clear</button><button type="button" title="Stop keeping Stock Desk searches. Turn it on again in Settings › Memory." onClick={()=>setSearchHistoryEnabled(false,'stock-desk')}>Turn off</button></>}</div></div>}
    {show&&<div className="stock-symbol-results"><div className="stock-symbol-results-label">Instruments <span>Select to explore</span></div><div role="listbox" id={listId} aria-label="Instrument search results">{results.map((result,index)=><button type="button" role="option" aria-selected={index===active} id={`${listId}-${index}`} key={`${result.symbol}-${index}`} onMouseEnter={()=>setActive(index)} onClick={()=>choose(result.symbol)}><AssetIdentity symbol={result.symbol}/><span><strong>{result.displaySymbol||result.symbol}</strong><small>{result.description}</small></span><em>{result.type==='Common Stock'?'Stock':result.type}</em><ArrowUpRight size={13}/></button>)}</div>{!results.length&&<p role="status">{loading?'Finding instruments…':error||'No matching instruments.'}</p>}</div>}
  </div>;
}
