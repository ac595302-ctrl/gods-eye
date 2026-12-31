import React,{useState} from 'react';
import {Check,Search} from 'lucide-react';
export type CatalogChoice={id:string;name:string;provider?:string;free?:boolean;note?:string};
/** Same searchable, bounded list for every provider. No hardcoded model choices,
 * fallback substitution, inference request, or provider-specific persistence here. */
export default function ModelCatalog({models,value,onSelect,disabled=false,loading=false,available=true,unavailableText,searchLabel='Find research model'}:{
 models:readonly CatalogChoice[];value?:string;onSelect(id:string):void;disabled?:boolean;loading?:boolean;available?:boolean;unavailableText?:string;searchLabel?:string;
}){
 const [query,setQuery]=useState('');
 const visible=models.filter(model=>`${model.name} ${model.id} ${model.provider||''}`.toLowerCase().includes(query.trim().toLowerCase()));
 // One engine's own name under every model said nothing and crowded the rows (owner, 16 Dec 2026).
 const mixedProviders=new Set(models.map(model=>model.provider).filter(Boolean)).size>1;
 return <div className="shared-model-catalog">
  <label className="research-quick-search"><Search size={15}/><input autoFocus aria-label={searchLabel} placeholder="Search models…" maxLength={100} value={query} onChange={event=>setQuery(event.target.value)}/></label>
  {loading&&<p className="research-quick-empty" role="status">Loading current models…</p>}
  {!loading&&unavailableText&&<p className="research-quick-empty" role="status">{unavailableText}</p>}
  <div className="research-quick-model-list" role="group" aria-label="Available models">{available&&visible.slice(0,150).map(model=><button type="button" className="research-quick-option" key={model.id} aria-pressed={value===model.id} disabled={disabled} onClick={()=>onSelect(model.id)}><span><strong>{model.name}</strong>{(mixedProviders&&model.provider||model.note)&&<small>{[mixedProviders&&model.provider,model.note].filter(Boolean).join(' · ')}</small>}</span>{model.free&&<em className="research-quick-free">Free</em>}{value===model.id&&<Check size={16}/>}</button>)}</div>
  {!loading&&available&&!visible.length&&<p className="research-quick-empty">No matching models.</p>}
  {available&&visible.length>150&&<p className="research-quick-empty">Search to narrow {visible.length} models.</p>}
 </div>;
}
