import {toAssembly,type AssemblyTransform} from './assemblies';
import type {NodeSceneSpec} from '../../shared/nodeSceneSpec';
import type {Vec3} from './nodeScene';
import {filletRadius,insideProfileSolid,outlineOf,signedArea} from './profileShapes';
import {insideSdf} from './sdfSurface';

type Part=NodeSceneSpec['parts'][number];
/** One placed copy of a solid part, as the scene builder placed it. */
export type Occluder={part:Part;copy:number;flipAxis:number;move:Vec3;turn:Vec3;low:Vec3;high:Vec3;owner:number;assembly?:AssemblyTransform};
const SOLID=new Set(['box','sphere','cylinder','cone','torus','capsule']);

/** Whether a part can hide what is inside it: a closed primitive with real volume, in an opaque material. */
export function canOcclude(part:Part,material?:string){
 if(material==='glass'||material==='soft')return false;
 // An open loft or wing skin cannot certify any enclosed volume.
 if(part.shape==='loft')return Boolean(part.capped&&part.sections&&part.sections.length>=2&&part.sections.every(section=>section.profile!=='airfoil'));
 if(part.shape==='revolve')return Boolean(part.outline&&Math.abs(signedArea(outlineOf(part)))>1e-12);
 if(part.shape==='extrude')return Boolean(part.outline&&Math.abs(signedArea(outlineOf(part)))>1e-12&&(part.size as number[])[1]>1e-6);
 // A signed-distance tree is always a closed volume (its inside is where the distance is negative).
 if(part.shape==='sdf')return Boolean(part.sdf);
 return SOLID.has(part.shape)&&(part.size as number[]).every(value=>value>1e-6);
}

type LoftVolume={centres:number[][];across:number[][];up:number[][];planes:number[][];power:number[]};
const LOFT_SAMPLES=48,loftVolumes=new WeakMap<Part,LoftVolume>();
const catmull=(a:number,b:number,c:number,d:number,t:number)=>.5*(2*b+(c-a)*t+(2*a-b*5+c*4-d)*t*t+(3*b-a-c*3+d)*t*t*t);
/** The loft's centre line and cross-section half-axes at even steps, interpolated like its surface. */
function loftVolume(part:Part):LoftVolume{
 const cached=loftVolumes.get(part);if(cached)return cached;
 const sections=part.sections!,last=sections.length-1,centres:number[][]=[],across:number[][]=[],up:number[][]=[],power:number[]=[];
 for(let k=0;k<LOFT_SAMPLES;k++){
  const place=k/(LOFT_SAMPLES-1)*last,index=Math.min(last-1,Math.floor(place)),t=place-index,pick=(offset:number)=>sections[Math.max(0,Math.min(last,index+offset))];
  const value=(read:(item:typeof sections[number])=>readonly number[])=>[0,1,2].map(axis=>catmull(read(pick(-1))[axis],read(pick(0))[axis],read(pick(1))[axis],read(pick(2))[axis],t));
  centres.push(value(item=>item.center as number[]));across.push(value(item=>item.across as number[]));up.push(value(item=>item.up as number[]));
  const section=pick(t<.5?0:1);power.push(section.profile==='box'?7:section.power??2);
 }
 const planes=centres.map((centre,k)=>{
  const [ax,ay,az]=across[k],[ux,uy,uz]=up[k],nx=ay*uz-az*uy,ny=az*ux-ax*uz,nz=ax*uy-ay*ux;
  const length=Math.hypot(nx,ny,nz)||1;
  return [nx/length,ny/length,nz/length,-(nx*centre[0]+ny*centre[1]+nz*centre[2])/length];
 });
 const volume={centres,across,up,planes,power};loftVolumes.set(part,volume);return volume;
}
function insideLoft(part:Part,[x,y,z]:Vec3,margin:number){
 const {centres,across,up,planes,power}=loftVolume(part);
 const distance=([nx,ny,nz,offset]:number[])=>nx*x+ny*y+nz*z+offset;
 const dot=(a:readonly number[],b:readonly number[])=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 let previous=distance(planes[0]);
 for(let k=1;k<LOFT_SAMPLES;k++){
  const next=distance(planes[k]),before=previous;previous=next;
  // Use the actual swept section planes. The centre-line tangent cuts through
  // visible skin when, for example, a lofted hairline slopes across a forehead.
  if((before<0)===(next<0))continue;
  if(k===1&&Math.abs(before)<=margin||k===LOFT_SAMPLES-1&&Math.abs(next)<=margin)continue;
  const t=before/(before-next);
  const interpolate=(rows:number[][])=>rows[k-1].map((value,axis)=>value+(rows[k][axis]-value)*t);
  const c=interpolate(centres),a=interpolate(across),u=interpolate(up),d=[x-c[0],y-c[1],z-c[2]];
  const aa=dot(a,a),uu=dot(u,u),au=dot(a,u),areaSquared=aa*uu-au*au;
  if(areaSquared<=1e-18)continue;
  // Solve for both section coordinates together, including skewed half-axes.
  const da=dot(d,a),du=dot(d,u),s=(da*uu-du*au)/areaSquared,v=(du*aa-da*au)/areaSquared;
  const shrink=1-margin/Math.sqrt(areaSquared/(aa+uu));
  const exponent=power[t<.5?k-1:k];
  if(shrink>0&&Math.abs(s)**exponent+Math.abs(v)**exponent<shrink**exponent)return true;
 }
 return false;
}

/** The inverse of the builder's rotate(): it turns about X, then Y, then Z (degrees). */
export function unrotate([x,y,z]:Vec3,rotation?:readonly number[]):Vec3{
 if(!rotation)return [x,y,z];
 const [ax,ay,az]=rotation.map(value=>value*Math.PI/180);
 const x1=x*Math.cos(az)+y*Math.sin(az),y1=-x*Math.sin(az)+y*Math.cos(az);
 const x0=x1*Math.cos(ay)-z*Math.sin(ay),z1=x1*Math.sin(ay)+z*Math.cos(ay);
 return [x0,y1*Math.cos(ax)+z1*Math.sin(ax),-y1*Math.sin(ax)+z1*Math.cos(ax)];
}

/** A world point in the part's own frame (centred, unrotated), undoing mirror, repeat step and placement. */
export function toPartFrame(world:Vec3,occluder:Occluder):Vec3{
 // A part in an assembly is placed in the assembly's coordinates: undo the assembly's placement first.
 let p:Vec3=occluder.assembly?toAssembly(occluder.assembly,world):[world[0],world[1],world[2]];
 if(occluder.flipAxis>=0)p[occluder.flipAxis]*=-1;
 p=[p[0]-occluder.move[0]*occluder.copy,p[1]-occluder.move[1]*occluder.copy,p[2]-occluder.move[2]*occluder.copy];
 if(occluder.copy&&occluder.turn.some(Boolean))p=unrotate(p,occluder.turn.map(value=>value*occluder.copy));
 // A loft carries absolute coordinates: the builder never adds `at` to it, only its rotation.
 const at=occluder.part.shape==='loft'?[0,0,0]:occluder.part.at as number[];
 return unrotate([p[0]-at[0],p[1]-at[1],p[2]-at[2]],occluder.part.rotate as number[]|undefined);
}

/** Strictly inside the part's volume, at least `margin` (part units) from its surface. Matches how the
 * builder samples each shape's surface. */
export function insideSolid(part:Part,[x,y,z]:Vec3,margin:number){
 const [sx,sy,sz]=part.size as number[];
 const ellipse=(a:number,b:number,shrink=0)=>(x/Math.max(a-shrink,1e-9))**2+(z/Math.max(b-shrink,1e-9))**2;
 switch(part.shape){
  case 'loft':return insideLoft(part,[x,y,z],margin);
  case 'revolve':case 'extrude':return insideProfileSolid(part,x,y,z,margin);
  case 'sdf':return Boolean(part.sdf)&&insideSdf(part.sdf,x,y,z,margin);
  case 'box':if(filletRadius(part))return insideProfileSolid(part,x,y,z,margin);return Math.abs(x)<sx/2-margin&&Math.abs(y)<sy/2-margin&&Math.abs(z)<sz/2-margin;
  case 'sphere':return (x/Math.max(sx/2-margin,1e-9))**2+(y/Math.max(sy/2-margin,1e-9))**2+(z/Math.max(sz/2-margin,1e-9))**2<1;
  case 'cylinder':if(filletRadius(part))return insideProfileSolid(part,x,y,z,margin);return Math.abs(y)<sy/2-margin&&ellipse(sx/2,sz/2,margin)<1;
  case 'cone':{if(Math.abs(y)>=sy/2-margin)return false;const t=(sy/2-y)/sy;return t>0&&ellipse(t*sx/2,t*sz/2,margin)<1;}
  case 'capsule':{const radius=Math.max(sx,sz)/2,straight=Math.max(0,sy-2*radius),clamped=Math.max(-straight/2,Math.min(straight/2,y)),dy=(y-clamped)/Math.max(radius,1e-9);
   return (x/Math.max(sx/2-margin,1e-9))**2+(z/Math.max(sz/2-margin,1e-9))**2+dy*dy*(radius/Math.max(radius-margin,1e-9))**2<1;}
  case 'torus':{const minor=sy/2,biggest=Math.max(sx,sz,1e-9),major=biggest/2-minor,scaleX=sx/biggest,scaleZ=sz/biggest;
   const ring=Math.hypot(x/Math.max(scaleX,1e-9),z/Math.max(scaleZ,1e-9))-major;return ring*ring+y*y<(minor-margin)**2&&minor>margin;}
  default:return false;
 }
}

/** Marks the surface points of a part that pierces another solid part and are buried inside it. Each node
 * is drawn a little larger than the spacing between nodes, so those points poke through the surface as
 * speckle where parts meet (a finger entering the palm, an eye set into a head); they can never be seen,
 * so dropping them is cleaner and cheaper. Only a clear piercing counts: when most of a part (at least
 * `inlayShare`, 60%) lies inside another, it is either internal structure (an engine's fan inside its
 * nacelle) or an inlay whose look depends on the shallow points (an eye set into a head, a rivet), and is
 * left as modelled. A part never hides its own points. */
export function buriedPoints(positions:ArrayLike<number>,owners:ArrayLike<number>,occluders:readonly Occluder[],{marginShare=.006,inlayShare=.6}:{marginShare?:number;inlayShare?:number}={}){
 const buried=new Uint8Array(owners.length),totals=new Map<number,number>();
 for(let index=0;index<owners.length;index++)totals.set(owners[index],(totals.get(owners[index])||0)+1);
 for(const occluder of occluders){
  const [lx,ly,lz]=occluder.low,[hx,hy,hz]=occluder.high,margin=Math.max(hx-lx,hy-ly,hz-lz)*marginShare,inside=new Map<number,number[]>();
  for(let index=0;index<owners.length;index++){
   const owner=owners[index];if(owner===occluder.owner)continue;
   const x=positions[index*3],y=positions[index*3+1],z=positions[index*3+2];
   if(x<lx||x>hx||y<ly||y>hy||z<lz||z>hz)continue;
   if(insideSolid(occluder.part,toPartFrame([x,y,z],occluder),margin)){let list=inside.get(owner);if(!list)inside.set(owner,list=[]);list.push(index);}
  }
  for(const [owner,list] of inside)if(list.length<totals.get(owner)!*inlayShare)for(const index of list)buried[index]=1;
 }
 return buried;
}
