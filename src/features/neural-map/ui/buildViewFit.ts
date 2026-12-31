import * as THREE from 'three';

/** Whether a box is fully on screen at a readable size: every corner inside the visible part of the view, and its
 * projection at least 4% of the viewport across. `band` is the visible vertical span in normalized device
 * coordinates (the Build panel and legend cover the rest of the canvas), so geometry drawn under the panel does
 * not count as seen. */
export function wellInView(box:THREE.Box3,camera:THREE.Camera,band?:{low:number;high:number}){
  const corner=new THREE.Vector3(),low=band&&band.high>band.low?band.low:-1,high=band&&band.high>band.low?band.high:1,margin=.02;
  let inside=0,lowX=Infinity,lowY=Infinity,highX=-Infinity,highY=-Infinity;
  for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
    corner.set(x,y,z).project(camera);
    if(corner.z>=-1&&corner.z<=1&&Math.abs(corner.x)<=1+margin&&corner.y>=low-margin&&corner.y<=high+margin)inside++;
    lowX=Math.min(lowX,corner.x);highX=Math.max(highX,corner.x);lowY=Math.min(lowY,corner.y);highY=Math.max(highY,corner.y);
  }
  return inside===8&&Math.max(highX-lowX,highY-lowY)/2>=.04;
}
