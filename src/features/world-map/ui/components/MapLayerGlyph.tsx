import { LayerMiniature } from './layerMiniatures';
import {Newspaper,Camera,CloudSun,Route,Activity,TriangleAlert,Flame,Ship,Plane,Radar,Satellite,Mail,Network,SlidersHorizontal,Cable,RadioTower,Mountain,WifiOff,MountainSnow} from 'lucide-react';
import type {MapLayerSymbol} from '../mapLayerSymbol';
export const MAP_SYMBOL_ICONS={news:Newspaper,camera:Camera,weather:CloudSun,traffic:Route,quake:Activity,event:TriangleAlert,fire:Flame,ship:Ship,aircraft:Plane,military:Radar,satellite:Satellite,mail:Mail,records:Network,settings:SlidersHorizontal,cable:Cable,landing:RadioTower,plates:Mountain,outage:WifiOff,elevation:MountainSnow};
/** Shared legend and marker vocabulary; colour communicates category, shape communicates data type. */
export default function MapLayerGlyph({kind,color='#82c6db',label,count,heading=0,quiet=false,light=false}:{kind:MapLayerSymbol;color?:string;label:string;count?:number;heading?:number;quiet?:boolean;light?:boolean}){

 // Quiet: a 3D model is drawn here and is what shows; the glyph becomes an invisible, larger click target
 // (no ring over the model). Nearly transparent rather than empty, so the map still hit-tests it.
 if(quiet)return <svg className="map-data-glyph" data-map-symbol={kind} data-quiet="true" width="44" height="44" viewBox="0 0 44 44" role="img" aria-label={label}>
  <title>{label}</title>
  <rect width="44" height="44" rx="22" fill="#071725" fillOpacity=".01"/>
 </svg>;
 const angle = (kind === 'aircraft' || kind === 'military') && Number.isFinite(heading) ? heading : 0;
 return <svg className="map-data-glyph" data-map-symbol={kind} data-light={light || undefined} width="32" height="32" viewBox="0 0 64 64" role="img" aria-label={label}>
  <title>{label}</title>
  <g transform={angle ? `rotate(${angle} 32 32)` : undefined}>
    <LayerMiniature kind={kind} color={light ? '#e8f4ff' : color}/>
  </g>
  {count && count > 1 ? <g>
    <circle cx="49" cy="14" r="13" fill="#081321" stroke={light ? '#fff' : color} strokeWidth="2"/>
    <text x="49" y="19" textAnchor="middle" fontSize={count>99 ? 10 : 14} fontWeight="650" fill="#fff">{count}</text>
  </g> : null}
 </svg>;
}
