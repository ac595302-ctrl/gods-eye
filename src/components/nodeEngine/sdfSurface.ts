import {blobGrid,checkSdfTree,sculptPlan,sdfRotation,STROKE_SLOPE,type SdfBox,type SdfNode,type SdfStroke,type SdfVec3} from '../../shared/sdfTree';
import {tangentShape} from './meshSurface';

/** Signed-distance parts (shape "sdf"): the model's expression tree (sdfTree.ts) turned into a distance function
 * and sampled as the part's nodes, with the same outputs as every other surface: even dots on the surface, the
 * normal from the gradient and the shape operator (curvature) from second differences.
 *
 * The tree is compiled into nested closures, never generated source: the app's production CSP has no
 * 'unsafe-eval', so new Function would fail in the packaged app and in its workers. */

export {checkSdfTree} from '../../shared/sdfTree';
type Field=(x:number,y:number,z:number)=>number;
/** distance: negative inside; lipschitz: how fast it can change per unit (1 for an exact distance), which keeps the
 * empty-space test honest; bounds: a box that holds the whole shape. */
export type CompiledSdf={distance:Field;lipschitz:number;bounds:SdfBox;lipschitzIn?:Local};
/** A slope bound that holds inside one box (in the node's parent coordinates). Only trees with sculpt strokes have
 * one: their strokes change the field in small regions, so a single bound for the whole shape would be loose
 * everywhere else and the surface sampler would keep empty cells. Other trees keep their one bound. */
type Local=(low:SdfVec3,high:SdfVec3)=>number;
type Compiled={f:Field;L:number;local?:Local};

const SQRT_HALF=Math.SQRT1_2;
const length2=(x:number,y:number)=>Math.sqrt(x*x+y*y);
const length3=(x:number,y:number,z:number)=>Math.sqrt(x*x+y*y+z*z);
const clamp=(value:number,low:number,high:number)=>value<low?low:value>high?high:value;

function sphere(r:number):Field{return (x,y,z)=>length3(x,y,z)-r;}
function box([sx,sy,sz]:SdfVec3,round=0):Field{
 const bx=sx/2-round,by=sy/2-round,bz=sz/2-round;
 return (x,y,z)=>{const qx=Math.abs(x)-bx,qy=Math.abs(y)-by,qz=Math.abs(z)-bz;
  return length3(Math.max(qx,0),Math.max(qy,0),Math.max(qz,0))+Math.min(Math.max(qx,qy,qz),0)-round;};
}
function cylinder(r:number,h:number,round=0):Field{
 const a=r-round,b=h/2-round;
 return (x,y,z)=>{const dx=length2(x,z)-a,dy=Math.abs(y)-b;return Math.min(Math.max(dx,dy),0)+length2(Math.max(dx,0),Math.max(dy,0))-round;};
}
function capsule(r:number,h:number):Field{
 const a=Math.max(0,h/2-r);
 return (x,y,z)=>length3(x,y-clamp(y,-a,a),z)-r;
}
function torus(R:number,r:number):Field{return (x,y,z)=>length2(length2(x,z)-R,y)-r;}
/** A cone or frustum along Y: base radius r at −h/2, top radius r2 at +h/2 (an exact distance). */
function cone(r1:number,height:number,r2=0):Field{
 const h=height/2,k2x=r2-r1,k2y=2*h,k2=k2x*k2x+k2y*k2y;
 return (x,y,z)=>{
  const qx=length2(x,z),qy=y;
  const cax=qx-Math.min(qx,qy<0?r1:r2),cay=Math.abs(qy)-h;
  const t=clamp(((r2-qx)*k2x+(h-qy)*k2y)/k2,0,1),cbx=qx-r2+k2x*t,cby=qy-h+k2y*t;
  const s=cbx<0&&cay<0?-1:1;
  return s*Math.sqrt(Math.min(cax*cax+cay*cay,cbx*cbx+cby*cby));
 };
}
function ellipsoid([sx,sy,sz]:SdfVec3):Field{
 const a=sx/2,b=sy/2,c=sz/2,small=Math.min(a,b,c);
 return (x,y,z)=>{const k0=length3(x/a,y/b,z/c),k1=length3(x/(a*a),y/(b*b),z/(c*c));return k1<1e-12?-small:k0*(k0-1)/k1;};
}
/** A tube through a smoothed path (Catmull-Rom through its points), with optional ribs along its length: a
 * corrugated hose or a cable. Spans are skipped by a bounding sphere, so a long hose costs about one span. */
function tube(path:readonly SdfVec3[],r:number,ribs?:{depth:number;pitch:number}):Compiled{
 const steps=path.length>2?6:1,ax:number[]=[],ay:number[]=[],az:number[]=[];
 const point=(i:number)=>path[clamp(i,0,path.length-1)];
 for(let span=0;span<path.length-1;span++)for(let step=0;step<steps;step++){
  const t=step/steps,p0=point(span-1),p1=point(span),p2=point(span+1),p3=point(span+2),t2=t*t,t3=t2*t;
  const at=(k:number)=>.5*(2*p1[k]+(p2[k]-p0[k])*t+(2*p0[k]-5*p1[k]+4*p2[k]-p3[k])*t2+(3*p1[k]-p0[k]-3*p2[k]+p3[k])*t3);
  ax.push(at(0));ay.push(at(1));az.push(at(2));
 }
 const last=path[path.length-1];ax.push(last[0]);ay.push(last[1]);az.push(last[2]);
 const segments=ax.length-1,start=new Float64Array(segments);let total=0;
 for(let s=0;s<segments;s++){start[s]=total;total+=length3(ax[s+1]-ax[s],ay[s+1]-ay[s],az[s+1]-az[s]);}
 // Bounding spheres of each span of `steps` segments.
 const spans=Math.ceil(segments/steps),cx=new Float64Array(spans),cy=new Float64Array(spans),cz=new Float64Array(spans),cr=new Float64Array(spans);
 for(let span=0;span<spans;span++){
  const first=span*steps,end=Math.min(segments,first+steps);let mx=0,my=0,mz=0;
  for(let k=first;k<=end;k++){mx+=ax[k];my+=ay[k];mz+=az[k];}
  const n=end-first+1;mx/=n;my/=n;mz/=n;let reach=0;
  for(let k=first;k<=end;k++)reach=Math.max(reach,length3(ax[k]-mx,ay[k]-my,az[k]-mz));
  cx[span]=mx;cy[span]=my;cz[span]=mz;cr[span]=reach;
 }
 const depth=ribs?.depth??0,wave=ribs?2*Math.PI/ribs.pitch:0,slope=ribs?depth*Math.PI/ribs.pitch:0;
 const f:Field=(x,y,z)=>{
  let best=Infinity,along=0;
  for(let span=0;span<spans;span++){
   if(length3(x-cx[span],y-cy[span],z-cz[span])-cr[span]>=best)continue;
   const first=span*steps,end=Math.min(segments,first+steps);
   for(let s=first;s<end;s++){
    const ex=ax[s+1]-ax[s],ey=ay[s+1]-ay[s],ez=az[s+1]-az[s],px=x-ax[s],py=y-ay[s],pz=z-az[s],ee=ex*ex+ey*ey+ez*ez;
    const t=ee>1e-18?clamp((px*ex+py*ey+pz*ez)/ee,0,1):0,d=length3(px-ex*t,py-ey*t,pz-ez*t);
    if(d<best){best=d;along=start[s]+t*Math.sqrt(ee);}
   }
  }
  if(!ribs)return best-r;
  // Ribs stand out by depth from the tube's radius: crests at r + depth.
  return (best-r-depth*(.5+.5*Math.cos(along*wave)))/(1+slope);
 };
 return {f,L:1};
}

/** Clay (blobs): a smooth union of many spheres and ellipsoids, each query visiting only its grid cell's list (see
 * blobGrid in sdfTree.ts), in the written order so the blend never jumps between cells. Outside the lists the value
 * is clamped to reach − blend: positive, continuous, and at most the true field. */
function blobs(node:{blobs:readonly (readonly number[])[];blend?:number}):Compiled{
 const grid=blobGrid(node),{cx,cy,cz,rx,ry,rz,blend:k,low,cell,nx,ny,nz,start,items,rawLow,rawHigh}=grid,far=grid.reach-k,marginScale=.05*k;
 const inv=1/cell;
 const one=(blob:number,x:number,y:number,z:number)=>{
  const dx=x-cx[blob],dy=y-cy[blob],dz=z-cz[blob],a=rx[blob],b=ry[blob],c=rz[blob];
  if(a===b&&b===c)return Math.sqrt(dx*dx+dy*dy+dz*dz)-a;
  const k0=length3(dx/a,dy/b,dz/c),k1=length3(dx/(a*a),dy/(b*b),dz/(c*c));return k1<1e-12?-Math.min(a,b,c):k0*(k0-1)/k1;
 };
 const f:Field=(x,y,z)=>{
  const i=Math.floor((x-low[0])*inv),j=Math.floor((y-low[1])*inv),l=Math.floor((z-low[2])*inv);
  if(i<0||j<0||l<0||i>=nx||j>=ny||l>=nz)return Math.max(boxDistance(x,y,z,rawLow,rawHigh)-k,far-marginScale);
  const at=i+nx*(j+ny*l),end=start[at+1];let d=Infinity;
  if(k>0)for(let item=start[at];item<end;item++)d=smoothMin(d,one(items[item],x,y,z),k);
  else for(let item=start[at];item<end;item++){const value=one(items[item],x,y,z);if(value<d)d=value;}
  // A blob a cell does not list can still nudge the written-order blend by a little (up to about blend/50 measured,
  // further out); outside the clay a small margin that grows with the distance keeps the value at most the true one,
  // so the sampler never skips a cell that holds surface. The surface (d = 0) and its slope stay as they are.
  if(d>0&&k>0){const t=d<far?d/far:1;d-=marginScale*t*t*(3-2*t);}
  return d<far?d:far-marginScale;
 };
 return {f,L:grid.lipschitz};
}

/** clamp(x, 0, top) with its two corners rounded over ±h (slope 0 to 1, continuous): flatten's plane then meets the
 * untouched surface without a crease. */
function softClamp(x:number,top:number,h:number){
 if(x<=-h)return 0;if(x<h)return (x+h)*(x+h)/(4*h);
 if(x<=top-h)return x;if(x<top+h)return top-(top+h-x)*(top+h-x)/(4*h);return top;
}
const TETRA=[[1,-1,-1],[-1,-1,1],[-1,1,-1],[1,1,1]].map(v=>v.map(c=>c/Math.sqrt(3)));
const STROKE_GRID_SIDE=24;
/** Sculpt strokes over one child (sdfTree.ts): applied coarse to fine. A point is first taken back through the grab
 * strokes, finest first (each a smooth domain warp: the material near the stroke moved by strength along dir), the
 * child is read there, and the other strokes then change the value in order: draw and inflate raise it, crease cuts a
 * sharp groove, flatten pulls it onto a plane, smooth relaxes the clay underneath (the mean of the child over a small
 * tetrahedron, taken back through the same warps, against the child's value at the point itself). Strength is at
 * most half the radius, so every warp stays one-to-one and the field's slope stays bounded (the plan's Lipschitz
 * factor; `local` gives the bound inside one box from the strokes that reach it).
 *
 * A grid lists, per cell, the strokes that can act there (their reach grown by every grab's strength, which bounds
 * how far a point moves on its way down, and by smooth's sampling radius), so a query visits a few strokes, not all. */
function sculpt(strokes:readonly SdfStroke[],child:Compiled):Compiled{
 const plan=sculptPlan(strokes,1,child.L),order=plan.order,n=order.length,f=child.f;
 const kind=order.map(stroke=>['grab','draw','inflate','smooth','crease','flatten'].indexOf(stroke.brush));
 const ax=new Float64Array(n),ay=new Float64Array(n),az=new Float64Array(n),ex=new Float64Array(n),ey=new Float64Array(n),ez=new Float64Array(n),ee=new Float64Array(n);
 const radius=new Float64Array(n),strength=new Float64Array(n),dx=new Float64Array(n),dy=new Float64Array(n),dz=new Float64Array(n);
 order.forEach((stroke,i)=>{
  const to=stroke.to||stroke.at;ax[i]=stroke.at[0];ay[i]=stroke.at[1];az[i]=stroke.at[2];ex[i]=to[0]-stroke.at[0];ey[i]=to[1]-stroke.at[1];ez[i]=to[2]-stroke.at[2];ee[i]=ex[i]*ex[i]+ey[i]*ey[i]+ez[i]*ez[i];
  radius[i]=stroke.r;strength[i]=stroke.strength;
  if(stroke.dir){const d=stroke.dir,l=Math.hypot(d[0],d[1],d[2]);dx[i]=d[0]/l;dy[i]=d[1]/l;dz[i]=d[2]/l;}
 });
 const grabs=kind.flatMap((value,i)=>value===0?[i]:[]);
 const centres=order.map(stroke=>{const to=stroke.to||stroke.at;return [(stroke.at[0]+to[0])/2,(stroke.at[1]+to[1])/2,(stroke.at[2]+to[2])/2];});
 const spans=order.map(stroke=>{const to=stroke.to||stroke.at;return Math.hypot(to[0]-stroke.at[0],to[1]-stroke.at[1],to[2]-stroke.at[2])/2+stroke.r;});
 // The stroke grid.
 const moved=grabs.reduce((sum,i)=>sum+Math.abs(strength[i]),0),sampling=Math.max(0,...order.map((stroke,i)=>kind[i]===3?stroke.r/3:0)),margin=moved+sampling;
 const gLow:SdfVec3=[Infinity,Infinity,Infinity],gHigh:SdfVec3=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<n;i++)for(let k=0;k<3;k++){gLow[k]=Math.min(gLow[k],centres[i][k]-spans[i]-margin);gHigh[k]=Math.max(gHigh[k],centres[i][k]+spans[i]+margin);}
 const gSpan=Math.max(gHigh[0]-gLow[0],gHigh[1]-gLow[1],gHigh[2]-gLow[2]),gCell=Math.max(gSpan/STROKE_GRID_SIDE,1e-9),gInv=1/gCell;
 const gx=Math.max(1,Math.ceil((gHigh[0]-gLow[0])*gInv)),gy=Math.max(1,Math.ceil((gHigh[1]-gLow[1])*gInv)),gz=Math.max(1,Math.ceil((gHigh[2]-gLow[2])*gInv));
 const cellLists:number[][]=Array.from({length:gx*gy*gz},()=>[]),cellLow:SdfVec3=[0,0,0],cellHigh:SdfVec3=[0,0,0];
 for(let i=0;i<n;i++){
  const reachOf=spans[i]+margin,cl=centres[i];
  const i0=Math.max(0,Math.floor((cl[0]-reachOf-gLow[0])*gInv)),i1=Math.min(gx-1,Math.floor((cl[0]+reachOf-gLow[0])*gInv));
  const j0=Math.max(0,Math.floor((cl[1]-reachOf-gLow[1])*gInv)),j1=Math.min(gy-1,Math.floor((cl[1]+reachOf-gLow[1])*gInv));
  const k0=Math.max(0,Math.floor((cl[2]-reachOf-gLow[2])*gInv)),k1=Math.min(gz-1,Math.floor((cl[2]+reachOf-gLow[2])*gInv));
  for(let k=k0;k<=k1;k++)for(let j=j0;j<=j1;j++)for(let c=i0;c<=i1;c++){
   cellLow[0]=gLow[0]+c*gCell;cellLow[1]=gLow[1]+j*gCell;cellLow[2]=gLow[2]+k*gCell;cellHigh[0]=cellLow[0]+gCell;cellHigh[1]=cellLow[1]+gCell;cellHigh[2]=cellLow[2]+gCell;
   if(boxDistance(cl[0],cl[1],cl[2],cellLow,cellHigh)<=reachOf)cellLists[c+gx*(j+gy*k)].push(i);
  }
 }
 const lists=cellLists.map(list=>Int32Array.from(list)),none=new Int32Array(0);
 const listAt=(x:number,y:number,z:number)=>{const i=Math.floor((x-gLow[0])*gInv),j=Math.floor((y-gLow[1])*gInv),k=Math.floor((z-gLow[2])*gInv);return i<0||j<0||k<0||i>=gx||j>=gy||k>=gz?none:lists[i+gx*(j+gy*k)];};
 /** t = distance from the point to the stroke's point or line, over its radius (1 or more: untouched). */
 const reach=(i:number,x:number,y:number,z:number)=>{
  const px=x-ax[i],py=y-ay[i],pz=z-az[i],u=ee[i]>1e-24?clamp((px*ex[i]+py*ey[i]+pz*ez[i])/ee[i],0,1):0;
  const qx=px-ex[i]*u,qy=py-ey[i]*u,qz=pz-ez[i]*u,d2=qx*qx+qy*qy+qz*qz,r=radius[i];
  return d2>=r*r?1:Math.sqrt(d2)/r;
 };
 // The point at each listed stroke's level (before the grabs below it), filled from the finest stroke down.
 const levelX=new Float64Array(n),levelY=new Float64Array(n),levelZ=new Float64Array(n),out=[0,0,0];
 /** A point at the level of list entry `from`, taken back through every listed grab below it. */
 const down=(list:Int32Array,from:number,x:number,y:number,z:number)=>{
  for(let at=from-1;at>=0;at--){const i=list[at];if(kind[i]!==0)continue;const t=reach(i,x,y,z);if(t<1){const w=(1-t*t)**3*strength[i];x-=w*dx[i];y-=w*dy[i];z-=w*dz[i];}}
  out[0]=x;out[1]=y;out[2]=z;return out;
 };
 const field:Field=(x,y,z)=>{
  const list=listAt(x,y,z),m=list.length;
  if(!m)return f(x,y,z);
  for(let at=m-1;at>=0;at--){const i=list[at];levelX[at]=x;levelY[at]=y;levelZ[at]=z;
   if(kind[i]===0){const t=reach(i,x,y,z);if(t<1){const w=(1-t*t)**3*strength[i];x-=w*dx[i];y-=w*dy[i];z-=w*dz[i];}}}
  // The child's own value here: smooth compares its neighbourhood with it (no warp lies between).
  const raw=f(x,y,z);let value=raw;
  for(let at=0;at<m;at++){
   const i=list[at],k=kind[i];if(k===0)continue;
   const px=levelX[at],py=levelY[at],pz=levelZ[at],t=reach(i,px,py,pz);if(t>=1)continue;
   const s=strength[i];
   if(k===1)value-=s*(1-t*t)**3;
   else if(k===2){const q=1-t*t*t*t;value-=s*q*q;}
   else if(k===4)value+=s*(1-t)*(1-t);
   else if(k===5){const w=(1-t*t)**3,plane=(px-ax[i])*dx[i]+(py-ay[i])*dy[i]+(pz-az[i])*dz[i];value+=w*s*softClamp(plane-value,radius[i]/2,radius[i]/8);}
   else{// smooth
    const w=(1-t*t)**3,rho=radius[i]/3;let mean=0;
    for(const u of TETRA){const below=down(list,at,px+u[0]*rho,py+u[1]*rho,pz+u[2]*rho);mean+=f(below[0],below[1],below[2]);}
    value+=w*s*(mean/4-raw);
   }
  }
  return value;
 };
 // Inside a box only the strokes that can reach it act (taken back through the grabs, which move a point by at most
 // their total strength): the same bound as the plan's, from those strokes alone.
 const slopes=order.map(stroke=>STROKE_SLOPE[stroke.brush]/stroke.r);
 const lo:SdfVec3=[0,0,0],hi:SdfVec3=[0,0,0];
 const local:Local=(low,high)=>{
  // How far the grabs that reach the box can move a point: grown until no further grab comes within reach.
  let shift=0;
  for(let pass=0;pass<=grabs.length;pass++){
   for(let k=0;k<3;k++){lo[k]=low[k]-shift;hi[k]=high[k]+shift;}
   let next=0;for(const i of grabs)if(boxDistance(centres[i][0],centres[i][1],centres[i][2],lo,hi)<=spans[i])next+=Math.abs(strength[i]);
   if(next<=shift)break;shift=next;
  }
  for(let k=0;k<3;k++){lo[k]=low[k]-shift;hi[k]=high[k]+shift;}
  let warp=1,smooth=0,add=0;
  for(let i=0;i<n;i++){
   if(boxDistance(centres[i][0],centres[i][1],centres[i][2],lo,hi)>spans[i])continue;
   const k=kind[i],s=Math.abs(strength[i]);
   if(k===0)warp*=1+s*slopes[i];else if(k===3)smooth+=s*(slopes[i]*radius[i]/3+2);else if(k===5)add+=s*(slopes[i]*radius[i]/2+1);else add+=s*slopes[i];
  }
  const Lc=child.local?child.local(lo,hi):child.L;
  return warp*(Lc*(1+smooth)+add);
 };
 return {f:field,L:plan.lipschitz,local};
}

function smoothMin(a:number,b:number,k:number){const h=Math.max(k-Math.abs(a-b),0)/k;return Math.min(a,b)-h*h*k*.25;}
/** Distance from a point to a box (0 inside it). A child's solid lies inside its box, so its field is positive
 * there and, for an exact distance, at least this far. */
function boxDistance(x:number,y:number,z:number,low:SdfVec3,high:SdfVec3){
 const dx=Math.max(low[0]-x,0,x-high[0]),dy=Math.max(low[1]-y,0,y-high[1]),dz=Math.max(low[2]-z,0,z-high[2]);
 return Math.sqrt(dx*dx+dy*dy+dz*dz);
}

/** A box in a node's parent coordinates taken into its own (the inverse of its frame), as a box around the corners. */
function boxIntoFrame(node:SdfNode,low:SdfVec3,high:SdfVec3):[SdfVec3,SdfVec3]{
 if(!node.at&&!node.rotate&&!node.scale)return [low,high];
 const [ox,oy,oz]=node.at||[0,0,0],inv=1/(node.scale??1),R=sdfRotation(node.rotate),lo:SdfVec3=[Infinity,Infinity,Infinity],hi:SdfVec3=[-Infinity,-Infinity,-Infinity];
 for(let c=0;c<8;c++){const dx=(c&1?high[0]:low[0])-ox,dy=(c&2?high[1]:low[1])-oy,dz=(c&4?high[2]:low[2])-oz;
  const q=[(R[0]*dx+R[3]*dy+R[6]*dz)*inv,(R[1]*dx+R[4]*dy+R[7]*dz)*inv,(R[2]*dx+R[5]*dy+R[8]*dz)*inv];
  for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],q[k]);hi[k]=Math.max(hi[k],q[k]);}}
 return [lo,hi];
}
/** The larger of several children's bounds inside a box (each child's own one where it has it). */
const localOf=(children:readonly Compiled[],factor=1):Local|undefined=>children.some(child=>child.local)?(low,high)=>{let L=0;for(const child of children)L=Math.max(L,child.local?child.local(low,high):child.L);return L*factor;}:undefined;
/** Places a node's field by its frame: the point is taken into the node's own coordinates first. */
function framed(node:SdfNode,inner:Field):Field{
 if(!node.at&&!node.rotate&&!node.scale)return inner;
 const [ox,oy,oz]=node.at||[0,0,0],s=node.scale??1,R=sdfRotation(node.rotate),inv=1/s;
 if(!node.rotate)return (x,y,z)=>inner((x-ox)*inv,(y-oy)*inv,(z-oz)*inv)*s;
 const [r0,r1,r2,r3,r4,r5,r6,r7,r8]=R;
 return (x,y,z)=>{const dx=x-ox,dy=y-oy,dz=z-oz;return inner((r0*dx+r3*dy+r6*dz)*inv,(r1*dx+r4*dy+r7*dz)*inv,(r2*dx+r5*dy+r8*dz)*inv)*s;};
}

/** Linear repetition, centred on the node: each repeated axis looks at the nearest copy and the next one toward the
 * point, so copies that reach into the neighbouring cell still join correctly. */
function repeat(child:Field,count:SdfVec3,step:SdfVec3):Field{
 const axes=[0,1,2].filter(k=>count[k]>1);
 if(!axes.length)return child;
 const half=count.map(n=>(n-1)/2),pick=(value:number,k:number,out:number[])=>{
  const q=value/step[k]+half[k],near=clamp(Math.round(q),0,count[k]-1),next=clamp(near+(q>near?1:-1),0,count[k]-1);
  out[0]=(near-half[k])*step[k];out[1]=(next-half[k])*step[k];
 };
 const a=[0,0],b=[0,0],c=[0,0];
 return (x,y,z)=>{
  let best=Infinity;
  if(count[0]>1)pick(x,0,a);else{a[0]=0;a[1]=0;}
  if(count[1]>1)pick(y,1,b);else{b[0]=0;b[1]=0;}
  if(count[2]>1)pick(z,2,c);else{c[0]=0;c[1]=0;}
  const na=count[0]>1&&a[0]!==a[1]?2:1,nb=count[1]>1&&b[0]!==b[1]?2:1,nc=count[2]>1&&c[0]!==c[1]?2:1;
  for(let i=0;i<na;i++)for(let j=0;j<nb;j++)for(let k=0;k<nc;k++){const d=child(x-a[i],y-b[j],z-c[k]);if(d<best)best=d;}
  return best;
 };
}

/** Copies around an axis (y by default), the first at the child's own position: the point is turned into the
 * nearest copy's sector (measured from the child's own angle) and its neighbour's. */
function polar(child:Field,count:number,axis:'x'|'y'|'z',box:SdfBox):Field{
 const width=2*Math.PI/count,q=[0,0];
 const turn=(u:number,v:number,index:number)=>{const angle=index*width,c=Math.cos(angle),s=Math.sin(angle);q[0]=u*c+v*s;q[1]=-u*s+v*c;};
 // (u, v) are the other two axes in right-handed order; angles run from u toward v.
 const [iu,iv]=axis==='y'?[2,0]:axis==='x'?[1,2]:[0,1],cu=(box.low[iu]+box.high[iu])/2,cv=(box.low[iv]+box.high[iv])/2;
 const home=Math.hypot(cu,cv)>1e-12?Math.atan2(cv,cu):0;
 const sample=(u:number,v:number,eval2:(u:number,v:number)=>number)=>{
  const angle=(Math.atan2(v,u)-home)/width,near=Math.round(angle),next=near+(angle>near?1:-1);
  turn(u,v,near);const a=eval2(q[0],q[1]);turn(u,v,next);return Math.min(a,eval2(q[0],q[1]));
 };
 if(axis==='y')return (x,y,z)=>sample(z,x,(u,v)=>child(v,y,u));
 if(axis==='x')return (x,y,z)=>sample(y,z,(u,v)=>child(x,u,v));
 return (x,y,z)=>sample(x,y,(u,v)=>child(u,v,z));
}

function hash(ix:number,iy:number,iz:number,seed:number){
 let h=(ix*374761393+iy*668265263+iz*2147483647+seed*144665)|0;h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967295;
}
/** Smooth value noise in −1…1 (trilinear with smoothstep weights). */
function valueNoise(x:number,y:number,z:number,seed:number){
 const ix=Math.floor(x),iy=Math.floor(y),iz=Math.floor(z),fx=x-ix,fy=y-iy,fz=z-iz;
 const u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy),w=fz*fz*(3-2*fz),mix=(a:number,b:number,t:number)=>a+(b-a)*t;
 const n=(dx:number,dy:number,dz:number)=>hash(ix+dx,iy+dy,iz+dz,seed);
 return 2*mix(mix(mix(n(0,0,0),n(1,0,0),u),mix(n(0,1,0),n(1,1,0),u),v),mix(mix(n(0,0,1),n(1,0,1),u),mix(n(0,1,1),n(1,1,1),u),v),w)-1;
}

function compileNode(node:SdfNode):Compiled{
 const placed=(inner:Compiled):Compiled=>({f:framed(node,inner.f),L:inner.L,...(inner.local?{local:(low:SdfVec3,high:SdfVec3)=>inner.local!(...boxIntoFrame(node,low,high))}:{})});
 switch(node.op){
  case 'sphere':return placed({f:sphere(node.r),L:1});
  case 'box':return placed({f:box(node.size,node.round),L:1});
  case 'cylinder':return placed({f:cylinder(node.r,node.h,node.round),L:1});
  case 'capsule':return placed({f:capsule(node.r,node.h),L:1});
  case 'torus':return placed({f:torus(node.R,node.r),L:1});
  case 'cone':return placed({f:cone(node.r,node.h,node.r2),L:1});
  case 'ellipsoid':{const s=node.size;return placed({f:ellipsoid(s),L:Math.sqrt(Math.max(...s)/Math.min(...s))});}
  case 'tube':return placed(tube(node.path,node.r,node.ribs));
  case 'blobs':return placed(blobs(node));
 }
 const children=node.of.map(compileNode),first=children[0],L=Math.max(...children.map(child=>child.L));
 switch(node.op){
  case 'union':case 'intersect':case 'subtract':{
   const k=node.blend??0,c=node.chamfer??0,fs=children.map(child=>child.f),n=fs.length,margin=k+c;
   const boxes=node.of.map(child=>checkSdfTree(child).bounds!),lows=boxes.map(box=>box.low),highs=boxes.map(box=>box.high);
   const join=(a:number,b:number,sign:number)=>{
    if(sign<0){a=-a;b=-b;}
    let d=k>0?smoothMin(a,b,k):Math.min(a,b);
    if(c>0)d=Math.min(d,(a+b-c)*SQRT_HALF);
    return sign<0?-d:d;
   };
   const local=localOf(children,c>0?Math.SQRT2:1);
   if(node.op==='intersect')return placed({f:(x,y,z)=>{let d=fs[0](x,y,z);for(let i=1;i<n;i++)d=join(d,fs[i](x,y,z),-1);return d;},L:c>0?L*Math.SQRT2:L,...(local?{local}:{})});
   // Children far from the point cannot change the result, so they are skipped: a union child whose box is further
   // than the current value (plus the blend) is above it (a box that holds the point is always evaluated); a cutter
   // whose box is further than the depth inside the base (plus the blend) is below it. Exact for exact distances;
   // for bounds the zero set and the sign never change. The nearest child is taken first.
   const distances=new Float64Array(n);
   // A blend (smooth minimum) is not associative, so a blended union keeps the written order: a fold whose order
   // changed with the point would jump where the nearest child changes. Skipping stays exact there.
   if(node.op==='union'&&margin>0)return placed({f:(x,y,z)=>{
    let d=Infinity;for(let i=0;i<n;i++)if(boxDistance(x,y,z,lows[i],highs[i])<=Math.max(d,0)+margin)d=join(d,fs[i](x,y,z),1);
    return d;
   },L:c>0?L*Math.SQRT2:L,...(local?{local}:{})});
   if(node.op==='union')return placed({f:(x,y,z)=>{
    let nearest=0;for(let i=0;i<n;i++){distances[i]=boxDistance(x,y,z,lows[i],highs[i]);if(distances[i]<distances[nearest])nearest=i;}
    let d=fs[nearest](x,y,z);
    for(let i=0;i<n;i++)if(i!==nearest&&distances[i]<=Math.max(d,0)+margin)d=join(d,fs[i](x,y,z),1);
    return d;
   },L:c>0?L*Math.SQRT2:L,...(local?{local}:{})});
   return placed({f:(x,y,z)=>{
    let d=fs[0](x,y,z);
    for(let i=1;i<n;i++)if(boxDistance(x,y,z,lows[i],highs[i])<=margin+Math.max(0,-d))d=join(d,-fs[i](x,y,z),-1);
    return d;
   },L:c>0?L*Math.SQRT2:L,...(local?{local}:{})});
  }
  case 'round':{const r=node.r,f=first.f;return placed({f:(x,y,z)=>f(x,y,z)-r,L,...(first.local?{local:first.local}:{})});}
  case 'shell':{const t=node.t/2,f=first.f;return placed({f:(x,y,z)=>Math.abs(f(x,y,z)+t)-t,L,...(first.local?{local:first.local}:{})});}
  case 'repeat':return placed({f:repeat(first.f,node.count,node.step),L});
  case 'polar':return placed({f:polar(first.f,node.count,node.axis??'y',checkSdfTree(node.of[0]).bounds!),L});
  case 'mirror':{
   const f=first.f,mx=node.axis.includes('x'),my=node.axis.includes('y'),mz=node.axis.includes('z');
   return placed({f:(x,y,z)=>f(mx?Math.abs(x):x,my?Math.abs(y):y,mz?Math.abs(z):z),L});
  }
  case 'twist':case 'bend':{
   const k=node.rate*Math.PI/180,f=first.f,box=checkSdfTree(node.of[0]).bounds!;
   const reach=Math.max(...[0,1,2].map(i=>Math.max(Math.abs(box.low[i]),Math.abs(box.high[i])))),J=Math.sqrt(1+(k*reach*Math.SQRT2)**2);
   if(node.op==='twist')return placed({f:(x,y,z)=>{const c=Math.cos(k*y),s=Math.sin(k*y);return f(c*x-s*z,y,s*x+c*z)/J;},L});
   // Bend: each point turns about Z by an angle that grows along X, so a bar along X curves (ends up for a positive rate).
   return placed({f:(x,y,z)=>{const c=Math.cos(k*x),s=Math.sin(k*x);return f(c*x+s*y,-s*x+c*y,z)/J;},L});
  }
  case 'ribs':{
   // Rings that stand out by up to depth, every pitch along the axis (a corrugated hose, a grip).
   const f=first.f,depth=node.depth,wave=2*Math.PI/node.pitch,axis='xyz'.indexOf(node.axis??'y'),slope=1+depth*Math.PI/node.pitch;
   return placed({f:(x,y,z)=>(f(x,y,z)-depth*(.5+.5*Math.cos((axis===0?x:axis===1?y:z)*wave)))/slope,L,...(first.local?{local:first.local}:{})});
  }
  case 'noise':{
   const f=first.f,amount=node.amount,inv=1/node.scale,seed=node.seed??1,slope=1+amount*2.6*inv;
   return placed({f:(x,y,z)=>(f(x,y,z)+amount*valueNoise(x*inv,y*inv,z*inv,seed))/slope,L,...(first.local?{local:first.local}:{})});
  }
  case 'sculpt':return placed(sculpt(node.strokes,first));
 }
}

const compiledTrees=new WeakMap<object,CompiledSdf>();
/** Compiles a tree once (cached by the tree object). Throws with the tree's problems when it is invalid. */
export function compileSdf(tree:unknown):CompiledSdf{
 if(tree&&typeof tree==='object'){const cached=compiledTrees.get(tree);if(cached)return cached;}
 const check=checkSdfTree(tree);
 if(!check.ok||!check.bounds)throw Error(`The sdf shape is invalid: ${check.problems.join('; ')}`);
 const {f,L,local}=compileNode(tree as SdfNode),compiled:CompiledSdf={distance:f,lipschitz:Math.max(1,L),bounds:check.bounds,...(local?{lipschitzIn:(low:SdfVec3,high:SdfVec3)=>Math.max(1,Math.min(L,local(low,high)))}:{})};
 compiledTrees.set(tree as object,compiled);return compiled;
}

/** Strictly inside the shape, at least `margin` from its surface (interior culling and cutters). */
export function insideSdf(tree:unknown,x:number,y:number,z:number,margin:number){
 return compileSdf(tree).distance(x,y,z)<-margin;
}

/** Cells of an octree that can hold surface: a cell whose centre is further from the surface than its half
 * diagonal (allowing for the field's Lipschitz bound) is empty. Refined until about `wanted` cells remain. */
export function surfaceCells(compiled:CompiledSdf,wanted:number,maxLevel=11){
 const {low,high}=compiled.bounds,f=compiled.distance,L=compiled.lipschitz,local=compiled.lipschitzIn;
 const span=Math.max(high[0]-low[0],high[1]-low[1],high[2]-low[2])*1.02+1e-9;
 let half=span/2,centres=[(low[0]+high[0])/2,(low[1]+high[1])/2,(low[2]+high[2])/2],values:number[]=[],reaches:number[]=[];
 const lo:SdfVec3=[0,0,0],hi:SdfVec3=[0,0,0];
 for(let level=0;;level++){
  const kept:number[]=[],keptValues:number[]=[],keptReaches:number[]=[],reach=half*Math.sqrt(3)*L*1.0001;
  for(let at=0;at<centres.length;at+=3){
   const d=f(centres[at],centres[at+1],centres[at+2]);
   // A sculpted tree bounds its slope per cell (only the strokes that reach the cell count).
   let cellReach=reach;
   if(local){for(let k=0;k<3;k++){lo[k]=centres[at+k]-half;hi[k]=centres[at+k]+half;}cellReach=half*Math.sqrt(3)*local(lo,hi)*1.0001;}
   if(Math.abs(d)<=cellReach){kept.push(centres[at],centres[at+1],centres[at+2]);keptValues.push(d);if(local)keptReaches.push(cellReach);}
  }
  centres=kept;values=keptValues;reaches=keptReaches;
  // A surface roughly quadruples its cells per level: stop at the first level with at least half the wanted cells.
  if(level>=maxLevel||!kept.length||kept.length/3>=wanted/2)break;
  const next:number[]=[],quarter=half/2;
  for(let at=0;at<kept.length;at+=3)for(let child=0;child<8;child++)next.push(kept[at]+(child&1?quarter:-quarter),kept[at+1]+(child&2?quarter:-quarter),kept[at+2]+(child&4?quarter:-quarter));
  centres=next;half=quarter;
 }
 return {centres:Float64Array.from(centres),values:Float64Array.from(values),half,...(local?{reaches:Float64Array.from(reaches)}:{})};
}

type Emit=(x:number,y:number,z:number,nx:number,ny:number,nz:number)=>void;
type SdfPart={sdf?:unknown;count:number};

/** Gradient and value at a point from four samples on a tetrahedron (value = their mean). */
function tetra(f:Field,x:number,y:number,z:number,e:number,out:number[]){
 const a=f(x+e,y-e,z-e),b=f(x-e,y-e,z+e),c=f(x-e,y+e,z-e),d=f(x+e,y+e,z+e),s=1/(4*e);
 out[0]=(a-b-c+d)*s;out[1]=(-a-b+c+d)*s;out[2]=(-a+b-c+d)*s;out[3]=(a+b+c+d)*.25;
}

/** Surface candidates: random points in surface cells (weighted by how much surface each cell can hold), pulled
 * onto the zero set along the gradient (Newton steps), with the normal from the gradient there. Returns how to
 * read a sample's curvature afterwards (only the kept samples are asked), like the mesh and loft samplers. */
export function sampleSdf(part:SdfPart,candidates:number,random:()=>number,emit:Emit){
 const compiled=compileSdf(part.sdf),f=compiled.distance;
 const {centres,values,half,reaches}=surfaceCells(compiled,Math.max(64,candidates/2.5));
 const cells=values.length,running=new Float64Array(cells),L=compiled.lipschitz,reach=half*Math.sqrt(3)*L;let total=0;
 for(let cell=0;cell<cells;cell++){const share=1-Math.abs(values[cell])/(reaches?reaches[cell]/1.0001:reach);total+=Math.max(.05,share)**1.5;running[cell]=total;}
 const placed:number[]=[],normals:number[]=[],g=[0,0,0,0],eps=half*.05,tolerance=half*1e-4;
 let attempts=0;const limit=candidates*4+64;
 while(placed.length/3<candidates&&attempts<limit&&cells){
  attempts++;
  const pick=random()*total;let lowIndex=0,highIndex=cells-1;
  while(lowIndex<highIndex){const middle=(lowIndex+highIndex)>>1;if(running[middle]<pick)lowIndex=middle+1;else highIndex=middle;}
  const cell=lowIndex*3,sx=centres[cell]+(random()*2-1)*half,sy=centres[cell+1]+(random()*2-1)*half,sz=centres[cell+2]+(random()*2-1)*half;
  let x=sx,y=sy,z=sz,ok=false;
  // Converged on the exact value; the tetrahedron gives the gradient (the normal once converged).
  for(let step=0;step<10;step++){
   const value=f(x,y,z);tetra(f,x,y,z,eps,g);
   const gg=g[0]*g[0]+g[1]*g[1]+g[2]*g[2];if(gg<1e-12)break;
   if(Math.abs(value)<tolerance){ok=true;break;}
   const move=value/gg;x-=g[0]*move;y-=g[1]*move;z-=g[2]*move;
  }
  // A point that jumped far (across a thin gap, toward another sheet) is dropped rather than bunched there.
  if(!ok||Math.abs(x-sx)>3*half||Math.abs(y-sy)>3*half||Math.abs(z-sz)>3*half)continue;
  const length=Math.sqrt(g[0]*g[0]+g[1]*g[1]+g[2]*g[2]);
  placed.push(x,y,z);normals.push(g[0]/length,g[1]/length,g[2]/length);emit(x,y,z,g[0]/length,g[1]/length,g[2]/length);
 }
 // The shape operator from how the normal turns over one cell along two tangent directions (dn = S dp, the same
 // solve the mesh sampler uses). One cell is about one node spacing: a sharp edge then bends the shading over about
 // one node, as a real edge seen at this density does, and a smooth surface gets its true curvature.
 const h=half,n1=[0,0,0,0],n2=[0,0,0,0],du=[0,0,0],dv=[0,0,0],ndu=[0,0,0],ndv=[0,0,0],n0=[0,0,0];
 const shapeOf=(sample:number,out:number[],at=0)=>{
  if(sample*3>=placed.length){for(let k=0;k<6;k++)out[at+k]=0;return;}
  const x=placed[sample*3],y=placed[sample*3+1],z=placed[sample*3+2],nx=normals[sample*3],ny=normals[sample*3+1],nz=normals[sample*3+2];
  const big=Math.abs(nx)<.9;let ax=big?0:-nz,ay=big?nz:0,az=big?-ny:nx;const l=Math.hypot(ax,ay,az)||1;ax/=l;ay/=l;az/=l;
  const bx=ny*az-nz*ay,by=nz*ax-nx*az,bz=nx*ay-ny*ax;
  tetra(f,x+h*ax,y+h*ay,z+h*az,eps,n1);tetra(f,x+h*bx,y+h*by,z+h*bz,eps,n2);
  const l1=Math.hypot(n1[0],n1[1],n1[2])||1,l2=Math.hypot(n2[0],n2[1],n2[2])||1;
  n0[0]=nx;n0[1]=ny;n0[2]=nz;du[0]=h*ax;du[1]=h*ay;du[2]=h*az;dv[0]=h*bx;dv[1]=h*by;dv[2]=h*bz;
  for(let k=0;k<3;k++){ndu[k]=n1[k]/l1-n0[k];ndv[k]=n2[k]/l2-n0[k];}
  tangentShape(du,dv,ndu,ndv,n0,out,at);
 };
 return {shapeOf,emitted:placed.length/3,spacing:half*2};
}

/** The six tetrahedra of a cube (corners numbered by bits x = 1, y = 2, z = 4) around its main diagonal 0–7. Every
 * cube face is split along the same diagonal from both sides, so neighbouring cells share edges exactly. */
const TETRAHEDRA=[[0,1,3,7],[0,3,2,7],[0,2,6,7],[0,6,4,7],[0,4,5,7],[0,5,1,7]];
export const MAX_SDF_EXPORT_CELLS=120000;
/** A closed, outward-facing triangle mesh of the surface in the part's own frame, for exports (STL, OBJ, GLB,
 * print solids, CadQuery). Marching tetrahedra over the octree's surface cells, so the mesh is watertight: cells
 * the octree skipped hold no surface, and shared corners are evaluated once. Bounded by `cells`. */
const meshes=new WeakMap<object,Map<number,{positions:Float32Array;triangles:Uint32Array;cells:number}>>();
export function polygonizeSdf(tree:unknown,cells=60000):{positions:Float32Array;triangles:Uint32Array;cells:number}{
 const byCells=tree&&typeof tree==='object'?meshes.get(tree)||new Map():null,cached=byCells?.get(cells);if(cached)return cached;
 const mesh=marchSdf(tree,cells);if(byCells){byCells.set(cells,mesh);meshes.set(tree as object,byCells);}return mesh;
}
/** Export resolution follows the detail the part asked for: about one surface cell per two nodes, within bounds. */
export const sdfExportCells=(part:{count:number})=>Math.max(2000,Math.min(24000,Math.round(part.count/2)));
function marchSdf(tree:unknown,cells:number){
 const compiled=compileSdf(tree),f=compiled.distance;
 const {centres,half}=surfaceCells(compiled,Math.min(MAX_SDF_EXPORT_CELLS,Math.max(64,cells)));
 const {low,high}=compiled.bounds,span=Math.max(high[0]-low[0],high[1]-low[1],high[2]-low[2])*1.02+1e-9;
 const origin=[(low[0]+high[0])/2-span/2,(low[1]+high[1])/2-span/2,(low[2]+high[2])/2-span/2],size=half*2,side=Math.round(span/size)+1;
 const cornerValue=new Map<number,number>(),edgeVertex=new Map<string,number>(),positions:number[]=[],triangles:number[]=[];
 const corner=(i:number,j:number,k:number)=>{const key=i+side*(j+side*k);let value=cornerValue.get(key);
  if(value===undefined){value=f(origin[0]+i*size,origin[1]+j*size,origin[2]+k*size);if(value===0)value=1e-12;cornerValue.set(key,value);}return value;};
 const keyOf=(i:number,j:number,k:number)=>i+side*(j+side*k);
 const vertex=(a:number[],b:number[],va:number,vb:number)=>{
  const ka=keyOf(a[0],a[1],a[2]),kb=keyOf(b[0],b[1],b[2]),key=ka<kb?`${ka},${kb}`:`${kb},${ka}`;let index=edgeVertex.get(key);
  if(index===undefined){const t=clamp(va/(va-vb),.001,.999);index=positions.length/3;
   positions.push(origin[0]+(a[0]+(b[0]-a[0])*t)*size,origin[1]+(a[1]+(b[1]-a[1])*t)*size,origin[2]+(a[2]+(b[2]-a[2])*t)*size);edgeVertex.set(key,index);}
  return index;
 };
 // A triangle faces from the inside corner toward the outside one.
 const emit=(a:number,b:number,c:number,inside:number[],outside:number[])=>{
  const ax=positions[a*3],ay=positions[a*3+1],az=positions[a*3+2],ux=positions[b*3]-ax,uy=positions[b*3+1]-ay,uz=positions[b*3+2]-az,vx=positions[c*3]-ax,vy=positions[c*3+1]-ay,vz=positions[c*3+2]-az;
  const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,dot=nx*(outside[0]-inside[0])+ny*(outside[1]-inside[1])+nz*(outside[2]-inside[2]);
  if(dot>=0)triangles.push(a,b,c);else triangles.push(a,c,b);
 };
 for(let at=0;at<centres.length;at+=3){
  const i=Math.round((centres[at]-half-origin[0])/size),j=Math.round((centres[at+1]-half-origin[1])/size),k=Math.round((centres[at+2]-half-origin[2])/size);
  const points=[0,1,2,3,4,5,6,7].map(c=>[i+(c&1),j+(c>>1&1),k+(c>>2&1)]),values=points.map(p=>corner(p[0],p[1],p[2]));
  if(values.every(value=>value>0)||values.every(value=>value<0))continue;
  for(const tet of TETRAHEDRA){
   const inside=tet.filter(c=>values[c]<0),outside=tet.filter(c=>values[c]>0);
   if(!inside.length||!outside.length)continue;
   const cut=(a:number,b:number)=>vertex(points[a],points[b],values[a],values[b]);
   if(inside.length===1||outside.length===1){
    const lone=inside.length===1?inside[0]:outside[0],others=inside.length===1?outside:inside,[a,b,c]=others.map(other=>cut(lone,other));
    emit(a,b,c,points[inside[0]],points[outside[0]]);
   }else{
    const [p,q]=inside,[r,s]=outside,a=cut(p,r),b=cut(p,s),c=cut(q,s),d=cut(q,r);
    emit(a,b,c,points[p],points[r]);emit(a,c,d,points[p],points[r]);
   }
  }
 }
 return {positions:Float32Array.from(positions),triangles:Uint32Array.from(triangles),cells:centres.length/3};
}
