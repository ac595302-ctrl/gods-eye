import { useCallback, useEffect, useRef, useState, Suspense, type RefObject } from 'react';
import { lazy } from '../../../../platform/lazyView';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import type { MapResearchPoint } from '../../../../shared/mapResearch';
import { groundAtScreen, type MapViewCamera } from '../../runtime/mapProjection';
import type { PointLocation } from '../../runtime/pointBriefing';
import type { MapLayerHealth } from '../layerRegistry';
import { mapObstructions } from './mapObstructions';

const PointBriefing = lazy(() => import('./PointBriefing'));
export type PointRequest = {
  map: HTMLElement; point:PointLocation|null; basis:string; range:number;
  x:number; y:number; left:number; top:number; width:number; height:number;
};
export type BriefingInputs = {
  read(near:(lat:number,lng:number)=>boolean):MapResearchPoint[];
  active:Record<string,boolean>; health:Record<string,MapLayerHealth>; time:Date|null;
  allowOpenSky:boolean;
  openRecord(record:MapResearchPoint):void;
  openPoint(detail:PointLocation & {name:string;summary:string;placeObjectId?:string}):void;
};

const mapSelector='gmp-map-3d';
const controls='button,a,input,select,textarea,[role="button"],[contenteditable="true"],[data-map-obstruction]';
/** A context gesture on the map itself. Let browser and app menus work on
 * controls, cards and other panels, including controls inside a shadow root. */
export function briefingRequest(event:MouseEvent|KeyboardEvent,root:HTMLElement):PointRequest|null {
  const target=event.target as Element|null;
  if(!target?.matches || !root.contains(target))return null;
  const keyboard=event.type==='keydown';
  if(keyboard){
    const key=event as KeyboardEvent;
    if(key.repeat || !(key.key==='ContextMenu'||(key.shiftKey&&key.key==='F10')))return null;
  }
  if(!target.matches(mapSelector) && !(keyboard&&target.matches('.world-globe-frame')))return null;
  for(const node of event.composedPath()){
    if((node as Element).matches?.(controls))return null;
    if(node===target)break;
  }
  const frame=target.closest<HTMLElement>('.world-globe-frame');
  const map=frame?.querySelector<HTMLElement & MapViewCamera>(mapSelector);
  if(!frame||!map||frame.dataset.hologram||!map.center)return null;
  const screen=map.getBoundingClientRect(), host=frame.closest('main')?.getBoundingClientRect()??screen;
  const mouse=event as MouseEvent;
  const x=keyboard ? screen.width/2 : mouse.clientX-screen.left;
  const y=keyboard ? screen.height/2 : mouse.clientY-screen.top;
  if(!screen.width||!screen.height||x<0||y<0||x>screen.width||y>screen.height)return null;
  const position=(event as MouseEvent & {position?:PointLocation}).position;
  const direct=position && Number.isFinite(position.lat) && Math.abs(position.lat)<=90 &&
    Number.isFinite(position.lng) && Math.abs(position.lng)<=180;
  const point=keyboard ? {lat:map.center.lat,lng:map.center.lng} :
    direct ? {lat:position.lat,lng:position.lng} : groundAtScreen(map,screen.width,screen.height,x,y);
  const margin=mapObstructions(root,host);
  return {map,point,basis:keyboard?'Map center':direct?'Map position':'WGS84 estimate',range:map.range||0,
    x:x+screen.left-host.left,y:y+screen.top-host.top,left:margin.left,top:0,
    width:host.width-margin.left-margin.right,height:host.height-margin.bottom};
}

export default function PointBriefingHost({root,...inputs}:BriefingInputs & {root:RefObject<HTMLElement|null>}) {
  const shown=useScreenShown();
  const [request,setRequest]=useState<{anchor:PointRequest;key:number}|null>(null);
  const sequence=useRef(0);
  const close=useCallback(()=>setRequest(null),[]);
  useEffect(()=>{
    const host=root.current;
    if(!shown||!host){setRequest(null);return;}
    const show=(event:MouseEvent|KeyboardEvent)=>{
      const anchor=briefingRequest(event,host);
      if(!anchor)return;
      event.preventDefault();
      event.stopPropagation();
      setRequest({anchor,key:++sequence.current});
    };
    host.addEventListener('contextmenu',show,true);
    host.addEventListener('keydown',show,true);
    return ()=>{host.removeEventListener('contextmenu',show,true);host.removeEventListener('keydown',show,true);};
  },[shown,root]);
  if(!request||!shown)return null;
  return <Suspense fallback={null}><PointBriefing key={request.key} request={request.anchor} inputs={inputs} close={close}/></Suspense>;
}
