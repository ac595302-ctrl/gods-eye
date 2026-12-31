import React, { useDeferredValue, useMemo, useState, useId, useEffect, useLayoutEffect, useRef } from 'react';
import { wordLines } from '../../../shared/wordLines';
import { Crosshair, Globe2, Layers, Minus, Plus, RefreshCw, X } from 'lucide-react';
import { WORLD_LAND_PATHS } from '../widgets/worldLand';
import type { MapResearchAction, MapResearchSnapshot } from '../../../shared/mapResearch';
import './mapWorkbench.css';
import {boundedMapContext} from '../runtime/boundedMapContext';
import {researchVisualDateLabel} from '../../../shared/researchVisual';
import {WORLD_RELIEF_URL,WORLD_RELIEF_CREDIT,WORLD_RELIEF_COLOR_MATRIX} from '../contracts/basemap';
import {capturedMapViewport,projectCapturedMapPoint} from '../runtime/capturedMapViewport';
import {panCapturedMap,capturedMapWrappedX} from '../runtime/panCapturedMap';
import {mapWheelZoomFactor,zoomCapturedMap} from '../runtime/mapWheelZoom';
import {browserGeometryEnvironment,createPointerGeometrySession} from '../../../platform/pointerGeometrySession';
import {capturedMapLayerColor} from '../runtime/capturedMapLayerColor';
import CapturedMapMedia from './components/CapturedMapMedia';
import {capturedMapGroups} from '../runtime/capturedMapGroups';
import {capturedSelectionLabel,selectCapturedRecords,type CapturedMapArea} from '../runtime/capturedMapSelection';
const stamp = (date?: string) => { const value = date&&/^\d{4}-\d{2}-\d{2}/.test(date) ? Date.parse(date) : NaN; return Number.isFinite(value) ? value : null; };
const project = (lat: number, lng: number) => projectCapturedMapPoint({lat,lng});
export type MapWorkbenchViewState={query:string;selected:string;zoom:number;layersOpen:boolean;through:number|null;from?:number|null;area?:CapturedMapArea|null;focused:{x:number;y:number}|null;wholeWorld:boolean;panCentre:{x:number;y:number}|null;lastActionSequence:number;groupIds?:string[]};
/** A captured, bounded scene. Selection/zoom/time are local; never duplicate Google/WebGL or invent routes. */
export default React.memo(function MapWorkbench({ snapshot, capturedAt, onRefresh, onAction, viewAction, onSource, getSavedView, onViewChange }: {
  snapshot: MapResearchSnapshot | null; capturedAt: number; onRefresh(): void; onAction(action: MapResearchAction): void;
  viewAction?: {sequence:number;value:MapResearchAction}; onSource?(id:string):void;
  getSavedView?():MapWorkbenchViewState|undefined;onViewChange?(state:MapWorkbenchViewState):void;
}) {
  const [remembered]=useState(()=>getSavedView?.());
  const [query, setQuery] = useState(remembered?.query||''), [selected, setSelected] = useState(remembered?.selected||''), [zoom, setZoom] = useState(remembered?.zoom||1), [layersOpen,setLayersOpen] = useState(remembered?.layersOpen||false), [through,setThrough] = useState<number | null>(remembered?.through??null), [from,setFrom] = useState<number | null>(remembered?.from??null), [area,setArea] = useState<CapturedMapArea | null>(remembered?.area??null);
  const gradientId = useId();
  const [reliefAvailable,setReliefAvailable]=useState(true);
  const reliefId=useId(),landClipId=useId();
  const [focused,setFocused]=useState<{x:number;y:number}|null>(remembered?.focused||null);
  const [wholeWorld,setWholeWorld]=useState(remembered?.wholeWorld||false),[size,setSize]=useState({width:720,height:360});
  const aspect=size.width/size.height;
  const geographyRef=useRef<HTMLDivElement>(null);
  const svgRef=useRef<SVGSVGElement>(null);
  const [panCentre,setPanCentre]=useState<{x:number;y:number}|null>(remembered?.panCentre||null),[previewPan,setPreviewPan]=useState<{x:number;y:number}|null>(null),[dragging,setDragging]=useState(false);
  const [lastActionSequence,setLastActionSequence]=useState(remembered?.lastActionSequence||0);
  const [groupIds,setGroupIds]=useState<string[]>(remembered?.groupIds||[]);
  // Pane-owned ephemeral navigation survives dock/expand. Gesture previews do
  // not publish or persist; only committed UI state reaches this local port.
  useEffect(()=>{onViewChange?.({query,selected,zoom,layersOpen,through,from,area,focused,wholeWorld,panCentre,lastActionSequence,groupIds});},[query,selected,zoom,layersOpen,through,from,area,focused,wholeWorld,panCentre,lastActionSequence,groupIds,onViewChange]);
  const dragOwner=useRef<{dispose(notify?:boolean):void}|null>(null),suppressPinClick=useRef(false);
  useEffect(()=>()=>dragOwner.current?.dispose(),[]);
  useEffect(()=>{dragOwner.current?.dispose(true);},[zoom,size.width,size.height]);
  useLayoutEffect(()=>{const element=geographyRef.current;if(!element)return;const take=(width:number,height:number)=>{if(width>0&&height>0)setSize(previous=>Math.abs(previous.width-width)<.1&&Math.abs(previous.height-height)<.1?previous:{width,height});};
    // The first picture has the real shape already: the observer answers only after it, and the map would jump once.
    const style=getComputedStyle(element);take(element.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),element.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom));
    const observer=new ResizeObserver(entries=>take(entries[0].contentRect.width,entries[0].contentRect.height));observer.observe(element);return()=>observer.disconnect();},[]);
  useEffect(()=>{if(!viewAction||viewAction.sequence===lastActionSequence)return;setLastActionSequence(viewAction.sequence);dragOwner.current?.dispose(true);setPanCentre(null);setGroupIds([]);const action=viewAction.value;if(action.action==='map-focus'){setFocused(project(action.lat,action.lng));setSelected(current=>snapshot?.points.some(point=>point.id===current&&point.lat===action.lat&&point.lng===action.lng)?current:'');setZoom(2);}else if(action.action==='map-pin'){setSelected(action.id);setZoom(2);}},[viewAction]);
  const deferredQuery = useDeferredValue(query);
  const previousFit=useRef({wholeWorld,deferredQuery});
  useEffect(()=>{if(previousFit.current.wholeWorld===wholeWorld&&previousFit.current.deferredQuery===deferredQuery)return;previousFit.current={wholeWorld,deferredQuery};dragOwner.current?.dispose(true);setPanCentre(null);setGroupIds([]);},[wholeWorld,deferredQuery]);
  const { records, total } = useMemo(() => boundedMapContext(snapshot,deferredQuery), [snapshot,deferredQuery]);
  const dates = useMemo(() => [...new Set(records.flatMap(point => { const date=stamp(point.date);return date===null?[]:[date]; }))].sort((a,b)=>a-b),[records]);
  const cutoff = through === null ? dates.at(-1) : through;
  const {selected:points,undated} = useMemo(() => selectCapturedRecords(records,{area,from,through:cutoff??null}),[records,area,from,cutoff]);
  const hasDates=from!==null||through!==null,fromIndex=from===null?0:Math.max(0,dates.findIndex(date=>date>=from));
  const point = points.find(item => item.id === selected);
  const visibleLayers=useMemo(()=>{const ids=new Set(points.map(point=>point.layerId));return snapshot?.layers.filter(layer=>ids.has(layer.id))||[];},[points,snapshot]);
  // Put dated reporting before undated cameras in the evidence rail, without
  // changing fair layer sampling, map positions or the set of captured IDs.
  const sourceRows=useMemo(()=>[...points].sort((a,b)=>{const first=stamp(a.date),second=stamp(b.date);return first===second?0:first===null?1:second===null?-1:second-first;}),[points]);
  const centre=zoom>1?(point?project(point.lat,point.lng):focused):null;
  // Dates do not refit the camera as the slider moves. Query/whole-world fit
  // uses the complete bounded record set, while zoom/focus remains local.
  const camera=previewPan||panCentre||centre;
  const frame=useMemo(()=>capturedMapViewport(records,aspect,zoom,camera,wholeWorld),[records,aspect,zoom,camera?.x,camera?.y,wholeWorld]);
  const wheelState=useRef({frame,zoom});
  wheelState.current={frame:previewPan?capturedMapViewport(records,aspect,zoom,panCentre||centre,wholeWorld):frame,zoom};
  useLayoutEffect(()=>{
    const svg=svgRef.current;if(!svg)return;
    const wheel=(event:WheelEvent)=>{
      const bounds=svg.getBoundingClientRect();
      if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)return;
      const factor=mapWheelZoomFactor(event.deltaY,event.deltaMode,bounds.height);
      if(factor===null||!Number.isFinite(event.clientX)||!Number.isFinite(event.clientY))return;
      const matrix=svg.getScreenCTM();if(!matrix)return;
      let hit:DOMPoint;try{hit=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());}catch{return;}
      const current=wheelState.current,visible=svg.viewBox.baseVal;
      const anchor={x:current.frame.left+(hit.x-visible.x)/visible.width*current.frame.width,y:current.frame.top+(hit.y-visible.y)/visible.height*current.frame.height};
      const next=zoomCapturedMap(current.frame,current.zoom,factor,anchor);if(!next)return;
      event.preventDefault();event.stopPropagation();dragOwner.current?.dispose(true);
      if(next.zoom===current.zoom)return;
      wheelState.current={frame:next.frame,zoom:next.zoom};setZoom(next.zoom);setPanCentre(next.centre);
    };
    // React delegates passive wheel listeners; this local listener must be able
    // to keep wheel zoom from scrolling the containing research conversation.
    svg.addEventListener('wheel',wheel,{passive:false});
    return()=>svg.removeEventListener('wheel',wheel);
  },[]);
  const {width,height,left,top}=frame;
  const groups=useMemo(()=>capturedMapGroups(points,frame,size,!!(panCentre||previewPan)),[points,frame,size,panCentre,previewPan]);
  const groupedRows=groupIds.length?sourceRows.filter(item=>groupIds.includes(item.id)):[];
  const shownRows=groupedRows.length?groupedRows:sourceRows;
  const unit=width/size.width;
  const timeIndex = dates.reduce((index,date,next)=>cutoff!==undefined && date<=cutoff ? next : index,-1);
  return <section className="map-context-workbench" aria-label="Captured geographic overview">
    <header className="map-context-toolbar"><div><strong>Explore your geographic context</strong><small>Captured {capturedAt ? new Date(capturedAt).toLocaleTimeString() : 'context loading'} · {points.length} of {total} matching records{total>80?' · sampled across enabled layers':''}</small></div>
      <label><span className="sr-only">Find captured map events</span><input aria-label="Find captured map events" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Find an event or source…"/></label>
      <button aria-label="Refresh map context" onClick={onRefresh}><RefreshCw size={14}/></button>
    </header>
    {!!visibleLayers.length&&<div className="map-context-legend" aria-label="Captured map colour legend"><span>Layers</span>{visibleLayers.slice(0,6).map(layer=><span key={layer.id}><i aria-hidden="true" style={{background:capturedMapLayerColor(layer.id)}}/>{layer.name}</span>)}{visibleLayers.length>6&&<button onClick={()=>setLayersOpen(true)}>+{visibleLayers.length-6} layers</button>}</div>}
    <div className="map-context-evidence">
    <div className="map-context-geography" ref={geographyRef} data-dragging={dragging}>
      <svg ref={svgRef} viewBox={[left,top,width,height].join(' ')} role="group" tabIndex={0} aria-label="Captured geographic events" aria-description="Drag to pan. Scroll or pinch to zoom around the pointer. Use arrow keys to pan, plus or minus to zoom, and Home to fit captured records." preserveAspectRatio="xMidYMid meet"
        onClickCapture={event=>{if(suppressPinClick.current){event.preventDefault();event.stopPropagation();suppressPinClick.current=false;}}}
        onKeyDown={event=>{if(event.key==='Escape'){dragOwner.current?.dispose(true);return;}if(event.target!==event.currentTarget)return;if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();setPanCentre(panCapturedMap(frame,event.key==='ArrowLeft'?60:event.key==='ArrowRight'?-60:0,event.key==='ArrowUp'?60:event.key==='ArrowDown'?-60:0,size));}else if(event.key==='Home'){event.preventDefault();dragOwner.current?.dispose(true);setPanCentre(null);setFocused(null);setZoom(1);setWholeWorld(false);setGroupIds([]);}else if(event.key==='+'||event.key==='='){event.preventDefault();setZoom(value=>Math.min(4,value*1.5));}else if(event.key==='-'){event.preventDefault();setZoom(value=>Math.max(1,value/1.5));}}}
        onPointerDown={event=>{if(event.button!==0||event.isPrimary===false)return;dragOwner.current?.dispose(true);suppressPinClick.current=false;const target=event.currentTarget,start={x:event.clientX,y:event.clientY},initial={x:left+width/2,y:top+height/2};let moved=false;target.focus({preventScroll:true});
          dragOwner.current=createPointerGeometrySession({ ...browserGeometryEnvironment(),pointerId:event.pointerId,initial,
            derive:next=>{if(Math.hypot(next.clientX-start.x,next.clientY-start.y)>4){moved=true;suppressPinClick.current=true;if(!target.hasPointerCapture(event.pointerId)){try{target.setPointerCapture(event.pointerId);}catch{/* A cancelled pointer has no capture. */}}}return moved?panCapturedMap(frame,next.clientX-start.x,next.clientY-start.y,size):initial;},
            preview:next=>{if(moved){setDragging(true);setPreviewPan(next);}},commit:next=>{if(moved)setPanCentre(next);},end:()=>{setPreviewPan(null);setDragging(false);dragOwner.current=null;if(target.hasPointerCapture(event.pointerId))target.releasePointerCapture(event.pointerId);},
          });
        }} onLostPointerCapture={()=>dragOwner.current?.dispose(true)}>
        <defs><linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#243f56"/><stop offset="1" stopColor="#0b2136"/></linearGradient><filter id={reliefId} colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values={WORLD_RELIEF_COLOR_MATRIX}/></filter><clipPath id={landClipId}>{WORLD_LAND_PATHS.map((path,index)=><path key={index} d={path} fillRule="evenodd" clipRule="evenodd"/>)}</clipPath></defs>
        {[-720,0,720].map(offset=><g key={offset} transform={'translate('+offset+' 0)'} aria-hidden="true"><g className="map-context-graticule" fill="none" stroke="#7295b415" strokeWidth=".35">{[0,120,240,360,480,600,720].map(x=><path key={'x'+x} d={'M'+x+' 0V360'}/>)}{[60,120,180,240,300].map(y=><path key={'y'+y} d={'M0 '+y+'H720'}/>)}</g>
        {reliefAvailable&&<image href={WORLD_RELIEF_URL} x="0" y="0" width="720" height="360" preserveAspectRatio="none" filter={'url(#'+reliefId+')'} clipPath={'url(#'+landClipId+')'} onError={()=>setReliefAvailable(false)} data-testid={offset===0?'captured-map-relief':undefined}/>}
        <g fill={reliefAvailable?'none':'url(#'+gradientId+')'} stroke="#7092ad4a" strokeWidth=".3" fillRule="evenodd">{WORLD_LAND_PATHS.map((path,index)=><path key={index} d={path}/>)}</g>
        <g className="map-context-region-labels" fill="#b3cbdfb0" textAnchor="middle" fontSize={10*unit} letterSpacing={unit} paintOrder="stroke" stroke="#071724" strokeWidth={1.3*unit}>{[['NORTH AMERICA',130,100],['SOUTH AMERICA',230,240],['EUROPE',382,92],['AFRICA',397,200],['ASIA',520,118],['OCEANIA',625,275]].map(([name,x,y])=><text key={name} x={x} y={y}>{name}</text>)}</g></g>)}
        {area&&<rect className="map-context-area" x={area.left} y={area.top} width={area.width} height={area.height} fill="none" stroke="#9fc6e1" strokeWidth={unit} strokeDasharray={`${4*unit} ${3*unit}`} pointerEvents="none" aria-hidden="true"/>}
        {groups.map(group=>{if(group.members.length>1){
          const chosen=group.members.some(item=>item.id===selected),chosenPoint=chosen?group.members.find(item=>item.id===selected):null;
          const raw=chosenPoint?project(chosenPoint.lat,chosenPoint.lng):null,position=raw?{...raw,x:panCentre||previewPan?capturedMapWrappedX(raw.x,left+width/2):raw.x}:group.position;
          const layers=new Set(group.members.map(item=>item.layerId)),color=layers.size===1?capturedMapLayerColor(group.members[0].layerId):'#b8d3e9';
          const inspect=()=>{setSelected('');setGroupIds(group.members.map(item=>item.id));};
          return <g key={group.key} role="button" tabIndex={0} aria-label={'Inspect map group: '+group.members.length+' nearby records'} aria-pressed={groupIds.length===group.members.length&&group.members.every(item=>groupIds.includes(item.id))} onClick={inspect} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();inspect();}}}>
            <circle cx={position.x} cy={position.y} r={16*unit} fill="transparent"/>
            <circle cx={position.x} cy={position.y} r={11*unit} fill={chosen?'#203f59':'#102c42'} stroke={color} strokeWidth={1.4*unit}/>
            <text x={position.x} y={position.y+3.8*unit} textAnchor="middle" fontSize={10*unit} fontWeight="600" fill="#dbeaf5" pointerEvents="none">{group.members.length}</text><title>{group.members.length} source records grouped in this view. Select to inspect each record; proximity does not establish one event.</title>
          </g>;
        }
        const item=group.members[0],position=group.position,chosen=selected===item.id;return <g key={item.id} role="button" tabIndex={0} aria-label={'Select map event: '+item.title} aria-pressed={chosen} onClick={()=>{setSelected(item.id);setGroupIds([]);}} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();setSelected(item.id);setGroupIds([]);}}}>
          <circle cx={position.x} cy={position.y} r={16*unit} fill="transparent"/>
          {chosen && <circle cx={position.x} cy={position.y} r={10*unit} fill="#8cbbde22" stroke="#c2dcee" strokeWidth={unit}/>}
          <circle cx={position.x} cy={position.y} r={(chosen?4.5:3)*unit} fill={chosen?'#d9ebf8':capturedMapLayerColor(item.layerId)} stroke="#09182a" strokeWidth={unit}/><title>{item.title}{item.approximate?' · approximate location':''}</title>{chosen&&<text x={position.x+13*unit} y={position.y-10*unit} fontSize={11*unit} fill="#d8e7f2" paintOrder="stroke" stroke="#061524" strokeWidth={2*unit} pointerEvents="none">{wordLines(item.title,30).map((line,index)=><tspan key={index} x={position.x+13*unit} dy={index?13*unit:0}>{line}</tspan>)}</text>}
        </g>})}
      </svg>
      <div className="map-context-map-controls"><button aria-label="Zoom out captured map" disabled={zoom<=1} onClick={()=>setZoom(value=>Math.max(1,value/1.5))}><Minus size={16}/></button><button aria-label="Zoom in captured map" disabled={zoom>=4} onClick={()=>setZoom(value=>Math.min(4,value*1.5))}><Plus size={16}/></button><button aria-label="Reset captured map view" onClick={()=>{setZoom(1);setThrough(null);setSelected('');setGroupIds([]);setFocused(null);setPanCentre(null);setWholeWorld(false);}}><Crosshair size={16}/></button><button aria-label={wholeWorld?'Fit captured records':'Show whole world'} aria-pressed={wholeWorld} onClick={()=>{setWholeWorld(value=>!value);setZoom(1);setFocused(null);setPanCentre(null);}}><Globe2 size={16}/></button><button aria-label="Map layers" aria-expanded={layersOpen} onClick={()=>setLayersOpen(value=>!value)}><Layers size={16}/></button></div>
      <div className="map-context-provenance">{reliefAvailable?WORLD_RELIEF_CREDIT:'Captured layers · vector basemap, not live imagery'}<br/>Map placement is not proof of a relationship.</div>
      {layersOpen && <div className="map-context-layers" role="region" aria-label="Captured map layers"><header>Map layers<button aria-label="Close map layers" onClick={()=>setLayersOpen(false)}><X size={14}/></button></header>{snapshot?.layers.map(layer=><button key={layer.id} aria-pressed={layer.enabled} onClick={()=>onAction({action:'map-layer',layerId:layer.id,enabled:!layer.enabled})}><span><i className="map-context-layer-swatch" aria-hidden="true" style={{background:capturedMapLayerColor(layer.id)}}/>{layer.name}</span><small>{layer.enabled?'On':'Off'} · {layer.loaded} loaded</small></button>)}<p>Layer changes apply to the original map. Refresh context to capture the updated data.</p></div>}
      {!points.length && <p className="map-context-empty">No captured events match this view. Research can retrieve additional evidence; this map does not invent missing records.</p>}
    </div>
    <aside className="map-context-records" aria-label="Captured map evidence">
      {point ? <article className="map-context-selection"><header><small>{snapshot?.layers.find(layer=>layer.id===point.layerId)?.name || 'Captured map event'}</small><button aria-label="Close selected map event" onClick={()=>setSelected('')}><X size={15}/></button></header><div className="map-context-selected-body"><div className="map-context-selected-heading"><h4>{point.title}</h4><CapturedMapMedia key={point.id} point={point}/></div><small className="map-context-selected-byline" title={point.source}>{point.source || 'Source not recorded'}</small><small>{point.date ? researchVisualDateLabel(point.date) : 'Date not recorded'}{point.approximate?' · approximate location':''}</small><p>{point.summary || 'No summary was included in this captured record.'}</p></div><div className="map-context-record-actions">{onSource&&<button onClick={()=>onSource(point.id)}>Inspect source</button>}<button className="map-context-focus" onClick={()=>{setPanCentre(null);setZoom(2);onAction({action:'map-focus',lat:point.lat,lng:point.lng});}}><Crosshair size={14}/>Focus this place</button></div></article> : <><header><strong>{groupedRows.length?'Nearby records':area?'In this area':'In this view'}</strong><small>{groupedRows.length?`${shownRows.length} captured records`:capturedSelectionLabel({count:shownRows.length,undated,hasArea:!!area,hasDates})}</small>{groupedRows.length>0&&<button aria-label="Show all captured map records" onClick={()=>setGroupIds([])}><X size={13}/></button>}</header>{groupedRows.length>0&&<p className="map-context-group-note">Grouped on this view. Source locations may be approximate; these records may describe different events.</p>}<div className="map-context-record-list">{shownRows.map(item=><button key={item.id} aria-label={'Read map record: '+item.title} onClick={()=>setSelected(item.id)}><small><i className="map-context-layer-swatch" aria-hidden="true" style={{background:capturedMapLayerColor(item.layerId)}}/>{item.source || snapshot?.layers.find(layer=>layer.id===item.layerId)?.name || 'Captured record'}</small><strong>{item.title}</strong><span>{item.date ? researchVisualDateLabel(item.date) : 'Date not recorded'}{item.approximate?' · approximate':''}</span></button>)}</div>{!points.length&&<p>No matching captured records. Change the filter or refresh the context.</p>}</>}
    </aside>
    </div>
    <footer className="map-context-time"><span>Record dates</span><input type="range" aria-label="Earliest record date" min="0" max={Math.max(0,dates.length-1)} value={fromIndex} disabled={dates.length<2} onChange={event=>{const next=dates[Number(event.target.value)]??null;setFrom(next);if(next!==null&&cutoff!==undefined&&next>cutoff)setThrough(next);}}/><input type="range" aria-label="Captured event time" min="0" max={Math.max(0,dates.length-1)} value={Math.max(0,timeIndex)} disabled={dates.length<2} onChange={event=>{const next=dates[Number(event.target.value)]??null;setThrough(next);if(next!==null&&from!==null&&next<from)setFrom(next);}}/><span>{cutoff===undefined?'No dated events':(from!==null?'From '+new Date(from).toLocaleDateString(undefined,{timeZone:'UTC'})+' through ':'Through ')+new Date(cutoff).toLocaleDateString(undefined,{timeZone:'UTC'})+' UTC'}</span><button onClick={()=>{setThrough(null);setFrom(null);}}>All dates</button><button aria-pressed={!!area} onClick={()=>{setSelected('');setGroupIds([]);setArea(area?null:{left,top,width,height});}}>{area?'Clear area':'Select this area'}</button></footer>
    {!!snapshot?.notices.length && <details className="map-context-notices"><summary>Coverage notes · {snapshot.notices.length}</summary>{snapshot.notices.map((notice,index)=><p key={index}>{notice}</p>)}</details>}
  </section>;
});
