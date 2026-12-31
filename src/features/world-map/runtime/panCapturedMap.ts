export type CapturedMapFrame={left:number;top:number;width:number;height:number};
/** Dragging content right moves the camera left. Longitude wraps on the same
 * registered world; latitude stops at the poles rather than exposing blank sky. */
export function panCapturedMap(frame:CapturedMapFrame,dx:number,dy:number,pixels:{width:number;height:number}){
  const x=frame.left+frame.width/2-dx*frame.width/Math.max(1,pixels.width);
  const y=frame.top+frame.height/2-dy*frame.height/Math.max(1,pixels.height);
  return{x:((x%720)+720)%720,y:Math.max(Math.min(180,frame.height/2),Math.min(Math.max(180,360-frame.height/2),y))};
}
export function capturedMapWrappedX(x:number,centre:number){return x+Math.round((centre-x)/720)*720;}
