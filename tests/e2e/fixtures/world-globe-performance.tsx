import React,{useState,useCallback} from 'react';import {createRoot} from 'react-dom/client';
import SatelliteLayer,{type SatelliteMapPosition} from '../../../src/features/world-map/ui/components/SatelliteLayer';
import {GlobeView} from '../../../src/features/world-map/ui/components/GlobeView';
import { situationLayerCoverage, type SituationLayerCount } from '../../../src/features/world-map/ui/situationLayers';
import type { MapLayerHealth } from '../../../src/features/world-map/ui/layerRegistry';
import type { MapCapturePose } from '../../../src/features/world-map/ui/mapCameraDefaults';
import { useCameraLayers } from '../../../src/features/world-map/ui/layerInsightStore';
import { indexMapResearchPoints } from '../../../src/shared/mapResearchIndex';
import type { MapResearchPoint } from '../../../src/shared/mapResearch';
const news=Array.from({length:120},(_,i)=>({id:'fixture-'+i,title:'Synthetic geolocated record '+i,lat:-60+(i%15)*8,lng:-170+Math.floor(i/15)*40,source:'Fixture',sourceType:'news-feed',region:'global',category:'world',priority:'normal'})) as any;
const empty:any[]=[];
function Fixture(){
 const [status,setStatus]=useState(0),[active,setActive]=useState({newsWorld:true,performanceMode:true});
 const health=useCallback(()=>setStatus(value=>value+1),[]),select=useCallback(()=>{},[]);
 return <><nav><button onClick={()=>setStatus(value=>value+1)}>Update unrelated panel status</button><button onClick={()=>setActive(value=>({...value,newsWorld:!value.newsWorld}))}>Toggle actual news layer</button><output>{status}</output></nav><div style={{position:'relative',height:700}}>
 <GlobeView activeLayers={active} searchedLocation={null} onLayerHealth={health} onMarkerClick={select} newsGeoPoints={news} trafficFeatures={empty} gmailPins={empty}/>
 </div></>;
}
const frozenTime=new Date('2026-11-12T00:00:00Z');
const starlinkOnly={satellitesStarlink:true};
function FrozenSatelliteFixture(){
 const [positions,setPositions]=useState<SatelliteMapPosition[]>([]);
 return <>
  <SatelliteLayer activeLayers={starlinkOnly} performanceMode mapTime={frozenTime} selected={null}
   onMarkerClick={()=>{}} onPositions={setPositions}/>
  <output data-testid="model-positions">{positions.map(row=>row.noradId).join(',')}</output>
 </>;
}
const west = { west: -100, east: -95, south: 29, north: 32 };
const east = { west: -84, east: -80, south: 25, north: 30 };
function WatchedLayersFixture() {
  const [shown, setShown] = useState(true);
  const [active, setActive] = useState({ aviation: true, publicTrafficCams: !location.search.includes('named-only'), trafficFlorida511: true, performanceMode: true });
  const [area, setArea] = useState(west);
  const [mapTime, setMapTime] = useState<Date | null>(frozenTime);
  const [health, setHealth] = useState<Record<string, MapLayerHealth>>({});
  const [counts, setCounts] = useState<SituationLayerCount[]>([]);
  const capture = React.useRef<() => MapCapturePose | null>(() => null);
  const [pose, setPose] = useState<MapCapturePose | null>(null);
  const report = useCallback((id: string, value: MapLayerHealth) => setHealth(current => ({ ...current, [id]: value })), []);
  const readSensors = React.useRef<() => MapResearchPoint[]>(() => []);
  const [research, setResearch] = useState<MapResearchPoint[]>([]);
  const cameraLayers = useCameraLayers();
  const receive = useCallback((read: () => { points: MapResearchPoint[] }) => {
    readSensors.current = () => read().points;
  }, []);
  const { counts: loaded } = React.useMemo(() => indexMapResearchPoints(research), [research]);
  const select = useCallback(() => {}, []);
  return <>
    <button onClick={() => setArea(area === west ? east : west)}>Change area</button>
    <button onClick={() => setActive(value => ({ ...value, trafficFlorida511: false }))}>Turn off Florida</button>
    <button onClick={() => setMapTime(mapTime ? null : frozenTime)}>Change map time</button>
    <button onClick={() => setPose(capture.current())}>Read pose</button>
    <button onClick={() => setResearch(readSensors.current())}>Read camera research</button>
    <button onClick={() => setActive(value => ({ ...value, aviation: false }))}>Turn off aircraft</button>
    <button onClick={() => setShown(false)}>Remove map</button>
    <output data-testid="pose">{JSON.stringify(pose)}</output>
    <output data-testid="research">{research.filter(row => row.id.startsWith('publicTrafficCams:')).map(row => [row.layerId,row.id,row.source].join('/')).sort().join(',')}</output>
    <output data-testid="research-loaded">{[loaded.get('trafficFlorida511') || 0, loaded.get('publicTrafficCams') || 0].join(',')}</output>
    <output data-testid="research-aircraft">{research.filter(row => row.layerId === 'aviation' && row.title !== 'SYN').map(row => row.title).sort().join(',')}</output>
    <output data-testid="camera-search">{cameraLayers.flatMap(layer => layer.rows.map(row => layer.layerId + '/' + row.id)).sort().join(',')}</output>
    {situationLayerCoverage(counts, active, health, mapTime).map(row =>
      <output key={row.id} data-testid={row.id} data-count={row.count} data-state={row.state}>{row.status}</output>)}
    {shown && <div style={{ position: 'relative', height: 620 }}><GlobeView activeLayers={active} searchedLocation={null}
      mapTime={mapTime} onLayerHealth={report} onResearchContext={receive} onMarkerClick={select}
      newsGeoPoints={empty} trafficFeatures={empty} gmailPins={empty} capturePoseRef={capture}
      situationArea={area} onSituationLayers={setCounts}/></div>}
  </>;
}
createRoot(document.getElementById('root')!).render(location.search.includes('frozen-satellites') ? <FrozenSatelliteFixture/>
  : location.search.includes('watched-layers') ? <WatchedLayersFixture/> : <Fixture/>);
