import {useMemo,useState} from 'react';
import type {WorldMemoryNode} from '../../../types/worldMemory';

/** Presentation-only exclusions; the containing filter owns Apply/Cancel. */
export default function NeuralRecordFilter({nodes,excluded,onChange}:{nodes:WorldMemoryNode[];excluded:string[];onChange(ids:string[]):void}){
 const [query,setQuery]=useState('');
 const hidden=useMemo(()=>new Set(excluded),[excluded]);
 const matching=useMemo(()=>nodes.filter(node=>!query.trim()||node.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())),[nodes,query]);
 const rows=matching.slice(0,100);
 return <div className="neural-record-filter">
  <p>Hide individual loaded records and their links. Source criteria also apply to future pages and model retrieval.</p>
  <div className="memory-source-fields"><label className="memory-filter-wide">Find a loaded record<input aria-label="Find a loaded record" placeholder="Search names and titles" value={query} onChange={event=>setQuery(event.target.value)}/></label></div>
  <div className="neural-record-filter-actions"><button onClick={()=>onChange([])}>Show all records</button><button onClick={()=>onChange([...new Set([...excluded,...matching.map(node=>node.id)])])}>Hide matching records</button><button disabled={!query.trim()||!matching.length} onClick={()=>{const ids=new Set(matching.map(node=>node.id));onChange(nodes.filter(node=>!ids.has(node.id)).map(node=>node.id));}}>Show only matching records</button></div>
  <div className="neural-record-filter-list">{rows.map(node=><label key={node.id}><input type="checkbox" aria-label={'Show '+node.label} checked={!hidden.has(node.id)} onChange={()=>{const next=new Set(hidden);if(next.has(node.id))next.delete(node.id);else next.add(node.id);onChange([...next]);}}/><span>{node.label}<small>{node.kind.replace(/_/g,' ')}</small></span></label>)}{!rows.length&&<p>No loaded records match.</p>}</div>
  <small>{rows.length} shown · {nodes.length} loaded · {hidden.size} hidden{nodes.length>100?' · Search to narrow the list.':''}</small>
 </div>;
}
