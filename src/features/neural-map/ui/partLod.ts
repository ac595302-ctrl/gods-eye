import {DataTexture,FloatType,Matrix4,NearestFilter,RGBAFormat,Vector3,type Camera,type Object3D} from 'three';
import type {TorusTrim} from '../../../components/nodeEngine/nodeScene';

/** Level of detail per part: a part far away or small on screen draws only as many of its nodes as cover its
 * pixels, each drawn a little larger, so a scene of millions of nodes draws a fraction of them when zoomed out and
 * every node up close. It relies on the builder keeping each part's nodes in dart-throwing order (any prefix is
 * spread evenly over the part), so "draw the first f of them" thins the surface evenly. The vertex shader reads each
 * node's part slot and rank (aLod) and the slot's kept fraction from a small texture; nothing is re-uploaded per node. */
export const LOD_WIDTH=1024;
/** Below this many nodes a part is always drawn in full (slot 0 is fixed at 1). */
export const LOD_MIN_PART=2048;
/** Nodes per screen pixel on a part's visible half beyond which it thins (about 1.3 px between nodes). */
export const LOD_DENSITY=.6;
/** Never fewer than this many nodes per part. */
export const LOD_FLOOR=256;

type Slot={length:number;cx:number;cy:number;cz:number;radius:number;low:number[];high:number[];round:number};
/** Surface trim in drawn units: a box radius, three loft radii, or circular torus dimensions. */
export type PartRound=number|readonly [number,number,number]|TorusTrim;
/** The second texel's w holds the trim. A single radius (a filleted box, whose rounded box is its exact surface) is kept
 * exactly, as its negative. A loft's three radii are packed as 8-bit fractions of the largest radius each edge can have
 * (the smaller of the two half-extents across it): qx*65536 + qy*256 + qz, exact in a 32-bit float, each rounded down so
 * the trim stays outside the real surface. The shader decodes both (NeuralBuildPresentation VERTEX). */
export function encodeRound(round:PartRound|undefined,half:readonly number[]):number{
 if(!round)return 0;
 if(typeof round==='number')return round>0?-round:0;
 // Loft radii use every integer up to 2^24−1. Above that, float32
 // represents even integers, which identify one of three torus axes.
 if('axis' in round){
  // The shader gets its centre and radii from sampled bounds. If a cut,
  // a buried section or sparse data changed those bounds, keep the
  // ordinary surface path instead of clipping to a distorted torus.
  const {axis,tube,outer}=round;
  const complete=half.every((value,k)=>Math.abs(value-(k===axis?tube:outer))<.01*(k===axis?tube:outer));
  return complete?16777216+2*axis:0;
 }
 const radii=round,across=[Math.min(half[1],half[2]),Math.min(half[0],half[2]),Math.min(half[0],half[1])];
 const q=radii.map((radius,axis)=>across[axis]>0&&radius>0?Math.max(0,Math.min(255,Math.floor(255*radius/across[axis]))):0);
 return q[0]*65536+q[1]*256+q[2];
}
/** A contiguous run of one thinnable part's nodes in the buffer; `before` is how many of the part's nodes come earlier. */
type Run={slot:number;start:number;end:number;before:number};
/** One draw over [start, start + count); the shape matches BufferGeometry.groups. */
export type LodDrawGroup={start:number;count:number;materialIndex:number};
export class PartLod{
 private slots:Slot[]=[];
 private runs:Run[]=[];
 /** Draw groups that skip the nodes LOD hides: each one runs from the end of the previous thinnable run to the end of the
  * kept prefix of the next, so every always-drawn node is covered and a hidden node is never even fetched. The last group
  * is open-ended. The array is kept and updated in place, so a geometry can use it as its `groups` directly; counts follow
  * the kept fractions whenever they change, before the draw that uses them. */
 readonly drawGroups:LodDrawGroup[]=[{start:0,count:Infinity,materialIndex:0}];
 private data=new Float32Array(LOD_WIDTH*4).fill(1);
 readonly uniform:{value:DataTexture};
 private lastView=new Float32Array(16).fill(NaN);private lastHeight=0;private modelView=new Matrix4();private centre=new Vector3();private full=false;
 /** Every node of every part (offline frames, where speed does not matter): the next update keeps all of them. */
 setFull(on:boolean){this.full=on;this.lastView.fill(NaN);}
 constructor(){this.uniform={value:this.makeTexture()};}
 // Two RGBA texels per part: (kept fraction, min xyz), (max xyz, rounded-box trim or 0; see encodeRound). No extra per-node attributes.
 private makeTexture(){const texture=new DataTexture(this.data,LOD_WIDTH,this.data.length/(LOD_WIDTH*4),RGBAFormat,FloatType);texture.minFilter=texture.magFilter=NearestFilter;texture.needsUpdate=true;return texture;}
 reset(){this.slots.length=0;this.runs.length=0;this.data.fill(1);this.uniform.value.needsUpdate=true;this.lastView.fill(NaN);this.layoutGroups();}
 get slotCount(){return this.slots.length;}
 fraction(slot:number){return this.data[slot*8];}
 /** Gives each node in [from, to) its part slot and rank (aLod: slot, rank in [0,1)), grouping by `partOf`. Tiny parts
  * and nodes without a part stay at slot 0; small sampled parts have bounds and stay at a kept fraction of 1. Returns the slots added. */
 assign(positions:ArrayLike<number>,partOf:(node:number)=>number,from:number,to:number,lod:Float32Array,roundOf:(part:number)=>PartRound|undefined=()=>0){
  type PartBounds={length:number;slot:number;rank:number;low:[number,number,number];high:[number,number,number]};
  const groups=new Map<number,PartBounds>();
  // First count and bound each part. A large cloud can revisit its compact
  // membership buffer, so there is no second array of every node index.
  for(let node=from;node<to;node++){
   const part=partOf(node);
   if(part<0)continue;
   const at=node*3,x=positions[at],y=positions[at+1],z=positions[at+2];
   const bounds=groups.get(part);
   if(!bounds){
    groups.set(part,{length:1,slot:0,rank:0,low:[x,y,z],high:[x,y,z]});
    continue;
   }
   bounds.length++;
   const {low,high}=bounds;
   low[0]=Math.min(low[0],x);low[1]=Math.min(low[1],y);low[2]=Math.min(low[2],z);
   high[0]=Math.max(high[0],x);high[1]=Math.max(high[1],y);high[2]=Math.max(high[2],z);
  }
  let added=0;
  for(const [part,bounds] of groups){
   if(bounds.length<20)continue;
   const {low,high,length}=bounds;
   const half=high.map((coordinate,axis)=>(coordinate-low[axis])/2);
   bounds.slot=this.slots.length+1;
   this.slots.push({length,cx:low[0]+half[0],cy:low[1]+half[1],cz:low[2]+half[2],radius:Math.hypot(...half),low,high,round:encodeRound(roundOf(part),half)});
   added++;
  }
  let run:Run|undefined;
  for(let node=from;node<to;node++){
   const bounds=groups.get(partOf(node)),slot=bounds?.slot||0;
   lod[node*2]=slot;
   lod[node*2+1]=slot&&bounds?bounds.rank/bounds.length:0;
   if(bounds&&bounds.length>=LOD_MIN_PART){
    if(run&&run.slot===slot&&run.end===node)run.end=node+1;
    else{
     run={slot,start:node,end:node+1,before:bounds.rank};
     this.runs.push(run);
    }
   }else run=undefined;
   if(slot&&bounds)bounds.rank++;
  }
  this.runs.sort((a,b)=>a.start-b.start);
  if((this.slots.length+1)*8>this.data.length){
   const grown=new Float32Array(Math.ceil((this.slots.length+1)*8*1.5/(LOD_WIDTH*4))*LOD_WIDTH*4).fill(1);grown.set(this.data);this.data=grown;
   this.uniform.value.dispose();this.uniform.value=this.makeTexture();
  }
  this.slots.forEach((slot,index)=>this.data.set([this.data[(index+1)*8],...slot.low,...slot.high,slot.round],(index+1)*8));
  this.layoutGroups();
  this.uniform.value.needsUpdate=true;
  this.lastView.fill(NaN);
  return added;
 }
 /** The kept fraction for one part, from its size on screen: (nodes on the visible half) per pixel of its disc. */
 static keep(length:number,radiusPx:number){
  if(!(radiusPx>0))return Math.min(1,LOD_FLOOR/length);
  const density=length*.5/(Math.PI*radiusPx*radiusPx);
  return Math.min(1,Math.max(LOD_FLOOR/length,LOD_DENSITY/density));
 }
 /** Recomputes the kept fractions when the camera or viewport changed; true when the texture changed. */
 update(camera:Camera,object:Object3D,viewportHeightPx:number){
  if(!this.slots.length)return false;
  this.modelView.multiplyMatrices(camera.matrixWorldInverse,object.matrixWorld);
  const e=this.modelView.elements,p=camera.projectionMatrix.elements;let same=viewportHeightPx===this.lastHeight;
  for(let k=0;k<16&&same;k++)same=e[k]===this.lastView[k];
  if(same)return false;this.lastView.set(e);this.lastHeight=viewportHeightPx;
  // Perspective: radius in px = r · p[5] · (H/2) / depth. The object's own scale enlarges the radius.
  const scale=Math.hypot(e[0],e[1],e[2]),focal=p[5]*viewportHeightPx/2;let changed=false;
  for(let k=0;k<this.slots.length;k++){
   const slot=this.slots[k];this.centre.set(slot.cx,slot.cy,slot.cz).applyMatrix4(this.modelView);
   const depth=-this.centre.z,radius=slot.radius*scale;
   const keep=this.full||slot.length<LOD_MIN_PART||depth<=radius*1.05?1:PartLod.keep(slot.length,radius*focal/depth);
   // Small changes are not worth an upload (and would shimmer): only move in steps of a few percent.
   const at=(k+1)*8,current=this.data[at];if(Math.abs(keep-current)>.03*Math.max(keep,current)||(keep===1&&current!==1)){this.data[at]=keep;changed=true;}
  }
  if(changed){this.uniform.value.needsUpdate=true;this.fitGroups();}
  return changed;
 }
 /** Rebuilds the group list for the current runs (its length changes only when parts are added or reset). */
 private layoutGroups(){
  const groups=this.drawGroups;groups.length=this.runs.length+1;
  for(let k=0;k<groups.length;k++)groups[k]??={start:0,count:0,materialIndex:0};
  this.fitGroups();
 }
 /** Sets each group's count from its run's kept prefix: the shader keeps rank < fraction, so ceil(fraction · length)
  * nodes, plus one for rounding. The shader still rejects any extra node inside a group. */
 private fitGroups(){
  let previous=0;
  for(let k=0;k<this.runs.length;k++){
   const run=this.runs[k],slot=this.slots[run.slot-1],kept=Math.ceil(this.data[run.slot*8]*slot.length)+1-run.before;
   const end=run.start+Math.max(0,Math.min(run.end-run.start,kept)),group=this.drawGroups[k];
   group.start=previous;group.count=end-previous;previous=run.end;
  }
  const last=this.drawGroups[this.runs.length];last.start=previous;last.count=Infinity;
 }
 /** Nodes the groups draw among the first `drawn` (for diagnostics). */
 drawnBy(drawn:number){let total=0;for(const group of this.drawGroups)total+=Math.max(0,Math.min(drawn,group.start+group.count)-Math.min(drawn,group.start));return total;}
 dispose(){this.uniform.value.dispose();}
}
