import React,{useMemo,useState} from 'react';
import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import {groupParts,moveAssembly,ungroupAssembly} from '../../../shared/constructGrouping';

/** Select-and-group for a built construct (owner, 25 Nov 2026: "a group node system, like a merge, like in Excel...
 * select and group nodes, and then move them around the 3D plane. And let the model do it as well"). Groups are the
 * scene's assemblies, the same ones the model writes: a group moves, turns and scales as one, and Ungroup puts its
 * members back exactly where they were drawn. Every change goes through the scene's undo history. */
type Member={id:string;label:string;kind:'part'|'line'|'point';assembly?:string};
export default function ConstructGroupsPanel({spec,locked,onChange}:{spec:NodeSceneSpec;locked:boolean;onChange:(next:NodeSceneSpec)=>void}){
 const [selected,setSelected]=useState<Set<string>>(new Set()),[query,setQuery]=useState(''),[label,setLabel]=useState(''),[problem,setProblem]=useState('');
 const members=useMemo<Member[]>(()=>[...spec.parts.map(item=>({id:item.id,label:item.label,kind:'part' as const,assembly:item.assembly})),...(spec.strokes||[]).map(item=>({id:item.id,label:item.label,kind:'line' as const,assembly:item.assembly})),...spec.points.map(item=>({id:item.id,label:item.label,kind:'point' as const,assembly:item.assembly}))],[spec]);
 const groups=spec.assemblies||[],count=(id:string)=>members.filter(item=>item.assembly===id).length;
 const shown=members.filter(item=>!query.trim()||`${item.label} ${item.id}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0,200);
 // A step that suits the construct's size: 5% of its largest extent from the parts' placements.
 const step=useMemo(()=>{const values=spec.parts.flatMap(part=>[...(part.at as number[]),...(part.size as number[])].map(Math.abs)).filter(Number.isFinite);const big=Math.max(1,...values);return Number((big*.05).toPrecision(2));},[spec]);
 const apply=(edit:()=>NodeSceneSpec)=>{try{setProblem('');onChange(edit());}catch(error){setProblem(error instanceof Error?error.message:'That change could not be made.');}};
 const toggle=(id:string)=>setSelected(previous=>{const next=new Set(previous);if(next.has(id))next.delete(id);else next.add(id);return next;});
 return <section className="construct-groups" aria-label="Groups in this construct">
  <h4>Groups</h4>
  {groups.length?<ul className="construct-group-list">{groups.map(group=><li key={group.id}>
   <strong>{group.label}</strong><small>{count(group.id)} item{count(group.id)===1?'':'s'}</small>
   <div role="group" aria-label={`Move ${group.label}`}>
    {(['X','Y','Z'] as const).map((axis,index)=><React.Fragment key={axis}>
     <button type="button" className="ge-btn ge-btn-small" disabled={locked} aria-label={`Move ${group.label} ${axis} minus ${step}`} onClick={()=>apply(()=>moveAssembly(spec,group.id,{dx:index===0?-step:0,dy:index===1?-step:0,dz:index===2?-step:0}))}>{axis} −</button>
     <button type="button" className="ge-btn ge-btn-small" disabled={locked} aria-label={`Move ${group.label} ${axis} plus ${step}`} onClick={()=>apply(()=>moveAssembly(spec,group.id,{dx:index===0?step:0,dy:index===1?step:0,dz:index===2?step:0}))}>{axis} +</button>
    </React.Fragment>)}
    <button type="button" className="ge-btn ge-btn-small" disabled={locked} aria-label={`Turn ${group.label} 15 degrees left`} onClick={()=>apply(()=>moveAssembly(spec,group.id,{turnY:-15}))}>Turn −</button>
    <button type="button" className="ge-btn ge-btn-small" disabled={locked} aria-label={`Turn ${group.label} 15 degrees right`} onClick={()=>apply(()=>moveAssembly(spec,group.id,{turnY:15}))}>Turn +</button>
    <button type="button" className="ge-btn ge-btn-small" disabled={locked} aria-label={`Make ${group.label} smaller`} onClick={()=>apply(()=>moveAssembly(spec,group.id,{scaleBy:1/1.1}))}>Scale −</button>
    <button type="button" className="ge-btn ge-btn-small" disabled={locked} aria-label={`Make ${group.label} larger`} onClick={()=>apply(()=>moveAssembly(spec,group.id,{scaleBy:1.1}))}>Scale +</button>
    <button type="button" className="ge-btn ge-btn-small" disabled={locked} aria-label={`Ungroup ${group.label}`} onClick={()=>apply(()=>ungroupAssembly(spec,group.id))}>Ungroup</button>
   </div>
  </li>)}</ul>:<p>No groups yet. Select parts below and group them to move them as one.</p>}
  <div className="construct-group-picker">
   <input type="search" aria-label="Find parts to group" placeholder={`Find among ${members.length} parts and lines`} value={query} onChange={event=>setQuery(event.target.value)}/>
   <ul aria-label="Parts and lines">{shown.map(item=><li key={item.id}><label>
    <input type="checkbox" checked={selected.has(item.id)} disabled={locked} onChange={()=>toggle(item.id)}/>
    <span>{item.label}</span><small>{item.kind}{item.assembly?` · in ${groups.find(group=>group.id===item.assembly)?.label||item.assembly}`:''}</small>
   </label></li>)}</ul>
   <div className="construct-group-make">
    <input aria-label="Name of the new group" placeholder={`Group ${groups.length+1}`} value={label} onChange={event=>setLabel(event.target.value)}/>
    <button type="button" className="ge-btn ge-btn-small" disabled={locked||selected.size<1} onClick={()=>apply(()=>{const next=groupParts(spec,[...selected],label.trim()||`Group ${groups.length+1}`);setSelected(new Set());setLabel('');return next;})}>Group selected ({selected.size})</button>
   </div>
  </div>
  {problem&&<p role="alert" className="construct-group-problem">{problem}</p>}
 </section>;
}
