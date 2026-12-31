import * as THREE from 'three';
import {syncCameraToMap} from './orbitalModelRenderer';
import {OVERLAY_ORDER,type MapOverlay,type OverlayFrame} from './mapOverlay';
export {mapOverlay} from './mapOverlay';

/** Construct reveal (owner, 28 Nov 2026: every data layer, new and old, forms in "like constructs ... animated
 * pixels", premium but cheap). When records appear, square light pixels converge on each record's position from a
 * scattered cloud while a ring of pixels widens and fades. One Points draw for every burst in flight; every position is
 * computed in the vertex shader from a start time, so a frame only updates one uniform. It draws as a pass on the map's
 * one overlay while bursts play (about 1.2 s): it opened a WebGL context of its own while the map was loading, which
 * made switching away from World Map stutter and flash (owner, 6 Dec 2026). A burst uploads only the pixels it wrote.
 * Paint only: the markers and models of the layer remain the records and the click targets. */

export type RevealPoint={lat:number;lng:number;altitude?:number};
export const REVEAL_LIMITS={pointsPerBurst:320,activePoints:1400,particlesPerPoint:22,durationSeconds:1.25};

const A=6378137,E2=6.69437999014e-3;
const CONVERGE=12,RING=REVEAL_LIMITS.particlesPerPoint-CONVERGE;

const vertexShader=`
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 target;
attribute vec3 offset;
attribute vec4 timing; // start (s), delay (0..1), size, kind (0 converge, 1 ring)
attribute vec3 tint;
uniform float now;
uniform float pixel;
uniform float duration;
varying vec3 vColor;
varying float vAlpha;
float easeOut(float t){return 1.0-pow(1.0-t,3.0);}
void main(){
  float p=clamp((now-timing.x-timing.y*0.38)/(duration*0.72),0.0,1.0);
  vec3 up=normalize(target);
  vec3 east=normalize(cross(vec3(0.0,0.0,1.0),up)+vec3(1e-6,0.0,0.0));
  vec3 north=cross(up,east);
  float reach=distance(cameraPosition,target)*0.055;
  vec3 world;
  float alpha;
  float size;
  if(timing.w<0.5){
    float e=easeOut(p);
    world=target+(east*offset.x+north*offset.y+up*abs(offset.z))*reach*(1.0-e);
    alpha=smoothstep(0.0,0.12,p)*(1.0-smoothstep(0.82,1.0,p));
    size=pixel*timing.z*(1.25-0.55*e);
  }else{
    float e=easeOut(p);
    float angle=offset.x;
    world=target+(east*cos(angle)+north*sin(angle))*reach*(0.12+0.7*e);
    alpha=smoothstep(0.0,0.08,p)*(1.0-p)*0.85;
    size=pixel*0.8;
  }
  if(p<=0.0)alpha=0.0;
  vColor=tint;
  vAlpha=alpha;
  vec4 mv=modelViewMatrix*vec4(world,1.0);
  gl_Position=projectionMatrix*mv;
  gl_PointSize=size;
  #include <logdepthbuf_vertex>
}`;
const fragmentShader=`
#include <logdepthbuf_pars_fragment>
varying vec3 vColor;
varying float vAlpha;
void main(){
  #include <logdepthbuf_fragment>
  vec2 c=abs(gl_PointCoord-0.5);
  float d=max(c.x,c.y);
  float core=1.0-smoothstep(0.30,0.5,d);
  float glow=1.0-smoothstep(0.0,0.5,length(gl_PointCoord-0.5));
  float a=(core*0.85+glow*0.35)*vAlpha;
  if(a<0.01)discard;
  gl_FragColor=vec4(vColor*(0.75+0.5*core),a);
}`;

/** Deterministic spread so repeated bursts look alike for the same record. */
const unit=(seed:number)=>{const v=Math.sin(seed*12.9898+78.233)*43758.5453;return v-Math.floor(v);};

export function createConstructReveal(overlay:MapOverlay){
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,1,.05,150_000_000);
 const earth=new THREE.Mesh(new THREE.SphereGeometry(1,64,48),new THREE.MeshBasicMaterial({colorWrite:false}));earth.scale.set(A*.99998,A*.99998,A*Math.sqrt(1-E2)*.99998);scene.add(earth);
 const capacity=REVEAL_LIMITS.activePoints*REVEAL_LIMITS.particlesPerPoint;
 const geometry=new THREE.BufferGeometry();
 const target=new Float32Array(capacity*3),offset=new Float32Array(capacity*3),timing=new Float32Array(capacity*4),tint=new Float32Array(capacity*3);
 const attributes={target:new THREE.BufferAttribute(target,3),offset:new THREE.BufferAttribute(offset,3),timing:new THREE.BufferAttribute(timing,4),tint:new THREE.BufferAttribute(tint,3)};
 for(const [name,attribute] of Object.entries(attributes)){attribute.setUsage(THREE.DynamicDrawUsage);geometry.setAttribute(name,attribute);}
 geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(capacity*3),3));
 const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
  uniforms:{now:{value:0},pixel:{value:5},duration:{value:REVEAL_LIMITS.durationSeconds}}});
 const points=new THREE.Points(geometry,material);points.frustumCulled=false;scene.add(points);
 const epoch=performance.now();
 const clock=()=>(performance.now()-epoch)/1000;
 let used=0,endsAt=0,disposed=false,removePass:(()=>void)|null=null;
 const point=new THREE.Vector3(),colour=new THREE.Color();
 // Leaves the overlay after the frame that drew the last pixels (not during the overlay's own loop over its passes).
 const leave=()=>{removePass?.();removePass=null;};
 const draw=({renderer,width,height,view}:OverlayFrame)=>{
  if(disposed)return false;
  const playing=clock()<endsAt;
  if(!playing){used=0;geometry.setDrawRange(0,0);queueMicrotask(leave);return false;}
  if(!syncCameraToMap(camera,view,width,height))return true;
  // Sizes are in device pixels; the overlay draws at up to 1.5 of them per CSS pixel.
  material.uniforms.now.value=clock();material.uniforms.pixel.value=5*renderer.getPixelRatio();
  renderer.render(scene,camera);
  return true;
 };
 return {
  /** Starts a burst at each point (at most REVEAL_LIMITS.pointsPerBurst). Returns when it will have finished (ms). */
  burst(list:readonly RevealPoint[],color:string,spreadSeconds=.45){
   if(disposed||!list.length)return 0;
   const start=clock(),shown=list.slice(0,REVEAL_LIMITS.pointsPerBurst);
   if(clock()>=endsAt)used=0;
   const from=used;
   // Additive pixels saturate where hundreds of records form in at once (a news cluster turned into a white blob,
   // native 28 Nov 2026): a large burst is drawn dimmer, so it reads as many pixels rather than one glare.
   colour.set(color).multiplyScalar(Math.max(.28,Math.min(1,70/Math.max(1,shown.length))));
   for(let index=0;index<shown.length;index++){
    if((used+REVEAL_LIMITS.particlesPerPoint)>capacity)break;
    const item=shown[index];if(!Number.isFinite(item.lat)||!Number.isFinite(item.lng))continue;
    const p=item.lat*Math.PI/180,l=item.lng*Math.PI/180,n=A/Math.sqrt(1-E2*Math.sin(p)**2),h=(item.altitude||0)+30;
    point.set((n+h)*Math.cos(p)*Math.cos(l),(n+h)*Math.cos(p)*Math.sin(l),(n*(1-E2)+h)*Math.sin(p));
    const begin=start+(shown.length>1?index/shown.length*spreadSeconds:0),seed=item.lat*31.7+item.lng*17.3;
    for(let k=0;k<REVEAL_LIMITS.particlesPerPoint;k++){
     const at=used+k,ring=k>=CONVERGE;
     target[at*3]=point.x;target[at*3+1]=point.y;target[at*3+2]=point.z;
     if(ring){offset[at*3]=(k-CONVERGE)/RING*Math.PI*2;offset[at*3+1]=0;offset[at*3+2]=0;}
     else{const a=unit(seed+k)*Math.PI*2,r=.35+unit(seed+k*7.1)*.65;offset[at*3]=Math.cos(a)*r;offset[at*3+1]=Math.sin(a)*r;offset[at*3+2]=.2+unit(seed+k*3.3)*.8;}
     timing[at*4]=begin;timing[at*4+1]=ring?.55:unit(seed+k*1.7);timing[at*4+2]=.7+unit(seed+k*5.9)*.7;timing[at*4+3]=ring?1:0;
     tint[at*3]=colour.r;tint[at*3+1]=colour.g;tint[at*3+2]=colour.b;
    }
    used+=REVEAL_LIMITS.particlesPerPoint;
   }
   // Upload only what this burst wrote (the whole buffer is about 1.6 MB).
   for(const attribute of Object.values(attributes)){attribute.clearUpdateRanges();attribute.addUpdateRange(from*attribute.itemSize,(used-from)*attribute.itemSize);attribute.needsUpdate=true;}
   geometry.setDrawRange(0,used);
   endsAt=Math.max(endsAt,start+spreadSeconds+REVEAL_LIMITS.durationSeconds+.1);
   if(!removePass)removePass=overlay.add({order:OVERLAY_ORDER.reveal,draw});else overlay.schedule();
   return (endsAt-clock())*1000;
  },
  dispose(){if(disposed)return;disposed=true;leave();geometry.dispose();material.dispose();earth.geometry.dispose();(earth.material as THREE.Material).dispose();},
 };
}
