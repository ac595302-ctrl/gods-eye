import type {BuildingPlan} from '../../../shared/buildingFootprints';

export type BuildingPlace={lat:number;lng:number;range:number};
export type BuildingOutline={target:BuildingPlace;rings:{lat:number;lng:number;altitude:number}[][]};
export type BuildingSurface='off'|'ready'|'away'|'small'|'near';
export type BuildingMap={
  surface:BuildingSurface;
  install:(outline?:BuildingOutline)=>void;
  go:(place:BuildingPlace)=>void;
};
export function buildingOutline(feature:BuildingPlan['features'][number]):BuildingOutline{
  // A framing box only. Never persist this midpoint or present it as a surveyed location.
  const points=feature.rings.flat(),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const a=Math.min(...xs),b=Math.max(...xs),c=Math.min(...ys),d=Math.max(...ys);
  const lat=(c+d)/2,lng=(a+b)/2;
  const size=111195*Math.hypot((b-a)*Math.cos(lat*Math.PI/180),d-c);
  return {target:{lat,lng,range:Math.max(140,size*3.5)},
    rings:feature.rings.map(ring=>ring.map(([lng,lat])=>({lat,lng,altitude:1})))};
}
// Approximate camera guidance. Heading, pitch and terrain may occlude a nearby footprint.
export function buildingCue(outline:BuildingOutline|undefined,center:{lat:number;lng:number},range:number):BuildingSurface{
  if(!outline)return 'ready';
  const {lat,lng,range:detail}=outline.target;
  const delta=Math.abs(lng-center.lng);
  const distance=111195*Math.hypot((lat-center.lat),Math.min(delta,360-delta)*Math.cos(lat*Math.PI/180));
  return distance>range*.3 ? 'away' : range>detail*12 ? 'small' : 'near';
}
