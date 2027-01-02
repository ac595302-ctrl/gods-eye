import {useMemo,useState} from 'react';
import {Search,X} from 'lucide-react';
import {useSatelliteRows,type SatelliteRowsStore} from '../satelliteRowsStore';
import './satelliteDetails.css';
/** Finds and inspects the satellites drawn on the globe, inside Data layers › Aviation & satellite.
 * Keyboard-reachable acquisition of the same bounded objects; picking a model on the globe opens the same card. */
export default function SatelliteFinder({store,onInspect}:{store:SatelliteRowsStore;onInspect(detail:any):void}){
 const {rows,modelStatus}=useSatelliteRows(store);
 const [query,setQuery]=useState('');
 const needle=query.trim().toLowerCase();
 const matches=useMemo(()=>needle?rows.filter(row=>`${row.name} ${row.noradId} ${row.missionLabel||''}`.toLowerCase().includes(needle)):rows,[rows,needle]);
 if(!rows.length)return null;
 return <section className="map-satellite-finder" aria-label="Satellites on this map">
  <div className="map-layer-search"><Search size={14}/><input aria-label="Find a satellite" value={query} onChange={event=>setQuery(event.target.value)} placeholder={`Find one of ${rows.length.toLocaleString()} satellites…`}/>{query&&<button type="button" aria-label="Clear satellite search" onClick={()=>setQuery('')}><X size={13}/></button>}</div>
  {needle&&<ul>{matches.slice(0,8).map(row=><li key={row.layerId+'-'+row.noradId}><button type="button" onClick={()=>onInspect(row.detail)} aria-label={`Inspect ${row.name}`}><span>{row.name}</span><small>{row.noradId} · {Math.round(row.altitudeKm).toLocaleString()} km</small>{row.missionLabel&&<small className="map-satellite-mission-label"><i aria-hidden="true" style={{background:row.missionColor}}/>{row.missionLabel}</small>}</button></li>)}</ul>}
  {needle&&!matches.length&&<p>No loaded satellite matches.</p>}
  {needle&&matches.length>8&&<p>{matches.length.toLocaleString()} matches · refine to narrow.</p>}
  {modelStatus?<p role="status">{modelStatus}</p>:<p>Schematic models, enlarged to stay visible. Select one on the globe or search here.</p>}
 </section>;
}
