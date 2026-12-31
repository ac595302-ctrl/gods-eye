import {nodeSceneSpecSchema,type NodeSceneSpec} from '../../shared/nodeSceneSpec';
import {fitFrame,fitPositions,seededRandom,type CloudPart,type NodeScene,type Vec3} from './nodeScene';
import {cross,normalize,spreadOrder,thinEvenly} from './sampling';
import {buriedPoints,canOcclude,insideSolid,toPartFrame,type Occluder} from './interiorCulling';
import {MEASURED_FACE_TOLERANCE,measuredFaceCover} from './measuredCover';
import {assemblyTransforms,placeInAssembly,toScene} from './assemblies';
import {analyticShapeInto,transformShapeInPlace} from './surfaceShape';
import {extrudeEdgePoints,outlineOf,filletRadius,roundedCylinderOutline,sampleExtrude,sampleRevolve,sampleRoundedBox} from './profileShapes';
import {meshRimPoints,sampleMesh,textureColour,type DecodedTexture} from './meshSurface';
import {sampleSdf} from './sdfSurface';
import {projectPaint} from './fit/projectionPaint';
import {measurePartContact,type ContactPart} from './partContact';
import type {MeasuredSurface} from '../../shared/measuredSurface';

export type PartSampleCache=Map<string,{signature:string;copies:Array<{position:number[];normal:number[];shape:number[];uv:number[];tint?:number[]}>}>;
/** A measured surface's texture, decoded by the host (the scene worker decodes it before building). */
export type TextureLookup=(texture:NonNullable<MeasuredSurface['texture']>)=>DecodedTexture|undefined;
const byteToLinear=(value:number)=>{const c=Math.min(255,Math.max(0,value))/255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);};
const hexToLinear=(hex:string)=>[1,3,5].map(at=>{const c=parseInt(hex.slice(at,at+2),16)/255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);});
export const SCENE_PALETTE=['#7fd4bd','#7fb6e8','#e89a7c','#c6b1e6','#d8c48f','#9fc7d8','#b7d78b','#e0a8c0','#8fa9e0','#e8c0a0','#6fc2b0','#b0b8c8','#d09a9a','#a0d0e8','#c8c078','#a890d0'];
type Part=NodeSceneSpec['parts'][number];
type Section=NonNullable<Part['sections']>[number];
type Emit=(x:number,y:number,z:number,nx:number,ny:number,nz:number)=>void;

const catmull=(a:number,b:number,c:number,d:number,t:number)=>.5*(2*b+(c-a)*t+(2*a-b*5+c*4-d)*t*t+(3*b-a-c*3+d)*t*t*t);
/** A NACA four-digit thickness curve: a real airfoil section, with a blunt nose and a sharp tail. */
const airfoil=(x:number)=>2*(.2969*Math.sqrt(x)-.126*x-.3516*x*x+.2843*x*x*x-.1036*x*x*x*x);
function profilePoint(section:Section,angle:number):[number,number]{
 const c=Math.cos(angle),s=Math.sin(angle);
 if(section.profile==='airfoil'){const x=(c+1)/2;return [c,Math.sign(s)*airfoil(x)];}
 const power=section.profile==='box'?7:section.power??2;
 return [Math.sign(c)*Math.pow(Math.abs(c),2/power),Math.sign(s)*Math.pow(Math.abs(s),2/power)];
}
/** For a loft's nodes (x, y, z triples): for each axis k, the largest edge radius r_k such that every node lies inside
 * the nodes' bounding box with its edges along axis k rounded by r_k. The renderer trims each disc to those three
 * rounded prisms (see NODE_POINT_FRAGMENT), so a disc on a tight rounded edge no longer pokes past the outline; because
 * every node lies inside them, the trim never cuts the real surface. Computed from the nodes, it fits any loft: the
 * owner's ring bars are lofts stacked through their thickness whose sections swell to round the front and back edges
 * (about 0.17 mm) while their ends round by about 1.3 mm (F-244, exported SCAD, 16 Nov). 0 means that edge stays sharp. */
export function enclosingEdgeRadii(position:ArrayLike<number>):[number,number,number]{
 const count=position.length/3,low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 for(let k=0;k<count;k++)for(let axis=0;axis<3;axis++){const value=position[k*3+axis];if(value<low[axis])low[axis]=value;if(value>high[axis])high[axis]=value;}
 const centre=[0,1,2].map(axis=>(low[axis]+high[axis])/2),half=[0,1,2].map(axis=>(high[axis]-low[axis])/2);
 return [0,1,2].map(along=>{
  const [i,j]=along===0?[1,2]:along===1?[0,2]:[0,1],limit=Math.min(half[i],half[j]);if(!(limit>0)||!count)return 0;
  const encloses=(r:number)=>{for(let k=0;k<count;k++){const di=Math.abs(position[k*3+i]-centre[i])-(half[i]-r),dj=Math.abs(position[k*3+j]-centre[j])-(half[j]-r);
   if(di>0&&dj>0&&di*di+dj*dj>(r*1.001+1e-9)**2)return false;}return true;};
  let inside=0,outside=limit;if(encloses(limit))return limit;
  for(let step=0;step<22;step++){const mid=(inside+outside)/2;if(encloses(mid))inside=mid;else outside=mid;}
  return inside;
 }) as [number,number,number];
}
/** A surface through its cross-sections, smoothed between them. Normals come from its own tangents. */
export function loftPoint(sections:readonly Section[],along:number,angle:number):Vec3{
 const last=sections.length-1,place=along*last,index=Math.min(last-1,Math.floor(place)),t=place-index;
 const pick=(offset:number)=>sections[Math.max(0,Math.min(last,index+offset))];
 const value=(read:(item:Section)=>readonly number[],axis:number)=>catmull(read(pick(-1))[axis],read(pick(0))[axis],read(pick(1))[axis],read(pick(2))[axis],t);
 // The cross-section's profile blends smoothly from one section to the next. It used to switch at the midpoint
 // (t<.5), so neighbouring sections with different roundness or profile stepped the surface at every midpoint: the
 // horizontal bands seen across a lofted face (native check, saved portrait, 25 Nov 2026). At each section (t=0 or 1)
 // the shape is exactly that section's, so CAD export and section-based checks are unchanged.
 const [a0,b0]=profilePoint(pick(0),angle),[a1,b1]=profilePoint(pick(1),angle),blend=t*t*(3-2*t);
 const a=a0+(a1-a0)*blend,b=b0+(b1-b0)*blend;
 const out:Vec3=[0,0,0];
 for(let axis=0;axis<3;axis+=1)out[axis]=value(item=>item.center as number[],axis)+a*value(item=>item.across as number[],axis)+b*value(item=>item.up as number[],axis);
 return out;
}
/** The shape operator inside one loft grid cell: how the interpolated normal turns per unit of surface along
 * the cell's two directions, solved in the tangent plane (dn = S dp) and symmetrised. */
function gridShape(grid:Float64Array,corner:Float32Array,p:number,q:number,r:number,w:number,u:number,v:number,n:readonly number[],normalLength:number,out:number[]):number[]{
 const du=(a:ArrayLike<number>,axis:number)=>(1-v)*(a[q+axis]-a[p+axis])+v*(a[w+axis]-a[r+axis]),dv=(a:ArrayLike<number>,axis:number)=>(1-u)*(a[r+axis]-a[p+axis])+u*(a[w+axis]-a[q+axis]);
 const pux=du(grid,0),puy=du(grid,1),puz=du(grid,2),pvx=dv(grid,0),pvy=dv(grid,1),pvz=dv(grid,2);
 const nux=du(corner,0)/normalLength,nuy=du(corner,1)/normalLength,nuz=du(corner,2)/normalLength,nvx=dv(corner,0)/normalLength,nvy=dv(corner,1)/normalLength,nvz=dv(corner,2)/normalLength;
 // A tangent basis t1, t2 at n.
 const [nx,ny,nz]=n,big=Math.abs(nx)<.9;let t1x=big?0:-nz,t1y=big?nz:0,t1z=big?-ny:nx;const l=Math.hypot(t1x,t1y,t1z)||1;t1x/=l;t1y/=l;t1z/=l;
 const t2x=ny*t1z-nz*t1y,t2y=nz*t1x-nx*t1z,t2z=nx*t1y-ny*t1x;
 const a11=pux*t1x+puy*t1y+puz*t1z,a21=pux*t2x+puy*t2y+puz*t2z,a12=pvx*t1x+pvy*t1y+pvz*t1z,a22=pvx*t2x+pvy*t2y+pvz*t2z,det=a11*a22-a12*a21;
 if(Math.abs(det)<1e-18){out[0]=out[1]=out[2]=out[3]=out[4]=out[5]=0;return out;}
 const b11=nux*t1x+nuy*t1y+nuz*t1z,b21=nux*t2x+nuy*t2y+nuz*t2z,b12=nvx*t1x+nvy*t1y+nvz*t1z,b22=nvx*t2x+nvy*t2y+nvz*t2z,i11=a22/det,i12=-a12/det,i21=-a21/det,i22=a11/det;
 const s11=b11*i11+b12*i21,s12=b11*i12+b12*i22,s21=b21*i11+b22*i21,s22=b21*i12+b22*i22,m=(s12+s21)/2;
 out[0]=s11*t1x*t1x+2*m*t1x*t2x+s22*t2x*t2x;out[1]=s11*t1y*t1y+2*m*t1y*t2y+s22*t2y*t2y;out[2]=s11*t1z*t1z+2*m*t1z*t2z+s22*t2z*t2z;
 out[3]=s11*t1x*t1y+m*(t1x*t2y+t2x*t1y)+s22*t2x*t2y;out[4]=s11*t1x*t1z+m*(t1x*t2z+t2x*t1z)+s22*t2x*t2z;out[5]=s11*t1y*t1z+m*(t1y*t2z+t2y*t1z)+s22*t2y*t2z;
 return out;
}
/** A loft is first turned into a fine grid of small patches. Picking patches by area then gives an even surface, far faster than asking the curve for each dot. */
/** Samples a loft's surface. Returns how to read a sample's exact curvature afterwards, so curvature is only
 * worked out for the samples kept after thinning. */
function sampleLoft(part:Part,candidates:number,random:()=>number,emit:Emit):(sample:number,out:number[])=>void{
 const sections=part.sections!,rows=Math.min(240,Math.max(sections.length*6,Math.ceil(Math.sqrt(candidates)/1.5))),columns=Math.min(180,Math.max(24,Math.ceil(Math.sqrt(candidates)/1.5)));
 const grid=new Float64Array((rows+1)*(columns+1)*3),at=(row:number,column:number)=>(row*(columns+1)+column)*3;
 for(let row=0;row<=rows;row+=1)for(let column=0;column<=columns;column+=1){const point=loftPoint(sections,row/rows,column/columns*Math.PI*2);grid.set(point,at(row,column));}
 const cells=rows*columns,running=new Float64Array(cells),faces=new Float32Array(cells*3);let total=0;
 for(let row=0;row<rows;row+=1){
  const a0=at(row,0),b0=at(row+1,0),middle:Vec3=[0,0,0];
  for(let column=0;column<columns;column+=1)for(let axis=0;axis<3;axis+=1)middle[axis]+=(grid[a0+column*3+axis]+grid[b0+column*3+axis])/(2*columns);
  for(let column=0;column<columns;column+=1){
   const p=at(row,column),q=at(row,column+1),r=at(row+1,column),along:Vec3=[grid[r]-grid[p],grid[r+1]-grid[p+1],grid[r+2]-grid[p+2]],around:Vec3=[grid[q]-grid[p],grid[q+1]-grid[p+1],grid[q+2]-grid[p+2]];
   const raw=cross(around,along),area=Math.hypot(raw[0],raw[1],raw[2]);total+=area;const cell=row*columns+column;running[cell]=total;
   let normal=normalize(raw);if(normal[0]*(grid[p]-middle[0])+normal[1]*(grid[p+1]-middle[1])+normal[2]*(grid[p+2]-middle[2])<0)normal=[-normal[0],-normal[1],-normal[2]];
   faces.set(normal,cell*3);
  }
 }
 // Smooth normals: each grid corner averages the cells around it (the seam column wraps), and a dot takes the
 // blend of its cell's four corners, as a smooth-shaded mesh does. One flat normal per cell shaded every
 // lofted body (a duck, a hand, a fuselage) as visible facets.
 const corner=new Float32Array((rows+1)*(columns+1)*3);
 const cellOf:number[]=[],cellU:number[]=[],cellV:number[]=[];
 for(let row=0;row<rows;row+=1)for(let column=0;column<columns;column+=1){const cell=(row*columns+column)*3;
  for(const [r,c] of [[row,column],[row,column+1],[row+1,column],[row+1,column+1]]){const at=(r*(columns+1)+c)*3;for(let axis=0;axis<3;axis++)corner[at+axis]+=faces[cell+axis];}}
 for(let row=0;row<=rows;row+=1){const first=(row*(columns+1))*3,last=(row*(columns+1)+columns)*3;
  for(let axis=0;axis<3;axis++){const sum=corner[first+axis]+corner[last+axis];corner[first+axis]=sum;corner[last+axis]=sum;}}
 for(let at=0;at<corner.length;at+=3){const length=Math.hypot(corner[at],corner[at+1],corner[at+2])||1;corner[at]/=length;corner[at+1]/=length;corner[at+2]/=length;}
 // Closed end faces share the same area-weighted sample budget as the side wall. A fixed 4% per cap
 // starved thin plates/emblems whose caps account for nearly their entire surface.
 const caps=part.capped?[0,1].map(end=>{
  const section=sections[end?sections.length-1:0],next=sections[end?sections.length-2:1],basis=cross(section.across as Vec3,section.up as Vec3),basisArea=Math.hypot(...basis),outward=normalize(basis);
  const toward=(section.center as Vec3).map((value,k)=>value-(next.center[k] as number)),sign=outward.reduce((sum,value,k)=>sum+value*toward[k],0)<0?-1:1;
  const polygon=Array.from({length:columns},(_,i)=>profilePoint(section,i/columns*Math.PI*2)),areas:number[]=[];let area=0;
  for(let i=0;i<columns;i++){const a=polygon[i],b=polygon[(i+1)%columns];area+=Math.abs(a[0]*b[1]-a[1]*b[0])*basisArea*.5;areas.push(area);}
  return {section,normal:outward.map(value=>value*sign),polygon,areas,area};
 }):[];
 const wholeArea=total+caps.reduce((sum,cap)=>sum+cap.area,0);
 for(let index=0;index<candidates;index+=1){
  const pick=random()*wholeArea;
  if(pick>=total&&caps.length){
   const cap=pick-total<caps[0].area?caps[0]:caps[1],choice=random()*cap.area;let low=0,high=columns-1;
   while(low<high){const middle=(low+high)>>1;if(cap.areas[middle]<choice)low=middle+1;else high=middle;}
   const first=cap.polygon[low],next=cap.polygon[(low+1)%columns],r=Math.sqrt(random()),mix=random(),a=r*(first[0]*(1-mix)+next[0]*mix),b=r*(first[1]*(1-mix)+next[1]*mix),section=cap.section;
   cellOf.push(-1);cellU.push(0);cellV.push(0);
   const position=(section.center as Vec3).map((value,k)=>value+a*(section.across[k] as number)+b*(section.up[k] as number));
   emit(position[0],position[1],position[2],cap.normal[0],cap.normal[1],cap.normal[2]);continue;
  }
  let low=0,high=cells-1;
  while(low<high){const middle=(low+high)>>1;if(running[middle]<pick)low=middle+1;else high=middle;}
  const row=Math.floor(low/columns),column=low%columns,u=random(),v=random(),p=at(row,column),q=at(row,column+1),r=at(row+1,column),w=at(row+1,column+1),m=(axis:number)=>(grid[p+axis]*(1-u)+grid[q+axis]*u)*(1-v)+(grid[r+axis]*(1-u)+grid[w+axis]*u)*v;
  const n=(axis:number)=>(corner[p+axis]*(1-u)+corner[q+axis]*u)*(1-v)+(corner[r+axis]*(1-u)+corner[w+axis]*u)*v,nx=n(0),ny=n(1),nz=n(2),length=Math.hypot(nx,ny,nz);
  cellOf.push(low);cellU.push(u);cellV.push(v);
  if(length>1e-6)emit(m(0),m(1),m(2),nx/length,ny/length,nz/length);else emit(m(0),m(1),m(2),faces[low*3],faces[low*3+1],faces[low*3+2]);
 }
 return (sample,out)=>{
  if(sample>=cellOf.length||cellOf[sample]<0){for(let k=0;k<6;k++)out[k]=0;return;}
  const low=cellOf[sample],u=cellU[sample],v=cellV[sample],row=Math.floor(low/columns),column=low%columns,p=at(row,column),q=at(row,column+1),r=at(row+1,column),w=at(row+1,column+1);
  const n=(axis:number)=>(corner[p+axis]*(1-u)+corner[q+axis]*u)*(1-v)+(corner[r+axis]*(1-u)+corner[w+axis]*u)*v,nx=n(0),ny=n(1),nz=n(2),length=Math.hypot(nx,ny,nz);
  if(length<=1e-6){for(let k=0;k<6;k++)out[k]=0;return;}
  gridShape(grid,corner,p,q,r,w,u,v,[nx/length,ny/length,nz/length],length,out);
 };
}
/** Dots on a shape's surface in its own frame, with the direction that surface faces. */
function sampleShape(part:Part,candidates:number,random:()=>number,emit:Emit){
 if(part.shape==='revolve'){sampleRevolve(outlineOf(part),candidates,random,emit);return;}
 if(part.shape==='extrude'){sampleExtrude(outlineOf(part),(part.size as Vec3)[1],candidates,random,emit);return;}
 const fillet=filletRadius(part);
 if(fillet>0&&part.shape==='box'){sampleRoundedBox(part.size as Vec3,fillet,candidates,random,emit);return;}
 if(fillet>0&&part.shape==='cylinder'){const {outline,radius}=roundedCylinderOutline(part),[sx,,sz]=part.size as Vec3;sampleRevolve(outline,candidates,random,emit,sx/(2*radius),sz/(2*radius));return;}
 const [sx,sy,sz]=part.size as Vec3,unit=(x:number,y:number,z:number,a:number,b:number,c:number)=>{const n=normalize([a,b,c]);emit(x,y,z,n[0],n[1],n[2]);};
 for(let index=0;index<candidates;index+=1){
  const angle=random()*Math.PI*2,c=Math.cos(angle),s=Math.sin(angle);
  switch(part.shape){
   case 'sphere':{const z=random()*2-1,r=Math.sqrt(1-z*z);unit(r*c*sx/2,z*sy/2,r*s*sz/2,r*c/Math.max(sx,1e-6),z/Math.max(sy,1e-6),r*s/Math.max(sz,1e-6));break;}
   case 'box':{
    const areas=[sx*sy,sx*sy,sy*sz,sy*sz,sx*sz,sx*sz],total=areas.reduce((sum,value)=>sum+value,0)||1;
    let pick=random()*total,face=0;while(face<5&&pick>areas[face]){pick-=areas[face];face+=1;}
    const u=random()-.5,v=random()-.5;
    if(face<2)unit(u*sx,v*sy,(face?1:-1)*sz/2,0,0,face?1:-1);
    else if(face<4)unit((face===3?1:-1)*sx/2,u*sy,v*sz,face===3?1:-1,0,0);
    else unit(u*sx,(face===5?1:-1)*sy/2,v*sz,0,face===5?1:-1,0);
    break;
   }
   case 'plane':unit((random()-.5)*sx,0,(random()-.5)*sz,0,1,0);break;
   case 'disc':{const r=Math.sqrt(random());unit(r*c*sx/2,0,r*s*sz/2,0,1,0);break;}
   case 'cylinder':{
    const side=Math.PI*(sx+sz)/2*sy,cap=Math.PI*sx*sz/4;
    if(random()*(side+2*cap)<side)unit(c*sx/2,(random()-.5)*sy,s*sz/2,c/Math.max(sx,1e-6),0,s/Math.max(sz,1e-6));
    else{const r=Math.sqrt(random()),up=random()<.5?-1:1;unit(r*c*sx/2,up*sy/2,r*s*sz/2,0,up,0);}
    break;
   }
   case 'cone':{const t=Math.sqrt(random());unit(t*c*sx/2,sy/2-t*sy,t*s*sz/2,c,Math.max(sx,sz)/2/Math.max(sy,1e-6),s);break;}
   case 'torus':{const tube=random()*Math.PI*2,minor=sy/2,major=Math.max(sx,sz)/2-minor,scaleX=sx/Math.max(sx,sz,1e-9),scaleZ=sz/Math.max(sx,sz,1e-9);unit((major+minor*Math.cos(tube))*c*scaleX,minor*Math.sin(tube),(major+minor*Math.cos(tube))*s*scaleZ,Math.cos(tube)*c/scaleX,Math.sin(tube),Math.cos(tube)*s/scaleZ);break;}
   case 'capsule':{
    const radius=Math.max(sx,sz)/2,straight=Math.max(0,sy-2*radius),side=2*Math.PI*radius*straight,caps=4*Math.PI*radius*radius;
    // True normals of an elliptical section (circular when sx = sz), so shading and curvature agree.
    if(random()*(side+caps)<side)unit(c*sx/2,(random()-.5)*straight,s*sz/2,c/Math.max(sx,1e-6),0,s/Math.max(sz,1e-6));
    else{const z=random()*2-1,r=Math.sqrt(1-z*z),up=z>=0?1:-1;unit(r*c*sx/2,z*radius+up*straight/2,r*s*sz/2,r*c/Math.max(sx,1e-6),z/Math.max(2*radius,1e-6),r*s/Math.max(sz,1e-6));}
    break;
   }
   default:break;
  }
 }
}
function rotate([x,y,z]:Vec3,rotation?:Vec3):Vec3{
 if(!rotation)return [x,y,z];
 const [ax,ay,az]=rotation.map(value=>value*Math.PI/180);
 let y1=y*Math.cos(ax)-z*Math.sin(ax),z1=y*Math.sin(ax)+z*Math.cos(ax),x1=x*Math.cos(ay)+z1*Math.sin(ay);
 z1=-x*Math.sin(ay)+z1*Math.cos(ay);
 const x2=x1*Math.cos(az)-y1*Math.sin(az);y1=x1*Math.sin(az)+y1*Math.cos(az);x1=x2;
 return [x1,y1,z1];
}
/** Evenly spaced along a route: a line wants regular steps, not scatter. */
function alongPath(path:Vec3[],count:number,emit:Emit){
 let total=0;const lengths=path.slice(1).map((point,index)=>{const length=Math.hypot(point[0]-path[index][0],point[1]-path[index][1],point[2]-path[index][2]);total+=length;return length;});
 for(let index=0;index<count;index+=1){
  let pick=(index+.5)/count*total,segment=0;while(segment<lengths.length-1&&pick>lengths[segment]){pick-=lengths[segment];segment+=1;}
  const t=lengths[segment]?pick/lengths[segment]:0,from=path[segment],to=path[segment+1];
  emit(from[0]+(to[0]-from[0])*t,from[1]+(to[1]-from[1])*t,from[2]+(to[2]-from[2])*t,0,0,0);
 }
}
/** Dots evenly spaced along the open ends of an uncapped loft, on the surface itself. Without them
 * the edge is wherever the random surface dots happened to land, and reads as ragged. */
export function loftRimPoints(part:Part,count:number):{position:number[];normal:number[]}{
 const sections=part.sections!,position:number[]=[],normal:number[]=[];
 if(sections.length>=2&&count>=48&&sections.some(section=>section.profile==='airfoil'))airfoilEdges(part,count,position,normal);
 if(part.capped||sections.length<2||count<48)return {position,normal};
 // Rough area and end perimeters give the dot spacing this part will have.
 const rows=Math.max(8,sections.length*4),steps=48;let area=0;
 const perimeter=(along:number)=>{let length=0,previous=loftPoint(sections,along,0);for(let i=1;i<=steps;i++){const next=loftPoint(sections,along,i/steps*Math.PI*2);length+=Math.hypot(next[0]-previous[0],next[1]-previous[1],next[2]-previous[2]);previous=next;}return length;};
 for(let row=0;row<rows;row++)area+=(perimeter(row/rows)+perimeter((row+1)/rows))/2*Math.hypot(...([0,1,2].map(axis=>loftPoint(sections,(row+1)/rows,0)[axis]-loftPoint(sections,row/rows,0)[axis]) as Vec3));
 const spacing=Math.sqrt(Math.max(area,1e-12)/count);
 for(const along of [0,1]){
  const ring=Math.min(Math.floor(count*.08),Math.max(8,Math.round(perimeter(along)/spacing)));
  const inward=along?-1e-3:1e-3,centre=loftPoint(sections,along,0).map((_,axis)=>[0,1,2,3].reduce((sum,k)=>sum+loftPoint(sections,along,k*Math.PI/2)[axis],0)/4);
  for(let i=0;i<ring;i++){
   const angle=i/ring*Math.PI*2,at=loftPoint(sections,along,angle),side=loftPoint(sections,along,angle+1e-3),inner=loftPoint(sections,along+inward,angle);
   let n=normalize(cross([side[0]-at[0],side[1]-at[1],side[2]-at[2]],[inner[0]-at[0],inner[1]-at[1],inner[2]-at[2]]));
   if(n[0]*(at[0]-centre[0])+n[1]*(at[1]-centre[1])+n[2]*(at[2]-centre[2])<0)n=[-n[0],-n[1],-n[2]];
   position.push(...at);normal.push(...n);
  }
 }
 return {position,normal};
}
/** A wing, fin or blade (airfoil sections) is so thin at its leading and trailing edges that the dots there face
 * forward and are seen edge-on from the side, leaving a staircase outline. Dots evenly spaced along both edges, one
 * facing each side (the sections' up direction), draw them as straight crisp lines. At most 10% of the part's dots. */
function airfoilEdges(part:Part,count:number,position:number[],normal:number[]){
 const sections=part.sections!,steps=48;let span=0,previous=loftPoint(sections,0,Math.PI);
 for(let i=1;i<=steps;i++){const next=loftPoint(sections,i/steps,Math.PI);span+=Math.hypot(next[0]-previous[0],next[1]-previous[1],next[2]-previous[2]);previous=next;}
 // Spacing from the wing's area (two skins, chord times span).
 const chord=Math.hypot(...([0,1,2].map(axis=>loftPoint(sections,.5,0)[axis]-loftPoint(sections,.5,Math.PI)[axis]) as Vec3)),spacing=Math.sqrt(Math.max(2*chord*span,1e-12)/count);
 // Edge discs project narrower than the skin discs. Spend the existing rim budget at roughly half the skin pitch.
 const perEdge=Math.max(4,Math.min(Math.floor(count*.025),Math.round(2*span/spacing)));
 for(const angle of [Math.PI,0])for(let i=0;i<perEdge;i++){
  const along=(i+.5)/perEdge,at=loftPoint(sections,along,angle),middle=loftPoint(sections,along,Math.PI/2).map((value,axis)=>(value+loftPoint(sections,along,Math.PI*1.5)[axis])/2);
  // Each side takes the skin's own normal a little behind the edge, so the edge shades like the surface it closes.
  for(const offset of [.3,-.3]){const a=angle+offset,p=loftPoint(sections,along,a),da=loftPoint(sections,along,a+1e-3),dl=loftPoint(sections,Math.min(1,along+1e-3),a);
   let n=normalize(cross([da[0]-p[0],da[1]-p[1],da[2]-p[2]],[dl[0]-p[0],dl[1]-p[1],dl[2]-p[2]]));
   if(n[0]*(p[0]-middle[0])+n[1]*(p[1]-middle[1])+n[2]*(p[2]-middle[2])<0)n=[-n[0],-n[1],-n[2]];
   position.push(...at);normal.push(...n);}
 }
}
/** Dots evenly spaced along a box's 12 edges and a cylinder's two rims (part frame), so small flat parts
 * (bars, plates, coins, emblems) keep crisp outlines instead of edges wherever random samples landed.
 * At most 15% of the part's dots; the rest still cover the faces. */
export function primitiveEdgePoints(part:Part,count:number):{position:number[];normal:number[]}{
 const position:number[]=[],normal:number[]=[];if(count<48)return {position,normal};
 const [sx,sy,sz]=part.size as Vec3,budget=Math.floor(count*.15);
 if(part.shape==='box'){
  const area=2*(sx*sy+sy*sz+sx*sz),spacing=Math.sqrt(Math.max(area,1e-12)/count);
  const edges:Array<[Vec3,Vec3,Vec3]>=[];// from, to, outward normal (sum of the two faces)
  for(const a of [-1,1])for(const b of [-1,1]){
   edges.push([[-sx/2,a*sy/2,b*sz/2],[sx/2,a*sy/2,b*sz/2],[0,a,b]]);
   edges.push([[a*sx/2,-sy/2,b*sz/2],[a*sx/2,sy/2,b*sz/2],[a,0,b]]);
   edges.push([[a*sx/2,b*sy/2,-sz/2],[a*sx/2,b*sy/2,sz/2],[a,b,0]]);
  }
  const total=edges.reduce((sum,[from,to])=>sum+Math.hypot(to[0]-from[0],to[1]-from[1],to[2]-from[2]),0),step=Math.max(spacing,total/Math.max(1,budget));
  if(budget<24)return {position,normal};// too few dots for two per edge: the faces alone
  for(const [from,to,out] of edges){const length=Math.hypot(to[0]-from[0],to[1]-from[1],to[2]-from[2]),n=Math.max(2,Math.floor(length/step)),facing=normalize(out);
   for(let i=0;i<n;i++){const t=(i+.5)/n;position.push(from[0]+(to[0]-from[0])*t,from[1]+(to[1]-from[1])*t,from[2]+(to[2]-from[2])*t);normal.push(...facing);}}
 }else if(part.shape==='cylinder'){
  const side=Math.PI*(sx+sz)/2*sy,cap=Math.PI*sx*sz/4,spacing=Math.sqrt(Math.max(side+2*cap,1e-12)/count);
  const perimeter=Math.PI*(sx+sz)/2,n=Math.max(8,Math.min(Math.floor(budget/2),Math.round(perimeter/spacing)));
  for(const up of [-1,1])for(let i=0;i<n;i++){const angle=i/n*Math.PI*2,c=Math.cos(angle),s=Math.sin(angle);position.push(c*sx/2,up*sy/2,s*sz/2);normal.push(...normalize([c,up,s]));}
 }
 return {position,normal};
}
/** A signed-distance part's surface candidates, sampled once per part and reused by its repeated and mirrored
 * copies (each copy is the same surface, placed differently), so a costly tree is evaluated once. */
type SdfSamples={position:Float64Array;normal:Float64Array;shapeOf:(sample:number,out:number[])=>void};
const sdfSamples=new WeakMap<Part,Map<number,SdfSamples>>();
function sdfCandidates(part:Part,candidates:number,random:()=>number):SdfSamples{
 const byCount=sdfSamples.get(part)||new Map<number,SdfSamples>();sdfSamples.set(part,byCount);
 const cached=byCount.get(candidates);if(cached)return cached;
 const position:number[]=[],normal:number[]=[];
 const {shapeOf}=sampleSdf(part,candidates,random,(x,y,z,nx,ny,nz)=>{position.push(x,y,z);normal.push(nx,ny,nz);});
 const samples={position:Float64Array.from(position),normal:Float64Array.from(normal),shapeOf:(sample:number,out:number[])=>shapeOf(sample,out,0)};
 byCount.set(candidates,samples);return samples;
}

/** One copy of a part: more candidates than wanted, thinned so the dots end up evenly spaced. */
function samplePart(part:Part,random:()=>number,outPosition:number[],outNormal:number[],outShape:number[],outUv:number[]=[],outTint:number[]=[]){
 const rawP:number[]=[],rawN:number[]=[],emit:Emit=(x,y,z,nx,ny,nz)=>{rawP.push(x,y,z);rawN.push(nx,ny,nz);};let loftShape:((sample:number,out:number[])=>void)|null=null;
 let mesh:ReturnType<typeof sampleMesh>|null=null;
 const even=part.count>=24;
 if(part.shape==='path')alongPath(part.path as Vec3[],part.count,emit);
 else if(part.shape==='helix'){const [radius,length,turns]=part.size as Vec3;for(let index=0;index<part.count;index+=1){const t=part.count>1?index/(part.count-1):0,turn=t*turns*Math.PI*2;emit(Math.cos(turn)*radius,(t-.5)*length,Math.sin(turn)*radius,0,0,0);}}
 else if(part.shape==='loft')loftShape=sampleLoft(part,even?part.count*2:part.count,random,emit);
 else if(part.shape==='mesh'){mesh=sampleMesh(part,even?part.count*2:part.count,random,emit);loftShape=mesh.shapeOf;}
 else if(part.shape==='sdf'){const sdf=sdfCandidates(part,even?part.count*2:part.count,random);for(let at=0;at<sdf.position.length;at+=3)emit(sdf.position[at],sdf.position[at+1],sdf.position[at+2],sdf.normal[at],sdf.normal[at+1],sdf.normal[at+2]);loftShape=sdf.shapeOf;}
 else sampleShape(part,even?part.count*2:part.count,random,emit);
 // An open loft spends a few of its dots on clean rims; the rest cover the surface as before.
 const meshRim=part.shape==='mesh'&&even?meshRimPoints(part,part.count):null;
 const rim=meshRim?meshRim:part.shape==='loft'&&even?loftRimPoints(part,part.count):(part.shape==='box'||part.shape==='cylinder')&&even&&!filletRadius(part)?primitiveEdgePoints(part,part.count):part.shape==='extrude'&&even?extrudeEdgePoints(outlineOf(part),(part.size as Vec3)[1],part.count):{position:[],normal:[]},surfaceCount=part.count-rim.position.length/3;
 // A path or helix is made in order along its line: spread that order, so any prefix covers the whole line (level of detail).
 const ordered=part.shape==='path'||part.shape==='helix',taken=Math.min(part.count,rawP.length/3);
 const keep=even&&!ordered?thinEvenly(rawP,surfaceCount):ordered?spreadOrder(taken):Int32Array.from({length:taken},(_,index)=>index);
 for(let index=0;index<rim.position.length;index+=3){rawP.push(rim.position[index],rim.position[index+1],rim.position[index+2]);rawN.push(rim.normal[index],rim.normal[index+1],rim.normal[index+2]);}
 const scratch=[0,0,0,0,0,0],rimStart=(rawP.length-rim.position.length)/3,axes=part.rotate?[rotate([1,0,0],part.rotate as Vec3),rotate([0,1,0],part.rotate as Vec3),rotate([0,0,1],part.rotate as Vec3)]:null;
 // Edge dots are spread through the surface dots, not appended: the renderer's level of detail keeps a prefix of each
 // part, and a prefix must keep its share of crisp edges as well as of surface.
 // The edge dots themselves are made in order around each edge, so they are taken in a spread order too: a prefix
 // then has dots on every edge and rim, not only the first ones.
 const rimCount=rim.position.length/3,rimSpread=spreadOrder(rimCount),order:number[]=[];
 for(let k=0,r=0;k<keep.length||r<rimCount;){if(r<rimCount&&(k>=keep.length||(r+1)/(rimCount+1)<=(k+1)/(keep.length+1))){order.push(rimStart+rimSpread[r++]);}else order.push(keep[k++]);}
 for(const index of order){
  const place=rotate([rawP[index*3],rawP[index*3+1],rawP[index*3+2]],part.rotate as Vec3|undefined),facing=rotate([rawN[index*3],rawN[index*3+1],rawN[index*3+2]],part.rotate as Vec3|undefined);
  if(mesh){const uv=index<rimStart?mesh.uvOf(index):meshRim?.uv.length?[meshRim.uv[(index-rimStart)*2],meshRim.uv[(index-rimStart)*2+1]]:null;outUv.push(uv?uv[0]:NaN,uv?uv[1]:NaN);const own=index<rimStart?mesh.tintOf(index):null;if(own)outTint.push(own[0],own[1],own[2],own[3]);}
  outPosition.push(place[0]+(part.shape==='loft'||part.shape==='path'?0:(part.at[0] as number)),place[1]+(part.shape==='loft'||part.shape==='path'?0:(part.at[1] as number)),place[2]+(part.shape==='loft'||part.shape==='path'?0:(part.at[2] as number)));
  outNormal.push(facing[0],facing[1],facing[2]);
  // Exact curvature: lofts carry it from their grid; other surfaces from their own geometry; then the part's rotation.
  const at=outShape.length;outShape.push(0,0,0,0,0,0);
  if(loftShape){loftShape(index,scratch);for(let k=0;k<6;k++)outShape[at+k]=scratch[k];}
  else if(part.shape!=='path'&&part.shape!=='helix')analyticShapeInto(part,rawP[index*3],rawP[index*3+1],rawP[index*3+2],rawN[index*3],rawN[index*3+1],rawN[index*3+2],outShape,at);
  if(axes)transformShapeInPlace(outShape,at,axes);
 }
}

/** Gaussian (soft) parts: pull each surface sample a random depth inward along its normal, mostly near the
 * surface, so the translucent splats read as a volume (a cloud, a canopy) rather than a hollow skin. */
export function fillSoftLayer(position:number[],normal:number[],random:()=>number){
 if(position.length<6)return;
 const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 for(let index=0;index<position.length;index+=3)for(let axis=0;axis<3;axis++){low[axis]=Math.min(low[axis],position[index+axis]);high[axis]=Math.max(high[axis],position[index+axis]);}
 const extents=[0,1,2].map(axis=>high[axis]-low[axis]).filter(value=>value>1e-6);if(!extents.length)return;
 const depth=Math.min(...extents)*.28;
 for(let index=0;index<position.length;index+=3){const t=random(),inward=t*t*depth;
  for(let axis=0;axis<3;axis++)position[index+axis]-=normal[index+axis]*inward;}
}

/** Applies cut parts to the as-built view: hides material inside any cut, keeps a cut's surface only inside
 * material (flipping its normal to face into the hole), and hides the cut's surface elsewhere. */
export function carveCuts(positions:number[],normals:number[],owners:number[],material:readonly Occluder[],cutters:readonly Occluder[],base:Uint8Array|null,shapes?:Float32Array){
 const hidden=base?Uint8Array.from(base):new Uint8Array(owners.length),cutOwners=new Set(cutters.map(cut=>cut.owner));
 const inside=(solids:readonly Occluder[],index:number)=>{const x=positions[index*3],y=positions[index*3+1],z=positions[index*3+2];
  return solids.some(solid=>x>=solid.low[0]&&x<=solid.high[0]&&y>=solid.low[1]&&y<=solid.high[1]&&z>=solid.low[2]&&z<=solid.high[2]&&solid.owner!==owners[index]&&insideSolid(solid.part,toPartFrame([x,y,z],solid),Math.max(solid.high[0]-solid.low[0],solid.high[1]-solid.low[1],solid.high[2]-solid.low[2])*.002));};
 for(let index=0;index<owners.length;index++){
  if(cutOwners.has(owners[index])){
   if(inside(material,index)){hidden[index]=0;for(let axis=0;axis<3;axis++)normals[index*3+axis]*=-1;if(shapes&&index*6<shapes.length)for(let k=0;k<6;k++)shapes[index*6+k]*=-1;}else hidden[index]=1;
  }else if(inside(cutters,index))hidden[index]=1;
 }
 return hidden;
}

/** Expands a validated spec. A claim to rest on data only stands if every point cites evidence actually
 * supplied; otherwise the scene is shown as an illustration, whatever the model said. */
/** checkContact: measure which pieces of an object construct touch nothing (partContact.ts); only the finished build
 * of a model run asks, so streamed chunks and rebuilds skip it. */
export function buildSceneFromSpec(spec:NodeSceneSpec,{evidenceIds=new Set<string>(),model,sourceCoordinates=false,sampleCache,sampleRandom,textureOf,checkContact=false}:{evidenceIds?:ReadonlySet<string>;model?:string;sourceCoordinates?:boolean;sampleCache?:PartSampleCache;sampleRandom?:()=>number;textureOf?:TextureLookup;checkContact?:boolean}={}):NodeScene{
 const random=sampleRandom||seededRandom(20261101),parts:CloudPart[]=[],owners:string[]=[],partOf:number[]=[],built:number[]=[],faces:number[]=[];
 // What each cloud part is to the contact check: a solid or surface, a drawn line, or neither (a hole, a marker point).
 const contactParts:ContactPart[]=[];
 const palette=new Map(spec.groups.map((group,index)=>[group.id,group.color||SCENE_PALETTE[index%SCENE_PALETTE.length]]));
 const cited=spec.points.filter(item=>item.evidenceId&&evidenceIds.has(item.evidenceId)).length;
 const dataBacked=spec.basis.kind==='data'&&!spec.parts.length&&spec.points.length>0&&cited===spec.points.length;
 const copyCounters=new Map<string,number>(),signatures=new Map<Part,string>(),softGroups=new Set(spec.groups.filter(group=>group.material==='soft').map(group=>group.id)),volumeGroups=new Set(spec.groups.filter(group=>group.material==='soft'||group.material==='emissive').map(group=>group.id));
 const materials=new Map(spec.groups.map(group=>[group.id,group.material])),occluders:Occluder[]=[],cutters:Occluder[]=[];
 // Assemblies place groups of parts, points and strokes as one; members are written in the assembly's coordinates.
 const assemblies=assemblyTransforms(spec.assemblies),assemblyOf=(id?:string)=>id?assemblies.get(id):undefined;
 // Per-node colour from a measured surface's texture (r, g, b in linear light; NaN where the part's colour applies),
 // and the measured faces placed in the scene (their nodes and the frame that places them).
 // Only textured measured parts hold colours, so a scene without one carries no per-node colour array at all.
 const tintRanges:Array<{first:number;values:Float32Array}>=[];
 const reliefs:Array<{part:Part;owner:number;first:number;end:number;move:Vec3;turn:Vec3;copy:number;flipAxis:number}>=[];
 // Each surface node's exact shape operator (6 values), filled as parts are placed; points and strokes stay flat.
 const curved=new Float32Array(spec.parts.reduce((sum,part)=>sum+part.count*(part.repeat?.times||1)*(part.mirror?2:1),0)*6);
 const addCopy=(part:Part,label:string,place:(position:number[],normal:number[],shape:number[])=>void,frame?:Omit<Occluder,'part'|'low'|'high'|'owner'>)=>{
  const copy=copyCounters.get(part.id)||0;copyCounters.set(part.id,copy+1);
  let signature=signatures.get(part);if(!signature){signature=JSON.stringify(part);signatures.set(part,signature);}let entry=sampleCache?.get(part.id);
  if(sampleCache&&entry?.signature!==signature){entry={signature,copies:[]};sampleCache.set(part.id,entry);}
  const cached=entry?.copies[copy],position:number[]=cached?[...cached.position]:[],normal:number[]=cached?[...cached.normal]:[],shape:number[]=cached?[...cached.shape]:[],uv:number[]=cached?cached.uv:[],own:number[]=cached?.tint||[];
  if(!cached){samplePart(part,random,position,normal,shape,uv,own);if(softGroups.has(part.group))fillSoftLayer(position,normal,random);if(entry)entry.copies[copy]={position:[...position],normal:[...normal],shape:[...shape],uv,tint:own};}place(position,normal,shape);
  const inAssembly=assemblyOf(part.assembly);if(inAssembly)placeInAssembly(inAssembly,position,normal,shape);
  // A textured measured surface colours each of its dots from its texture; every other dot keeps its part's colour.
  const texture=part.shape==='mesh'&&part.mesh?.texture&&uv.length?textureOf?.(part.mesh.texture):undefined,first=built.length/3;
  if(texture){const values=new Float32Array(position.length).fill(NaN),scratch=[0,0,0];
   // Dots off the texture (an estimated completion such as the skull) take the surface's own skin tone, which the
   // texture's edges fade to, so the colour runs on without a line.
   const tone=part.mesh?.tone?hexToLinear(part.mesh.tone):null;
   for(let index=0,count=position.length/3;index<count;index++){
    if(own.length===count*4){const share=own[index*4+3];textureColour(texture,uv[index*2],uv[index*2+1],scratch);
     for(let channel=0;channel<3;channel++)scratch[channel]=scratch[channel]*share+byteToLinear(own[index*4+channel])*(1-share);}
    else if(Number.isFinite(uv[index*2]))textureColour(texture,uv[index*2],uv[index*2+1],scratch);else if(tone){scratch[0]=tone[0];scratch[1]=tone[1];scratch[2]=tone[2];}else continue;
    values[index*3]=scratch[0];values[index*3+1]=scratch[1];values[index*3+2]=scratch[2];}
   tintRanges.push({first,values});}
  if(part.shape==='mesh'&&part.mesh?.kind==='face'&&!part.cut&&frame)reliefs.push({part,owner:parts.length,first,end:first+position.length/3,move:frame.move,turn:frame.turn,copy:frame.copy,flipAxis:frame.flipAxis,...(inAssembly?{assembly:inAssembly}:{})});
  curved.set(shape,built.length*2);
  // A filleted box whose copy stays axis-aligned (turned only by quarter turns): its bounding box is the box itself.
  const quarter=(angles?:readonly number[])=>!angles||angles.every(angle=>Math.abs(angle/90-Math.round(angle/90))<1e-6);
  const round=part.shape==='box'&&!part.cut&&quarter(part.rotate as number[]|undefined)&&quarter(frame?(frame.turn as number[]).map(angle=>angle*frame.copy):undefined)?filletRadius(part):0;
  // A loft's rounded edges, measured from this copy's own nodes (so any turn of the copy is already in them).
  const edges=part.shape==='loft'&&!part.cut?enclosingEdgeRadii(position):null,roundEdges=edges&&edges.some(radius=>radius>0)?edges:undefined;
  // A circular ring's cross section can bound the rendered tangent discs
  // when its axis stays parallel to a coordinate axis after placement.
  const torusTrim=part.shape==='torus'&&!part.cut&&!softGroups.has(part.group)&&Math.abs(part.size[0]-part.size[2])<=1e-6*Math.max(part.size[0],part.size[2])&&part.size[1]<part.size[0]/2?(()=>{
   const axis=rotate(rotate([0,1,0],part.rotate as Vec3|undefined),frame?frame.turn.map(angle=>angle*frame.copy) as Vec3:undefined);
   const aligned=axis.findIndex(value=>Math.abs(Math.abs(value)-1)<1e-6);
   return aligned<0?undefined:{axis:aligned as 0|1|2,outer:part.size[0]/2,tube:part.size[1]/2};
  })():undefined;
  // A path is a line through space: marked so a solid construct can draw it as a tube (its dots are sampled along the route).
  const route=part.shape==='path'&&part.path&&part.path.length>1?part.path as Vec3[]:null,routeClosed=(()=>{if(!route||route.length<3)return false;const gap=(a:Vec3,b:Vec3)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);let length=0;for(let k=1;k<route.length;k++)length+=gap(route[k-1],route[k]);
   // Closed when the route ends where it began (within a quarter of its mean step): a rim, a loop. A route that stops a step short stays open, as its dots do.
   return gap(route[0],route[route.length-1])<=.25*length/(route.length-1);})();
  const at=parts.length;contactParts.push({id:part.id,label,kind:part.cut?'skip':volumeGroups.has(part.group)?'volume':'body'});parts.push({...(route&&!softGroups.has(part.group)?{stroke:{closed:routeClosed,sampled:true}}:{}),id:`${part.id}#${at}`,label,tone:0,group:part.group,color:part.color,nodeShape:part.nodeShape,ref:{kind:'illustration',id:`${spec.title}:${part.id}`},details:[['Part',part.label],...(part.details as [string,string][])],...(round>0?{round}:{}),...(roundEdges?{roundEdges}:{}),...(torusTrim?{torusTrim}:{})});
  for(let index=0;index<position.length;index+=3){built.push(position[index],position[index+1],position[index+2]);faces.push(normal[index],normal[index+1],normal[index+2]);owners.push(part.id);partOf.push(at);}
  // Surface samples bound the solid, so their box is the occluder's box.
  if(frame&&position.length&&(part.cut?canOcclude(part):canOcclude(part,materials.get(part.group)))){const low:Vec3=[Infinity,Infinity,Infinity],high:Vec3=[-Infinity,-Infinity,-Infinity];
   for(let index=0;index<position.length;index+=3)for(let axis=0;axis<3;axis++){low[axis]=Math.min(low[axis],position[index+axis]);high[axis]=Math.max(high[axis],position[index+axis]);}
   (part.cut?cutters:occluders).push({part,...frame,low,high,owner:at,...(inAssembly?{assembly:inAssembly}:{})});}
 };
 for(const part of spec.parts){
  const times=part.repeat?.times||1,move=(part.repeat?.move||[0,0,0]) as Vec3,turn=(part.repeat?.turn||[0,0,0]) as Vec3,turning=turn.some(Boolean),axis=part.mirror?{x:0,y:1,z:2}[part.mirror]:-1;
  for(let copy=0;copy<times;copy+=1){
   const label=times>1?`${part.label} ${copy+1}`:part.label;
   const turnAxes=turning&&copy?[[1,0,0],[0,1,0],[0,0,1]].map(unit=>rotate(unit as Vec3,[turn[0]*copy,turn[1]*copy,turn[2]*copy])):null;
   // A mirror flips the sign of the shape operator's terms that mix the mirrored axis with another.
   const mirrorSigns=axis<0?null:[1,1,1,axis===2?1:-1,axis===1?1:-1,axis===0?1:-1];
   const place=(position:number[],normal:number[],shape:number[],flip:boolean)=>{
    if(turnAxes||flip)for(let index=0;index<shape.length;index+=6){
     if(turnAxes)transformShapeInPlace(shape,index,turnAxes);
     if(flip&&mirrorSigns)for(let k=0;k<6;k++)shape[index+k]*=mirrorSigns[k];
    }
    for(let index=0;index<position.length;index+=3){
     let at:Vec3=[position[index],position[index+1],position[index+2]],facing:Vec3=[normal[index],normal[index+1],normal[index+2]];
     if(turning&&copy){const angles:Vec3=[turn[0]*copy,turn[1]*copy,turn[2]*copy];at=rotate(at,angles);facing=rotate(facing,angles);}
     at=[at[0]+move[0]*copy,at[1]+move[1]*copy,at[2]+move[2]*copy];
     if(flip){at[axis]*=-1;facing[axis]*=-1;}
     position[index]=at[0];position[index+1]=at[1];position[index+2]=at[2];normal[index]=facing[0];normal[index+1]=facing[1];normal[index+2]=facing[2];
    }
   };
   const frame={copy,move,turn};
   addCopy(part,label,(position,normal,shape)=>place(position,normal,shape,false),{...frame,flipAxis:-1});
   if(axis>=0)addCopy(part,label,(position,normal,shape)=>place(position,normal,shape,true),{...frame,flipAxis:axis});
  }
 }
 // Surface points buried where one part pierces another: hidden in the as-built view only (see interiorCulling).
 const pierced=occluders.length>1?buriedPoints(built,partOf,occluders):null;
 // Cut parts (holes, bores, recesses): material inside a cut disappears, and the cut's own surface is kept only
 // where it passes through material, facing inward: those are the walls of the hole.
 const carved=cutters.length?carveCuts(built,faces,partOf,occluders,cutters,pierced,curved):pierced;
 // A measured face wins over illustrated skin drawn over it (measuredCover.ts), and no illustrated solid buries it.
 const buried=reliefs.length?measuredFaceCover(built,partOf,parts.map(part=>part.group),group=>materials.get(group),reliefs,carved,MEASURED_FACE_TOLERANCE):carved,buriedCount=buried?buried.reduce((sum,value)=>sum+value,0):0;
 const pointIndex=new Map<string,number>();
 for(const point of spec.points){
  const pointAssembly=assemblyOf(point.assembly);
  pointIndex.set(point.id,owners.length);built.push(...(pointAssembly?toScene(pointAssembly,point.at as Vec3):point.at as Vec3));faces.push(0,0,0);owners.push(point.id);partOf.push(parts.length);
  const real=point.evidenceId&&evidenceIds.has(point.evidenceId);contactParts.push({id:point.id,label:point.label,kind:'skip'});
  parts.push({id:point.id,label:point.label,color:point.color,nodeShape:point.nodeShape,tone:point.tone??0,group:point.group,size:point.size??1.6,ref:real?{kind:'record',id:point.evidenceId!}:{kind:'illustration',id:`${spec.title}:${point.id}`},details:[...(point.details as [string,string][]),...(real?[['Source','Unified Memory record'] as [string,string]]:[])]});
 }
 // Strokes: each vertex is a small node; consecutive vertices are linked, drawn as the map's lines.
 const strokePairs:number[]=[];
 for(const item of spec.strokes||[]){
  const first=owners.length,partAt=parts.length;
  const strokeAssembly=assemblyOf(item.assembly);
  for(const vertex of item.path){built.push(...(strokeAssembly?toScene(strokeAssembly,vertex as Vec3):vertex as Vec3));faces.push(0,0,0);owners.push(item.id);partOf.push(partAt);}
  contactParts.push({id:item.id,label:item.label,kind:'line'});
  parts.push({id:item.id,label:item.label,color:item.color,nodeShape:item.nodeShape,tone:0,group:item.group,size:.35,ref:{kind:'illustration',id:`${spec.title}:${item.id}`},details:[['Line',item.label],...(item.details as [string,string][])],stroke:{closed:Boolean(item.closed&&item.path.length>2)}});
  for(let index=1;index<item.path.length;index++)strokePairs.push(first+index-1,first+index);
  if(item.closed&&item.path.length>2)strokePairs.push(first+item.path.length-1,first);
 }
 const toLinks=(pairs:readonly unknown[])=>Uint32Array.from([...(pairs as [string,string][]).flatMap(([from,to])=>[pointIndex.get(from)!,pointIndex.get(to)!]),...strokePairs]);
 const base=Float32Array.from(built),normals=Float32Array.from(faces),n=owners.length,partIndex=Uint32Array.from(partOf);
 const centres=new Map<string,Vec3>();
 {const sums=new Map<string,[number,number,number,number]>();owners.forEach((owner,index)=>{const sum=sums.get(owner)||[0,0,0,0];sum[0]+=base[index*3];sum[1]+=base[index*3+1];sum[2]+=base[index*3+2];sum[3]+=1;sums.set(owner,sum);});sums.forEach((sum,owner)=>centres.set(owner,[sum[0]/sum[3],sum[1]/sum[3],sum[2]/sum[3]]));}
 let whole:Vec3=[0,0,0];for(let index=0;index<n;index+=1){whole=[whole[0]+base[index*3]/n,whole[1]+base[index*3+1]/n,whole[2]+base[index*3+2]/n];}
 const groupOrder=spec.groups.map(group=>group.id),groupAt=(index:number)=>parts[partIndex[index]].group!;
 const fits=new Map<string,{scale:number;centre:Vec3}>();
 // Curvature is 1/length: when a view is fitted to the screen by k, its shape operators scale by 1/k.
 // One shared array in model units for every view, with the view's own factor (no copy per view).
 const curvature=curved.length===n*6?curved:(()=>{const out=new Float32Array(n*6);out.set(curved.subarray(0,Math.min(curved.length,out.length)));return out;})();
 const curvatureFor=(arrangement:NodeSceneSpec['arrangements'][number])=>({shape:curvature,shapeScale:1/(fits.get(arrangement.id)?.scale??1)});
 const place=(arrangement:NodeSceneSpec['arrangements'][number])=>{
  const positions=new Float32Array(n*3);
  const set=(index:number,x:number,y:number,z:number)=>{positions[index*3]=x;positions[index*3+1]=y;positions[index*3+2]=z;};
  for(let index=0;index<n;index+=1){
   const x=base[index*3],y=base[index*3+1],z=base[index*3+2],owner=owners[index];
   if(arrangement.layout==='as-built')set(index,x,y,z);
   else if(arrangement.layout==='apart'){const centre=centres.get(owner)!;set(index,x+(centre[0]-whole[0])*.9,y+(centre[1]-whole[1])*.9,z+(centre[2]-whole[2])*.9);}
   else if(arrangement.layout==='ring'){const angle=index/n*Math.PI*2;set(index,Math.cos(angle),0,Math.sin(angle));}
   else if(arrangement.layout==='line')set(index,index/Math.max(1,n-1)-.5,0,0);
   else if(arrangement.layout==='sphere'){const y1=1-(index+.5)/n*2,r=Math.sqrt(Math.max(0,1-y1*y1)),angle=index*2.399963;set(index,Math.cos(angle)*r,y1,Math.sin(angle)*r);}
   else if(arrangement.layout==='grid'){const side=Math.ceil(Math.sqrt(n));set(index,index%side,-Math.floor(index/side),0);}
   else{const column=groupOrder.indexOf(groupAt(index));set(index,column*1.4,0,0);}
  }
  if(arrangement.layout==='by-group'){
   const seen=new Map<string,number>(),counts=new Map<string,number>();
   for(let index=0;index<n;index+=1)counts.set(groupAt(index),(counts.get(groupAt(index))||0)+1);
   const tallest=Math.max(...counts.values()),across=Math.max(1,Math.ceil(Math.sqrt(tallest/3))),gap=1/Math.max(1,Math.ceil(tallest/across));
   for(let index=0;index<n;index+=1){const group=groupAt(index),order=seen.get(group)||0;seen.set(group,order+1);positions[index*3]+=((order%across)-(across-1)/2)*gap;positions[index*3+1]=Math.floor(order/across)*gap;}
  }
  for(const [owner,move] of Object.entries(arrangement.offsets||{}) as [string,Vec3][])owners.forEach((who,index)=>{if(who===owner){positions[index*3]+=move[0];positions[index*3+1]+=move[1];positions[index*3+2]+=move[2];}});
  for(const [pointId,to] of Object.entries(arrangement.positions||{}) as [string,Vec3][]){const index=pointIndex.get(pointId);if(index!==undefined)set(index,to[0],to[1],to[2]);}
  if(sourceCoordinates){fits.set(arrangement.id,{scale:1,centre:[0,0,0]});return positions;}
  const reach=arrangement.layout==='line'||arrangement.layout==='by-group'?3.4:2.6;fits.set(arrangement.id,fitFrame(positions,reach));
  return fitPositions(positions,reach);
 };
 const hiddenFor=(count:number)=>{const mask=new Uint8Array(count);mask.set(buried!.subarray(0,Math.min(buried!.length,count)));return mask;};
 const shared=toLinks(spec.links),hasSurface=spec.parts.length>0,keepsFacing=(layout:string)=>layout==='as-built'||layout==='apart';
 // Points and strokes come after the sampled parts and keep their own colours.
 const measuredTints=tintRanges.length?(()=>{const out=new Float32Array(n*3).fill(NaN);for(const range of tintRanges)out.set(range.values,range.first*3);return out;})():undefined;
 // Projection paint (fit/projectionPaint.ts): the fitted reference's colours on the surface nodes its camera sees.
 // Measured textures keep their colours; glass, soft, emissive and screen groups keep their own look.
 const paintTexture=spec.paint?textureOf?.(spec.paint.texture):undefined;
 let tints=measuredTints;
 if(spec.paint&&paintTexture){
  const keepsOwn=new Set(spec.groups.filter(group=>group.material==='glass'||group.material==='soft'||group.material==='emissive'||group.material==='screen').map(group=>group.id));
  const linearOf=new Map<string,number[]>(),hexLinear=(hex:string)=>{let value=linearOf.get(hex);if(!value){value=hexToLinear(hex);linearOf.set(hex,value);}return value;};
  const {tints:painted}=projectPaint(spec.paint,paintTexture,base,normals,n,{hidden:buried,part:partIndex,
   paintable:index=>!keepsOwn.has(groupAt(index))&&!(measuredTints&&!Number.isNaN(measuredTints[index*3])),
   base:(index,out)=>{const owner=parts[partIndex[index]],colour=hexLinear(owner.color||palette.get(owner.group!)||'#8fa9c4');out[0]=colour[0];out[1]=colour[1];out[2]=colour[2];}});
  if(measuredTints){for(let i=0;i<painted.length;i++)if(Number.isNaN(measuredTints[i]))measuredTints[i]=painted[i];}
  else tints=painted;
 }
 // Measured on the as-built dots in the model's own units (+Y up); strokes are filled in along their segments.
 const holder=(x:number,y:number,z:number,except:number)=>{for(const occluder of occluders){if(occluder.owner===except)continue;const [lx,ly,lz]=occluder.low,[hx,hy,hz]=occluder.high;
  if(x<lx||x>hx||y<ly||y>hy||z<lz||z>hz)continue;if(insideSolid(occluder.part,toPartFrame([x,y,z],occluder),0))return occluder.owner;}return -1;};
 const contact=checkContact&&spec.space==='object'?measurePartContact({positions:base,partOf:partIndex,parts:contactParts,lines:strokePairs,holder}):null;
 return {version:1,title:spec.title,space:spec.space,source:model?`Written by ${model}`:'Written from a scene description',nodes:[],cloud:{parts,part:partIndex,...(tints?{tints}:{})},links:shared,solid:hasSurface,...(contact?{contact}:{}),
  groups:spec.groups.map(group=>({...group,color:palette.get(group.id)!})),legend:spec.summary,
  basis:{kind:dataBacked?'source':'illustration',note:spec.basis.kind==='data'&&!dataBacked?`Claimed to be data, but not every node cites supplied evidence, so it's shown as an illustration. ${spec.basis.note}`:spec.basis.note,...(model?{model}:{})},
  formations:spec.arrangements.map(arrangement=>({id:arrangement.id,label:arrangement.label,description:arrangement.description,axes:arrangement.axes,positions:place(arrangement),...(buriedCount&&arrangement.layout==='as-built'?{hidden:hiddenFor(n)}:{}),links:arrangement.links?toLinks(arrangement.links):shared,...(fits.has(arrangement.id)?{fit:fits.get(arrangement.id)!}:{}),...(hasSurface&&keepsFacing(arrangement.layout)?{normals,...curvatureFor(arrangement)}:{})}))};
}

// Compatibility export: the readable saved contract has no geometry dependency.
