import * as THREE from 'three';
import {MAIN_TEXELS,TEXTURE_WIDTH,shTexels,type CaptureGaussians} from './gaussianData';

/** Draws a retained capture as full 3D Gaussians (node roadmap §4, 22 Nov 2026): each splat's covariance is projected
 * to an exact screen-space ellipse (EWA, as in 3D Gaussian splatting), its colour is evaluated from spherical harmonics
 * for the current view direction, and splats blend back to front, ordered in a worker. The data stays in the capture's
 * own frame on the GPU; placement and orientation are this mesh's matrix, so moving a capture never re-uploads it. */
const VERTEX=`precision highp float;precision highp int;
uniform highp sampler2D uMain;uniform highp sampler2D uSH;uniform int uMainPerRow;uniform int uSHPerRow;uniform int uSHTexels;uniform int uDegree;
uniform vec2 uViewport;uniform mat3 uNativeFromWorld;uniform float uLinearOut;uniform float uLodPixels;
attribute float splatIndex;
varying vec4 vColor;varying vec2 vPos;
ivec2 mainAt(int i,int k){return ivec2((i%uMainPerRow)*${MAIN_TEXELS}+k,i/uMainPerRow);}
vec4 shTex[12];
float shAt(int n){vec4 t=shTex[n/4];int r=n%4;return r==0?t.x:r==1?t.y:r==2?t.z:t.w;}
vec3 shCoef(int j){return vec3(shAt(j*3),shAt(j*3+1),shAt(j*3+2));}
vec3 toLinear(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(vec3(.04045),c));}
void main(){
 int i=int(splatIndex+.5);
 vec4 t0=texelFetch(uMain,mainAt(i,0),0),t1=texelFetch(uMain,mainAt(i,1),0),t2=texelFetch(uMain,mainAt(i,2),0),t3=texelFetch(uMain,mainAt(i,3),0);
 vec4 cam=modelViewMatrix*vec4(t0.xyz,1.);vec4 clip=projectionMatrix*cam;float bound=1.2*clip.w;
 if(cam.z>-1e-4||clip.x<-bound||clip.x>bound||clip.y<-bound||clip.y>bound){gl_Position=vec4(0.,0.,2.,1.);return;}
 // Covariance in the capture's frame, then through the model-view and the perspective Jacobian at this splat.
 mat3 sigma=mat3(t1.x,t1.y,t1.z,t1.y,t1.w,t2.x,t1.z,t2.x,t2.y);
 vec2 focal=vec2(projectionMatrix[0][0],projectionMatrix[1][1])*uViewport*.5;
 float z=cam.z,z2=z*z;
 mat3 J=mat3(focal.x/-z,0.,0.,0.,focal.y/-z,0.,focal.x*cam.x/z2,focal.y*cam.y/z2,0.);
 mat3 T=J*mat3(modelViewMatrix);mat3 cov=T*sigma*transpose(T);
 // A 0.3 px² low-pass keeps sub-pixel splats from flickering.
 float a=cov[0][0]+.3,b=cov[0][1],d=cov[1][1]+.3,mid=.5*(a+d),radius=length(vec2(.5*(a-d),b));
 float l1=mid+radius,l2=max(mid-radius,.1);
 vec2 e1=abs(b)>1e-9?normalize(vec2(b,l1-a)):(a>=d?vec2(1.,0.):vec2(0.,1.));vec2 e2=vec2(-e1.y,e1.x);
 // The quad covers √8 standard deviations along each axis, where the Gaussian has fallen to e⁻⁴ (as 3D Gaussian
 // splatting does), capped so a splat at the eye cannot fill the GPU. Fill is this renderer's main cost.
 // Opacity-aware extent: the quad stops where this splat's own alpha falls below 1/255 (at most √8 σ), so nearly
 // transparent splats, a large share of a real capture, cost a fraction of the fill. Below 1/255 it is not drawn.
 // Level of detail for splats smaller than uLodPixels on screen: a stable per-splat hash keeps a share that grows with
 // the splat's screen area (all are kept once they reach uLodPixels), and each kept splat stands in for the dropped
 // ones by taking their combined opacity, 1-(1-α)^(1/share). Without it a zoomed-out capture of a million splats
 // stacks thousands of sub-pixel layers per pixel (measured: 433 ms a frame on an M4 for a real 1M capture).
 float alpha=t0.w,spread=sqrt(l1);
 if(uLodPixels>0.&&spread<uLodPixels){
  float share=max(spread*spread/(uLodPixels*uLodPixels),.02);
  // Integer hash (sin-based hashes lose precision at large indices on GPUs and keep far too many).
  uint x=uint(i);x^=x>>16;x*=0x7feb352du;x^=x>>15;x*=0x846ca68bu;x^=x>>16;float h=float(x)*(1./4294967295.);
  if(h>share){gl_Position=vec4(0.,0.,2.,1.);return;}
  alpha=1.-pow(1.-min(alpha,.999),1./share);
 }
 float reach=sqrt(2.*log(max(alpha*255.,1.)));
 if(reach<.05){gl_Position=vec4(0.,0.,2.,1.);return;}
 reach=min(reach,2.8284);
 vec2 major=min(reach*sqrt(l1),2048.)*e1,minor=min(reach*sqrt(l2),2048.)*e2;
 vPos=position.xy*reach;
 gl_Position=vec4(clip.xy/clip.w+(position.x*major+position.y*minor)*2./uViewport,clip.z/clip.w,1.);
 // View-dependent colour: the direction from the camera to the splat, in the capture's own frame.
 vec3 c=t3.rgb;
 if(uDegree>0){
  int row=i/uSHPerRow,col=(i%uSHPerRow)*uSHTexels;
  for(int k=0;k<12;k++){if(k>=uSHTexels)break;shTex[k]=texelFetch(uSH,ivec2(col+k,row),0);}
  vec3 dir=normalize(uNativeFromWorld*((modelMatrix*vec4(t0.xyz,1.)).xyz-cameraPosition));
  float x=dir.x,y=dir.y,zz0=dir.z,xx=x*x,yy=y*y,zz=zz0*zz0;
  c+=-.4886025119029199*y*shCoef(0)+.4886025119029199*zz0*shCoef(1)-.4886025119029199*x*shCoef(2);
  if(uDegree>1){c+=1.0925484305920792*x*y*shCoef(3)-1.0925484305920792*y*zz0*shCoef(4)+.31539156525252005*(2.*zz-xx-yy)*shCoef(5)
   -1.0925484305920792*x*zz0*shCoef(6)+.5462742152960396*(xx-yy)*shCoef(7);}
  if(uDegree>2){c+=-.5900435899266435*y*(3.*xx-yy)*shCoef(8)+2.890611442640554*x*y*zz0*shCoef(9)-.4570457994644658*y*(4.*zz-xx-yy)*shCoef(10)
   +.3731763325901154*zz0*(2.*zz-3.*xx-3.*yy)*shCoef(11)-.4570457994644658*x*(4.*zz-xx-yy)*shCoef(12)+1.445305721320277*zz0*(xx-yy)*shCoef(13)-.5900435899266435*x*(xx-3.*yy)*shCoef(14);}
 }
 // Capture colours are already display (sRGB-encoded) colours: with the default sRGB output they pass straight through,
 // converted once per splat here rather than per pixel (fill is this renderer's main cost).
 c=clamp(c,0.,1.);vColor=vec4(uLinearOut>.5?toLinear(c):c,alpha);
}`;
// Half precision and no discard: a tile GPU keeps its fast path, and outside the ellipse alpha is simply zero.
const FRAGMENT=`precision mediump float;varying vec4 vColor;varying vec2 vPos;
void main(){float r2=dot(vPos,vPos);float alpha=r2<8.?vColor.a*exp(-.5*r2):0.;gl_FragColor=vec4(vColor.rgb*alpha,alpha);}`;

export class CaptureSplats{
 readonly mesh:THREE.Mesh;readonly count:number;readonly shDegree:number;
 private readonly order:THREE.InstancedBufferAttribute;private readonly textures:THREE.DataTexture[];private readonly worker:Worker|null;
 private readonly lastRow=new Float32Array(4).fill(NaN);private sorting=false;private pending=false;private spare:Float32Array|null=null;private sortId=0;
 private readonly modelView=new THREE.Matrix4();private readonly size=new THREE.Vector2();private rendered=0;private settle=0;
 /** `transform`: capture frame → scene units (column-major 4×4). `onSorted` asks the view to draw again. */
 constructor(data:CaptureGaussians,transform:ArrayLike<number>,onSorted:()=>void){
  this.count=data.count;this.shDegree=data.shDegree;
  const main=new THREE.DataTexture(data.main,TEXTURE_WIDTH,data.mainRows,THREE.RGBAFormat,THREE.FloatType);
  const sh=new THREE.DataTexture(data.sh,data.shDegree?TEXTURE_WIDTH:1,data.shDegree?data.shRows:1,THREE.RGBAFormat,THREE.HalfFloatType);
  this.textures=[main,sh];for(const texture of this.textures){texture.minFilter=texture.magFilter=THREE.NearestFilter;texture.generateMipmaps=false;texture.needsUpdate=true;}
  const geometry=new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array([-1,-1,0,1,-1,0,1,1,0,-1,1,0]),3));geometry.setIndex([0,1,2,0,2,3]);
  const identity=new Float32Array(data.count);for(let k=0;k<data.count;k++)identity[k]=k;
  this.order=new THREE.InstancedBufferAttribute(identity,1);this.order.setUsage(THREE.DynamicDrawUsage);geometry.setAttribute('splatIndex',this.order);
  geometry.instanceCount=data.count;
  const material=new THREE.ShaderMaterial({vertexShader:VERTEX,fragmentShader:FRAGMENT,transparent:true,depthWrite:false,depthTest:true,premultipliedAlpha:true,blending:THREE.NormalBlending,
   uniforms:{uMain:{value:main},uSH:{value:sh},uMainPerRow:{value:data.mainPerRow},uSHPerRow:{value:data.shPerRow},uSHTexels:{value:shTexels(data.shDegree)},uDegree:{value:data.shDegree},
    uViewport:{value:new THREE.Vector2(1,1)},uNativeFromWorld:{value:new THREE.Matrix3()},uLinearOut:{value:0},uLodPixels:{value:2}}});
  this.mesh=new THREE.Mesh(geometry,material);this.mesh.frustumCulled=false;this.mesh.renderOrder=12;this.mesh.name='neural-build-capture-gaussians';
  this.mesh.matrixAutoUpdate=false;this.mesh.matrix.fromArray(Array.from(transform));
  let worker:Worker|null=null;
  try{worker=new Worker(new URL('./splatSort.worker.ts',import.meta.url),{type:'module'});}catch{worker=null;}
  this.worker=worker;
  if(worker){worker.postMessage({type:'init',centers:data.centers.slice()});
   worker.onmessage=(event:MessageEvent<{type:'order';id:number;order:Float32Array}>)=>{
    if(event.data.id!==this.sortId)return;this.sorting=false;
    const previous=this.order.array as Float32Array;this.order.array=event.data.order;this.spare=previous;this.order.needsUpdate=true;
    if(this.pending){this.pending=false;this.requestSort();return;}
    // While the camera moves, the next render it causes picks up this order; only once it has stopped is one more
    // render asked for, so a sort never adds a render of its own.
    const at=this.rendered;window.clearTimeout(this.settle);this.settle=window.setTimeout(()=>{if(this.rendered===at)onSorted();},40);};}
  this.mesh.onBeforeRender=(renderer,_scene,camera)=>{this.rendered++;material.uniforms.uLinearOut.value=renderer.outputColorSpace===THREE.SRGBColorSpace?0:1;
   renderer.getDrawingBufferSize(this.size);(material.uniforms.uViewport.value as THREE.Vector2).copy(this.size);
   (material.uniforms.uNativeFromWorld.value as THREE.Matrix3).setFromMatrix4(this.mesh.matrixWorld).invert();
   this.modelView.multiplyMatrices(camera.matrixWorldInverse,this.mesh.matrixWorld);
   // Re-sort when the view direction turns by about half a degree or the camera moves noticeably along it; finer
   // changes cannot reorder overlapping splats visibly, and each sort uploads the whole order.
   const e=this.modelView.elements,row=[e[2],e[6],e[10],e[14]],last=this.lastRow;
   const turned=!(Number.isFinite(last[0]))||row[0]*last[0]+row[1]*last[1]+row[2]*last[2]<.99996;
   const moved=!(Math.abs(row[3]-last[3])<=.004*Math.max(1e-6,Math.abs(row[3])));
   if(turned||moved){last.set(row);this.requestSort();}
  };
 }
 private requestSort(){
  if(!this.worker)return;if(this.sorting){this.pending=true;return;}
  this.sorting=true;this.sortId++;const out=this.spare&&this.spare.length===this.count?this.spare:new Float32Array(this.count);this.spare=null;
  this.worker.postMessage({type:'sort',id:this.sortId,row:Array.from(this.lastRow),out},[out.buffer]);
 }
 /** A new placement (capture frame → scene units, column-major). */
 setTransform(transform:ArrayLike<number>){this.mesh.matrix.fromArray(Array.from(transform));this.mesh.matrixWorldNeedsUpdate=true;this.lastRow.fill(NaN);}
 dispose(){window.clearTimeout(this.settle);this.worker?.terminate();this.mesh.geometry.dispose();(this.mesh.material as THREE.Material).dispose();for(const texture of this.textures)texture.dispose();this.mesh.removeFromParent();}
}
