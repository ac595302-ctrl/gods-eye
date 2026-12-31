import {sdfRotation} from '../../../shared/sdfTree';

/** The camera a reference picture was taken from, as fitted to a construct: an orthographic view (a photo's
 * perspective is small next to the silhouette errors this fit corrects). It maps scene coordinates (the spec's own
 * units, as built) to picture pixels: yaw turns the camera about +Y from the front (+Z), pitch raises it, roll turns
 * the picture; `scale` is pixels per unit and (u0, v0) where the scene origin lands (v grows downward).
 * Depth is along the view: larger is nearer the camera. */
export type FitCamera={yaw:number;pitch:number;roll:number;scale:number;u0:number;v0:number};

/** World → view rotation (rows first): Rroll · Rx(pitch) · Ry(−yaw). */
export function viewRotation(camera:Pick<FitCamera,'yaw'|'pitch'|'roll'>):number[]{
 const y=-camera.yaw*Math.PI/180,p=camera.pitch*Math.PI/180,r=camera.roll*Math.PI/180;
 const cy=Math.cos(y),sy=Math.sin(y),cp=Math.cos(p),sp=Math.sin(p),cr=Math.cos(r),sr=Math.sin(r);
 // Ry(y): [cy,0,sy; 0,1,0; -sy,0,cy]; Rx(p): [1,0,0; 0,cp,-sp; 0,sp,cp]; Rz(r): [cr,-sr,0; sr,cr,0; 0,0,1].
 const a=[cy,0,sy, sp*sy,cp,-sp*cy, -cp*sy,sp,cp*cy];// Rx·Ry
 return [cr*a[0]-sr*a[3],cr*a[1]-sr*a[4],cr*a[2]-sr*a[5], sr*a[0]+cr*a[3],sr*a[1]+cr*a[4],sr*a[2]+cr*a[5], a[6],a[7],a[8]];
}

/** Projects points (x, y, z triples) into picture pixels and depth. */
export function projectPoints(camera:FitCamera,points:ArrayLike<number>,count=points.length/3,out=new Float32Array(count*3)){
 const R=viewRotation(camera),{scale:s,u0,v0}=camera;
 for(let i=0;i<count;i++){const x=points[i*3],y=points[i*3+1],z=points[i*3+2];
  out[i*3]=u0+s*(R[0]*x+R[1]*y+R[2]*z);out[i*3+1]=v0-s*(R[3]*x+R[4]*y+R[5]*z);out[i*3+2]=R[6]*x+R[7]*y+R[8]*z;}
 return out;
}
/** A picture pixel and a depth back into scene coordinates. */
export function unproject(camera:FitCamera,u:number,v:number,depth:number):[number,number,number]{
 const R=viewRotation(camera),vx=(u-camera.u0)/camera.scale,vy=(camera.v0-v)/camera.scale;
 return [R[0]*vx+R[3]*vy+R[6]*depth,R[1]*vx+R[4]*vy+R[7]*depth,R[2]*vx+R[5]*vy+R[8]*depth];
}
/** The unit direction toward the camera, in scene coordinates. */
export function towardCamera(camera:FitCamera):[number,number,number]{const R=viewRotation(camera);return [R[6],R[7],R[8]];}

/** An sdf node frame (`rotate`, degrees X then Y then Z) whose own axes are the camera's: x right, y up, z toward the
 * camera. A blob written at (u, v, depth) in view units then sits where the camera sees it. */
export function cameraFrameRotation(camera:FitCamera):[number,number,number]{
 const V=viewRotation(camera);
 // The frame maps own (view) coordinates to scene ones: Vᵀ, which sdfRotation writes as Rz·Ry·Rx.
 const M=[V[0],V[3],V[6], V[1],V[4],V[7], V[2],V[5],V[8]];
 const y=Math.asin(Math.max(-1,Math.min(1,-M[6]))),locked=Math.abs(Math.cos(y))<1e-7;
 // At ±90° about Y only the sum of the other two turns is defined: X is taken as 0.
 const x=locked?0:Math.atan2(M[7],M[8]),z=locked?Math.atan2(-M[1],M[4]):Math.atan2(M[3],M[0]);
 const angles=[x,y,z].map(a=>Math.round(a*180/Math.PI*1e6)/1e6) as [number,number,number];
 const back=sdfRotation(angles);if(back.some((value,i)=>Math.abs(value-M[i])>1e-5))throw Error('The camera frame could not be written as rotations.');
 return angles;
}
