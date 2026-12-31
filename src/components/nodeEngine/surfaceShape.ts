import type {NodeSceneSpec} from '../../shared/nodeSceneSpec';
import {filletRadius,roundedCylinderOutline} from './profileShapes';

/** The exact shape operator (how the surface normal turns as you move across the surface) for a node sampled on
 * an analytic part, in the part's own frame: six numbers xx, yy, zz, xy, xz, yz of a symmetric 3×3 matrix S with
 * dn ≈ S·dp (positive where the surface bulges outward; 1/r on a sphere of radius r). The renderer tilts each
 * surface disc's normal by it, so neighbouring discs shade as one smooth surface. Computed while sampling, it costs
 * nothing per neighbour and holds at any node count; the neighbour fit it replaces took ~20 s per million nodes
 * and was skipped above 300,000. */
type Part=NodeSceneSpec['parts'][number];
export type Shape6=[number,number,number,number,number,number];
export const FLAT:Shape6=[0,0,0,0,0,0];

/** S = P·H·P / |∇f| for an implicit surface f = 0 with outward gradient g and Hessian H (xx,yy,zz,xy,xz,yz),
 * written into out[at..at+5]. Scalar arithmetic only: it runs once per node, millions of times. */
export function implicitShapeInto(gx:number,gy:number,gz:number,hxx:number,hyy:number,hzz:number,hxy:number,hxz:number,hyz:number,out:Float32Array|number[],at:number){
 const length=Math.hypot(gx,gy,gz);if(length<1e-12){for(let k=0;k<6;k++)out[at+k]=0;return;}
 const nx=gx/length,ny=gy/length,nz=gz/length;
 // H·n, then nᵀ·H·n: P H P = H − n(Hn)ᵀ − (Hn)nᵀ + (nᵀHn) n nᵀ.
 const hx=hxx*nx+hxy*ny+hxz*nz,hy=hxy*nx+hyy*ny+hyz*nz,hz=hxz*nx+hyz*ny+hzz*nz,nhn=nx*hx+ny*hy+nz*hz,inv=1/length;
 out[at]=(hxx-2*nx*hx+nhn*nx*nx)*inv;out[at+1]=(hyy-2*ny*hy+nhn*ny*ny)*inv;out[at+2]=(hzz-2*nz*hz+nhn*nz*nz)*inv;
 out[at+3]=(hxy-nx*hy-hx*ny+nhn*nx*ny)*inv;out[at+4]=(hxz-nx*hz-hx*nz+nhn*nx*nz)*inv;out[at+5]=(hyz-ny*hz-hy*nz+nhn*ny*nz)*inv;
}
export function implicitShape(g:readonly number[],H:readonly number[]):Shape6{
 const out:Shape6=[0,0,0,0,0,0];implicitShapeInto(g[0],g[1],g[2],H[0],H[1],H[2],H[3],H[4],H[5],out,0);return out;
}
/** The shape operator at a node of a revolved outline: the parallel circle curves by n_r / r around the axis;
 * straight outline segments do not curve along the meridian. */
function revolveShapeInto(x:number,z:number,nx:number,nz:number,out:Float32Array|number[],at:number,scaleX=1,scaleZ=1){
 const X=x/scaleX,Z=z/scaleZ,r=Math.hypot(X,Z);if(r<1e-9){for(let k=0;k<6;k++)out[at+k]=0;return;}
 const radial=(nx*X+nz*Z)/r,tx=-Z/r*scaleX,tz=X/r*scaleZ,l=Math.hypot(tx,tz)||1;
 alongInto(radial/r,tx/l,0,tz/l,out,at);
}
/** κ·t·tᵀ for one curved direction t (unit) with curvature κ. */
function alongInto(k:number,tx:number,ty:number,tz:number,out:Float32Array|number[],at:number){
 out[at]=k*tx*tx;out[at+1]=k*ty*ty;out[at+2]=k*tz*tz;out[at+3]=k*tx*ty;out[at+4]=k*tx*tz;out[at+5]=k*ty*tz;
}
const zero=(out:Float32Array|number[],at:number)=>{for(let k=0;k<6;k++)out[at+k]=0;};

/** The exact shape operator of a sampled point (part frame) on a primitive, revolve, extrude or filleted part,
 * written into out[at..at+5]. Lofts get theirs from their sampling grid; paths and helices have no surface. */
export function analyticShapeInto(part:Part,x:number,y:number,z:number,nx:number,ny:number,nz:number,out:Float32Array|number[],at:number){
 const [sx,sy,sz]=part.size as number[],fillet=filletRadius(part);
 switch(part.shape){
  case 'sphere':{const a=sx/2,b=sy/2,c=sz/2;implicitShapeInto(2*x/(a*a),2*y/(b*b),2*z/(c*c),2/(a*a),2/(b*b),2/(c*c),0,0,0,out,at);return;}
  case 'cylinder':{
   if(fillet>0){const {radius}=roundedCylinderOutline(part);revolveShapeInto(x,z,nx,nz,out,at,sx/(2*radius),sz/(2*radius));return;}
   if(Math.abs(ny)>.5){zero(out,at);return;}// a cap
   const a=sx/2,c=sz/2;implicitShapeInto(2*x/(a*a),0,2*z/(c*c),2/(a*a),0,2/(c*c),0,0,0,out,at);return;}
  case 'cone':{const a=sx/2,c=sz/2,h=sy,t=(h/2-y)/h;implicitShapeInto(2*x/(a*a),2*t/h,2*z/(c*c),2/(a*a),-2/(h*h),2/(c*c),0,0,0,out,at);return;}
  case 'torus':{
   const biggest=Math.max(sx,sz,1e-9),minor=sy/2,major=biggest/2-minor,kx=sx/biggest||1,kz=sz/biggest||1,X=x/kx,Z=z/kz,q=Math.hypot(X,Z);if(q<1e-9){zero(out,at);return;}
   const d=q-major,fX=2*d*X/q,fZ=2*d*Z/q,fXX=2*(X*X/(q*q)+d*Z*Z/(q*q*q)),fZZ=2*(Z*Z/(q*q)+d*X*X/(q*q*q)),fXZ=2*(X*Z/(q*q)-d*X*Z/(q*q*q));
   implicitShapeInto(fX/kx,2*y,fZ/kz,fXX/(kx*kx),2,fZZ/(kz*kz),0,fXZ/(kx*kz),0,out,at);return;}
  case 'capsule':{
   const radius=Math.max(sx,sz)/2,straight=Math.max(0,sy-2*radius),a=sx/2,c=sz/2;
   if(Math.abs(y)<=straight/2){implicitShapeInto(2*x/(a*a),0,2*z/(c*c),2/(a*a),0,2/(c*c),0,0,0,out,at);return;}
   const dy=y-Math.sign(y)*straight/2,b=radius;implicitShapeInto(2*x/(a*a),2*dy/(b*b),2*z/(c*c),2/(a*a),2/(b*b),2/(c*c),0,0,0,out,at);return;}
  case 'box':{
   if(fillet<=0){zero(out,at);return;}
   const qx=Math.abs(x)-(sx/2-fillet)>fillet*1e-3,qy=Math.abs(y)-(sy/2-fillet)>fillet*1e-3,qz=Math.abs(z)-(sz/2-fillet)>fillet*1e-3,curved=+qx+ +qy+ +qz;
   if(curved<2){zero(out,at);return;}
   // A corner: an eighth of a sphere, S = P / r.
   if(curved===3){implicitShapeInto(nx*2*fillet,ny*2*fillet,nz*2*fillet,2,2,2,0,0,0,out,at);return;}
   // An edge: a quarter cylinder around the straight axis e; it curves by 1/r in the direction n × e.
   const ex=qx?0:1,ey=qy?0:1,ez=qz?0:1,tx=ny*ez-nz*ey,ty=nz*ex-nx*ez,tz=nx*ey-ny*ex,l=Math.hypot(tx,ty,tz)||1;
   alongInto(1/fillet,tx/l,ty/l,tz/l,out,at);return;}
  case 'revolve':revolveShapeInto(x,z,nx,nz,out,at);return;
  default:zero(out,at);// box faces, plane, disc, extrude walls and caps are flat
 }
}
export function analyticShape(part:Part,x:number,y:number,z:number,nx:number,ny:number,nz:number):Shape6{
 const out:Shape6=[0,0,0,0,0,0];analyticShapeInto(part,x,y,z,nx,ny,nz,out,0);return out;
}

/** R·S·Rᵀ, for a rotation or mirror R given by the images of the three axes (its columns), in place at S[at..at+5]. */
export function transformShapeInPlace(S:Float32Array|number[],at:number,columns:readonly (readonly number[])[]){
 const a=S[at],b=S[at+1],c=S[at+2],d=S[at+3],e=S[at+4],f=S[at+5];// m = [[a,d,e],[d,b,f],[e,f,c]]
 const r=(i:number)=>[columns[0][i],columns[1][i],columns[2][i]],R0=r(0),R1=r(1),R2=r(2);
 const mul=(v:number[])=>[a*v[0]+d*v[1]+e*v[2],d*v[0]+b*v[1]+f*v[2],e*v[0]+f*v[1]+c*v[2]];// m·v
 const m0=mul(R0),m1=mul(R1),m2=mul(R2),dot=(u:number[],v:number[])=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];
 S[at]=dot(R0,m0);S[at+1]=dot(R1,m1);S[at+2]=dot(R2,m2);S[at+3]=dot(R0,m1);S[at+4]=dot(R0,m2);S[at+5]=dot(R1,m2);
}
export function transformShape(S:ArrayLike<number>,offset:number,columns:readonly (readonly number[])[]):Shape6{
 const out:Shape6=[S[offset],S[offset+1],S[offset+2],S[offset+3],S[offset+4],S[offset+5]];transformShapeInPlace(out,0,columns);return out;
}
