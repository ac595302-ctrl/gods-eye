import type { MapResearchPoint } from '../../../shared/mapResearch';
import { isOpenSkyObservation } from '../contracts/aircraftObservation';
import { publicSituationUrl } from '../contracts/situationFilter';
import { recordedNewsDate } from './recordedNewsDate';
import type { MapLayerHealth } from '../ui/layerRegistry';

export type PointLocation = { lat:number; lng:number };
export type BriefingSource = { label:string; health?:MapLayerHealth };
export type BriefingRecord = { record:MapResearchPoint; source:BriefingSource; distance:number; date:string|null };
export const POINT_RADII = [1, 10, 50, 150];
export const validPoint = (value:PointLocation | null | undefined): value is PointLocation => Boolean(value &&
  Number.isFinite(value.lat) && Math.abs(value.lat)<=90 && Number.isFinite(value.lng) && Math.abs(value.lng)<=180);

export function distanceFrom(point:PointLocation) {
  const rad=Math.PI/180, cos=Math.cos(point.lat*rad);
  return (lat:number,lng:number) => {
    // Reject distant rows before formatting details for thousands of flights.
    if(Math.abs(lat-point.lat)>1.36)return Infinity;
    const h=Math.sin((lat-point.lat)*rad/2)**2 + cos*Math.cos(lat*rad)*Math.sin((lng-point.lng)*rad/2)**2;
    return 12742*Math.asin(Math.sqrt(Math.min(1,h)));
  };
}

/** Only public, enabled records supplied by the map's current time selection.
 * Preserve the record ID and reported precision. A layer refresh time cannot
 * substitute for an event or publication time. */
export function briefingRecords(point:PointLocation, rows:readonly MapResearchPoint[], sources:ReadonlyMap<string,BriefingSource>,
  allowOpenSky:boolean, now:number) {
  const distance=distanceFrom(point), seen=new Set<string>(), matches:BriefingRecord[]=[];
  for(const row of rows){
    const source=sources.get(row.layerId);
    if(!source || !validPoint(row) || (!allowOpenSky && isOpenSkyObservation(row)) || !row.title)continue;
    const km=distance(row.lat,row.lng);
    if(!(km<=POINT_RADII[POINT_RADII.length-1]))continue;
    const key=row.layerId+'\n'+row.id;
    if(seen.has(key))continue;
    seen.add(key);
    const time=recordedNewsDate(row.date);
    const date=time && Date.parse(time)<=now ? time : null;
    matches.push({record:{...row,date:date??undefined,url:publicSituationUrl(row.url)},source,distance:km,date});
  }
  return matches.sort((a,b)=>a.distance-b.distance || (Date.parse(b.date||'')||0)-(Date.parse(a.date||'')||0));
}

/** Take the nearest from each source layer before filling remaining places.
 * Keep dated and approximate reports distinct from a measurement at the pin. */
export function briefingList(rows:readonly BriefingRecord[], radius:number, limit=8) {
  const seen=new Set<string>(), first:BriefingRecord[]=[], rest:BriefingRecord[]=[];
  let total=0;
  for(const item of rows){
    if(item.distance>radius)break;
    total++;
    if(!seen.has(item.record.layerId)){
      seen.add(item.record.layerId);
      if(first.length<limit)first.push(item);
    }else if(rest.length<limit)rest.push(item);
  }
  return {total, layers:seen.size, items:first.concat(rest).slice(0,limit)};
}

export function briefingTime(value:string|null) {
  if (!value) return 'Time unknown';
  if(value.length<=10)return value;
  const date=new Date(value);
  return date.toLocaleString(undefined,{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
}
