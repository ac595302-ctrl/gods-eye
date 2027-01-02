import React,{memo,useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Marker3D} from '@vis.gl/react-google-maps';
import MapLayerGlyph from './MapLayerGlyph';
import {useMapLayerRequest} from '../useMapLayerRequest';
import {useScreenShown} from '../../../../platform/sessions/screenShown';
import {fetchLayerJson} from '../layerAdapters';
import {ORBIT_LAYER_IDS,type MapLayerHealth} from '../layerRegistry';
import type {OrbitalElements,SatelliteGroup} from '../../server/providers';
import {SATELLITE_FOCUS_RANGE} from '../mapCameraDefaults';
import {orbitDescription,orbitTrack,sampleOrbitGroups,satellitePosition,satelliteReadout,satellitesFromElements,type Satellite,type SatellitePosition} from '../../runtime/orbits';
import {militarySatelliteInsight,SATELLITE_MISSION_STYLES} from '../../runtime/satelliteMissions';
import {publishLayerInsights} from '../layerInsightStore';
import {startVisibilityOwnedInterval} from '../../../../utils/visibilityScheduler';
import {markerMoveMetres,markerStepMetres,type MarkerPoint,type MarkerView} from '../satelliteMarkerPlacement';

/** Layer id → CelesTrak group served by /api/world-view/satellites. */
export const SATELLITE_LAYERS:Array<{id:typeof ORBIT_LAYER_IDS[number];group:SatelliteGroup;color:string;limit:number;liteLimit:number}>=[
 // When catalogues overlap the explicit mission layer owns its displayed objects.
 {id:'satellitesMilitary',group:'military',color:SATELLITE_MISSION_STYLES.unknown.color,limit:120,liteLimit:100},
 {id:'satellites',group:'stations',color:'#c6d4f5',limit:200,liteLimit:80},
 {id:'satellitesGps',group:'gps',color:'#9fd8c4',limit:60,liteLimit:40},
 {id:'satellitesWeather',group:'weather',color:'#a9cbe8',limit:80,liteLimit:40},
 {id:'satellitesStarlink',group:'starlink',color:'#8ea7c8',limit:300,liteLimit:100},
];
type ElementPacket={group:SatelliteGroup;label:string;fetchedAt:string;elements:OrbitalElements[];attribution:string;cacheState?:string;notice?:string};
export type SatelliteMapPosition=SatellitePosition&{layerId:string;missionColor?:string;missionLabel?:string;detail:any};
export type SatelliteSelection={noradId:number;layerId:string};

const satelliteDetail=(satellite:Satellite,position:SatellitePosition,layer:typeof SATELLITE_LAYERS[number],at:Date)=>({name:satellite.name,lat:position.lat,lng:position.lng,altitude:position.altitudeKm*1000,satelliteNoradId:satellite.noradId,satelliteLayerId:layer.id,range:SATELLITE_FOCUS_RANGE,satellite:satelliteReadout(satellite,position,at),summary:orbitDescription(satellite,position),spots:['Satellite',satellite.mission?SATELLITE_MISSION_STYLES[satellite.mission.kind].label:layer.group==='stations'?'Station or bright object':layer.group.toUpperCase()]});

const satelliteColor=(satellite:Satellite,layer:typeof SATELLITE_LAYERS[number])=>satellite.mission?SATELLITE_MISSION_STYLES[satellite.mission.kind].color:layer.color;


function GroupLoader({layer,enabled,onHealth,onSatellites}:{layer:typeof SATELLITE_LAYERS[number];enabled:boolean;onHealth?(id:string,health:MapLayerHealth):void;onSatellites(id:string,rows:Satellite[]|null,packet:ElementPacket|null):void}){
 // Saved elements shown while the server reads CelesTrak: ask again shortly for the new set.
 const [updating,setUpdating]=useState(false);
 const data=useMapLayerRequest<ElementPacket>({id:layer.id,enabled,refreshMs:updating?20_000:2*3600_000,timeoutMs:45_000,load:signal=>fetchLayerJson(`/api/world-view/satellites?group=${layer.group}`,signal),count:value=>value.elements.length,onHealth});
 useEffect(()=>setUpdating(data?.cacheState==='refreshing'),[data]);
 useEffect(() => {
  if (!enabled || !data || data.cacheState === 'refreshing') return;
  void Promise.all([import('../../runtime/layerRetention'), import('../../runtime/geoLayerMemory')])
    .then(([{orbitalSummary},{retainGeoSnapshot}]) => {
      const snapshot = orbitalSummary(layer.id, data);
      if (snapshot) return retainGeoSnapshot(layer.id, snapshot);
    }).catch(() => console.warn('Orbital history will retry on the next update.'));
 }, [enabled, data, layer.id]);
 const satellites=useMemo(()=>data?satellitesFromElements(data.elements,layer.group==='military'):null,[data,layer.group]);
 useEffect(()=>{onSatellites(layer.id,enabled?satellites:null,data);},[layer.id,enabled,satellites,onSatellites,data]);
 return null;
}

/** One marker, redrawn only when its satellite has moved far enough, or its look or title changes. */
const SatelliteMarker=memo(function SatelliteMarker({id,position,title,glyph,onOpen}:{id:string;position:MarkerPoint;title:string;glyph:React.ReactNode;onOpen(id:string):void}){
 const open=useCallback(()=>onOpen(id),[id,onOpen]);
 return <Marker3D position={position} altitudeMode="ABSOLUTE" sizePreserved title={title} onClick={open}>{glyph as any}</Marker3D>;
});

/** The card's content for one satellite is built only when it is opened, not for every satellite each second. */
function satelliteRow(position:SatellitePosition,satellite:Satellite,layer:typeof SATELLITE_LAYERS[number],at:Date):SatelliteMapPosition{
 let detail:ReturnType<typeof satelliteDetail>|undefined;
 return {...position,layerId:layer.id,...(satellite.mission?{missionColor:satelliteColor(satellite,layer),missionLabel:SATELLITE_MISSION_STYLES[satellite.mission.kind].label}:{}),get detail(){return detail??=satelliteDetail(satellite,position,layer,at);}};
}

/** Satellites at the map time (live or the timeline's time), recomputed every second while visible.
 * Each group shows a bounded, evenly sampled set; the layer health says how many of how many. */
function SatelliteLayer({activeLayers,performanceMode,mapTime,selected,modelsReady=false,view,onHealth,onMarkerClick,onPositions}:{activeLayers:Record<string,boolean>;performanceMode:boolean;mapTime:Date|null;selected:SatelliteSelection|null;modelsReady?:boolean;view?:MarkerView;
 onHealth?(id:string,health:MapLayerHealth):void;onMarkerClick(detail:any):void;onPositions?(rows:SatelliteMapPosition[]):void}){
 const [groups,setGroups]=useState<Record<string,{rows:Satellite[]|null;packet:ElementPacket|null}>>({});
 const onSatellites=React.useCallback((id:string,rows:Satellite[]|null,packet:ElementPacket|null)=>setGroups(current=>current[id]?.rows===rows&&current[id]?.packet===packet?current:{...current,[id]:{rows,packet}}),[]);
 const [now,setNow]=useState(()=>Date.now());
 const anyOn=SATELLITE_LAYERS.some(layer=>activeLayers[layer.id]),seen=useScreenShown();
 useEffect(()=>{if(!anyOn||mapTime||!seen)return;setNow(Date.now());const timer=startVisibilityOwnedInterval(()=>setNow(Date.now()),performanceMode?3000:1000);return ()=>timer.stop();},[anyOn,mapTime,performanceMode,seen]);
 const timestamp=mapTime?.getTime()??now;
 const at=useMemo(()=>new Date(timestamp),[timestamp]);
 const sampledGroups=useMemo(()=>{
  const enabled=SATELLITE_LAYERS.flatMap(layer=>{
   const rows=activeLayers[layer.id]?groups[layer.id]?.rows:null;
   return rows?[{layer,rows,limit:performanceMode?layer.liteLimit:layer.limit}]:[];
  });
  const samples=sampleOrbitGroups(enabled);
  return enabled.map((group,index)=>({...group,sample:samples[index]}));
 },[groups,activeLayers,performanceMode]);
 const shown=useMemo(()=>sampledGroups.flatMap(({layer,sample})=>sample.shown.map(satellite=>({layer,satellite}))),[sampledGroups]);
 // Health keeps the honest count: shown of total, and whether it is a sample.
 useEffect(()=>{for(const {layer,rows,sample} of sampledGroups){
  const packet=groups[layer.id]?.packet,stale=packet?.cacheState==='stale',refreshing=packet?.cacheState==='refreshing';
  onHealth?.(layer.id,{state:stale?'partial':refreshing?'loading':rows.length?'ready':'empty',count:sample.shown.length,retained:stale||refreshing,updatedAt:Date.parse(packet?.fetchedAt||'')||undefined,message:[sample.sampled||sample.sharedExcluded?`Showing ${sample.shown.length} of ${sample.total.toLocaleString()}`:`${sample.total} satellites`,sample.sampled?'Even sample by catalogue number':null,sample.sharedExcluded?`${sample.sharedExcluded} shared with another enabled satellite catalogue`:null,stale?'Cached elements · refresh unavailable':refreshing?'Saved elements · updating':null,packet?.notice].filter(Boolean).join(' · ')});}},[groups,sampledGroups,onHealth]);
 const military=sampledGroups.find(({layer})=>layer.group==='military');
 useEffect(()=>{
  publishLayerInsights({satellitesMilitary:military?{kind:'built',insight:militarySatelliteInsight(military.rows,military.sample.shown)}:null});
 },[military]);
 useEffect(()=>()=>publishLayerInsights({satellitesMilitary:null}),[]);
 const positions=useMemo(()=>shown.flatMap(({layer,satellite})=>{const position=satellitePosition(satellite,at);return position?[{layer,satellite,position}]:[];}),[shown,at]);
 // A refreshed catalogue can replace satellites without changing the count
 // or the frozen map time. Publish the updated rows to the 3D overlay too.
 useEffect(()=>{
  onPositions?.(positions.map(({position,layer,satellite})=>satelliteRow(position,satellite,layer,at)));
 },[at,onPositions,positions]);
 // Once the 3D models draw, each glyph keeps only a faint ring as its click target (the selected one stays full).
 // One stable glyph element per satellite, so the map library does not rebuild every marker's picture each second.
 const glyphs=useMemo(()=>new Map(shown.map(({layer,satellite})=>[`${layer.id}-${satellite.noradId}`,<MapLayerGlyph kind="satellite" color={selected?.noradId===satellite.noradId?'#eef4ff':satelliteColor(satellite,layer)} label={satellite.name} quiet={modelsReady&&selected?.noradId!==satellite.noradId}/>])),[shown,selected,modelsReady]);
 const chosen=selected?positions.find(item=>item.satellite.noradId===selected.noradId):undefined;
 const chosenKey=chosen?`${chosen.layer.id}-${chosen.satellite.noradId}`:'';
 const track=useMemo(()=>chosen?orbitTrack(chosen.satellite,at):[],[chosen?.satellite,Math.floor(at.getTime()/60000)]);// eslint-disable-line react-hooks/exhaustive-deps
 // Where each marker stays until its satellite has visibly moved; the selected satellite follows every tick.
 const placed=useRef(new Map<string,MarkerPoint>());
 const markers=useMemo(()=>{
  const next=new Map<string,MarkerPoint>();
  const rows=positions.map(({layer,satellite,position})=>{
   const key=`${layer.id}-${satellite.noradId}`,chosenNow=selected?.noradId===satellite.noradId;
   const to={lat:position.lat,lng:position.lng,altitude:position.altitudeKm*1000};
   let at=placed.current.get(key);
   if(!at||chosenNow||markerMoveMetres(at,to)>=markerStepMetres(view,to.altitude,modelsReady,(satellite.noradId*37%101)/100))at=to;
   next.set(key,at);
   return {key,at,title:satellite.name};
  });
  placed.current=next;
  return rows;
 },[positions,selected,modelsReady,view]);
 // A click always opens the satellite where it is now, even if its marker has not moved yet.
 const latest=useRef({positions,at,onMarkerClick});latest.current={positions,at,onMarkerClick};
 const openMarker=useCallback((id:string)=>{const {positions,at,onMarkerClick}=latest.current;const item=positions.find(({layer,satellite})=>`${layer.id}-${satellite.noradId}`===id);if(item)onMarkerClick(satelliteDetail(item.satellite,item.position,item.layer,at));},[]);
 return <>
  {SATELLITE_LAYERS.map(layer=><GroupLoader key={layer.id} layer={layer} enabled={Boolean(activeLayers[layer.id])} onHealth={onHealth} onSatellites={onSatellites}/>)}
  {track.map((segment,index)=><gmp-polyline-3d key={`orbit-${index}`} ref={(element:any)=>{if(element)element.path=segment;}} altitude-mode="absolute" stroke-color={chosen?satelliteColor(chosen.satellite,chosen.layer):'#c6d4f5'} stroke-width="2" stroke-opacity="0.7"></gmp-polyline-3d>)}
  {/* While the models draw, each is its own click target (attachModelPicking, at least PICK_MIN_PX wide): an invisible
      marker for each only cost CPU on every frame the map moved. The selected satellite keeps its symbol. */}
  {(modelsReady?markers.filter(({key})=>key===chosenKey):markers).map(({key,at,title})=><SatelliteMarker key={key} id={key} position={at} title={title} glyph={glyphs.get(key)} onOpen={openMarker}/>)}
 </>;
}
export default memo(SatelliteLayer);
