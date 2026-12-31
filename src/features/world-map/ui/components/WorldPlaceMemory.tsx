import {noJson} from '../../../../shared/noJson';
import {useEffect,useState} from 'react';
import {useAppStore} from '../../../../store/useAppStore';
import type {WorldPlaceView} from '../../contracts/worldPlaceView';
import {groupHierarchyLinks} from '../../../../shared/memoryHierarchy';

type State={status:'loading'}|{status:'missing'}|{status:'failed';message:string}|{status:'ready';view:WorldPlaceView};
const SHOWN_CHILDREN=6;
const format=(value:number)=>Math.abs(value)>=1e9?`${(value/1e9).toFixed(1)} billion`:Math.abs(value)>=1e6?`${(value/1e6).toFixed(1)} million`:value.toLocaleString(undefined,{maximumFractionDigits:2});

const FIGURES_SHOWN=4;
const SINGULAR:Record<string,string>={places:'place',events:'event',deaths:'death',plants:'plant',people:'person'};
const unitFor=(value:number,unit:string)=>value===1&&SINGULAR[unit]?SINGULAR[unit]:unit;
const datasetName=(label:string)=>label.replace(/ · (World Bank )?revision .*$/,'');

/** A place's own record in Unified Memory (a country, state, county or city): what it is part of, what it contains,
 * and the figures kept for it, grouped by dataset. Read-only; each name opens that record in Unified Memory. A figure
 * is shown only on the record it describes. `code` reads a country by its World Bank / ISO alpha-3 code; `objectId`
 * reads any place record. `shown`: the figure the panel already shows above (its measure and revision), not repeated. */
export default function WorldPlaceMemory({code,objectId,shown}:{code?:string;objectId?:string;shown?:{measure:string;revision:string}}){
 const [state,setState]=useState<State>({status:'loading'}),[attempt,setAttempt]=useState(0),[expanded,setExpanded]=useState<Record<string,boolean>>({});
 const url=objectId?`/api/world-map/places/record/${encodeURIComponent(objectId)}`:`/api/world-map/places/country/${encodeURIComponent(code||'')}`;
 useEffect(()=>{
  const owner=new AbortController();
  setState({status:'loading'});
  fetch(url,{signal:owner.signal,credentials:'same-origin'}).then(async response=>{
   if(response.status===404){setState({status:'missing'});return;}
   if(response.status===409)throw Error(((await response.json().catch(noJson)) as {error?:string}).error||'Reading from Memory is off for World Map.');
   if(!response.ok)throw Error(`Unified Memory answered ${response.status}.`);
   const view=await response.json() as WorldPlaceView;
   if(!owner.signal.aborted)setState({status:'ready',view});
  }).catch(reason=>{if(!owner.signal.aborted)setState({status:'failed',message:reason instanceof Error?reason.message:''});});
  return()=>owner.abort();
 },[url,attempt]);
 const open=(objectId:string,label:string)=>useAppStore.getState().openWindow('database','UNIFIED MEMORY',{query:label,objectId});
 // A list's comma sits inside the preceding link (hidden from its name), so a long wrapped name never leaves the comma
 // at the start of the next line (27 Nov 2026, native check of India's groupings).
 const link=(objectId:string,label:string,comma=false)=><button type="button" key={objectId} className="computed-layer-inline" onClick={()=>open(objectId,label)}>{label}{comma&&<span className="computed-layer-comma" aria-hidden="true">,</span>}</button>;
 const list=(items:Array<{objectId:string;label:string}>)=>items.flatMap((item,index)=>{const next=link(item.objectId,item.label,index<items.length-1);return index?[' ',next]:[next];});
 if(state.status==='loading')return <section className="computed-layer-memory" aria-label="In Unified Memory"><h4>In Unified Memory</h4><p className="computed-layer-note" role="status">Reading…</p></section>;
 if(state.status!=='ready')return <section className="computed-layer-memory" aria-label="In Unified Memory"><h4>In Unified Memory</h4>
  <p className="computed-layer-note">{state.status==='missing'?(objectId?'This place has no record in Unified Memory yet.':'Not kept yet. A World Bank revision is kept a moment after its answer arrives.'):`Couldn't be read. ${state.message}`} <button type="button" className="computed-layer-inline" onClick={()=>setAttempt(value=>value+1)}>Check again</button></p></section>;
 const {view}=state;
 // The newest kept revision of each measure; older revisions stay in Unified Memory as history. The figure shown above
 // is not repeated; the note says it is kept.
 // A publisher's own figure keeps its newest revision per measure; a calculated figure per measure and period.
 const keyOf=(figure:typeof view.figures[number])=>figure.basis==='calculation'?`${datasetName(figure.datasetLabel)}|${figure.measure}|${figure.period}`:figure.measure;
 const newest=new Map<string,typeof view.figures[number]>();
 for(const figure of view.figures){const key=keyOf(figure),held=newest.get(key);if(!held||figure.revision>held.revision)newest.set(key,figure);}
 const latest=view.figures.filter(figure=>newest.get(keyOf(figure))===figure);
 const history=view.figures.length-latest.length;
 const keptShown=Boolean(shown&&view.figures.some(figure=>figure.measure===shown.measure&&figure.revision===shown.revision));
 const others=latest.filter(figure=>figure.basis!=='calculation'&&figure.measure!==shown?.measure);
 // Calculated figures by dataset, in the order the dataset gives them (totals first, latest period first).
 const groups=[...latest.filter(figure=>figure.basis==='calculation').reduce((map,figure)=>{const name=datasetName(figure.datasetLabel);map.set(name,[...(map.get(name)||[]),figure]);return map;},new Map<string,typeof view.figures>())];
 const approximate=latest.find(figure=>figure.approximate&&figure.note);
 const places=view.withDescendants.places,records=view.withDescendants.records;
 // Parents and children per relation (shared wording): an income group or region is a grouping, never containment.
 const parentGroups=groupHierarchyLinks(view.parents,'parents'),childGroups=groupHierarchyLinks(view.children.items,'children');
 return <section className="computed-layer-memory" aria-label="In Unified Memory">
  <h4>In Unified Memory</h4>
  <dl className="computed-layer-row">
   <div><dt>Record</dt><dd>{link(view.objectId,view.label)}</dd></div>
   {parentGroups.length?parentGroups.map(group=><div key={'parents:'+group.label}><dt>{group.label}</dt><dd>{list(group.links.map(parent=>({objectId:parent.objectId,label:parent.label})))}</dd></div>)
    :<div><dt>Part of</dt><dd>Nothing recorded</dd></div>}
   {childGroups.length?childGroups.map((group,index)=>{
    // The server's `more` covers the whole child list, so it is told once, after the last group.
    const hidden=group.links.length-SHOWN_CHILDREN,more=index===childGroups.length-1&&view.children.more;
    return <div key={'children:'+group.label}><dt>{group.label}</dt><dd>{list(group.links.slice(0,SHOWN_CHILDREN).map(child=>({objectId:child.objectId,label:child.label})))}{hidden>0||more?` and ${more?'more':hidden+' more'}`:''}</dd></div>;})
    :<div><dt>Contains</dt><dd>No regions or cities recorded yet</dd></div>}
   {!!view.neighboringPlaces?.length&&<div><dt>Borders</dt><dd>{list(view.neighboringPlaces)}</dd></div>}
   {others.map(figure=><div key={figure.measure}><dt>{figure.label}</dt><dd>{format(figure.value)} {figure.unit}{figure.period?`, ${figure.period}`:''}</dd></div>)}
  </dl>
  {groups.map(([name,figures])=>{const open=expanded[name],shownFigures=open?figures:figures.slice(0,FIGURES_SHOWN);
   return <section key={name} className="computed-layer-figures" aria-label={name}>
    <h5>{name}<span>counted from the publisher's rows</span></h5>
    <dl className="computed-layer-row">{shownFigures.map(figure=><div key={figure.measure+'|'+figure.period}><dt>{figure.label}{figure.period&&<small>{figure.period}</small>}</dt>
     <dd>{figure.approximate?'about ':''}{format(figure.value)} {unitFor(figure.value,figure.unit)}</dd></div>)}</dl>
    {figures.length>FIGURES_SHOWN&&<button type="button" className="computed-layer-inline computed-layer-more" aria-expanded={Boolean(open)} onClick={()=>setExpanded(value=>({...value,[name]:!open}))}>{open?'Show fewer':`Show all ${figures.length}`}</button>}
   </section>;})}
  <p className="computed-layer-note">{[
   keptShown?'The figure above is kept here with its World Bank revision.':shown?'The figure above is not kept here yet.':'',
   others.length||groups.length?`Each figure is for the whole of ${view.label}.`:'',
   approximate?.note||'',
   history?`${history} earlier ${history===1?'revision is':'revisions are'} kept as history.`:'',
   places?`${records.toLocaleString()} kept dataset ${records===1?'record covers':'records cover'} ${view.label} and the ${places.toLocaleString()} ${places===1?'place':'places'} within it. Figures for different places are never added together.`:'',
  ].filter(Boolean).join(' ')||`No figures kept for ${view.label} yet.`}</p>
 </section>;
}
