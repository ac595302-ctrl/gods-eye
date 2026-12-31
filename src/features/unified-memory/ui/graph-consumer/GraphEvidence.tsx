import { graphValidity } from '../../../../shared/graphValidity';
import { useMemo, useState, type ReactNode } from 'react';
import type { ResolvedGraphHandoff } from '../../../../shared/graphHandoff';
import GraphFigure from './GraphFigure';
import './graphEvidence.css';

const tag=(prefix:string,index:number)=>prefix+String(index+1).padStart(2,'0');
const human=(value:string)=>value.replace(/[_-]+/g,' ');
export function graphEvidenceRows(graph:ResolvedGraphHandoff) {
  const nodeNames=new Map(graph.items.map((item,index)=>[item.objectId,tag('N',index)]));
  const witnesses=new Map<string,{sourceId:string;version:ResolvedGraphHandoff['items'][number]['sourceIds'][number]['version'];members:string[]}>();
  const originals=new Map<string,{originalId:string;sha256:string;members:string[]}>();
  const members=[...graph.items.map((item,index)=>({item,label:tag('N',index)})),
    ...graph.relations.map((item,index)=>({item,label:tag('R',index)}))];
  for(const {item,label} of members){
    for(const source of item.sourceIds){
      const key=JSON.stringify([source.sourceId,source.version]),found=witnesses.get(key);
      if(found)found.members.push(label);else witnesses.set(key,{...source,members:[label]});
    }
    for(const original of item.originals){
      const key=JSON.stringify([original.originalId,original.sha256]),found=originals.get(key);
      if(found)found.members.push(label);else originals.set(key,{...original,members:[label]});
    }
  }
  return {nodeNames,sources:[...witnesses.values()],originals:[...originals.values()]};
}

function Rows({label,headers,rows}:{label:string;headers:string[];rows:ReactNode[][]}){
  const [page,setPage]=useState(0);const count=Math.max(1,Math.ceil(rows.length/20)),shown=Math.min(page,count-1),start=shown*20;
  return <details className="graph-evidence-disclosure" open={rows.length>0&&rows.length<=5}><summary>{label}<span>{rows.length.toLocaleString()}</span></summary>
    {rows.length?<><div className="graph-evidence-table" tabIndex={0} role="region" aria-label={label}><table><thead><tr>{headers.map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.slice(start,start+20).map((row,index)=><tr key={start+index}>{row.map((cell,i)=><td key={i}>{cell}</td>)}</tr>)}</tbody></table></div>
      {count>1&&<div className="graph-evidence-paging"><button className="ge-btn ge-btn-small" disabled={!shown} onClick={()=>setPage(shown-1)}>Previous</button><span>{start+1}–{Math.min(rows.length,start+20)} of {rows.length}</span><button className="ge-btn ge-btn-small" disabled={shown===count-1} onClick={()=>setPage(shown+1)}>Next</button></div>}</>:<p className="graph-evidence-note">No entries in the verified selection.</p>}
  </details>;
}

export default function GraphEvidence({graph}:{graph:ResolvedGraphHandoff}){
  const {nodeNames,sources,originals}=useMemo(()=>graphEvidenceRows(graph),[graph]);
  const recordRows=graph.items.map((item,index)=>[tag('N',index),item.title,item.kind+(item.subtype?' · '+human(item.subtype):''),human(item.reviewStatus),human(item.epistemicClass),item.sourceIds.length||'Operator record · no source reference',item.objectId,String(item.revision)]);
  const relationRows=graph.relations.map((edge,index)=>[tag('R',index),nodeNames.get(edge.sourceObjectId),edge.direction==='symmetric'?'↔':'→',nodeNames.get(edge.targetObjectId),edge.label,human(edge.relationType),human(edge.status),human(edge.epistemicStatus),human(edge.validationStatus),edge.basis==='operator'?'Operator assertion':'Source-backed',edge.scheme||'—',graphValidity(edge),edge.relationId,String(edge.revision)]);
  return <div className="graph-evidence" onCopyCapture={event=>event.preventDefault()} onCutCapture={event=>event.preventDefault()} onDragStart={event=>event.preventDefault()}>
    <div className="graph-evidence-summary"><strong>{graph.items.length} {graph.items.length===1?'record':'records'} · {graph.relations.length} {graph.relations.length===1?'link':'links'}</strong><span>{graph.scope==='investigative'?'Investigative':'Factual'} · {sources.length} source {sources.length===1?'version':'versions'}</span></div>
    <GraphFigure graph={graph}/>
    <Rows label="Records" headers={['Record','Name','Kind','Review','Evidence class','References','Canonical ID','Revision']} rows={recordRows}/>
    <Rows label="Recorded relationships" headers={['Link','Source','Direction','Target','Label','Type','Review','Evidence class','Validation','Basis','Scheme','Validity','Canonical ID','Revision']} rows={relationRows}/>
    <Rows label="Source citations" headers={['Source ID','Exact version','Supports']} rows={sources.map(source=>[source.sourceId,source.version,source.members.join(', ')])}/>
    <Rows label="Original references" headers={['Original ID','SHA-256','Supports']} rows={originals.map(origin=>[origin.originalId,origin.sha256,origin.members.join(', ')])}/>
    <p className="graph-evidence-note">Source access checked at {new Date(graph.resolvedAt).toLocaleString()}. Display permission only. Source references are versioned; they do not open raw source content here.</p>
  </div>;
}
