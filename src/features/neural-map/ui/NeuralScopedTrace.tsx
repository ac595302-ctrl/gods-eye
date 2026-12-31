import {Suspense,useCallback,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,ChartNoAxesCombined,RefreshCw,Search,Shapes,Tag,Wrench} from 'lucide-react';
import {lazy} from '../../../platform/lazyView';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {useAppStore} from '../../../store/useAppStore';
import {MEMORY_RECORD_TYPES,memoryGraphRecordType} from '../../../shared/memoryRecordPresentation';
import type {DeskTraceDestination} from '../../../shared/deskTraceLaunch';
import type {NeuralGraphEngineHandle} from './neuralGraphEngine';
import {finiteVector3,useObservedElementSize} from './neuralRendererLifecycle';
import {fitNameRoom,fitTopInset,readerInset,neuralSearchFrame} from './neuralSearchFrame';
import {drawDeskSelection} from './deskSelectionLayout';
import NeuralViewPanel,{NeuralViewToggle} from './NeuralViewPanel';
import NeuralHeaderMenu from './NeuralHeaderMenu';
import DeskTracePanel from './DeskTracePanel';
import {TokenSign} from './TokenSign';
import {useScopedDeskTrace} from './useScopedDeskTrace';
import type {ScopedTraceGraph} from './scopedDeskTraceProjection';
import './neuralBar.css';
import './neuralControls.css';
import './neuralScopedTrace.css';

const DeskReview=lazy(()=>import('../../unified-memory/ui/graph-consumer/DeskReferenceReview'));
const Canvas=lazy(()=>import('./NeuralGraphCanvas'));
const noop=()=>{};

interface Props{destination:DeskTraceDestination;windowId:string;returnWindowId?:string;onLeave():void}

/** The ordinary Neural Map feature routes an explicit source selection here
 * before mounting its workspace data owner. Same shell, controls, canvas and
 * inspector components; only the source-scoped graph is held. */
export default function NeuralScopedTrace({destination,windowId,returnWindowId,onLeave}:Props){
  const trace=useScopedDeskTrace(destination,windowId);
  const canReturn=useAppStore(state=>returnWindowId
    ?returnWindowId!==windowId&&state.windows.some(w=>w.id===returnWindowId)
    :destination.kind==='sports'||destination.kind==='stock');
  const returnToDesk=()=>{
    if(!canReturn)return;
    const store=useAppStore.getState();
    // A desk opened directly in the dashboard has no app window ID.
    if(!returnWindowId){store.minimizeWindow(windowId);return;}
    store.restoreWindow(returnWindowId);store.focusWindow(returnWindowId);
  };
  const state=trace.state;
  if(state.state==='ready')return <ScopedGraph key={trace.key} graph={state.graph} destination={destination} onRefresh={trace.refresh}
    onTeams={state.graph.teamsAvailable?trace.toggleTeams:undefined}
    onLeave={onLeave} onReturn={canReturn?returnToDesk:undefined}/>;
  return <div className="neural-map-shell liquid-app-scope flex h-full flex-col font-sans text-(--ge-ink)">
    <div className="neural-map-header ge-side-surface shrink-0">
      <div className="neural-bar"><strong className="neural-scoped-title">Selected evidence</strong>
        <div className="neural-bar-actions">
          {canReturn&&<button type="button" className="ge-side-button neural-bar-button" aria-label="Return to source desk" onClick={returnToDesk}><ArrowLeft size={14}/><span>Return</span></button>}
          {trace.expanded&&<button type="button" className="ge-side-button neural-bar-button" onClick={trace.toggleTeams}>Game only</button>}
          <button type="button" className="ge-side-button neural-bar-button" onClick={onLeave}>Close selection</button>
        </div>
      </div>
    </div>
    <div className="neural-map-body relative flex min-h-0 flex-1 overflow-hidden">
      <div className="neural-graph-viewport flex-1 relative">
        <DeskTracePanel state={state.state} onClose={onLeave} onRefresh={state.state==='expired'||state.state==='unavailable'?trace.refresh:undefined}/>
      </div>
    </div>
  </div>;
}

function ScopedGraph({graph,destination,onRefresh,onLeave,onReturn,onTeams}:{graph:ScopedTraceGraph;destination:DeskTraceDestination;onRefresh():void;onLeave():void;onReturn?():void;onTeams?():void}){
  const owner=useOwnerWindow();
  const {ref,element,size}=useObservedElementSize<HTMLDivElement>();
  const engine=useRef<NeuralGraphEngineHandle|null>(null),fitted=useRef(false),manual=useRef(false),sourceButton=useRef<HTMLButtonElement|null>(null);
  const [reviewing,review]=useState(false);
  const [attempt,setAttempt]=useState(0),[cameraLocked,setCameraLocked]=useState(false),[names,setNames]=useState(true),
    [legend,setLegend]=useState(false),[panelOpen,setPanelOpen]=useState(true),[query,setQuery]=useState('');
  const [selected,setSelected]=useState<{kind:'node'|'relation';id:string}|null>(null);
  const drawing=useMemo(()=>drawDeskSelection(graph),[graph]);
  const completeDrawing=drawing.nodes.length===graph.nodes.length&&drawing.links.length===graph.edges.length;
  const nodes=useMemo(()=>new Map(graph.nodes.map(node=>[node.nodeKey,node])),[graph.nodes]);
  const edges=useMemo(()=>new Map(graph.edges.map(edge=>[edge.id,edge])),[graph.edges]);
  const entities=useMemo(()=>new Map(drawing.nodes.map(node=>[node.id,node.entity])),[drawing.nodes]);
  const selectedNode=selected?.kind==='node'?selected.id:undefined;
  const relation=selected?.kind==='relation'?edges.get(selected.id):undefined;
  const selectedConnection=relation&&drawing.links.find(link=>link.connection.id===relation.id)?.connection;
  const captions=useMemo(()=>names?drawing.nodes.map(node=>node.id):[],[drawing.nodes,names]);
  const typeKeys=useMemo(()=>[...new Set(drawing.nodes.map(node=>memoryGraphRecordType(String(node.entity.type),node.entity.metadata?.worldMemoryRecordType)))],[drawing.nodes]);
  const onNode=useCallback((id:string)=>{if(nodes.has(id)){setSelected({kind:'node',id});setPanelOpen(true);}},[nodes]);
  const onRelation=useCallback((id:string)=>{if(edges.has(id)){setSelected({kind:'relation',id});setPanelOpen(true);}},[edges]);
  const clickNode=useCallback((value:unknown)=>onNode(String((value as {id?:unknown})?.id||'')),[onNode]);
  const clickLink=useCallback((value:unknown)=>onRelation(String((value as {connection?:{id?:unknown}})?.connection?.id||'')),[onRelation]);
  const clear=useCallback(()=>setSelected(null),[]);
  const fit=useCallback((immediate=false)=>{
    if(cameraLocked)return;
    manual.current=false;
    const frame=neuralSearchFrame(drawing.nodes,size.width,size.height,names?fitNameRoom(size.width):0,fitTopInset(element),readerInset(element));
    if(frame)engine.current?.cameraPosition(frame.position,frame.target,immediate||owner.matchMedia('(prefers-reduced-motion: reduce)').matches?0:300);
  },[cameraLocked,drawing.nodes,size.width,size.height,names,element,owner]);
  const onEngineStop=useCallback(()=>{if(!fitted.current){fitted.current=true;fit(true);}},[fit]);
  // Resizing the desk or opening the reader can halve the drawing area.
  // Follow a fresh fit until an operator deliberately takes the camera.
  useLayoutEffect(()=>{
    if(!fitted.current||manual.current||cameraLocked)return;
    fit(true);
  },[owner,fit,cameraLocked]);
  const zoom=useCallback((direction:'in'|'out')=>{
    if(cameraLocked)return;
    const position=engine.current?.cameraPosition(),target=(engine.current?.controls() as {target?:unknown}|null)?.target;
    if(!finiteVector3(position)||!finiteVector3(target))return;
    manual.current=true;
    const scale=direction==='in'?.8:1.25;
    engine.current?.cameraPosition({x:target.x+(position.x-target.x)*scale,y:target.y+(position.y-target.y)*scale,z:target.z+(position.z-target.z)*scale},target,
      owner.matchMedia('(prefers-reduced-motion: reduce)').matches?0:180);
  },[cameraLocked,owner]);
  const recover=useCallback(()=>{fitted.current=false;setAttempt(value=>value+1);},[]);
  const matched=useMemo(()=>query.trim()?graph.nodes.filter(node=>node.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())):[],[graph.nodes,query]);
  const inspection={nodes:graph.nodes,edges:graph.edges,selectedNode,selectedRelation:relation?.id,connection:selectedConnection,
    source:relation?entities.get(relation.sourceNodeKey):undefined,target:relation?entities.get(relation.targetNodeKey):undefined,
    onNode,onRelation,onClear:clear};
  return <div className="neural-map-shell liquid-app-scope flex h-full flex-col font-sans text-(--ge-ink)" data-neural-layout="full">
    <div className="neural-map-header ge-side-surface shrink-0">
      <div className="neural-bar">
        <strong className="neural-scoped-title">{graph.provenance.title}</strong>
        <form className="neural-bar-search" onSubmit={event=>{event.preventDefault();if(matched.length)onNode(matched[0].nodeKey);}}>
          <div className="neural-search-box"><Search size={14} aria-hidden="true"/><input value={query} onChange={event=>setQuery(event.target.value)}
            aria-label="Find within selected records" placeholder="Find on this map"/></div>
        </form>
        <div className="neural-bar-actions" role="group" aria-label="Map panels">
          <button ref={sourceButton} type="button" className="ge-side-button neural-bar-button" aria-label="Source provenance" aria-expanded={panelOpen}
            onClick={()=>setPanelOpen(value=>!value)}><ChartNoAxesCombined size={14} aria-hidden="true"/><span>Source</span></button>
          <NeuralViewPanel>{()=> <div className="neural-view-list" role="group" aria-label="Map display">
            <NeuralViewToggle label="Labels" on={names} title="Show names of selected records" icon={<Tag aria-hidden="true"/>} onChange={()=>setNames(value=>!value)}/>
            <NeuralViewToggle label="Legend" on={legend} title="Show the record type key" icon={<Shapes aria-hidden="true"/>} onChange={()=>setLegend(value=>!value)}/>
          </div>}</NeuralViewPanel>
          <NeuralHeaderMenu label="Map tools" shown="Tools" icon={<Wrench size={14} aria-hidden="true"/>} title="Tools for this selected source" items={[
            ...(destination.kind==='sports'&&!graph.teamDigest?[{id:'desk-reference',label:'Review document reference',
              description:'Choose a report or worksheet for the selected sports data.',icon:<ChartNoAxesCombined aria-hidden="true"/>,onSelect:()=>review(true)}]:[]),
            {id:'check',label:'Check selected evidence',description:'Recheck the precise source and current permissions.',icon:<RefreshCw aria-hidden="true"/>,onSelect:onRefresh},
            {id:'close',label:'Close selection',description:'Return to the ordinary Neural Map.',icon:<ArrowLeft aria-hidden="true"/>,onSelect:onLeave},
          ]}/>
          {onReturn&&<button type="button" className="ge-side-button neural-bar-button" aria-label="Return to source desk" onClick={onReturn}><ArrowLeft size={14}/><span>Return</span></button>}
        </div>
      </div>
      {query.trim()&&<div className="neural-bar-notes" role="status">{matched.length} matching selected records{matched.length>0?' · Enter to inspect the first':''}</div>}
    </div>
    <div className="neural-map-body relative flex min-h-0 flex-1 overflow-hidden neural-scoped-body">
      <div className="neural-map-stage neural-story-stage relative flex flex-col min-h-0 overflow-hidden min-w-0 flex-1">
        <div data-neural-workspace className="neural-graph-viewport relative min-w-0 flex-1">
          <div data-neural-stage className="neural-map-drawing absolute inset-0" ref={ref}
            onWheelCapture={()=>{if(!cameraLocked)manual.current=true;}}
            onPointerMoveCapture={event=>{if(event.buttons&&!cameraLocked)manual.current=true;}}>
            {!completeDrawing&&<p role="alert" className="neural-scoped-wait">The drawing cannot show the complete selection. All verified records remain in Source.</p>}
            {completeDrawing&&size.width>1&&size.height>1&&<Suspense fallback={<p role="status" className="neural-scoped-wait">Loading map…</p>}>
              <Canvas ref={engine} rendererKey={'desk-trace:'+attempt} width={size.width} height={size.height} graphData={drawing}
                isLargeGraph={false} useCompactNodeObjects={false} useDetailedNodeObjects={false} neuralScope="entity" showRecordedDirections
                densityOverview={false} layoutRestored compactCaptions cameraLocked={cameraLocked} captionNodeIds={captions} selectedNodeId={selectedNode}
                onEngineStop={onEngineStop} onNodeClick={clickNode} onLinkClick={clickLink} onNodeHover={noop}
                onResetView={()=>fit()} onFitMap={()=>fit()} fitDisabled={cameraLocked} onToggleCameraLock={()=>setCameraLocked(value=>!value)}
                onZoom={zoom} onRecoveryNeeded={recover}/>
            </Suspense>}
          </div>
          {legend&&<div data-neural-occlusion className="neural-type-legend" aria-label="Node type colors">
            {typeKeys.map(type=><span key={type}><TokenSign type={type} color={MEMORY_RECORD_TYPES[type].color} size={15}/>{MEMORY_RECORD_TYPES[type].label}</span>)}
          </div>}
          <div className="neural-stage-status" data-neural-occlusion><span>{graph.nodes.length} {graph.nodes.length===1?'record':'records'}</span><span>{graph.edges.length} {graph.edges.length===1?'link':'links'}</span></div>
        </div>
      </div>
      {reviewing&&destination.kind==='sports'&&!graph.teamDigest&&<Suspense fallback={<span role="status">Opening review…</span>}>
        <DeskReview selection={{profile:'sports-panels-v1',receipt:destination.request}} close={()=>review(false)}/>
      </Suspense>}
      {panelOpen&&<DeskTracePanel state="ready" provenance={graph.provenance} inspection={inspection} onTeams={onTeams} expanded={!!graph.teamDigest} compactHeader onClose={()=>{setPanelOpen(false);sourceButton.current?.focus({preventScroll:true});}}/>}
    </div>
  </div>;
}
