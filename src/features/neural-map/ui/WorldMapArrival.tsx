import {RecordRange} from './RecordRange';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft, FileText, Globe2, MapPin, Network, X} from 'lucide-react';
import NeuralGraphCanvas from './NeuralGraphCanvas';
import {useDisplayGraph} from '../../unified-memory/runtime/graphArrival';
import {finiteVector3,useObservedElementSize} from './neuralRendererLifecycle';
import {fitNameRoom,neuralSearchFrame} from './neuralSearchFrame';
import type {NeuralGraphEngineHandle} from './neuralGraphEngine';
import type {ResolvedGraphHandoff} from '../../../shared/graphHandoff';
import './neuralBar.css';
import './worldMapArrival.css';

const noop=()=>{};
/** Display the exact records, without entering the workspace restore, layout
 * save, discovery or neighborhood paths. A change of proof resets the view. */
export default function WorldMapArrival({ticket}:{ticket:unknown}){
  const arrival=useDisplayGraph(ticket,'neural-map');
  if(!arrival)return null;
  const graph=arrival.graph;
  const valid=graph&&graph.origin==='world-map'&&graph.destination==='neural-map'&&
    graph.stage==='verify'&&graph.relations.length===0&&graph.items.every(r=>r.mapPin);
  return <section className="neural-arrival" aria-label="Checked World Map records">
    <header>
      <div><Network size={17} aria-hidden/>Neural Map <span> / </span> World Map</div>
      {arrival.canReturn&&<button type="button" onClick={arrival.returnToOrigin}><ArrowLeft size={14}/>Back to World Map</button>}
      <button type="button" aria-label="Close selection" title="Close selection" onClick={arrival.remove}><X size={15}/></button>
    </header>
    {valid?<Records key={graph.proofDigest} graph={graph} acknowledge={arrival.acknowledge}/>:
      <p role="status">{arrival.status==='loading'?'Checking the selected World Map records…':
        'This selection is no longer available. Select current records in World Map.'}</p>}
  </section>;
}

function Records({graph,acknowledge}:{graph:ResolvedGraphHandoff;acknowledge:()=>void}){
  const {ref,element,size}=useObservedElementSize<HTMLDivElement>();
  const engine=useRef<NeuralGraphEngineHandle|null>(null);
  const [selected,select]=useState(graph.items[0]?.objectId);
  const located=useMemo(()=>graph.items.filter(r=>r.location),[graph]);
  const [range,setRange]=useState(located.length>=2);
  const [origin,setOrigin]=useState(()=>graph.items.findIndex(r=>r.location));
  const [locked,lock]=useState(false);
  const [hover,light]=useState<string>();
  const [attempt,retry]=useState(0);
  const [error,failed]=useState(false);
  const userView=useRef(false);
  const buttons=useRef(new Map<string,HTMLButtonElement>());
  // Equally spaced points in the chosen order. Clusters would imply relationships.
  const data=useMemo(()=>{
    if(range)return {nodes:[],links:[]};
    const count=graph.items.length,cols=Math.ceil(Math.sqrt(count)),rows=Math.ceil(count/cols);
    return {nodes:graph.items.map((r,i)=>{
      const col=i%cols,row=Math.floor(i/cols);
      const x=(col-(Math.min(cols,count-row*cols)-1)/2)*105,y=((rows-1)/2-row)*60;
      return {id:r.objectId,name:r.title,val:1,type:r.kind,color:'#73cafe',x,y,z:0,fx:x,fy:y,fz:0,
        entity:{id:r.objectId,name:r.title,type:r.kind,metadata:{worldMemoryNodeId:r.objectId,worldMemoryRecordType:r.kind,graphRevision:r.revision}}};
    }),links:[]};
  },[graph,range]);
  const captions=useMemo(()=>data.nodes.map(n=>n.id),[data]);
  const frame=useMemo(()=>neuralSearchFrame(data.nodes,size.width,Math.max(1,size.height-58),
    Math.min(fitNameRoom(size.width),size.width*.19)),[data,size]);
  const motion=()=>element?.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches?0:240;
  const move=(pose:typeof frame)=>{
    if(!pose)return;
    userView.current=true;
    engine.current?.cameraPosition(pose.position,pose.target,motion());
  };
  function zoom(direction:'in'|'out'){
    if(locked)return;
    const at=engine.current?.cameraPosition();
    const target=(engine.current?.controls?.() as {target?:unknown})?.target;
    if(!finiteVector3(at)||!finiteVector3(target))return move(frame);
    const scale=direction==='in'?.74:1/.74;
    move({position:{x:target.x+(at.x-target.x)*scale,y:target.y+(at.y-target.y)*scale,
      z:target.z+(at.z-target.z)*scale},target});
  }
  const clicked=useCallback((node:unknown)=>{
    const id=(node as {id:string}).id;
    select(id);
    buttons.current.get(id)?.scrollIntoView({block:'nearest'});
  },[]);
  const hovered=useCallback((node:unknown)=>light((node as {id?:string}|undefined)?.id),[]);
  const recover=useCallback(()=>failed(true),[]);
  useEffect(acknowledge,[acknowledge]);
  return <div className="na-split">
    <div className="na-plot" ref={ref} data-neural-workspace
      onPointerDown={()=>{userView.current=true;}} onWheel={()=>{userView.current=true;}}>
      {range?<RecordRange rows={graph.items} origin={origin} selected={selected} onCentre={setOrigin}
        onSelect={i=>clicked({id:graph.items[i].objectId})}/>:error?<p role="alert">The drawing stopped. The checked list is still available.
        <button type="button" onClick={()=>{failed(false);retry(i=>i+1);userView.current=false;}}>Retry drawing</button></p>:
        size.width>0&&size.height>0&&<NeuralGraphCanvas ref={engine} {...size}
          rendererKey={graph.proofDigest+'-'+attempt} graphData={data}
          initialCameraPose={userView.current?undefined:frame} layoutRestored
          isLargeGraph={false} useCompactNodeObjects={false} useDetailedNodeObjects={false}
          neuralScope="selection" cameraLocked={locked} selectedNodeId={selected} captionNodeIds={captions}
          onNodeClick={clicked} onNodeHover={hovered} onLinkClick={noop} onRecoveryNeeded={recover}
          onEngineStop={noop} onResetView={()=>{lock(false);move(frame);userView.current=false;}}
          onToggleCameraLock={()=>lock(v=>!v)} onZoom={zoom}/>}
      {!range&&<span className="na-chip" data-neural-occlusion><Globe2 size={13}/> Temporary view</span>}
    </div>
    <aside aria-label="Records from World Map">
      <div className="na-heading"><strong>Selection</strong><span>{graph.items.length} {graph.items.length===1?'record':'records'}</span></div>
      {located.length>=2&&<div className="na-views">
        <button aria-pressed={range} onClick={()=>setRange(true)}>Range</button>
        <button aria-pressed={!range} onClick={()=>{userView.current=false;setRange(false);}}>Nodes</button>
      </div>}
      <p>{range?'Temporary view · Approximate ranges from the centre. Shared positions overlap.':'Only the records you chose. No connections added.'}</p>
      <ol>
        {graph.items.map((row,i)=><li key={row.objectId} data-lit={row.objectId===hover||undefined}>
          <button type="button" aria-pressed={selected===row.objectId}
            ref={el=>{if(el)buttons.current.set(row.objectId,el);else buttons.current.delete(row.objectId);}}
            onClick={()=>{
              select(row.objectId);
              if(!range&&!locked)move(neuralSearchFrame([data.nodes[i]],size.width,size.height));
            }}>
            {row.location?<MapPin size={15} aria-hidden/>:<FileText size={15} aria-hidden/>}
            <span>{row.title}<small>{(row.subtype||row.kind).replaceAll('_',' ')} · {row.reviewStatus}</small></span>
          </button>
          {selected===row.objectId&&<div className="na-details">
            <p>{row.location?'Recorded location':'No mapped location'} · {row.epistemicClass}</p>
            <details><summary>Sources and versions · {row.sourceIds.length}</summary>
              <span>Record · revision {row.revision}</span><code>{row.objectId}</code>
              {row.mapPin?.article&&<><span>Article</span><code>{row.mapPin.article.id} · {row.mapPin.article.revision}</code></>}
              {row.sourceIds.map(s=><div key={s.sourceId}><span>Source</span><code>{s.sourceId}</code><span>Version</span><code>{s.version}</code></div>)}
            </details>
          </div>}
        </li>)}
      </ol>
    </aside>
  </div>;
}
