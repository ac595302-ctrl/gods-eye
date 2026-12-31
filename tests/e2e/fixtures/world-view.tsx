import React,{useCallback,useState} from 'react';
import {readIncomingLayerTable} from '../../../src/features/world-map/runtime/incomingLayerTable';
import {createRoot} from 'react-dom/client';
import { withCameras } from '../../../src/features/world-map/ui/keptCards';
import CameraTray from '../../../src/features/world-map/ui/components/CameraTray';
import type {PinnedCamera} from '../../../src/features/world-map/ui/cameraCard';
import WorldConditionsPanel from '../../../src/features/world-map/ui/components/WorldConditionsPanel';
import WorldViewDock from '../../../src/features/world-map/ui/components/WorldViewDock';
import MemoryCoveragePanel from '../../../src/features/world-map/ui/components/MemoryCoveragePanel';
import {useGmailMapPins,GmailMapPanel} from '../../../src/features/world-map/ui/components/GmailMapLayer';
import DataLayersPanel from '../../../src/features/world-map/ui/components/DataLayersPanel';
import {MAP_LAYER_DEFAULTS} from '../../../src/features/world-map/ui/layerRegistry';
import ComputedLayerPanel from '../../../src/features/world-map/ui/components/ComputedLayerPanel';
import WorldScenesPanel from '../../../src/features/world-map/ui/components/WorldScenesPanel';
import MapLayerBar from '../../../src/features/world-map/ui/components/MapLayerBar';
import {worldSceneRestoreState} from '../../../src/features/world-map/ui/worldScenes';
import './appStyles';

function Fixture(){
 const [cameras,setCameras]=useState<PinnedCamera[]>(Array.from({length:5},(_,i)=>({id:String(i),name:`Official camera ${i}`,lat:30,lng:-97,provider:'Fixture DOT',image:'https://example.test/camera.svg',video:'https://example.test/camera.mp4',sourceUrl:'https://example.test/source'})));
 // ?analyticsTable=<id>&name=<file>: the hand-off World Map receives from Analytics' "Open on World Map".
 // ?liveDataset=<id> or ?liveDatasetRecord=<Memory id>: a live dataset hand-off (F-407 A4).
 const [incoming]=useState(()=>{const query=new URLSearchParams(location.search);return readIncomingLayerTable(query.get('liveDataset')?{liveDatasetId:query.get('liveDataset'),name:query.get('name')}:query.get('liveDatasetRecord')?{liveDatasetRecord:query.get('liveDatasetRecord'),name:query.get('name')}:{analyticsSourceId:query.get('analyticsTable'),name:query.get('name')});});
 const [computed,setComputed]=useState(Boolean(incoming)),[drawn,setDrawn]=useState(0);
 const [scenes,setScenes]=useState(false),[memory,setMemory]=useState(false),[active,setActive]=useState<Record<string,boolean>>({...MAP_LAYER_DEFAULTS,weatherTimeline:true,tomtomFlow:true}),[selected,setSelected]=useState(''),[health,setHealth]=useState<any>({});
 const onHealth=useCallback((id:string,value:any)=>setHealth((old:any)=>({...old,[id]:value})),[]);
 const [conditionLocation,setConditionLocation]=useState<{lat:number;lng:number}|null>({lat:30,lng:-97});
 const traffic=useCallback(()=>{},[]),gmail=useGmailMapPins(active.gmailEvidence,onHealth);
 const pin=gmail.pins.find(pin=>pin.sourceId===selected);
 return <main style={{position:'relative',height:'100vh',background:'radial-gradient(ellipse at 58% 45%,#1c2b47 0,#091220 38%,#020811 75%)',color:'#adbed0'}}>
   <aside data-map-obstruction="left" data-visible="true" style={{position:'absolute',left:10,top:10,width:300,zIndex:20}}><MapLayerBar open onToggle={()=>{}} layersOn={0} attentionCount={0} onAttention={()=>{}}/>{/* Stands in for the map tools' Situations button (OverlayPanels). */}<button type="button" aria-label="Situations" onClick={()=>{setMemory(false);setScenes(true);}}>Situations</button><DataLayersPanel active={active} onToggle={id=>setActive(value=>({...value,[id]:!value[id]}))} health={health} onOpenComputed={()=>setComputed(true)} onOpenCoverage={()=>{setScenes(false);setMemory(true);}}/></aside>
   <output data-testid="selected" data-value={selected} hidden/>
   <WorldViewDock>
   <CameraTray cards={withCameras([],cameras)} onRemove={id=>setCameras(value=>value.filter(c=>`camera:${c.id}`!==id))} onOpen={id=>setSelected(id.replace('camera:',''))}/>
   <WorldConditionsPanel location={conditionLocation} active={active} onHealth={onHealth} onTraffic={traffic}/>
   {active.gmailEvidence&&<GmailMapPanel pins={gmail.pins} next={gmail.next} onFirst={gmail.first} onMore={gmail.more} onSelect={p=>setSelected(p.sourceId)}/>}
   </WorldViewDock>
   {memory&&<MemoryCoveragePanel onClose={()=>setMemory(false)} onFocus={()=>setSelected('focus')} onOpenMemory={()=>setSelected('memory-window')}/>}
   {computed&&<ComputedLayerPanel incoming={incoming} onClose={()=>setComputed(false)} onChange={view=>setDrawn(view?.points.length||0)} onFocus={()=>{}}/>}
   <output data-testid="computed-drawn" hidden>{drawn}</output>
   {scenes&&<WorldScenesPanel onClose={()=>setScenes(false)} getView={()=>({camera:{lat:30,lng:-97,range:18000},layers:active,cameras})} onRestore={scene=>{const restored=worldSceneRestoreState(scene,active);setConditionLocation(restored.conditionLocation);setActive(restored.layers);setSelected(scene.name);setCameras(restored.cameras);}}/>}
   <output data-testid="restored-conditions" style={{display:'none'}}>{JSON.stringify(conditionLocation)}</output>
   <output data-testid="selected-pin">{pin?.label||''}</output><output data-testid="gmail-pins">{gmail.pins.length}</output><output data-testid="view-health" style={{display:'none'}}>{JSON.stringify(health)}</output>
 </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
