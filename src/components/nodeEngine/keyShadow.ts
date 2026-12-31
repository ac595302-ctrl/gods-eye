import * as THREE from 'three';
import {KEY_LIGHT} from './keyShadowGlsl';
export * from './keyShadowGlsl';

/** Above this many casters the shadow pass draws an evenly spread fraction of them, each a little larger. */
export const KEY_SHADOW_CASTER_BUDGET=600_000;
export const KEY_SHADOW_MAX_SIZE=2048;

/** The radius the map covers for these bounds (0 when there is nothing to cover). */
export const shadowRadius=(bounds:THREE.Box3|undefined)=>{if(!bounds||bounds.isEmpty())return 0;const radius=bounds.min.distanceTo(bounds.max)*.5*1.03;return radius>0&&Number.isFinite(radius)?radius:0;};
type Uniform<T>={value:T};
export type KeyShadowUniforms={uShadowMap:Uniform<THREE.Texture|null>;uShadowC:Uniform<THREE.Vector3>;uShadowR:Uniform<number>;uShadowTexel:Uniform<number>;uShadowOn:Uniform<number>;uToLight:Uniform<THREE.Matrix3>;uKeyView:Uniform<THREE.Vector3>};
const FIXED_KEY=new THREE.Vector3(...KEY_LIGHT).normalize();
/** The construct's key light in the nodes' own space: the engine's key (upper left, toward the viewer) as seen from the
 * construct's front view (`view` points from the construct to that viewer; y is up). */
export function constructKeyLight(view:{x:number;y:number;z:number}|undefined,out=new THREE.Vector3()):THREE.Vector3{
 const z=new THREE.Vector3(view?.x??0,view?.y??0,view?.z??1);if(z.lengthSq()<1e-9)z.set(0,0,1);z.normalize();
 const x=new THREE.Vector3(0,1,0).cross(z);if(x.lengthSq()<1e-6)x.set(1,0,0);x.normalize();const y=new THREE.Vector3().crossVectors(z,x);
 return out.set(0,0,0).addScaledVector(x,FIXED_KEY.x).addScaledVector(y,FIXED_KEY.y).addScaledVector(z,FIXED_KEY.z).normalize();
}

/** Owns the shadow map and decides when it must be drawn again. The host supplies the caster object (its own vertex
 * shader over its own attributes, ending in keyShadowCasterVertex) and calls `update` once before each colour pass. */
let empty:THREE.DepthTexture|undefined;
/** A shadow sampler must hold a depth texture even while shadows are off: with none, every draw of the nodes was refused
 * by the graphics driver with an error (seen on each frame of a map without a lit construct, 30 Nov 2026). */
function noShadow(){
 if(!empty){empty=new THREE.DepthTexture(1,1,THREE.UnsignedIntType);empty.compareFunction=THREE.LessEqualCompare;empty.needsUpdate=true;empty.dispose=()=>undefined;}
 return empty;
}
export class KeyShadow{
 readonly uniforms:KeyShadowUniforms={uShadowMap:{value:noShadow()},uShadowC:{value:new THREE.Vector3()},uShadowR:{value:1},uShadowTexel:{value:1/1024},uShadowOn:{value:0},uToLight:{value:new THREE.Matrix3()},uKeyView:{value:FIXED_KEY.clone()}};
 /** For the caster material: the shared centre, radius and light axes plus the map's size in pixels. */
 readonly casterUniforms={uShadowC:this.uniforms.uShadowC,uShadowR:this.uniforms.uShadowR,uToLight:this.uniforms.uToLight,uCastPx:{value:1024}};
 /** How many times the map has been drawn (qualification and performance evidence). */
 renders=0;
 private target:THREE.WebGLRenderTarget|null=null;private readonly stage=new THREE.Scene();private readonly eye=new THREE.Camera();
 private readonly last=new Float32Array(5).fill(NaN);private lastVersion=NaN;private readonly centre=new THREE.Vector3();
 private readonly turn=new THREE.Matrix3();private readonly x=new THREE.Vector3();private readonly y=new THREE.Vector3();private readonly z=new THREE.Vector3();
 constructor(private readonly caster:THREE.Object3D){caster.frustumCulled=false;this.stage.add(caster);this.stage.matrixWorldAutoUpdate=false;}
 private resize(size:number){
  if(this.target?.width===size)return;this.target?.depthTexture?.dispose();this.target?.dispose();
  const depth=new THREE.DepthTexture(size,size,THREE.UnsignedIntType);depth.compareFunction=THREE.LessEqualCompare;depth.minFilter=depth.magFilter=THREE.LinearFilter;
  this.target=new THREE.WebGLRenderTarget(size,size,{depthTexture:depth,depthBuffer:true,stencilBuffer:false,generateMipmaps:false,format:THREE.RedFormat,type:THREE.UnsignedByteType});
  this.uniforms.uShadowMap.value=depth;this.uniforms.uShadowTexel.value=1/size;this.casterUniforms.uCastPx.value=size;this.lastVersion=NaN;
 }
 /** `modelView`: the colour camera's view matrix times the nodes' world matrix (rotation, translation and at most a
  * uniform scale). `light`: the unit direction to the key light in the nodes' own space. `bounds`: the nodes' bounds in
  * that space. `version`: any number that changes when the nodes, their facing or their level of detail change.
  * `aimed` runs once the light uniforms are set, before any draw (for host uniforms derived from them).
  * Returns true when the map was drawn again. Must not be called while another object is being drawn. */
 update(renderer:THREE.WebGLRenderer,modelView:THREE.Matrix4,light:THREE.Vector3,bounds:THREE.Box3|undefined,version:number,enabled:boolean,casters:number,aimed?:()=>void):boolean{
  const radius=shadowRadius(bounds);
  if(!enabled||!radius||!casters){this.uniforms.uShadowOn.value=0;this.uniforms.uKeyView.value.copy(FIXED_KEY);return false;}
  this.resize(casters>30000?KEY_SHADOW_MAX_SIZE:1024);
  // Light axes in the nodes' space (z toward the light), then in view space: only uniforms follow the camera.
  const e=modelView.elements,scale=Math.hypot(e[0],e[1],e[2])||1;
  this.z.copy(light).normalize();this.x.set(0,1,0).cross(this.z);if(this.x.lengthSq()<1e-6)this.x.set(1,0,0);this.x.normalize();this.y.crossVectors(this.z,this.x);
  this.turn.setFromMatrix4(modelView).multiplyScalar(1/scale);
  const x=this.x.applyMatrix3(this.turn),y=this.y.applyMatrix3(this.turn),z=this.z.applyMatrix3(this.turn);
  this.uniforms.uToLight.value.set(x.x,x.y,x.z,y.x,y.y,y.z,z.x,z.y,z.z);this.uniforms.uKeyView.value.copy(z);
  const c=bounds!.getCenter(this.centre).applyMatrix4(modelView);
  this.uniforms.uShadowC.value.set(c.dot(x),c.dot(y),c.dot(z));
  this.uniforms.uShadowR.value=radius*scale;this.uniforms.uShadowOn.value=1;aimed?.();
  // Drawn again only when the light moves relative to the nodes, their extent changes, or the host reports a change.
  const now=[light.x,light.y,light.z,radius,casters];
  let same=version===this.lastVersion;
  for(let index=0;same&&index<now.length;index++)if(!(Math.abs(now[index]-this.last[index])<=1e-6*Math.max(1,Math.abs(now[index]))))same=false;
  if(same)return false;
  this.last.set(now);this.lastVersion=version;
  const target=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel(),auto=renderer.autoClear;
  renderer.setRenderTarget(this.target);renderer.autoClear=false;renderer.clear(true,true,false);
  renderer.render(this.stage,this.eye);
  renderer.autoClear=auto;renderer.setRenderTarget(target,face,mip);this.renders++;
  return true;
 }
 /** Forces the next update to draw the map (after the caster's geometry or material was replaced). */
 invalidate(){this.lastVersion=NaN;}
 dispose(){this.target?.depthTexture?.dispose();this.target?.dispose();this.target=null;this.uniforms.uShadowMap.value=noShadow();this.uniforms.uShadowOn.value=0;}
}
