import {tileWindowToViewport} from './windowGeometry';
import type {GeometryPointer} from './pointerGeometrySession';
export type WindowFrame={position:{x:number;y:number};size:{width:number;height:number}};
export type WindowSnap={x:number;y:number;width:number;height:number;type:'left'|'right'|'maximize'};
/** Match the existing shell's geometry/minimums, including all eight handles. */
export function windowInteractionFrame(initial:WindowFrame,origin:{x:number;y:number},event:GeometryPointer,action:string):WindowFrame {
  const dx=event.clientX-origin.x,dy=event.clientY-origin.y;
  if(action==='drag')return{position:{x:initial.position.x+dx,y:Math.max(0,initial.position.y+dy)},size:initial.size};
  let width=initial.size.width,height=initial.size.height,x=initial.position.x,y=initial.position.y;
  if(action.includes('e'))width+=dx;if(action.includes('s'))height+=dy;
  if(action.includes('w')){width-=dx;x+=dx;}if(action.includes('n')){height-=dy;y+=dy;}
  if(width<300){x+=width-300;width=300;}if(height<200){y+=height-200;height=200;}
  return{position:{x,y},size:{width,height}};
}
/** `strip` is the title strip's height: the pointer is measured from the page's top, the windows from the strip. */
export function windowSnapAt(event:GeometryPointer,width:number,height:number,strip=0):WindowSnap|null {
  if(event.clientX<20){const frame=tileWindowToViewport('left',{width,height});return{x:frame.position.x,y:frame.position.y,...frame.size,type:'left'};}
  if(event.clientX>width-20){const frame=tileWindowToViewport('right',{width,height});return{x:frame.position.x,y:frame.position.y,...frame.size,type:'right'};}
  if(event.clientY<strip+20)return{x:0,y:0,width,height,type:'maximize'};
  return null;
}
