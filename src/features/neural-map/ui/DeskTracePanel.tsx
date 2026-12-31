import {useState} from 'react';
import SportsReviewSection,{type ScoreControl} from '../../global-feed/ui/sports/SportsReviewSection';
import { Clock3, ShieldCheck, Users, X } from 'lucide-react';
import type { WorldMemoryNode,WorldMemoryEdge } from '../../../types/worldMemory';
import type { Connection, Entity } from '../../../store/useEntityStore';
import {NeuralConnectionPath} from './NeuralConnectionDetails';
import type { DeskTraceEvidence, DeskTraceProvenance } from '../../../shared/deskTrace';
import './deskTracePanel.css';

const time = (value:string|number|null) => {
  const date=typeof value==='string'?new Date(value):new Date(value??NaN);
  return Number.isFinite(date.getTime())?date.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'})+' UTC':'Time unavailable';
};

function Evidence({evidence,scoreControls}:{evidence:DeskTraceEvidence;scoreControls?:ScoreControl[]}) {
  if(evidence.state==='unsupported'||evidence.state==='unretained')return <p className="desk-trace-note">{evidence.label}</p>;
  if(evidence.state==='metrics')return <section className="desk-trace-evidence"><h3>{evidence.label}</h3>
    <dl className="desk-trace-metrics">{evidence.rows.map((row,index)=><div key={index}><dt>{row.label}</dt>
      <dd>{row.value}{row.detail&&<small>{row.detail}</small>}</dd></div>)}</dl></section>;
  if(evidence.state==='timeline')return <section className="desk-trace-evidence"><h3>{evidence.label}</h3>
    {evidence.events.length?<ol className="desk-trace-timeline">{evidence.events.map((event,index)=><li key={index}>
      <time dateTime={event.at}>{time(event.at)}</time><strong>{event.label}</strong>
      {event.detail&&<small>{event.detail}</small>}</li>)}</ol>:<p className="desk-trace-note">No retained events in this section.</p>}</section>;
  if(evidence.state==='table'){
    return evidence.sportsPanel?<SportsReviewSection key={evidence.sportsPanel.sourceId+'|'+evidence.sportsPanel.slot}
      panel={evidence.sportsPanel} scoreControls={scoreControls} compact/>:<p className="desk-trace-note">The selected sports section is unavailable.</p>;
  }
  if(evidence.state!=='series')return null;
  return <PriceHistory evidence={evidence}/>;
}

const numberText=(value:number)=>value.toLocaleString(undefined,{maximumSignificantDigits:12});
function PriceHistory({evidence}:{evidence:Extract<DeskTraceEvidence,{state:'series'}>}){
  const {points}=evidence;
  const [index,pick]=useState(points.length-1);
  const current=Math.min(points.length-1,index),point=points[current];
  if(!point)return <p className="desk-trace-note">No price observations were retained in this range.</p>;
  const low=Math.min(...points.map(point=>point.value)),high=Math.max(...points.map(point=>point.value));
  const span=high-low||1,duration=points.at(-1)!.time-points[0].time||1;
  const positions=points.map(point=>({x:points.length>1?8+304*(point.time-points[0].time)/duration:160,y:high===low?40:68-56*(point.value-low)/span}));
  return <section className="desk-trace-evidence"><h3>{evidence.label}</h3>
    {points.length>0&&<figure className="desk-trace-chart">
      <div className="desk-chart-readout"><strong>{numberText(point.value)} {evidence.unit}</strong><time>{time(point.time*1000)}</time></div>
      <svg viewBox="0 0 320 80" onPointerMove={event=>{
          const box=event.currentTarget.getBoundingClientRect(),x=(event.clientX-box.left)*320/box.width;
          let nearest=0;
          for(let i=1;i<positions.length;i++)if(Math.abs(positions[i].x-x)<Math.abs(positions[nearest].x-x))nearest=i;
          if(nearest!==current)pick(nearest);
        }} role="img" aria-label={evidence.label+', '+points.length+' retained points'}>
        <path d="M8 12H312 M8 40H312 M8 68H312" stroke="currentColor" opacity=".2" strokeDasharray="3 4"/>
        <path d={'M'+positions[current].x+' 4V76'} stroke="currentColor" opacity=".5"/>
        {positions.length>1&&<polyline fill="none" stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke" points={positions.map(point=>point.x+','+point.y).join(' ')}/>}
        <circle cx={positions[current].x} cy={positions[current].y} r="4" fill="currentColor"/>
      </svg>
      {points.length>1&&<input className="desk-trace-scrub" type="range" min={0} max={points.length-1} value={current}
        aria-label="Inspect price observation" aria-valuetext={time(point.time*1000)+' · '+numberText(point.value)+' '+(evidence.unit||'')}
        onChange={event=>pick(event.currentTarget.valueAsNumber)}/>}
      <figcaption>{evidence.sampling} · {evidence.unit||'Currency unavailable'}<small>{time(points[0].time*1000)} – {time(points.at(-1)!.time*1000)}</small></figcaption>
    </figure>}
    <p className="desk-trace-note">{evidence.source}</p>
    {points.length>0&&<details><summary>Retained observations ({points.length})</summary>
      <dl className="desk-trace-metrics">{points.map(point=><div key={point.time}><dt>{time(point.time*1000)}</dt>
        <dd>{point.value.toLocaleString(undefined,{maximumSignificantDigits:12})} {evidence.unit}</dd></div>)}</dl></details>}
  </section>;
}

export type DeskTraceInspection={
  nodes:readonly WorldMemoryNode[];edges:readonly WorldMemoryEdge[];selectedNode?:string;selectedRelation?:string;
  connection?:Connection;source?:Entity;target?:Entity;
  onNode(id:string):void;onRelation(id:string):void;onClear():void;
};
type Props = {state:'checking'|'paused'|'access'|'stale'|'unavailable'|'expired';onClose():void;onRefresh?():void;provenance?:never}
  | {state:'ready';provenance:DeskTraceProvenance;onClose():void;inspection?:DeskTraceInspection;compactHeader?:boolean;onTeams?():void;expanded?:boolean};

/** One compact panel for an exact originating desk projection. No fetch,
 * generic record reader, chart provider or graph model is owned here. */
export default function DeskTracePanel(props:Props) {
  const provenance=props.state==='ready'?props.provenance:null;
  const inspection=props.state==='ready'&&props.expanded?props.inspection:undefined;
  const scoreControls:ScoreControl[]|undefined=inspection?.nodes.flatMap(node=>{
    const side=node.metadata?.side;
    return side==='home'||side==='away'?[{name:node.label,side,selected:node.nodeKey===inspection.selectedNode,
      inspect:()=>inspection.onNode(node.nodeKey)}]:[];
  });
  const status=props.state==='checking'?'Checking selected evidence…':props.state==='paused'?'Selection paused.'
    :props.state==='access'?'The selected evidence has no current display grant.'
      :props.state==='expired'?'The display check expired. Check the same edition again.'
      :props.state==='stale'?'The selected edition could not be confirmed. Return to its desk and choose the evidence again.'
        :'The selected evidence could not be verified.';
  return <aside className="desk-trace-panel" data-neural-occlusion data-neural-transient aria-label="Selected source provenance">
    <header><div><h2>{provenance?.originLabel||'Selected evidence'}</h2>{provenance&&<p>{provenance.scope}</p>}</div>
      <button className="ge-btn ge-btn-small ge-btn-icon" type="button" onClick={props.onClose} aria-label={provenance?'Close source provenance':'Close selection'}><X size={17}/></button></header>
    <div className="desk-trace-body">
      {!provenance?<><p role="status" className="desk-trace-note">{status}</p>{(props.state==='expired'||props.state==='unavailable')&&props.onRefresh&&<button type="button" className="ge-btn ge-btn-small" onClick={props.onRefresh}>Check again</button>}</>:<>
        {!(props.state==='ready'&&props.compactHeader)&&<h3 className="desk-trace-title">{provenance.title}</h3>}
        <div className="desk-trace-indicator"><ShieldCheck size={15} aria-hidden="true"/>
          <span>{provenance.sourceCount} {provenance.sourceCount===1?'source':'sources'} checked</span>
          {provenance.originLabel!=='Sports Desk'&&<time><Clock3 size={13} aria-hidden="true"/>{time(provenance.observationTime)}</time>}</div>
        {props.state==='ready'&&props.onTeams&&<div className="desk-trace-teams">
          <button type="button" className="ge-btn ge-btn-small" aria-pressed={props.expanded} onClick={props.onTeams}>
            <Users size={15} aria-hidden="true"/>{props.expanded?'Game only':'Show both teams'}
          </button>
        </div>}
        {props.state==='ready'&&props.inspection&&(props.inspection.selectedNode||props.inspection.selectedRelation)&&
          <TraceInspection inspection={props.inspection}/>}
        <Evidence evidence={provenance.evidence} scoreControls={scoreControls}/>
        {provenance.additionalEvidence?.map((evidence,index)=><Evidence key={index} evidence={evidence} scoreControls={scoreControls}/>)}
        {props.state==='ready'&&props.inspection&&!props.inspection.selectedNode&&!props.inspection.selectedRelation&&
          <TraceInspection inspection={props.inspection}/>}
        {provenance.sourceRefs?.length&&<details><summary>Exact source references ({provenance.sourceRefs.length})</summary><ul className="desk-trace-graph-list">{provenance.sourceRefs.map(id=><li key={id}>{id}</li>)}</ul></details>}
        <p className="desk-trace-note">{provenance.originLabel==='Sports Desk'?'This is a display-only selected source. Export requires separate verification.':provenance.exportPolicy==='allowed'?'Any export requires a separate verified authorization.':'Export '+provenance.exportPolicy+' for this retained source.'}</p>
      </>}
    </div>
  </aside>;
}

function TraceInspection({inspection}:{inspection:DeskTraceInspection}) {
  const {nodes,edges,selectedNode,selectedRelation,connection,source,target,onNode,onRelation,onClear}=inspection;
  const chosen=nodes.find(node=>node.nodeKey===selectedNode);
  const link=edges.find(edge=>edge.id===selectedRelation);
  const byKey=new Map(nodes.map(node=>[node.nodeKey,node]));
  return <section className="desk-trace-evidence" aria-label="Exact graph records">
    {(chosen||link)&&<div className="desk-trace-inspected"><strong>{chosen?.label||link?.metadata?.label as string}</strong>
      <button type="button" className="ge-btn ge-btn-small" onClick={onClear}>All records</button></div>}
    {chosen&&<p className="desk-trace-note">{String(chosen.metadata?.objectType||chosen.kind).replace(/_/g,' ')} · {String(chosen.metadata?.reviewStatus||'review unavailable')}</p>}
    {chosen&&chosen.metadata?.side!=null&&<p className="desk-trace-note">
      {chosen.metadata.side==='home'?'Home':'Away'} team · {time(String(chosen.metadata.checkedAt))}</p>}
    {link&&connection&&<><NeuralConnectionPath connection={connection} source={source} target={target} onInspectNode={onNode}/>
      <p className="desk-trace-note">{link.metadata?.direction==='directed'?'Directed relationship':'Symmetric relationship'} · {String(link.metadata?.status||'review unavailable')} · {String(link.metadata?.validationStatus||'validation unavailable')}</p></>}
    <details><summary>Records ({nodes.length})</summary>
      <ul className="desk-trace-graph-list">{nodes.map(node=><li key={node.id}><button type="button" aria-pressed={selectedNode===node.nodeKey}
        onClick={()=>onNode(node.nodeKey)}>{node.label}</button><small>{String(node.metadata?.reviewStatus||'')}</small></li>)}</ul></details>
    {edges.length>0&&<details><summary>Recorded relationships ({edges.length})</summary>
      <ul className="desk-trace-graph-list">{edges.map(edge=><li key={edge.id}><button type="button" aria-pressed={edge.id===selectedRelation}
        onClick={()=>onRelation(edge.id)}>{byKey.get(edge.sourceNodeKey)?.label} {edge.metadata?.direction==='symmetric'?'↔':'→'} {byKey.get(edge.targetNodeKey)?.label}</button>
        <small>{String(edge.metadata?.label||edge.relation)} · {String(edge.metadata?.status||'')}</small></li>)}</ul></details>}
  </section>;
}
