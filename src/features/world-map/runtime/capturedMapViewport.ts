export type CapturedMapPosition={lat:number;lng:number};
export const projectCapturedMapPoint=(point:CapturedMapPosition)=>({x:(point.lng+180)*2,y:(90-point.lat)*2});

/** A camera on the existing equirectangular coordinate system, not a second
 * projection. Fit every qualified captured point, including polar/dateline
 * extremes; whole-world mode is explicit. Never crop a point to fill a panel. */
export function capturedMapViewport(points:readonly CapturedMapPosition[],aspect:number,zoom=1,focus?:{x:number;y:number}|null,wholeWorld=false){
  const ratio=Number.isFinite(aspect)&&aspect>0?aspect:2;
  const positions=points.filter(point=>Number.isFinite(point.lat)&&Number.isFinite(point.lng)&&Math.abs(point.lat)<=90&&Math.abs(point.lng)<=180).map(projectCapturedMapPoint);
  const useWorld=wholeWorld||!positions.length;
  const lowX=useWorld?-12:Math.min(...positions.map(point=>point.x))-16,highX=useWorld?732:Math.max(...positions.map(point=>point.x))+16;
  const lowY=useWorld?-12:Math.min(...positions.map(point=>point.y))-16,highY=useWorld?372:Math.max(...positions.map(point=>point.y))+16;
  const centre=focus||{x:(lowX+highX)/2,y:(lowY+highY)/2};
  const scale=Number.isFinite(zoom)?Math.max(1,Math.min(4,zoom)):1;
  const width=Math.max(highX-lowX,120,Math.max(highY-lowY,80)*ratio)/scale,height=width/ratio;
  return{left:centre.x-width/2,top:centre.y-height/2,width,height};
}
