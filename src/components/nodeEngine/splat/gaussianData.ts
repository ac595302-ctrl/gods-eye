/** Full Gaussian data for a retained capture (node roadmap §4, 22 Nov 2026): each kept splat's centre, 3D covariance,
 * base colour, opacity and view-dependent colour (spherical harmonics up to degree 3), packed for the GPU in the
 * capture's own frame. Placement and orientation are applied as a matrix when drawn, so moving a capture never
 * repacks it. Pure functions; the worker packs, the renderer reads. */
export const SH_C0=0.28209479177387814;
/** Rest coefficients per colour channel for each SH degree. */
export const SH_REST=[0,3,8,15] as const;
/** Texels per splat in the main texture: centre+opacity, covariance (6), base colour. */
export const MAIN_TEXELS=4;
/** RGBA16F texels per splat for the rest coefficients of a degree (3 channels each, rounded up to whole texels). */
export const shTexels=(degree:number)=>Math.ceil(SH_REST[degree]*3/4);
export const TEXTURE_WIDTH=4096;

export interface CaptureGaussians{
 count:number;shDegree:0|1|2|3;
 /** Native-frame centres (x,y,z), for ordering and bounds. */
 centers:Float32Array;
 /** RGBA32F, MAIN_TEXELS per splat: (x,y,z,opacity) (c00,c01,c02,c11) (c12,c22,0,0) (r,g,b,0) with r,g,b the base colour
  * in the capture's own (sRGB-like) space: 0.5 + C0·DC. */
 main:Float32Array;mainPerRow:number;mainRows:number;
 /** RGBA16F (half floats), shTexels(degree) per splat: rest coefficients as [coefficient][channel]. */
 sh:Uint16Array;shPerRow:number;shRows:number;
}

/** Splats a capture may draw: a GPU memory budget shared by the main and SH textures, capped at two million. */
export function captureSplatLimit(shDegree:number,deviceMemoryGb?:number){
 const budget=(deviceMemoryGb!==undefined&&deviceMemoryGb<=4?96:256)*1024*1024;
 const bytes=MAIN_TEXELS*16+shTexels(shDegree)*8;
 return Math.max(50_000,Math.min(2_000_000,Math.floor(budget/bytes)));
}

/** Σ = R·diag(s²)·Rᵀ for quaternion (w,x,y,z) and linear scales; returns (xx,xy,xz,yy,yz,zz). */
export function covariance(scale:[number,number,number],w:number,x:number,y:number,z:number):[number,number,number,number,number,number]{
 const n=Math.hypot(w,x,y,z)||1;w/=n;x/=n;y/=n;z/=n;
 const r=[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y),2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x),2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)];
 // M = R·S (columns scaled); Σ = M·Mᵀ.
 const m=[r[0]*scale[0],r[1]*scale[1],r[2]*scale[2],r[3]*scale[0],r[4]*scale[1],r[5]*scale[2],r[6]*scale[0],r[7]*scale[1],r[8]*scale[2]];
 const dot=(a:number,b:number)=>m[a*3]*m[b*3]+m[a*3+1]*m[b*3+1]+m[a*3+2]*m[b*3+2];
 return [dot(0,0),dot(0,1),dot(0,2),dot(1,1),dot(1,2),dot(2,2)];
}

const floatView=new Float32Array(1),intView=new Uint32Array(floatView.buffer);
/** IEEE 754 half precision, round to nearest; overflow saturates to the largest finite half. */
export function toHalf(value:number){
 floatView[0]=value;const bits=intView[0],sign=(bits>>>16)&0x8000;let exponent=((bits>>>23)&0xff)-127+15,mantissa=bits&0x7fffff;
 if(((bits>>>23)&0xff)===0xff)return sign|0x7c00|(mantissa?0x200:0);
 if(exponent>=31)return sign|0x7bff;
 if(exponent<=0){if(exponent<-10)return sign;mantissa|=0x800000;const shift=14-exponent;let half=mantissa>>shift;if((mantissa>>(shift-1))&1)half++;return sign|half;}
 let half=sign|(exponent<<10)|(mantissa>>13);if(mantissa&0x1000)half++;return half;
}
export function fromHalf(half:number){
 const sign=half&0x8000?-1:1,exponent=(half>>10)&0x1f,mantissa=half&0x3ff;
 if(exponent===0)return sign*mantissa*2**-24;if(exponent===31)return mantissa?NaN:sign*Infinity;
 return sign*(1+mantissa/1024)*2**(exponent-15);
}

/** Collects kept splats in order and packs them; `capacity` is an upper bound on kept splats. */
export class GaussianPacker{
 private kept=0;readonly shTexels:number;readonly shPerRow:number;
 centers:Float32Array;main:Float32Array;sh:Uint16Array;
 constructor(readonly capacity:number,readonly shDegree:0|1|2|3){
  this.shTexels=shTexels(shDegree);this.shPerRow=this.shTexels?Math.floor(TEXTURE_WIDTH/this.shTexels):1;
  const mainPerRow=TEXTURE_WIDTH/MAIN_TEXELS;
  this.centers=new Float32Array(capacity*3);
  this.main=new Float32Array(Math.max(1,Math.ceil(capacity/mainPerRow))*TEXTURE_WIDTH*4);
  this.sh=new Uint16Array(this.shTexels?Math.max(1,Math.ceil(capacity/this.shPerRow))*TEXTURE_WIDTH*4:4);
 }
 get count(){return this.kept;}
 /** `rest` holds the rest coefficients as [coefficient][channel] (length SH_REST[degree]*3), or is absent for degree 0. */
 add(x:number,y:number,z:number,opacity:number,cov:readonly number[],rgb:readonly number[],rest?:ArrayLike<number>){
  if(this.kept>=this.capacity)return false;
  const k=this.kept,m=k*MAIN_TEXELS*4;
  this.centers[k*3]=x;this.centers[k*3+1]=y;this.centers[k*3+2]=z;
  this.main.set([x,y,z,opacity,cov[0],cov[1],cov[2],cov[3],cov[4],cov[5],0,0,rgb[0],rgb[1],rgb[2],0],m);
  if(this.shTexels&&rest){const row=Math.floor(k/this.shPerRow),base=(row*TEXTURE_WIDTH+(k%this.shPerRow)*this.shTexels)*4,n=SH_REST[this.shDegree]*3;
   for(let i=0;i<n;i++)this.sh[base+i]=toHalf(rest[i]);}
  this.kept++;return true;
 }
 finish():CaptureGaussians{
  const n=this.kept,mainPerRow=TEXTURE_WIDTH/MAIN_TEXELS,mainRows=Math.max(1,Math.ceil(n/mainPerRow)),shRows=this.shTexels?Math.max(1,Math.ceil(n/this.shPerRow)):1;
  return {count:n,shDegree:this.shDegree,centers:this.centers.slice(0,n*3),main:this.main.slice(0,mainRows*TEXTURE_WIDTH*4),mainPerRow,mainRows,
   sh:this.shTexels?this.sh.slice(0,shRows*TEXTURE_WIDTH*4):new Uint16Array(4),shPerRow:this.shPerRow,shRows};
 }
}

/** View-dependent colour for one splat (the renderer's formula, here for tests): base + SH rest along direction d
 * (unit, from the camera to the splat, in the capture's frame), before clamping. */
export function shColor(base:readonly number[],rest:ArrayLike<number>,degree:number,d:[number,number,number]):[number,number,number]{
 const [x,y,z]=d,xx=x*x,yy=y*y,zz=z*z,out:[number,number,number]=[base[0],base[1],base[2]];
 const basis:number[]=[];
 if(degree>0)basis.push(-0.4886025119029199*y,0.4886025119029199*z,-0.4886025119029199*x);
 if(degree>1)basis.push(1.0925484305920792*x*y,-1.0925484305920792*y*z,0.31539156525252005*(2*zz-xx-yy),-1.0925484305920792*x*z,0.5462742152960396*(xx-yy));
 if(degree>2)basis.push(-0.5900435899266435*y*(3*xx-yy),2.890611442640554*x*y*z,-0.4570457994644658*y*(4*zz-xx-yy),0.3731763325901154*z*(2*zz-3*xx-3*yy),
  -0.4570457994644658*x*(4*zz-xx-yy),1.445305721320277*z*(xx-yy),-0.5900435899266435*x*(xx-3*yy));
 basis.forEach((b,j)=>{for(let c=0;c<3;c++)out[c]+=b*rest[j*3+c];});
 return out;
}
