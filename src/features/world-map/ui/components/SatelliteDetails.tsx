import type {SatelliteReadout} from '../../runtime/orbits';
import './satelliteDetails.css';

const number=(value:number,digits=0)=>Number.isFinite(value)?value.toLocaleString(undefined,{maximumFractionDigits:digits}):'Not available';
const time=(value:string)=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'}):'Not recorded';
const coordinate=(value:number,positive:string,negative:string)=>Number.isFinite(value)?`${Math.abs(value).toFixed(4)}° ${value<0?negative:positive}`:'Not recorded';

/** Facts from the selected SGP4 snapshot, not a media feed or a claim of observed motion. */
export default function SatelliteDetails({satellite}:{satellite:SatelliteReadout}){
 const fields=[['Altitude',`${number(satellite.altitudeKm)} km`],['Speed',`${number(satellite.speedKmS,2)} km/s`],['Orbit period',`${number(satellite.periodMinutes,1)} min`],['Inclination',`${number(satellite.inclination,1)}°`],['NORAD ID',String(satellite.noradId)],['Designator',satellite.objectId||'Not recorded']];
 return <section className="map-satellite-readout" aria-label="Satellite orbit details">
  <p className="map-satellite-position"><span>Calculated position</span><strong>{coordinate(satellite.lat,'N','S')}, {coordinate(satellite.lng,'E','W')}</strong><time dateTime={satellite.calculatedAt}>{time(satellite.calculatedAt)}</time></p>
  <dl>{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  <details><summary>Source and accuracy</summary><p>Calculated with SGP4 from <a href="https://celestrak.org/" target="_blank" rel="noopener noreferrer">CelesTrak orbital elements</a>. This is a calculated position, not a satellite image or live camera.</p><p>Element epoch: <time dateTime={satellite.epoch}>{time(satellite.epoch)}</time>. Elements are {number(satellite.epochAgeHours,1)} hours from this map time. Accuracy decreases as the elements age.</p></details>
 </section>;
}
