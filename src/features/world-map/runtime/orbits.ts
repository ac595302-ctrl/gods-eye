import {degreesLat,degreesLong,eciToGeodetic,gstime,json2satrec,propagate,type SatRec} from 'satellite.js';
import type {OrbitalElements} from '../server/providers';
import {publicSatelliteMission,type SatelliteMission} from './satelliteMissions';
import {SATELLITE_MAP_CAPACITY} from '../contracts/satelliteDisplay';

/** Satellites on the globe: SGP4 positions computed in the app from CelesTrak element sets, for the
 * live time or any time on the map timeline. Element sets age: accuracy falls days from the epoch,
 * so every position carries its epoch age. Nothing here is retained; positions are rebuildable. */
export interface Satellite{noradId:number;name:string;objectId:string;epoch:string;inclination:number;periodMinutes:number;satrec:SatRec;mission?:SatelliteMission}
/** headingDeg: direction of travel over the ground, degrees clockwise from true north (Earth-fixed). */
export interface SatellitePosition{noradId:number;name:string;lat:number;lng:number;altitudeKm:number;speedKmS:number;epochAgeHours:number;headingDeg?:number}
export interface SatelliteReadout extends SatellitePosition {
 objectId:string;epoch:string;inclination:number;periodMinutes:number;calculatedAt:string;mission?:SatelliteMission;
}
/** Small display snapshot; never copy the propagator or imply a live satellite camera. */
export function satelliteReadout(satellite:Satellite,position:SatellitePosition,at:Date):SatelliteReadout{
 return {...position,objectId:satellite.objectId,epoch:satellite.epoch,inclination:satellite.inclination,periodMinutes:satellite.periodMinutes,calculatedAt:at.toISOString(),...(satellite.mission?{mission:satellite.mission}:{})};
}

export function satellitesFromElements(elements:readonly OrbitalElements[],military=false):Satellite[]{
 const rows:Satellite[]=[];
 for(const item of elements){
  try{const satrec=json2satrec(item as any);if(satrec.error)continue;
   const noradId=Number(item.NORAD_CAT_ID),objectId=String(item.OBJECT_ID||'');
   rows.push({noradId,name:String(item.OBJECT_NAME),objectId,epoch:String(item.EPOCH),inclination:Number(item.INCLINATION),periodMinutes:1440/Number(item.MEAN_MOTION),satrec,...(military?{mission:publicSatelliteMission(noradId,objectId)}:{})});}
  catch{/* a malformed element set is skipped, never guessed */}
 }
 return rows;
}

const EARTH_RATE=7.2921159e-5;// rad/s
/** Direction of travel relative to the rotating Earth, from the SGP4 inertial state (km, km/s): rotate
 * into Earth-fixed axes, remove the Earth's own rotation, then read the east and north components. */
export function groundHeading(position:{x:number;y:number;z:number},velocity:{x:number;y:number;z:number},gmst:number,latitude:number,longitude:number){
 const c=Math.cos(gmst),s=Math.sin(gmst);
 const px=c*position.x+s*position.y,py=-s*position.x+c*position.y;
 const vx=c*velocity.x+s*velocity.y+EARTH_RATE*py,vy=-s*velocity.x+c*velocity.y-EARTH_RATE*px,vz=velocity.z;
 const east=-Math.sin(longitude)*vx+Math.cos(longitude)*vy;
 const north=-Math.sin(latitude)*Math.cos(longitude)*vx-Math.sin(latitude)*Math.sin(longitude)*vy+Math.cos(latitude)*vz;
 return (Math.atan2(east,north)*180/Math.PI+360)%360;
}

/** One satellite's position at a time, or null when SGP4 cannot place it (decayed, invalid). */
export function satellitePosition(satellite:Satellite,at:Date):SatellitePosition|null{
 const state=propagate(satellite.satrec,at);
 if(!state||typeof state.position!=='object'||!state.position||typeof state.velocity!=='object'||!state.velocity)return null;
 const gmst=gstime(at),geodetic=eciToGeodetic(state.position,gmst);
 const lat=degreesLat(geodetic.latitude),lng=degreesLong(geodetic.longitude),altitudeKm=geodetic.height;
 if(![lat,lng,altitudeKm].every(Number.isFinite)||altitudeKm<80)return null;
 const {x,y,z}=state.velocity,heading=groundHeading(state.position,state.velocity,gmst,geodetic.latitude,geodetic.longitude);
 return {noradId:satellite.noradId,name:satellite.name,lat,lng,altitudeKm,speedKmS:Math.hypot(x,y,z),epochAgeHours:(at.getTime()-Date.parse(satellite.epoch+'Z'))/3600_000,...(Number.isFinite(heading)?{headingDeg:heading}:{})};
}

/** A bounded, even sample by catalogue number (stable as time moves), with the shown/total counts. */
export function sampleSatellites<T extends {noradId:number}>(rows:readonly T[],limit:number){
 const sorted=[...rows].sort((a,b)=>a.noradId-b.noradId);
 if(sorted.length<=limit)return {shown:sorted,total:sorted.length,sampled:false};
 const step=sorted.length/limit;
 return {shown:Array.from({length:limit},(_,index)=>sorted[Math.floor(index*step)]),total:sorted.length,sampled:true};
}

/** Give earlier catalogues priority for shared objects and preserve a single
 * model and click target per NORAD identity. Allocate only the capacity each
 * group actually needs. */
export function sampleOrbitGroups<T extends {noradId:number}>(groups:readonly {rows:readonly T[];limit:number}[]){
 let remaining=SATELLITE_MAP_CAPACITY;
 const seen=new Set<number>();
 return groups.map(({rows,limit})=>{
  const eligible=rows.filter(row=>!seen.has(row.noradId));
  const sample=sampleSatellites(eligible,Math.min(remaining,limit));
  for(const row of sample.shown)seen.add(row.noradId);
  remaining-=sample.shown.length;
  return {...sample,total:rows.length,sharedExcluded:rows.length-eligible.length};
 });
}

/** The ground track for one orbit around a time, as altitude-aware points (metres) for a 3D polyline.
 * The path is split where it crosses the antimeridian so no line wraps across the globe. */
export function orbitTrack(satellite:Satellite,at:Date,points=120):Array<Array<{lat:number;lng:number;altitude:number}>>{
 const period=satellite.periodMinutes*60_000,start=at.getTime()-period/2,segments:Array<Array<{lat:number;lng:number;altitude:number}>>=[[]];
 for(let index=0;index<=points;index++){
  const position=satellitePosition(satellite,new Date(start+period*index/points));
  if(!position){if(segments.at(-1)!.length)segments.push([]);continue;}
  const last=segments.at(-1)!.at(-1);
  if(last&&Math.abs(last.lng-position.lng)>180)segments.push([]);
  segments.at(-1)!.push({lat:position.lat,lng:position.lng,altitude:position.altitudeKm*1000});
 }
 return segments.filter(segment=>segment.length>1);
}

export function orbitDescription(satellite:Satellite,position:SatellitePosition){
 const age=Math.abs(position.epochAgeHours),ageText=age<48?`${Math.round(age)} hours`:`${Math.round(age/24)} days`;
 return `${satellite.objectId?`International designator ${satellite.objectId}, `:''}NORAD ${satellite.noradId}. Altitude ${Math.round(position.altitudeKm).toLocaleString()} km, speed ${position.speedKmS.toFixed(2)} km/s, inclination ${satellite.inclination.toFixed(1)}°, one orbit every ${Math.round(satellite.periodMinutes)} minutes. Position computed in the app (SGP4) from CelesTrak elements ${ageText} ${position.epochAgeHours>=0?'old':'ahead'}; accuracy falls as elements age.`;
}
