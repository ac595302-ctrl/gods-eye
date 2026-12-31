import {useCallback,useEffect,useRef,useState,type PointerEvent} from 'react';
import type {Entity} from '../../../store/useEntityStore';
import type {NeuralHoverPoint} from './neuralPreviewPlacement';
import {neuralPointerDown,neuralPointerMotion,neuralPointerMove,neuralPointerMoving,neuralPointerQuiet,neuralPointerRested,neuralPointerUp} from './neuralPointerMotion';

/** The preview leaves soon after the pointer leaves its node (it waited a full second, and lingered over empty space). */
const LEAVE_MS=320;

/** The hover preview, and whether the camera is moving (see neuralPointerMotion). */
export function useNeuralHover(stage:HTMLElement|null){
 const [preview,setPreview]=useState<{entity:Entity;anchor?:NeuralHoverPoint}|null>(null);
 const pointer=useRef<{clientX:number;clientY:number}|null>(null),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),inside=useRef(false);
 const motion=useRef(neuralPointerMotion());
 // Whether the pointer is over the map. The renderer keeps the spot where the pointer left it, so a node that moves under
 // that spot (an arrangement, a camera glide) is reported as hovered while the pointer is on the toolbar. Such a report
 // shows no card; it is shown if the pointer comes back while the node is still there (13 Dec 2026).
 const overMap=useRef(true),reported=useRef<unknown>(null),replay=useRef<(value:unknown)=>void>(()=>{});
 const cancel=useCallback(()=>clearTimeout(timer.current),[]);
 const clear=useCallback(()=>{cancel();inside.current=false;setPreview(null);},[cancel]);
 useEffect(()=>()=>cancel(),[cancel]);
 const moving=useCallback(()=>neuralPointerMoving(motion.current,performance.now()),[]);
 const hideUnlessInside=useCallback(()=>{if(!inside.current){cancel();setPreview(null);}},[cancel]);
 const wheel=useCallback(()=>{neuralPointerQuiet(motion.current,performance.now());hideUnlessInside();},[hideUnlessInside]);
 const recordPointer=useCallback((event:PointerEvent)=>{
  const back=!overMap.current;overMap.current=true;
  pointer.current={clientX:event.clientX,clientY:event.clientY};
  if(neuralPointerMove(motion.current,event.clientX,event.clientY,performance.now()))hideUnlessInside();
  if(back&&reported.current)replay.current(reported.current);
 },[hideUnlessInside]);
 const pressDown=useCallback((event:PointerEvent)=>{
  // A press on the preview card itself is a click on the card, not on the map.
  if((event.target as Element|null)?.closest?.('.neural-node-preview'))return;
  neuralPointerDown(motion.current,event.clientX,event.clientY);
 },[]);
 const pressUp=useCallback(()=>neuralPointerUp(motion.current,performance.now()),[]);
 const leave=useCallback(()=>{overMap.current=false;inside.current=false;cancel();timer.current=setTimeout(()=>setPreview(null),250);},[cancel]);
 const hover=useCallback((value:unknown)=>{
  reported.current=value;
  if(!overMap.current)return;
  cancel();const entity=(value as {entity?:Entity}|null)?.entity;
  if(!entity){if(!inside.current)timer.current=setTimeout(()=>setPreview(null),LEAVE_MS);return;}
  if(moving()){hideUnlessInside();return;}
  const start=pointer.current;
  timer.current=setTimeout(()=>{
   const point=pointer.current;
   // A node passed on the way somewhere else, or met while the camera glides, is not shown.
   if(inside.current||moving()||!neuralPointerRested(start,point))return;
   const rect=stage?.getBoundingClientRect();
   const anchor=rect&&point?{x:point.clientX-rect.left,y:point.clientY-rect.top}:undefined;
   setPreview(current=>current?.entity.id===entity.id?current:{entity,anchor});
  },160);
 },[cancel,stage,moving,hideUnlessInside]);
 replay.current=hover;
 const enter=useCallback(()=>{cancel();inside.current=true;},[cancel]);
 return {preview,hover,recordPointer,pressDown,pressUp,wheel,moving,enter,leave,clear};
}
