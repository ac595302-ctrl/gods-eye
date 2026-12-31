import {useState} from 'react';
import {Scan,ArrowDown,ArrowLeftRight,ChevronRight,FileText,Network,X} from 'lucide-react';
import type {Connection,Entity} from '../../../store/useEntityStore';
import {connectionSupport} from '../runtime/connectionSupport';
import './neuralConnectionDetails.css';

export default function NeuralConnectionDetails({connection,source,target,onTransfer,onClose,onInspectNode,onFit,locked}:{
 connection:Connection; onFit?():boolean; locked?:boolean;source?:Entity;target?:Entity;onTransfer?():void;onClose():void;onInspectNode?(id:string):void}){
 const support=connectionSupport(connection);
 const [missing,setMissing]=useState(false);
 return <aside data-neural-occlusion data-neural-transient className="neural-connection-details" aria-label="Connection details"
   onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.stopPropagation();onClose();}}}>
  <header><div><small>{support.affinity?'Exploration hint':support.association?'Recorded association':'Recorded relationship'}</small><h3>{connection.label.replace(/_/g,' ')}</h3></div><button type="button" autoFocus={!!onFit} aria-label="Close connection details" onClick={onClose}><X size={17}/></button></header>
  <div className="neural-connection-body">
   <NeuralConnectionPath connection={connection} source={source} target={target} onInspectNode={onInspectNode}/>
   {(onFit||(!support.affinity&&onTransfer))&&<div className="neural-connection-actions">
    {onFit&&<button className="ge-btn ge-btn-small" type="button" disabled={locked}
      title={locked?'Unlock the camera to bring both records into view':'Frame both records on this map'}
      onClick={()=>{setMissing(!onFit());}}><Scan size={15}/>{locked?'Camera locked':'Fit both'}</button>}
    {!support.affinity&&onTransfer&&<button className="ge-btn ge-btn-small" type="button" onClick={onTransfer}>Send graph</button>}
   </div>}
   {missing&&<p role="status" className="neural-connection-explanation">Both records need distinct positions on the current map. You can still inspect them above.</p>}
   {support.period&&<p className="neural-connection-explanation">{support.period}</p>}
   <p className="neural-connection-explanation">{support.explanation}</p>
   <div className="neural-connection-state"><span data-review={support.review}>{support.review==='verified'?'Marked reviewed':support.review==='rejected'?'Rejected':'Awaiting review'}</span>{support.basis&&<span>Topic match · {support.basis}</span>}</div>
   <section className="neural-connection-evidence"><h4>{support.association?'Association evidence':'Retained evidence'} <small>{support.fragments.length?`${support.fragments.length} fragment${support.fragments.length===1?'':'s'}`:''}</small></h4>
    {support.fragments.length?support.fragments.map((entry,index)=><blockquote key={index}><p>{entry.text}</p>{entry.field&&<cite>Source {entry.field}</cite>}</blockquote>):<p className="neural-connection-empty">No source excerpt is retained on this connection. Its recorded label and status are not a citation.</p>}
   </section>
   <section className="neural-connection-assessment"><h4>Evidence assessment</h4>{support.score===undefined?<><strong>Not assessed</strong><p>No numeric evidence assessment was supplied. A graph weight is used for display, not as a probability.</p></>:<><strong>{support.score.toFixed(2)} <small>/ 1 · recorded score</small></strong><p>This is the saved assessment, not a calibrated probability of truth.</p></>}
    {support.supporting!==undefined&&<small>{support.supporting} recorded source dependenc{support.supporting===1?'y group':'y groups'} · repeated copies do not add independent support</small>}
   </section>
   {support.originSourceId&&<details className="neural-connection-provenance"><summary>Provenance and validation</summary><p>Source reference <code>{support.originSourceId}</code></p><p>{support.validation?`Validation: ${support.validation.replace(/_/g,' ')}. `:''}A provenance reference preserves origin; it does not establish independent verification.</p></details>}
  </div>
 </aside>;
}

export function NeuralConnectionPath({connection,source,target,onInspectNode}:{connection:Connection;source?:Entity;target?:Entity;onInspectNode?(id:string):void}){
 const Direction=connectionSupport(connection).direction==='symmetric'?ArrowLeftRight:ArrowDown;
 return <div className="neural-connection-path">{[{node:source,id:connection.source},{node:target,id:connection.target}].map(({node,id},index)=><div key={id+index}>
    {index>0&&<Direction className="neural-connection-direction" size={17}/>}
    <button type="button" disabled={!onInspectNode} onClick={()=>onInspectNode?.(id)}><span className="neural-connection-kind">{node?.type==='document'?<FileText size={14}/>:<Network size={14}/>} {node?.type||'record'}</span><strong>{node?.name||id}</strong>{onInspectNode&&<ChevronRight className="neural-connection-inspect" size={14}/>}</button>
   </div>)}</div>;
}
