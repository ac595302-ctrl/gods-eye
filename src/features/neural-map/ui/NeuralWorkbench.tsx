import React,{useMemo,useState,useDeferredValue,useRef,useEffect} from 'react';
import { wordLines } from '../../../shared/wordLines';
import {Search,Network,ArrowUpRight,FileText,Minus,Plus,Maximize2,X,Focus,Landmark,BrainCircuit,Users,FlaskConical,Award} from 'lucide-react';
import {useEntityStore,type Entity,type Connection} from '../../../store/useEntityStore';
import type {ResearchView} from '../../../shared/researchView';
import type {ResearchCitation} from '../../../shared/externalResearch';
import {evidenceStatus} from '../runtime/evidenceNeighborhood';
import {spatialEvidenceLayout} from '../runtime/spatialEvidenceLayout';
import {browserGeometryEnvironment,createPointerGeometrySession} from '../../../platform/pointerGeometrySession';
import './neuralWorkbench.css';
const W=1020,H=460;
type Navigation={scale:number;x:number;y:number};
const transform=(value:Navigation)=>'translate('+(W/2+value.x)+' '+(H/2+value.y)+') scale('+value.scale+') translate('+(-W/2)+' '+(-H/2)+')';
const topicIcon=(label:string)=>{const Icon=/government/i.test(label)?Landmark:/\bai\b|artificial intelligence/i.test(label)?BrainCircuit:/politics/i.test(label)?Users:/science/i.test(label)?FlaskConical:/awards?/i.test(label)?Award:Network;return <Icon size={17}/>;};
/** Inert bounded evidence projection. Navigation is gesture-owned; no physics
 * worker, canonical writes, inferred links or background rendering loop. */
export default React.memo(function NeuralWorkbench({entitiesOverride,connectionsOverride,selectedNode,revision,view,citations=[],onOpenCitation,onFocus,onAsk}:{
  entitiesOverride?:Entity[];connectionsOverride?:Connection[];selectedNode?:Entity|null;revision?:number;view?:ResearchView;citations?:ResearchCitation[];onOpenCitation?(citation:ResearchCitation):void;onFocus?(id:string):void;onAsk?(question:string):void;
}){
  const storedEntities=useEntityStore(state=>state.entities),storedConnections=useEntityStore(state=>state.connections);
  const [query,setQuery]=useState(''),[selection,setSelection]=useState<string|null>(null),[hover,setHover]=useState(''),[localOnly,setLocalOnly]=useState(false),[navigation,setNavigation]=useState<Navigation>({scale:1,x:0,y:0});
  const needle=useDeferredValue(query.trim().toLowerCase());
  const projection=useMemo(()=>{
    if(view?.surface==='neural')return {nodes:view.nodes.slice(0,40),edges:view.edges.slice(0,80),revision:view.revision,note:view.note,truncated:view.truncated||view.nodes.length>40};
    const entities=entitiesOverride??storedEntities,connections=connectionsOverride??storedConnections;
    const nodes=entities.slice(0,40).map(item=>({id:item.id,citationId:'',label:item.name,detail:item.description||'',status:String(item.metadata?.reviewStatus||'Loaded record'),kind:item.type}));
    const ids=new Set(nodes.map(item=>item.id)),edges=[];for(const edge of connections)if(ids.has(edge.source)&&ids.has(edge.target)){edges.push({id:edge.id,source:edge.source,target:edge.target,label:edge.label,status:edge.status||'Unqualified recorded link'});if(edges.length===80)break;}
    return {nodes,edges,revision,note:'Loaded records. Research can find additional eligible evidence without loading the whole graph.',truncated:entities.length>40};
  },[view,entitiesOverride,connectionsOverride,storedEntities,storedConnections,revision]);
  const valid=useMemo(()=>{const ids=new Set(projection.nodes.map(node=>node.id));return projection.edges.filter(edge=>edge.source!==edge.target&&ids.has(edge.source)&&ids.has(edge.target));},[projection]);
  const positions=useMemo(()=>{const pairs=spatialEvidenceLayout({nodes:projection.nodes,edges:valid});return new Map<string,[number,number]>(projection.nodes.map((node,index)=>[node.id,pairs[index]] as [string,[number,number]]));},[projection.nodes,valid]);
  const preferred=String(selectedNode?.metadata?.canonicalObjectId||selectedNode?.id||'');
  const active=projection.nodes.find(node=>node.id===(selection===null?preferred:selection));
  const incident=useMemo(()=>active?valid.filter(edge=>edge.source===active.id||edge.target===active.id):[],[active,valid]);
  const neighbors=useMemo(()=>new Set(active?[active.id,...incident.map(edge=>edge.source===active.id?edge.target:edge.source)]:[]),[active,incident]);
  const dense=projection.nodes.length>16;
  const anchors=useMemo(()=>{const degree=new Map<string,number>(projection.nodes.map(node=>[node.id,0] as const));for(const edge of valid){degree.set(edge.source,(degree.get(edge.source)||0)+1);degree.set(edge.target,(degree.get(edge.target)||0)+1);}return new Set([...projection.nodes].sort((a,b)=>(degree.get(b.id)||0)-(degree.get(a.id)||0)||a.id.localeCompare(b.id)).slice(0,2).map(node=>node.id));},[projection.nodes,valid]);
  const nodes=projection.nodes.filter(node=>(node.label+' '+node.detail+' '+node.status).toLowerCase().includes(needle)&&(!localOnly||!active||neighbors.has(node.id)));
  const visibleIds=new Set(nodes.map(node=>node.id)),edges=valid.filter(edge=>visibleIds.has(edge.source)&&visibleIds.has(edge.target));
  const focus=hover||active?.id,citation=citations.find(item=>item.id===active?.citationId);
  const choose=(id:string)=>{setSelection(id);onFocus?.(id);};
  const group=useRef<SVGGElement>(null),panOwner=useRef<{dispose(notify?:boolean):void}|null>(null);
  useEffect(()=>()=>panOwner.current?.dispose(),[]);
  const fit=()=>{panOwner.current?.dispose(true);setNavigation({scale:1,x:0,y:0});};
  const all=()=>{setSelection('');setHover('');setLocalOnly(false);fit();};
  const zoom=(factor:number)=>{panOwner.current?.dispose(true);setNavigation(value=>({...value,scale:Math.max(.8,Math.min(2.5,value.scale*factor))}));};
  const panStart=(event:React.PointerEvent<SVGSVGElement>)=>{
    if(event.button!==0||(event.target as Element).closest('[role="button"]'))return;
    panOwner.current?.dispose(true);const target=event.currentTarget,rect=target.getBoundingClientRect(),start={x:event.clientX,y:event.clientY},initial=navigation;
    target.setPointerCapture(event.pointerId);event.preventDefault();
    panOwner.current=createPointerGeometrySession<Navigation>({...browserGeometryEnvironment(),pointerId:event.pointerId,initial,
      derive:next=>({...initial,x:initial.x+(next.clientX-start.x)*W/rect.width,y:initial.y+(next.clientY-start.y)*H/rect.height}),
      preview:next=>group.current?.setAttribute('transform',transform(next)),commit:setNavigation,
      end:()=>{if(target.hasPointerCapture(event.pointerId))target.releasePointerCapture(event.pointerId);},
    });
  };
  return <section className="neural-evidence-stage neural-constellation" aria-label="Neural evidence map">
    <header><div><h3>{view?'Follow the evidence, not the proximity':'Explore the investigation'}</h3><small>{nodes.length} of {projection.nodes.length} records · {edges.length} recorded links · revision {projection.revision??'not captured'}{projection.truncated?' · bounded read':''}</small></div><label><Search size={14}/><input aria-label="Filter visualized memory records" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Find a record or claim…"/>{query&&<button aria-label="Clear memory record filter" onClick={()=>setQuery('')}><X size={13}/></button>}</label></header>
    {nodes.length?<><div className="neural-evidence-graph" role="group" aria-label="Retrieved memory records and recorded links">
      <div className="neural-constellation-controls"><button onClick={all}>Show all links</button><button disabled={!active} aria-pressed={localOnly} onClick={()=>setLocalOnly(value=>!value)}><Focus size={13}/>Neighborhood</button><span>Layout is not evidence</span><button aria-label="Zoom out evidence map" disabled={navigation.scale<=.8} onClick={()=>zoom(1/1.25)}><Minus size={15}/></button><button aria-label="Zoom in evidence map" disabled={navigation.scale>=2.5} onClick={()=>zoom(1.25)}><Plus size={15}/></button><button aria-label="Fit evidence map" onClick={fit}><Maximize2 size={14}/></button></div>
      <svg className="neural-constellation-map" data-dense={dense} viewBox={'0 0 '+W+' '+H} role="group" aria-label="Recorded evidence constellation" onPointerDown={panStart} onLostPointerCapture={()=>panOwner.current?.dispose(true)}>
        <g ref={group} transform={transform(navigation)}>
          {edges.map(edge=>{const a=positions.get(edge.source)!,b=positions.get(edge.target)!,hot=!!focus&&(edge.source===focus||edge.target===focus),mid=(a[0]+b[0])/2*W/100;return <path className="neural-constellation-edge" key={edge.id} data-active={hot} data-muted={!!focus&&!hot} data-status={edge.status} d={'M'+a[0]*W/100+','+a[1]*H/100+' C'+mid+','+a[1]*H/100+' '+mid+','+b[1]*H/100+' '+b[0]*W/100+','+b[1]*H/100}><title>{edge.label+' · '+evidenceStatus(edge.status)}</title></path>;})}
          {nodes.map(node=>{const position=positions.get(node.id)!,chosen=active?.id===node.id,document=/document|evidence|report|article|source/i.test(node.kind),showLabel=!dense||chosen||hover===node.id||anchors.has(node.id),label=wordLines(node.label,24);return <g key={node.id} role="button" tabIndex={0} aria-label={'Select record: '+node.label} aria-pressed={chosen} className="neural-constellation-node" data-document={document} data-selected={chosen} data-related={neighbors.has(node.id)} onClick={()=>choose(node.id)} onFocus={()=>setHover(node.id)} onBlur={()=>setHover('')} onMouseEnter={()=>setHover(node.id)} onMouseLeave={()=>setHover('')} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();choose(node.id);}}} transform={'translate('+position[0]*W/100+' '+position[1]*H/100+')'}>
            <title>{node.label+' · '+evidenceStatus(node.status)}</title><circle className="node-halo" r={dense?24:document?34:27}/><circle className="node-core" r={dense?(document?18:14):document?24:18}/><g transform="translate(-9 -9)" className="node-icon">{document?<FileText size={18}/>:topicIcon(node.label)}</g>{showLabel&&<text x="0" y={dense?34:document?46:36} textAnchor="middle">{label.map((line,index)=><tspan key={index} x="0" dy={index?13:0}>{line}</tspan>)}</text>}
          </g>;})}
        </g>
      </svg>
      <div className="neural-constellation-footer"><span><i/>Recorded links only</span><span><i/>Draft links are dashed</span><small>{active?neighbors.size-1+' connected neighbors':dense?'Hover or focus for labels · select to inspect evidence':'Select a record to inspect evidence'}</small></div>
    </div><div className="neural-record-detail" aria-label="Selected memory evidence"><div><span className="neural-detail-label">{active?'Selected evidence':'Read this network'}</span><h4>{active?.label||'Shared context is not corroboration'}</h4><p>{active?.detail||'Each line is an actual returned relationship. Its type and review status matter; layout proximity does not add a claim.'}</p>{active&&<small>{evidenceStatus(active.kind)} · {evidenceStatus(active.status)}</small>}</div><footer>{citation&&<button onClick={()=>onOpenCitation?.(citation)}><ArrowUpRight size={14}/>Inspect source</button>}{active&&<button onClick={()=>onAsk?.('Read the recorded neighbors and evidence for '+active.label+'. Show only authorized records and actual recorded relationships; retain status and revision.')}>Research connections</button>}</footer>{active&&<details className="neural-detail-relations"><summary>Recorded relationships · {incident.length}</summary>{incident.map(edge=>{const other=projection.nodes.find(node=>node.id===(edge.source===active.id?edge.target:edge.source));return <button className="neural-record-link" key={edge.id} onClick={()=>other&&choose(other.id)}><strong>{other?.label}</strong><small>{edge.label+' · '+evidenceStatus(edge.status)}</small></button>;})}</details>}</div>
    <details className="neural-record-catalog"><summary>All retrieved records · {projection.nodes.length}</summary><div>{projection.nodes.map(node=><button key={node.id} onClick={()=>choose(node.id)}>{node.label}<small>{evidenceStatus(node.status)}</small></button>)}</div></details></>:<div className="neural-evidence-empty"><Network size={32}/><h4>{query?'No records match this filter':'Start with an entity, not a node limit'}</h4><p>Ask about a person, organization or topic. Eligible results can appear here before the original graph loads. Missing records and links are never invented.</p><button onClick={()=>query?setQuery(''):onAsk?.('Find relevant eligible canonical memory and its recorded relationships. Visualize actual returned records; do not invent connections.')}>{query?'Clear filter':'Prepare memory search'}</button></div>}
    <details className="neural-evidence-note"><summary>Coverage and provenance</summary><p>{projection.note}</p></details>
  </section>;
});
