import {parseConditionPayload} from '../conditionPayloads';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { useCallback,useEffect, useMemo, useState } from 'react';
import { CloudSun, Clock3, ChevronDown, ChevronUp, Pause, Play, MapPin,TriangleAlert } from 'lucide-react';
import type { TrafficFeature, TrafficSnapshot, WeatherSeries, WorldViewCoordinate } from '../../../../shared/worldView';
import { useMapLayerRequest } from '../useMapLayerRequest';
import { fetchLayerJson }  from '../layerAdapters';
import type { MapLayerHealth } from '../layerRegistry';
import './worldView.css';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import { weatherFrameAt } from '../../runtime/mapTimeline';
import { worldConditionsResearchPoints } from '../../../../shared/worldConditionsResearch';
import type { MapResearchPoint } from '../../../../shared/mapResearch';
import DateField from '../../../../components/ui/DateField';

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  return fetchLayerJson(path,signal);
}
export default function WorldConditionsPanel({ location, active, onHealth, onTraffic, onResearch,dock='standalone',expanded:controlledExpanded,onExpandedChange,onLocate,onEnableWeather,mapTime=null }: { mapTime?: Date|null; onEnableWeather?():void; location: WorldViewCoordinate | null; active: Record<string, boolean>; onHealth(id: string, health: MapLayerHealth): void; onTraffic(features: TrafficFeature[]): void; onResearch?(points:MapResearchPoint[]):void;dock?:'standalone'|'island';expanded?:boolean;onExpandedChange?(expanded:boolean):void;onLocate?():void }) {
  const [localExpanded,setLocalExpanded]=useState(false);
  const expanded=controlledExpanded??localExpanded;
  const setExpanded=(value:boolean)=>{if(onExpandedChange)onExpandedChange(value);else setLocalExpanded(value);};
  const [mode, setMode] = useState<'forecast' | 'reanalysis'>('forecast');
  const [date, setDate] = useState(new Date(Date.now()-7*86400_000).toISOString().slice(0,10));
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [weatherHealth,setWeatherHealth]=useState<MapLayerHealth>({state:'idle'});
  const receiveHealth=useCallback((id:string,health:MapLayerHealth)=>{if(id==='weatherTimeline')setWeatherHealth(health);onHealth(id,health);},[onHealth]);
  const scope = location ? `${location.lat.toFixed(3)},${location.lng.toFixed(3)}` : '';
  const query = location ? `lat=${location.lat.toFixed(3)}&lng=${location.lng.toFixed(3)}` : '';
  const seen = useScreenShown();
  const enabled = Boolean(active.weatherTimeline || active.tomtomFlow || active.tomtomIncidents);
  useEffect(()=>{if(!expanded||!enabled)setPlaying(false);},[expanded,enabled]);
  const weather = useMapLayerRequest<WeatherSeries>({ id:'weatherTimeline', enabled:Boolean(location && active.weatherTimeline), scope:`${scope}:${mode}:${date}`, refreshMs:900_000, load:signal => read<unknown>(`/api/world-view/weather?${query}&mode=${mode}${mode === 'reanalysis' ? `&date=${date}` : ''}`, signal).then(value=>parseConditionPayload('weather',value)), count:value=>value.frames.length, onHealth:receiveHealth });
  const flow = useMapLayerRequest<TrafficSnapshot>({ id:'tomtomFlow', enabled:Boolean(location && active.tomtomFlow), scope, refreshMs:60_000, load:signal=>read<unknown>(`/api/world-view/traffic?${query}&kind=flow`,signal).then(value=>parseConditionPayload('traffic',value)), count:value=>value.features.length, onHealth });
  const incidents = useMapLayerRequest<TrafficSnapshot>({ id:'tomtomIncidents', enabled:Boolean(location && active.tomtomIncidents), scope, refreshMs:60_000, load:signal=>read<unknown>(`/api/world-view/traffic?${query}&kind=incidents`,signal).then(value=>parseConditionPayload('traffic',value)), count:value=>value.features.length, onHealth });
  const matches = (value: { location?: WorldViewCoordinate } | null) => Boolean(location && value?.location && Math.abs(value.location.lat-location.lat)<.001 && Math.abs(value.location.lng-location.lng)<.001);
  const currentWeather = active.weatherTimeline && matches(weather) && weather?.mode === mode && (mode==='forecast'||weather.frames[0]?.validAt.slice(0,10)===date) ? weather : null;
  useEffect(() => {
    if (!currentWeather) return;
    void Promise.all([import('../../runtime/layerRetention'), import('../../runtime/geoLayerMemory')])
      .then(([{weatherSnapshot},{retainGeoSnapshot}]) => {
        const snapshot = weatherSnapshot(currentWeather);
        if (snapshot) return retainGeoSnapshot('weatherTimeline', snapshot);
      }).catch(() => console.warn('Weather history will retry on the next update.'));
  }, [currentWeather]);
  const features = useMemo(() => [...(active.tomtomFlow && matches(flow) ? flow!.features : []), ...(active.tomtomIncidents && matches(incidents) ? incidents!.features : [])], [flow, incidents, scope, active.tomtomFlow, active.tomtomIncidents]);
  useEffect(() => { onTraffic(features); }, [features, onTraffic]);
  // What the World data layers hold around this point (people, plants, airports, recent conflict), read while the panel
  // is open on a place; it also reaches Ask Map as one point with its sources.
  type Exposure={radiusKm:number;people:{value:number}|null;plants:{count:number;capacityMw:number;byFuel:Array<{fuel:string;capacityMw:number}>}|null;airports:{count:number}|null;conflict:{events:number;deaths:number;years:{from:number;to:number}|null}|null};
  const [exposure,setExposure]=useState<Exposure|null>(null);
  useEffect(()=>{
   setExposure(null);
   if(!expanded||!location)return;
   const owner=new AbortController();
   fetch(`/api/world-map/layers/exposure?${query}&radiusKm=50`,{signal:owner.signal,credentials:'same-origin'}).then(response=>response.ok?response.json():null).then(value=>{if(!owner.signal.aborted&&value)setExposure(value);}).catch(()=>undefined);
   return()=>owner.abort();
  },[expanded,scope]);// eslint-disable-line react-hooks/exhaustive-deps
  // The population grid is coarse: two significant figures, not a count to the person.
  const roughly=(value:number)=>{if(value<100)return Math.round(value);const step=10**(Math.floor(Math.log10(value))-1);return Math.round(value/step)*step;};
  const exposureText=exposure?[exposure.people?`About ${roughly(exposure.people.value).toLocaleString()} people`:'',
   exposure.plants?.count?`${exposure.plants.count} power ${exposure.plants.count===1?'plant':'plants'}, ${exposure.plants.capacityMw.toLocaleString()} MW${exposure.plants.byFuel.length?`: ${exposure.plants.byFuel.slice(0,2).map(fuel=>`${fuel.fuel.toLowerCase()}\u00a0${fuel.capacityMw.toLocaleString()}\u00a0MW`).join(', ')}`:''}`:'',
   exposure.airports?.count?`${exposure.airports.count} ${exposure.airports.count===1?'airport or airfield':'airports and airfields'}`:'',
   exposure.conflict?.events?`${exposure.conflict.events} organised violence ${exposure.conflict.events===1?'event':'events'}${exposure.conflict.years?` in ${exposure.conflict.years.from}–${exposure.conflict.years.to}`:''} (${exposure.conflict.deaths.toLocaleString()} deaths, best estimate)`:''].filter(Boolean):[];
  const research = useMemo(()=>[...worldConditionsResearchPoints(currentWeather,[
    ...(active.tomtomFlow&&matches(flow)?[flow!]:[]),...(active.tomtomIncidents&&matches(incidents)?[incidents!]:[]),
  ]),...(location&&exposureText.length?[{id:`exposure:${scope}`,title:`Within ${exposure!.radiusKm} km of this point`,summary:exposureText.join('; ').slice(0,1200),lat:location.lat,lng:location.lng,layerId:'worldData',source:'World Map data layers (Kontur, WRI, OurAirports, UCDP)'}]:[])],
   [currentWeather,flow,incidents,scope,active.tomtomFlow,active.tomtomIncidents,exposure]);// eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{onResearch?.(research);},[research,onResearch]);
  useEffect(() => { setFrame(0); setPlaying(false); }, [scope, mode, date]);
  useEffect(() => { if (mapTime) setPlaying(false); }, [mapTime]);
  useEffect(() => {
    if (!playing || !seen || !expanded || !currentWeather || !currentWeather.frames.length || document.visibilityState==='hidden') return;
    const stop = () => { if(document.visibilityState==='hidden') setPlaying(false); };
    const timer = startVisibilityOwnedInterval(() => setFrame(value=>(value+1)%currentWeather.frames.length),1200);
    document.addEventListener('visibilitychange',stop);
    return ()=>{timer.stop();document.removeEventListener('visibilitychange',stop);};
  }, [playing,currentWeather,expanded,seen]);
  // The pill stays reachable: with no conditions layer on, it turns weather on.
  if (!enabled) return dock==='island'&&onEnableWeather?<section className="world-map-glass world-conditions-panel" aria-label="Weather and traffic timeline" data-expanded={false} data-dock={dock}><header><button type="button" aria-label="Show weather" aria-expanded={false} onClick={()=>{onEnableWeather();setExpanded(true);}}><CloudSun size={15}/>Weather <ChevronUp size={14}/></button></header></section>:null;
  // One clock: while the map timeline sets a time, the forecast shows the frame valid then (the map time drives it).
  const following = Boolean(mapTime && mode==='forecast' && currentWeather?.frames.length);
  const followedFrame = following ? weatherFrameAt(currentWeather!.frames, mapTime!.getTime()) : -1;
  const frameIndex = following && followedFrame>=0 ? followedFrame : frame;
  const selected = currentWeather?.frames[Math.min(frameIndex, currentWeather.frames.length-1)];
  const weatherFailed=active.weatherTimeline&&['error','credentials','unavailable'].includes(weatherHealth.state);
  const compactLabel=dock==='island'?(selected?`${selected.temperatureC??'—'}°C`:active.weatherTimeline?'Weather':'Traffic'):expanded?'Conditions & time':selected?`${selected.temperatureC??'—'}°C · Conditions`:active.weatherTimeline?'Weather':'Road conditions';
  return <section className="world-map-glass world-conditions-panel" aria-label="Weather and traffic timeline" data-expanded={expanded} data-dock={dock}>
    <header><button type="button" aria-label={expanded?'Minimize conditions':'Expand conditions'} onClick={()=>{setExpanded(!expanded);setPlaying(false);}}  aria-expanded={expanded}><CloudSun size={15}/>{compactLabel} {weatherFailed&&<TriangleAlert size={12} aria-label="Forecast needs attention"/>}{dock==='island'&&!expanded?<ChevronUp size={14}/>:<ChevronDown size={14}/>}</button><span><MapPin size={12}/>{location ? `${location.lat.toFixed(2)}, ${location.lng.toFixed(2)}` : 'Select a place or zoom in'}</span></header>
    {expanded && <div className="world-conditions-body">
      {dock==='island'&&<div className="world-condition-place"><strong>{active.weatherTimeline?'Weather':'Road conditions'}</strong>{location&&<span><MapPin size={11}/>{location.lat.toFixed(2)}, {location.lng.toFixed(2)}</span>}</div>}
      {!location && <div className="world-condition-empty"><MapPin size={22}/><h4>Choose a place</h4><p>Search for a city or zoom into the map to load conditions for that location.</p>{onLocate&&<button type="button" className="ge-btn ge-btn-small" onClick={()=>{setExpanded(false);onLocate();}}>{active.weatherTimeline?'Choose forecast location':'Choose traffic location'}</button>}</div>}
      {location&&weatherFailed&&<p role="status" className="world-condition-health">{currentWeather?'Showing the last forecast; its refresh failed.':weatherHealth.state==='credentials'?'Forecast access is unavailable.':weatherHealth.message||'Forecast could not load.'}</p>}
      {location&&active.weatherTimeline && <>
        <div className="world-time-tabs"><button aria-pressed={mode==='forecast'} onClick={()=>setMode('forecast')}>Forecast</button><button aria-pressed={mode==='reanalysis'} onClick={()=>setMode('reanalysis')}>History · ERA5</button></div>
        {mode==='reanalysis' && <label>Historical date<DateField aria-label="Historical date" value={date} max={new Date(Date.now()-6*86400_000).toISOString().slice(0,10)} min="1940-01-01" onValueChange={setDate}/></label>}
        {selected ? <><div className="world-weather-values"><strong>{selected.temperatureC ?? '—'}°C</strong><span>Wind {selected.windKmh ?? '—'} km/h<br/>Rain {selected.precipitationMm ?? '—'} mm</span><span>{selected.pressureHpa ?? '—'} hPa</span></div>
          {following ? <p role="status" className="world-condition-follow">{followedFrame>=0?'Following the map time.':'The forecast does not cover the map time; the hour shown is below.'}</p>
          : <div className="world-time-slider"><button aria-label={playing?'Pause weather timeline':'Play weather timeline'} onClick={()=>setPlaying(!playing)}>{playing?<Pause size={14}/>:<Play size={14}/>}</button><input aria-label="Weather valid time" type="range" min="0" max={currentWeather!.frames.length-1} value={Math.min(frame,currentWeather!.frames.length-1)} onChange={event=>{setPlaying(false);setFrame(Number(event.target.value));}}/></div>}
          <p><Clock3 size={12}/>{new Date(selected.validAt).toUTCString()}</p><small>{mode==='reanalysis'?'Historical model reconstruction':'Forecast estimate'} · not a direct station observation</small><details className="world-condition-provenance"><summary>Source and timing</summary><small>{currentWeather!.model}. Exact model run time not supplied.<br/>{currentWeather!.attribution} · fetched {new Date(currentWeather!.fetchedAt).toLocaleTimeString()}</small></details></>
          : !weatherFailed&&<p role="status">{weatherHealth.state==='empty'?'No forecast frames are available for this place.':'Loading forecast…'}</p>}
      </>}
      {location&&exposureText.length>0&&<div className="world-condition-exposure"><strong>Within {exposure!.radiusKm} km of this point</strong><ul>{exposureText.map(line=><li key={line}>{line}</li>)}</ul><small>Counted from World Map data layers. People are approximate: a grid of about 1,800 km² cells.</small></div>}
      {(active.tomtomFlow || active.tomtomIncidents) && <div className="world-traffic-status"><strong>TomTom · live only</strong><span>{features.length} local road/incident features</span><small>{flow?.coverage || incidents?.coverage || 'Enable a layer with a configured server-side key.'}</small><small>© TomTom · {Math.min(flow?.remaining ?? Infinity, incidents?.remaining ?? Infinity)===Infinity?'No request sent':`${Math.min(flow?.remaining ?? Infinity, incidents?.remaining ?? Infinity)} app-budget requests remaining`}</small><small>Weather history does not replay live traffic, cameras or news.</small><details><summary>Inspect road/incident data</summary>{features.map(feature=><p key={feature.id}>{feature.title}{feature.kind==='flow'?` · ${feature.currentSpeedKmh ?? '—'} / ${feature.freeFlowSpeedKmh ?? '—'} km/h · confidence ${feature.confidence ?? 'unknown'}`:feature.delaySeconds!==undefined?` · delay ${feature.delaySeconds}s`:''}{feature.closed?' · road closed':''}</p>)}</details></div>}
    </div>}
  </section>;
}
