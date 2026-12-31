import {decodeMeasuredSurface,measuredScale,type MeasuredSurface} from '../../shared/measuredSurface';
import {cross,normalize} from './sampling';

/** Sampling for measured surfaces (mesh parts): the same even, smooth-shaded dots as every other part, taken from
 * triangles that came from a measurement or a file rather than from a formula. */

export type DecodedTexture={width:number;height:number;data:Uint8ClampedArray|Uint8Array};
type Emit=(x:number,y:number,z:number,nx:number,ny:number,nz:number)=>void;
type MeshPart={size:ArrayLike<unknown>;mesh?:MeasuredSurface;count:number};

/** Vertices in the part's frame (scaled to its size), smooth vertex normals and triangle areas. */
/** measured: vertices below this index were measured; the rest are an estimated completion (no texture colour). */
export type MeshFrame={positions:Float32Array;normals:Float32Array;triangles:Uint32Array;uv?:Float32Array;areas:Float64Array;total:number;scale:number;measured:number;tint?:Uint8Array};
const frames=new WeakMap<MeasuredSurface,Map<number,MeshFrame>>();
export function meshFrame(part:MeshPart):MeshFrame{
 const surface=part.mesh;if(!surface)throw Error('A mesh part has no measured surface.');
 const scale=measuredScale(surface,part.size),byScale=frames.get(surface)||new Map<number,MeshFrame>();frames.set(surface,byScale);
 const cached=byScale.get(scale);if(cached)return cached;
 const decoded=decodeMeasuredSurface(surface),positions=decoded.positions.map(value=>value*scale),triangles=decoded.triangles;
 const normals=new Float32Array(positions.length),areas=new Float64Array(triangles.length/3);let total=0;
 for(let t=0;t<triangles.length;t+=3){
  const a=triangles[t]*3,b=triangles[t+1]*3,c=triangles[t+2]*3;
  const n=cross([positions[b]-positions[a],positions[b+1]-positions[a+1],positions[b+2]-positions[a+2]],[positions[c]-positions[a],positions[c+1]-positions[a+1],positions[c+2]-positions[a+2]]);
  const area=Math.hypot(n[0],n[1],n[2])/2;areas[t/3]=area;total+=area;
  // Area-weighted: each face adds its unnormalised normal to its corners.
  for(const corner of [a,b,c])for(let axis=0;axis<3;axis++)normals[corner+axis]+=n[axis];
 }
 for(let at=0;at<normals.length;at+=3){const length=Math.hypot(normals[at],normals[at+1],normals[at+2]);if(length>1e-12){normals[at]/=length;normals[at+1]/=length;normals[at+2]/=length;}}
 const tint=surface.vertexTint?Uint8Array.from(atob(surface.vertexTint),character=>character.charCodeAt(0)):undefined;
 const frame={positions,normals,triangles,...(decoded.uv?{uv:decoded.uv}:{}),areas,total,scale,measured:surface.completedFrom??positions.length/3,...(tint?{tint}:{})};byScale.set(scale,frame);return frame;
}

/** The shape operator from a normal that changes linearly across a patch: dn = S dp in the tangent plane,
 * symmetrised, as xx, yy, zz, xy, xz, yz (the same solve the loft grid uses). */
export function tangentShape(du:readonly number[],dv:readonly number[],ndu:readonly number[],ndv:readonly number[],n:readonly number[],out:number[],at=0){
 const [nx,ny,nz]=n,big=Math.abs(nx)<.9;let t1x=big?0:-nz,t1y=big?nz:0,t1z=big?-ny:nx;const l=Math.hypot(t1x,t1y,t1z)||1;t1x/=l;t1y/=l;t1z/=l;
 const t2x=ny*t1z-nz*t1y,t2y=nz*t1x-nx*t1z,t2z=nx*t1y-ny*t1x;
 const dot1=(v:readonly number[])=>v[0]*t1x+v[1]*t1y+v[2]*t1z,dot2=(v:readonly number[])=>v[0]*t2x+v[1]*t2y+v[2]*t2z;
 const a11=dot1(du),a21=dot2(du),a12=dot1(dv),a22=dot2(dv),det=a11*a22-a12*a21;
 if(Math.abs(det)<1e-18){for(let k=0;k<6;k++)out[at+k]=0;return;}
 const b11=dot1(ndu),b21=dot2(ndu),b12=dot1(ndv),b22=dot2(ndv),i11=a22/det,i12=-a12/det,i21=-a21/det,i22=a11/det;
 const s11=b11*i11+b12*i21,s12=b11*i12+b12*i22,s21=b21*i11+b22*i21,s22=b21*i12+b22*i22,m=(s12+s21)/2;
 out[at]=s11*t1x*t1x+2*m*t1x*t2x+s22*t2x*t2x;out[at+1]=s11*t1y*t1y+2*m*t1y*t2y+s22*t2y*t2y;out[at+2]=s11*t1z*t1z+2*m*t1z*t2z+s22*t2z*t2z;
 out[at+3]=s11*t1x*t1y+m*(t1x*t2y+t2x*t1y)+s22*t2x*t2y;out[at+4]=s11*t1x*t1z+m*(t1x*t2z+t2x*t1z)+s22*t2x*t2z;out[at+5]=s11*t1y*t1z+m*(t1y*t2z+t2y*t1z)+s22*t2y*t2z;
}

/** How smoothly the surface bends between its vertices (Phong tessellation). 0 keeps flat triangles; 0.75 is the
 * usual value: a coarse measured mesh reads as one smooth skin, with no facets along its outline. */
const BEND=.75;

/** Dots spread by area over the triangles, placed on the smooth surface through the vertices and shaded with the
 * blended vertex normals. Returns, per emitted dot, how to read its exact curvature and its texture coordinates. */
export function sampleMesh(part:MeshPart,candidates:number,random:()=>number,emit:Emit){
 const frame=meshFrame(part),{positions:P,normals:N,triangles:T,areas,total}=frame,running=new Float64Array(areas.length);
 let sum=0;for(let index=0;index<areas.length;index++){sum+=areas[index];running[index]=sum;}
 const triangleOf:number[]=[],b1:number[]=[],b2:number[]=[];
 const point=[0,0,0],normal=[0,0,0];
 const place=(t:number,u:number,v:number)=>{
  const w=1-u-v,i=[T[t*3]*3,T[t*3+1]*3,T[t*3+2]*3],weights=[w,u,v];
  for(let axis=0;axis<3;axis++){point[axis]=w*P[i[0]+axis]+u*P[i[1]+axis]+v*P[i[2]+axis];normal[axis]=w*N[i[0]+axis]+u*N[i[1]+axis]+v*N[i[2]+axis];}
  // Phong tessellation: blend the flat point's projections onto each corner's tangent plane.
  const curved=[0,0,0];
  for(let k=0;k<3;k++){const c=i[k],d=(point[0]-P[c])*N[c]+(point[1]-P[c+1])*N[c+1]+(point[2]-P[c+2])*N[c+2];for(let axis=0;axis<3;axis++)curved[axis]+=weights[k]*(point[axis]-d*N[c+axis]);}
  for(let axis=0;axis<3;axis++)point[axis]=(1-BEND)*point[axis]+BEND*curved[axis];
  const length=Math.hypot(normal[0],normal[1],normal[2]);
  if(length>1e-9)for(let axis=0;axis<3;axis++)normal[axis]/=length;
  else{const flat=normalize(cross([P[i[1]]-P[i[0]],P[i[1]+1]-P[i[0]+1],P[i[1]+2]-P[i[0]+2]],[P[i[2]]-P[i[0]],P[i[2]+1]-P[i[0]+1],P[i[2]+2]-P[i[0]+2]]));normal[0]=flat[0];normal[1]=flat[1];normal[2]=flat[2];}
  return length;
 };
 if(total>0)for(let index=0;index<candidates;index++){
  const pick=random()*total;let low=0,high=running.length-1;
  while(low<high){const middle=(low+high)>>1;if(running[middle]<pick)low=middle+1;else high=middle;}
  let u=random(),v=random();if(u+v>1){u=1-u;v=1-v;}
  place(low,u,v);triangleOf.push(low);b1.push(u);b2.push(v);
  emit(point[0],point[1],point[2],normal[0],normal[1],normal[2]);
 }
 const shapeOf=(sample:number,out:number[],at=0)=>{
  if(sample>=triangleOf.length){for(let k=0;k<6;k++)out[at+k]=0;return;}
  const t=triangleOf[sample],length=place(t,b1[sample],b2[sample]),i=[T[t*3]*3,T[t*3+1]*3,T[t*3+2]*3];
  const edge=(array:ArrayLike<number>,k:number)=>[array[i[k]]-array[i[0]],array[i[k]+1]-array[i[0]+1],array[i[k]+2]-array[i[0]+2]];
  const scale=length>1e-9?1/length:1,dn=(k:number)=>edge(N,k).map(value=>value*scale);
  tangentShape(edge(P,1),edge(P,2),dn(1),dn(2),normal,out,at);
 };
 const uvOf=(sample:number):[number,number]|null=>{
  const uv=frame.uv;if(!uv||sample>=triangleOf.length)return null;
  const t=triangleOf[sample];if(!frame.tint&&(T[t*3]>=frame.measured||T[t*3+1]>=frame.measured||T[t*3+2]>=frame.measured))return null;
  const u=b1[sample],v=b2[sample],w=1-u-v,a=T[t*3]*2,b=T[t*3+1]*2,c=T[t*3+2]*2;
  return [w*uv[a]+u*uv[b]+v*uv[c],w*uv[a+1]+u*uv[b+1]+v*uv[c+1]];
 };
 /** The sample's own colour (sRGB bytes) and the share of the texture's colour it takes, when the surface has them. */
 const tintOf=(sample:number):[number,number,number,number]|null=>{
  const tint=frame.tint;if(!tint||sample>=triangleOf.length)return null;
  const t=triangleOf[sample],u=b1[sample],v=b2[sample],w=1-u-v,a=T[t*3]*4,b=T[t*3+1]*4,c=T[t*3+2]*4;
  return [w*tint[a]+u*tint[b]+v*tint[c],w*tint[a+1]+u*tint[b+1]+v*tint[c+1],w*tint[a+2]+u*tint[b+2]+v*tint[c+2],(w*tint[a+3]+u*tint[b+3]+v*tint[c+3])/255];
 };
 return {shapeOf,uvOf,tintOf};
}

/** Dots evenly spaced along the surface's open edges, so its outline is a clean line rather than wherever random
 * dots landed. At most 8% of the part's dots. Each carries its edge's texture coordinates. */
export function meshRimPoints(part:MeshPart,count:number):{position:number[];normal:number[];uv:number[]}{
 const position:number[]=[],normal:number[]=[],uv:number[]=[];if(count<48)return {position,normal,uv};
 const frame=meshFrame(part),{positions:P,normals:N,triangles:T,total}=frame,uses=new Map<string,[number,number,number]>();
 for(let t=0;t<T.length;t+=3)for(let side=0;side<3;side++){const a=T[t+side],b=T[t+(side+1)%3],key=a<b?`${a},${b}`:`${b},${a}`,seen=uses.get(key);if(seen)seen[2]++;else uses.set(key,[a,b,1]);}
 const edges=[...uses.values()].filter(edge=>edge[2]===1);if(!edges.length)return {position,normal,uv};
 const lengths=edges.map(([a,b])=>Math.hypot(P[b*3]-P[a*3],P[b*3+1]-P[a*3+1],P[b*3+2]-P[a*3+2])),perimeter=lengths.reduce((sum,value)=>sum+value,0);
 const spacing=Math.sqrt(Math.max(total,1e-12)/count),wanted=Math.min(Math.floor(count*.08),Math.round(perimeter/spacing));
 if(wanted<8)return {position,normal,uv};
 const step=perimeter/wanted;let carry=step/2;
 edges.forEach(([a,b],index)=>{
  const length=lengths[index];
  for(;carry<length;carry+=step){const t=carry/length;
   for(let axis=0;axis<3;axis++)position.push(P[a*3+axis]+(P[b*3+axis]-P[a*3+axis])*t);
   const n=normalize([N[a*3]*(1-t)+N[b*3]*t,N[a*3+1]*(1-t)+N[b*3+1]*t,N[a*3+2]*(1-t)+N[b*3+2]*t]);normal.push(n[0],n[1],n[2]);
   if(frame.uv&&(a>=frame.measured||b>=frame.measured))uv.push(NaN,NaN);else if(frame.uv)uv.push(frame.uv[a*2]+(frame.uv[b*2]-frame.uv[a*2])*t,frame.uv[a*2+1]+(frame.uv[b*2+1]-frame.uv[a*2+1])*t);}
  carry-=length;
 });
 return {position,normal,uv};
}

const toLinear=(c:number)=>c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);
const linearTable=Float32Array.from({length:256},(_,value)=>toLinear(value/255));
/** The texture's colour at (u, v), bilinear, in the renderer's linear colour space. */
export function textureColour(texture:DecodedTexture,u:number,v:number,out:number[],at=0){
 const x=Math.min(texture.width-1,Math.max(0,u*texture.width-.5)),y=Math.min(texture.height-1,Math.max(0,v*texture.height-.5));
 const x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(texture.width-1,x0+1),y1=Math.min(texture.height-1,y0+1),fx=x-x0,fy=y-y0,d=texture.data,w=texture.width;
 for(let channel=0;channel<3;channel++){
  const top=linearTable[d[(y0*w+x0)*4+channel]]*(1-fx)+linearTable[d[(y0*w+x1)*4+channel]]*fx,bottom=linearTable[d[(y1*w+x0)*4+channel]]*(1-fx)+linearTable[d[(y1*w+x1)*4+channel]]*fx;
  out[at+channel]=top*(1-fy)+bottom*fy;
 }
}

/** A measured face's depth, seen from the front: for each cell of its outline, the frontmost surface height
 * (part frame, before rotation). Used to let measured skin win over illustrated skin drawn on top of it. */
export type ReliefMap={low:[number,number];cell:[number,number];size:number;depth:Float32Array};
export function reliefMap(frame:MeshFrame,size=128):ReliefMap{
 const P=frame.positions,T=frame.triangles,low:[number,number]=[Infinity,Infinity],high=[-Infinity,-Infinity];
 for(let at=0;at<frame.measured*3;at+=3){low[0]=Math.min(low[0],P[at]);low[1]=Math.min(low[1],P[at+1]);high[0]=Math.max(high[0],P[at]);high[1]=Math.max(high[1],P[at+1]);}
 const cell:[number,number]=[Math.max(1e-9,(high[0]-low[0])/size),Math.max(1e-9,(high[1]-low[1])/size)],depth=new Float32Array(size*size).fill(-Infinity);
 for(let t=0;t<T.length;t+=3){
  // Only the measured part counts: an estimated completion (a skull behind a face) is not measured surface.
  if(T[t]>=frame.measured||T[t+1]>=frame.measured||T[t+2]>=frame.measured)continue;
  const a=T[t]*3,b=T[t+1]*3,c=T[t+2]*3,ax=P[a],ay=P[a+1],bx=P[b],by=P[b+1],cx=P[c],cy=P[c+1],det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
  if(Math.abs(det)<1e-18)continue;
  const i0=Math.max(0,Math.floor((Math.min(ax,bx,cx)-low[0])/cell[0])),i1=Math.min(size-1,Math.floor((Math.max(ax,bx,cx)-low[0])/cell[0]));
  const j0=Math.max(0,Math.floor((Math.min(ay,by,cy)-low[1])/cell[1])),j1=Math.min(size-1,Math.floor((Math.max(ay,by,cy)-low[1])/cell[1]));
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
   const x=low[0]+(i+.5)*cell[0],y=low[1]+(j+.5)*cell[1],wa=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/det,wb=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/det,wc=1-wa-wb;
   if(wa<-1e-3||wb<-1e-3||wc<-1e-3)continue;
   const z=wa*P[a+2]+wb*P[b+2]+wc*P[c+2];if(z>depth[j*size+i])depth[j*size+i]=z;
  }
 }
 // Close pinholes between triangles: an empty cell mostly surrounded by surface takes its neighbours' front.
 const filled=Float32Array.from(depth);
 for(let j=1;j<size-1;j++)for(let i=1;i<size-1;i++){
  if(depth[j*size+i]!==-Infinity)continue;let around=0,front=-Infinity;
  for(let dj=-1;dj<=1;dj++)for(let di=-1;di<=1;di++){const value=depth[(j+dj)*size+i+di];if(value!==-Infinity){around++;front=Math.max(front,value);}}
  if(around>=5)filled[j*size+i]=front;
 }
 return {low,cell,size,depth:filled};
}
/** The relief's height under a point (part frame), or null outside the measured outline. */
export function reliefDepth(map:ReliefMap,x:number,y:number){
 const i=Math.floor((x-map.low[0])/map.cell[0]),j=Math.floor((y-map.low[1])/map.cell[1]);
 if(i<0||j<0||i>=map.size||j>=map.size)return null;const value=map.depth[j*map.size+i];return value===-Infinity?null:value;
}

/** A measured surface as a closed solid for export and printing: the surface, a copy pushed inward along its normals
 * by a small share of its size, and walls joining their open edges. A closed mesh is returned unchanged. */
export function meshShell(part:MeshPart,share=.012):{positions:Float32Array;triangles:Uint32Array}{
 const frame=meshFrame(part),{positions:P,normals:N,triangles:T}=frame,count=P.length/3,uses=new Map<string,number>();
 for(let t=0;t<T.length;t+=3)for(let side=0;side<3;side++){const a=T[t+side],b=T[t+(side+1)%3],key=a<b?`${a},${b}`:`${b},${a}`;uses.set(key,(uses.get(key)||0)+1);}
 const open:Array<[number,number]>=[];
 for(let t=0;t<T.length;t+=3)for(let side=0;side<3;side++){const a=T[t+side],b=T[t+(side+1)%3];if(uses.get(a<b?`${a},${b}`:`${b},${a}`)===1)open.push([a,b]);}
 if(!open.length)return {positions:P,triangles:T};
 const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 for(let at=0;at<P.length;at++){const axis=at%3;low[axis]=Math.min(low[axis],P[at]);high[axis]=Math.max(high[axis],P[at]);}
 const thickness=Math.max(high[0]-low[0],high[1]-low[1],high[2]-low[2])*share,positions=new Float32Array(P.length*2);
 positions.set(P);for(let at=0;at<P.length;at++)positions[P.length+at]=P[at]-N[at]*thickness;
 const triangles=new Uint32Array(T.length*2+open.length*6);triangles.set(T);
 for(let t=0;t<T.length;t+=3){triangles[T.length+t]=T[t]+count;triangles[T.length+t+1]=T[t+2]+count;triangles[T.length+t+2]=T[t+1]+count;}
 // Each open edge runs a to b in its triangle's winding, so its wall runs b to a, keeping the shell's orientation.
 open.forEach(([a,b],index)=>{triangles.set([b,a,a+count,b,a+count,b+count],T.length*2+index*6);});
 return {positions,triangles};
}
