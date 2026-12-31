import type {NeuralGraphEngineHandle} from './neuralGraphEngine';
import {finiteVector3} from './neuralRendererLifecycle';
import {neuralSearchFrame} from './neuralSearchFrame';

type Vector = {x:number; y:number; z:number};
export type ConstructBounds = {min:Vector; max:Vector};
const FRONT:Vector = {x:0,y:0,z:1};
const ABOVE_PITCH:Vector = {x:0,y:1,z:.30};
const CLOTH_VIEW:Vector = {x:.40,y:1,z:.70};
const dot=(a:Vector,b:Vector)=>a.x*b.x+a.y*b.y+a.z*b.z;
const unit=(v:Vector)=>{const n=Math.hypot(v.x,v.y,v.z);return {x:v.x/n,y:v.y/n,z:v.z/n};};
const cross=(a:Vector,b:Vector)=>({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x});

function validBounds(bounds:ConstructBounds):boolean{
  return finiteVector3(bounds.min)&&finiteVector3(bounds.max)&&
    bounds.min.x<=bounds.max.x&&bounds.min.y<=bounds.max.y&&bounds.min.z<=bounds.max.z;
}

/** A ground-plane scene needs height in the view. A vertical chart should keep
 * its frontal view, even when it shares the pitch scene's record IDs. */
export function constructViewDirection(bounds:ConstructBounds,space:string,cloth:boolean):Vector{
  if(cloth)return CLOTH_VIEW;
  if(space!=='pitch'||!validBounds(bounds))return FRONT;
  const width=bounds.max.x-bounds.min.x,depth=bounds.max.z-bounds.min.z;
  return Math.min(width,depth)>0&&bounds.max.y-bounds.min.y<.04*Math.min(width,depth)?ABOVE_PITCH:FRONT;
}

/** The canvas width the operator sees. The map keeps a wider, centred drawing buffer than its stage (so the sidebar can
 * move without a redraw), and a fit to the whole buffer put a wide construct's ends outside the stage (F-160, 7 Dec
 * 2026). The explicit Fit uses the stage's own width already. */
export function readConstructWidth(canvas:HTMLCanvasElement|undefined):number{
  const rect=canvas?.getBoundingClientRect(),stage=canvas?.closest('[data-neural-stage]')?.getBoundingClientRect();
  if(!rect)return canvas?.clientWidth||0;
  const seen=stage?Math.min(rect.right,stage.right)-Math.max(rect.left,stage.left):rect.width;
  return seen>0?seen:rect.width;
}

type VerticalBand = {low:number;high:number};

/** The existing controls and composer occupy real space over the one canvas.
 * Keep the initial/explicit fit in the visible band when there is room. */
export function readConstructBand(canvas:HTMLCanvasElement|undefined):VerticalBand|undefined{
  const stage=canvas?.closest('[data-neural-stage]'), rect=canvas?.getBoundingClientRect();
  if(!stage||!rect||rect.height<=0)return;
  let top=rect.top,bottom=rect.bottom;
  for(const selector of ['.neural-type-legend','.neural-build-arrangements']){
    const control=(stage.closest('[data-neural-workspace]')||stage).querySelector(selector)?.getBoundingClientRect();
    if(control?.height)top=Math.max(top,control.bottom+10);
  }
  const panel=stage.querySelector('.node-studio')?.getBoundingClientRect();
  if(panel?.height)bottom=Math.min(bottom,panel.top-12);
  if(bottom-top<96)return;
  const low=1-2*(bottom-rect.top)/rect.height,high=1-2*(top-rect.top)/rect.height;
  return {low,high};
}

/** Frame all eight corners in the existing 50° map camera. Compute clearance
 * in view space so the same pose shows the scene above the composer. */
export function constructFitFrame(bounds:ConstructBounds,width:number,height:number,view=FRONT,band?:VerticalBand){
  if(!validBounds(bounds)||!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||
     !finiteVector3(view)||Math.hypot(view.x,view.z)<.01)return;
  const {min,max}=bounds;
  const center={x:(min.x+max.x)/2,y:(min.y+max.y)/2,z:(min.z+max.z)/2};
  const back=unit(view),right=unit(cross({x:0,y:1,z:0},back)),up=cross(back,right);
  const tangent=Math.tan(50*Math.PI/360),horizontal=tangent*.74*width/height;
  const window=band&&band.high>band.low?band:{low:-1,high:1};
  const mid=(window.low+window.high)*.5*tangent,half=(window.high-window.low)*.37*tangent;
  const upper=mid+half,lower=mid-half;
  let distance=24;
  for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z]){
    const offset={x:x-center.x,y:y-center.y,z:z-center.z},depth=dot(offset,back),vertical=dot(offset,up);
    distance=Math.max(distance,depth+(Math.abs(dot(offset,right))+4)/horizontal,
      (vertical+4+upper*depth)/half,(-vertical+4-lower*depth)/half);
  }
  const shift=-mid*distance;
  const target={x:center.x+up.x*shift,y:center.y+up.y*shift,z:center.z+up.z*shift};
  return {position:{x:target.x+back.x*distance,y:target.y+back.y*distance,z:target.z+back.z*distance},target};
}

/** Explicit Fit frames canonical nodes with attached geometry. For a standalone
 * construct, use its authored view and keep the same camera and canvas. */
export function neuralPresentationFrame(engine:NeuralGraphEngineHandle|null,nodes:readonly unknown[],width:number,height:number,labelMargin=0,topInset=0,rightInset=0){
  const world=engine?.scene?.() as {children?:Array<{name?:string;userData?:{buildBounds?:ConstructBounds;buildViewDirection?:Vector}}> }|null;
  const build=world?.children?.find(child=>child.name==='neural-build-presentation')?.userData;
  if(!build?.buildBounds||!validBounds(build.buildBounds))return (labelMargin||rightInset)?neuralSearchFrame(nodes,width,height,labelMargin,topInset,rightInset):undefined;
  const bounds=build.buildBounds;
  return nodes.length
    ?neuralSearchFrame([...nodes,bounds.min,bounds.max],width,height,labelMargin,topInset,rightInset)
    :constructFitFrame(bounds,width,height,build.buildViewDirection,readConstructBand(engine?.canvas?.()));
}

/** How far the camera must be able to back away to frame a construct, and where its far plane must sit to still draw
 * it from there. The map renderer's library caps both at its 50,000-unit sky radius, but a Build is drawn at 100x its
 * scene units, so a full-size figure (about 170,000 units tall) could not be framed at all (portrait, 19 Nov). Room
 * for eight construct radii keeps orbiting and zooming out natural; the map's own limit is never lowered. */
export function cameraReachFor(bounds:ConstructBounds,current:{maxDistance:number;far:number}){
  if(!validBounds(bounds))return current;
  const {min,max}=bounds,radius=Math.hypot(max.x-min.x,max.y-min.y,max.z-min.z)/2,needed=radius*8;
  // Controls without a distance limit (the large-scene Overview's orbit controls: Infinity) keep it; the far plane is
  // always finite, from the reach actually needed. An infinite far plane breaks the projection and nothing draws.
  const maxDistance=Number.isFinite(current.maxDistance)?Math.max(current.maxDistance,needed):current.maxDistance;
  const far=Math.max(Number.isFinite(current.far)?current.far:0,needed+radius*4);
  return {maxDistance,far};
}
