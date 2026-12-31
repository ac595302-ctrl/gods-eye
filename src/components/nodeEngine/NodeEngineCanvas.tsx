import React,{useEffect,useMemo,useRef,useState} from 'react';
import * as THREE from 'three';
import {Lock,Unlock,ScanEye,ZoomIn,ZoomOut} from 'lucide-react';
import {outcomeColor} from '../visual/dataVisuals';
import {sceneCount,sceneNodeAt,validateNodeScene,type NodeScene,type SceneNode} from './nodeScene';
import {partSpacingScale,surfaceSpacing} from './sampling';
import './nodeEngine.css';
import {startVisibilityOwnedInterval} from '../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../platform/windows/ownerWindow';
import {useRestingDrawing,type RestingDrawing} from '../../platform/sessions/restingDrawing';
import {NODE_POINT_FRAGMENT as FRAGMENT} from './nodePointShader';

const MOVE_MS=1200,STEP_LIMIT=6,MAX_LABELS=48;
// Each dot is a shaded sphere drawn in one fragment and moved by the GPU, so 100,000 cost little more than 1,000.
// A node with a surface direction is shaded by that surface, and hidden when it faces away, so objects read as solid.
const VERTEX=`attribute float aGlyph;attribute vec3 aFrom;attribute vec3 aTo;attribute vec3 aTint;attribute vec3 aFacing;attribute float aSize;attribute float aDelay;attribute float aDim;attribute float aIndex;
uniform float uProgress;uniform float uSize;uniform float uPixel;uniform float uHover;uniform float uDepth;uniform float uSolid;uniform float uSmooth;varying float vGlyph;varying vec3 vTint;varying vec3 vFacing;varying float vFade;varying float vDim;varying float vHot;varying float vHas;varying float vOcc;varying float vMat;varying vec3 vShapeA;varying vec3 vShapeB;
void main(){vOcc=1.;vMat=0.;vShapeA=vec3(0.);vShapeB=vec3(0.);float local=clamp((uProgress-aDelay*.28)/.72,0.,1.);float eased=local<.5?4.*local*local*local:1.-pow(-2.*local+2.,3.)/2.;vec3 at=mix(aFrom,aTo,eased);
vec4 view=modelViewMatrix*vec4(at,1.);gl_Position=projectionMatrix*view;float hot=abs(aIndex-uHover)<.5?1.:0.;vHot=hot;vGlyph=aGlyph;vTint=aTint;vDim=aDim;vFade=clamp((-view.z-uDepth+1.1)/3.2,0.,1.);
vHas=step(.1,length(aFacing));vFacing=vHas>.5?normalize(normalMatrix*aFacing):vec3(0.,0.,1.);
if(uSolid>.5&&vHas>.5&&dot(vFacing,normalize(-view.xyz))<-.08)gl_Position=vec4(2.,2.,2.,1.);
gl_PointSize=max(1.5,uSize*aSize*(1.+hot*.7)*mix(1.,1.7,uSmooth*vHas)*uPixel/-view.z);}`;

const LINE_VERTEX=`attribute vec3 aFrom;attribute vec3 aTo;attribute float aDelay;attribute float aWeight;uniform float uProgress;uniform float uDepth;varying float vFade;varying float vWeight;void main(){float local=clamp((uProgress-aDelay*.28)/.72,0.,1.);float eased=local<.5?4.*local*local*local:1.-pow(-2.*local+2.,3.)/2.;vec4 view=modelViewMatrix*vec4(mix(aFrom,aTo,eased),1.);gl_Position=projectionMatrix*view;vWeight=aWeight;vFade=clamp((-view.z-uDepth+1.1)/3.2,0.,1.);}`;
const LINE_FRAGMENT=`precision highp float;varying float vFade;varying float vWeight;uniform vec3 uColor;uniform float uAlpha;void main(){gl_FragColor=vec4(uColor,min(1.,uAlpha*vWeight)*(1.-vFade*.55));}`;
// Soft dark blots under an object ground it. They're the same points pressed flat onto the floor.
const SHADOW_VERTEX=`attribute vec3 aFrom;attribute vec3 aTo;attribute float aDelay;uniform float uProgress;uniform float uFloor;uniform float uPixel;uniform float uSize;void main(){float local=clamp((uProgress-aDelay*.28)/.72,0.,1.);float eased=local<.5?4.*local*local*local:1.-pow(-2.*local+2.,3.)/2.;vec3 at=mix(aFrom,aTo,eased);at.y=uFloor;vec4 view=modelViewMatrix*vec4(at,1.);gl_Position=projectionMatrix*view;gl_PointSize=max(2.,uSize*uPixel/-view.z);}`;
const SHADOW_FRAGMENT=`precision highp float;uniform float uShadow;void main(){vec2 p=gl_PointCoord*2.-1.;float r2=dot(p,p);if(r2>1.)discard;gl_FragColor=vec4(0.01,0.02,0.04,(1.-r2)*uShadow);}`;
// Eye-dome lighting, the standard way point clouds gain depth: a pixel darkens where its neighbours sit nearer.
const POST_VERTEX=`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const POST_FRAGMENT=`precision highp float;varying vec2 vUv;uniform sampler2D tColor;uniform sampler2D tDepth;uniform vec2 uTexel;uniform float uNear;uniform float uFar;uniform float uStrength;
float linear(float d){return uNear*uFar/(uFar-d*(uFar-uNear));}
void main(){vec4 c=texture2D(tColor,vUv);float d=texture2D(tDepth,vUv).x;if(d>=1.){gl_FragColor=c;return;}float z=log(linear(d));float sum=0.;
for(int i=0;i<8;i+=1){float a=float(i)*.7854;vec2 o=vec2(cos(a),sin(a))*uTexel*1.6;float e=texture2D(tDepth,vUv+o).x;sum+=max(0.,z-log(linear(e>=1.?d:e)));}
gl_FragColor=vec4(c.rgb*exp(-sum*uStrength),c.a);}`;
const hexTint=(value:string)=>{const color=new THREE.Color(value);return [color.r,color.g,color.b];};
const toneTint=(tone:number)=>{const match=outcomeColor(tone).match(/\d+/g)!;return [Number(match[0])/255,Number(match[1])/255,Number(match[2])/255];};
const BASIS_LABEL={source:'From source data',calculation:'Calculated',template:'Template, not data',illustration:'Illustration, not data'} as const;

/** Lines of a real pitch, to scale, in the same units the soccer translator places players. */
function pitchLines(){
 const L=3.1/2,W=3.1*68/105/2,u=3.1/105,points:number[]=[];
 const line=(x1:number,z1:number,x2:number,z2:number)=>points.push(x1,0,z1,x2,0,z2);
 const box=(x1:number,z1:number,x2:number,z2:number)=>{line(x1,z1,x2,z1);line(x2,z1,x2,z2);line(x2,z2,x1,z2);line(x1,z2,x1,z1);};
 box(-L,-W,L,W);line(0,-W,0,W);
 for(const side of [-1,1]){box(side*L,-20.16*u,side*(L-16.5*u),20.16*u);box(side*L,-9.16*u,side*(L-5.5*u),9.16*u);}
 for(let index=0;index<48;index+=1){const a=index/48*Math.PI*2,b=(index+1)/48*Math.PI*2,r=9.15*u;line(Math.cos(a)*r,Math.sin(a)*r,Math.cos(b)*r,Math.sin(b)*r);}
 return new Float32Array(points);
}
/** What angle a formation reads best from: flat shapes get tilted toward the viewer. */
function bestTilt(positions:Float32Array,space:NodeScene['space']){
 let low=Infinity,high=-Infinity;
 for(let index=1;index<positions.length;index+=3){low=Math.min(low,positions[index]);high=Math.max(high,positions[index]);}
 if(high-low<.02)return space==='pitch'?.72:.95;
 return space==='geo'?-.62:space==='object'?.3:0;
}
/** How far back to stand so a formation fills the view without clipping, at any stage shape. */
function framingDistance(positions:Float32Array,aspect:number,tilt=0,turning=true,fov=38){
 const half=Math.tan(fov*Math.PI/360),cos=Math.cos(tilt),sin=Math.sin(tilt);
 // A pitch stays in frame even when the dots on it don't reach the touchlines.
 let width=turning?.2:1.62,height=turning?.2:1.05*Math.max(.3,Math.abs(sin)),radius=.2;
 for(let index=0;index<positions.length;index+=3){
  const x=positions[index],y=positions[index+1],z=positions[index+2];
  width=Math.max(width,Math.abs(x));height=Math.max(height,Math.abs(y*cos-z*sin));radius=Math.max(radius,Math.hypot(x,y,z));
 }
 const across=turning?radius:width;
 return Math.max(1.5,Math.min(10,Math.max(across/(half*Math.max(.4,aspect)),(turning?Math.max(height*1.14,radius*.5):height*1.3)/half)*(turning?1.2:1.08)+(turning?.1:.6)));
}

/** Builds a scene from its nodes and moves them between formations. Every dot can be opened. */
/** `onPick`: the host shows its own details for a clicked node (a layer editor's inspector); the built-in details card is
 * then not shown. `keepView`: a host that rebuilds the scene as the operator edits it (same nodes, new values) keeps the
 * camera, pan and arrangement the operator chose, with no entry animation, instead of starting over each time. `still`: no
 * opening turn, for ground that is read as a map with north up. */
/** `focus`: a ring the host moves to mark its selection (a layer editor's chosen point), in scene units, without
 * rebuilding the scene: rebuilding 157,000 nodes for a selection held the page 381 ms (28 Nov 2026). */
export type CanvasFocus={at:[number,number,number];radius:number};
export default function NodeEngineCanvas({scene,fill=false,assembled=false,onOpenRecord,onPick,keepView=false,still=false,focus=null}:{scene:NodeScene;still?:boolean;fill?:boolean;assembled?:boolean;onOpenRecord?(id:string):void;onPick?(node:SceneNode|null):void;keepView?:boolean;focus?:CanvasFocus|null}){
 const pickRef=useRef(onPick);pickRef.current=onPick;
 const focusRef=useRef(focus);focusRef.current=focus;
 const viewRef=useRef<{distance:number;framedAt:number;turnX:number;turnY:number;panX:number;panY:number;formation:string}|null>(null);
 const keptFormation=()=>{const id=keepView?viewRef.current?.formation:undefined;return id&&scene.formations.some(item=>item.id===id)?id:undefined;};
 const problems=useMemo(()=>validateNodeScene(scene),[scene]);
 const holder=useRef<HTMLDivElement>(null),labelLayer=useRef<HTMLDivElement>(null),speed=useRef<HTMLSpanElement>(null);
 const [cameraLocked,setCameraLocked]=useState(false);
 const cameraLock=useRef(false);cameraLock.current=cameraLocked;
 const [formationId,setFormationId]=useState(scene.formations[0]?.id),[picked,setPicked]=useState<SceneNode|null>(null),[hovered,setHovered]=useState<{label:string;x:number;y:number}|null>(null),[failed,setFailed]=useState(''),[isolated,setIsolated]=useState<string|null>(null);
 const formationRef=useRef(formationId);formationRef.current=formationId;
 useEffect(()=>{setFormationId(keptFormation()||scene.formations[0]?.id);setPicked(null);setIsolated(null);},[scene]);// eslint-disable-line react-hooks/exhaustive-deps
 const formation=scene.formations.find(item=>item.id===formationId)??scene.formations[0];
 const drive=useRef<{go(id:string):void;isolate(group:string|null):void;zoom(factor:number):void;fit():void;focus(value:CanvasFocus|null):void}|null>(null);
 // The Neural Map that holds this drawing can rest out of sight.
 const resting=useRef<RestingDrawing|null>(null);useRestingDrawing(()=>resting.current);
 const groupColor=useMemo(()=>new Map(scene.groups?.map(group=>[group.id,group.color])),[scene]);
 const count=sceneCount(scene);
 useEffect(()=>{
  const box=holder.current;
  if(!box||problems.length)return;
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({antialias:false,alpha:true,powerPreference:'high-performance'});}catch{setFailed('This view needs WebGL, which is unavailable here.');return;}
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));box.appendChild(renderer.domElement);
  const world=new THREE.Scene(),camera=new THREE.PerspectiveCamera(38,1,.05,60),stage=new THREE.Group();world.add(stage);
  const random=(index:number)=>{const value=Math.sin(index*12.9898)*43758.5453;return value-Math.floor(value);};
  const kept=keepView?viewRef.current:null,keptId=keptFormation();
  const first=(keptId&&scene.formations.find(item=>item.id===keptId))||scene.formations[0];
  const geometry=new THREE.BufferGeometry();
  const assemblyFrom=new Float32Array(count*3);
  for(let index=0;index<count;index++){const angle=index*2.399963;assemblyFrom[index*3]=Math.cos(angle)*(1.8+random(index)*.8);assemblyFrom[index*3+1]=2.3+random(index+17);assemblyFrom[index*3+2]=Math.sin(angle)*(1.8+random(index)*.8);}
  const fromAttr=new THREE.BufferAttribute(assemblyFrom,3),toAttr=new THREE.BufferAttribute(new Float32Array(first.positions),3),facingAttr=new THREE.BufferAttribute(new Float32Array(count*3),3);
  if(first.normals)facingAttr.set(first.normals);
  const tints=new Float32Array(count*3),sizes=new Float32Array(count).fill(1),delays=new Float32Array(count),dims=new Float32Array(count).fill(1),indices=new Float32Array(count);
  const glyphs=new Float32Array(count),shapeIndex=(shape:string|undefined)=>Math.max(0,['round','square','diamond','triangle','ring'].indexOf(shape||'round'));
  const tintOf=(group:string|undefined,tone:number,color?:string)=>color?hexTint(color):group&&groupColor.get(group)?hexTint(groupColor.get(group)!):toneTint(tone);
  if(scene.cloud){
   const partTints=scene.cloud.parts.map(part=>tintOf(part.group,part.tone,part.color));
   // A measured surface's own colours (from its texture) replace its part colour node by node.
   const own=scene.cloud.tints;
   for(let index=0;index<count;index+=1){const part=scene.cloud.part[index],at=index*3,tint=own&&own[at]===own[at]?[own[at],own[at+1],own[at+2]]:partTints[part];tints[at]=tint[0];tints[at+1]=tint[1];tints[at+2]=tint[2];sizes[index]=scene.cloud.parts[part].size??1;glyphs[index]=shapeIndex(scene.cloud.parts[part].nodeShape);delays[index]=random(index);indices[index]=index;}
  }else scene.nodes.forEach((node,index)=>{tints.set(tintOf(node.group,node.tone,node.color),index*3);sizes[index]=node.size??1;glyphs[index]=shapeIndex(node.nodeShape);delays[index]=random(index);indices[index]=index;});
  geometry.setAttribute('aGlyph',new THREE.BufferAttribute(glyphs,1));geometry.setAttribute('position',toAttr);geometry.setAttribute('aFrom',fromAttr);geometry.setAttribute('aTo',toAttr);geometry.setAttribute('aFacing',facingAttr);
  geometry.setAttribute('aTint',new THREE.BufferAttribute(tints,3));geometry.setAttribute('aSize',new THREE.BufferAttribute(sizes,1));geometry.setAttribute('aDelay',new THREE.BufferAttribute(delays,1));
  const dimAttr=new THREE.BufferAttribute(dims,1);geometry.setAttribute('aDim',dimAttr);geometry.setAttribute('aIndex',new THREE.BufferAttribute(indices,1));
  const solid=!!scene.solid;
  const baseSize=Math.max(.014,Math.min(.062,.1*Math.sqrt(300/Math.max(1,count))));
  // A solid's dots are sized from their real spacing, so its surface closes up at any node count. .689 is 2·tan(19°).
  const solidSize=solid?surfaceSpacing(first.positions,count)*1.62/.689:0;
  if(solid&&scene.cloud){
   // Thin wings and big hulls have different spacing, so each part's dots are sized from its own.
   const factors=partSpacingScale(first.positions,count,scene.cloud.part);
   for(let index=0;index<count;index+=1)sizes[index]*=factors[index];
  }
  const material=new THREE.ShaderMaterial({vertexShader:VERTEX,fragmentShader:FRAGMENT,transparent:true,depthWrite:true,depthTest:true,uniforms:{uProgress:{value:0},uSize:{value:solid?solidSize:baseSize},uPixel:{value:600},uHover:{value:-1},uDepth:{value:4.5},uSolid:{value:solid?1:0},uSmooth:{value:solid?1:0}}});
  const points=new THREE.Points(geometry,material);points.frustumCulled=false;points.renderOrder=2;stage.add(points);
  // Links morph with their nodes, so they're drawn from the same two sets of positions.
  const lineMaterial=new THREE.ShaderMaterial({vertexShader:LINE_VERTEX,fragmentShader:LINE_FRAGMENT,transparent:true,depthWrite:false,uniforms:{uProgress:material.uniforms.uProgress,uDepth:material.uniforms.uDepth,uColor:{value:new THREE.Color(0x9fc4dc)},uAlpha:{value:count>800?.2:.6}}});
  const lineGeometry=new THREE.BufferGeometry();const lines=new THREE.LineSegments(lineGeometry,lineMaterial);lines.frustumCulled=false;stage.add(lines);
  const setLines=(links:Uint32Array|undefined,weights:Float32Array|undefined,from:Float32Array,to:Float32Array)=>{
   const size=links?.length||0,fromLine=new Float32Array(size*3),toLine=new Float32Array(size*3),delayLine=new Float32Array(size),weightLine=new Float32Array(size);
   for(let index=0;index<size;index+=1){const node=links![index];for(let axis=0;axis<3;axis+=1){fromLine[index*3+axis]=from[node*3+axis];toLine[index*3+axis]=to[node*3+axis];}delayLine[index]=delays[node];weightLine[index]=weights?.2+weights[index>>1]*1.6:1;}
   lineGeometry.setAttribute('position',new THREE.BufferAttribute(toLine,3));lineGeometry.setAttribute('aFrom',new THREE.BufferAttribute(fromLine,3));lineGeometry.setAttribute('aTo',new THREE.BufferAttribute(toLine,3));lineGeometry.setAttribute('aDelay',new THREE.BufferAttribute(delayLine,1));lineGeometry.setAttribute('aWeight',new THREE.BufferAttribute(weightLine,1));
   lines.visible=size>0;
  };
  setLines(first.links??scene.links,first.linkWeights,assemblyFrom,first.positions);
  const lowest=(positions:Float32Array)=>{let low=Infinity;for(let index=1;index<positions.length;index+=3)low=Math.min(low,positions[index]);return low;};
  // A quiet ground: real pitch markings for a pitch, a faint grid otherwise.
  const groundMaterial=new THREE.LineBasicMaterial({color:scene.space==='pitch'?0x7fa8c2:0x3a6a86,transparent:true,opacity:scene.space==='pitch'?.8:.2,depthWrite:false});
  const groundGeometry=new THREE.BufferGeometry();
  if(scene.space==='pitch')groundGeometry.setAttribute('position',new THREE.BufferAttribute(pitchLines(),3));
  else{const grid:number[]=[];for(let line=-7;line<=7;line+=1){const at=line*.4;grid.push(at,0,-2.8,at,0,2.8,-2.8,0,at,2.8,0,at);}groundGeometry.setAttribute('position',new THREE.Float32BufferAttribute(grid,3));}
  const ground=new THREE.LineSegments(groundGeometry,groundMaterial);ground.position.y=scene.space==='pitch'?-.002:Math.min(-.2,lowest(first.positions)-.12);ground.frustumCulled=false;stage.add(ground);
  // A map ('geo') lies in x and y with height along z: a floor grid and pressed shadows on y would sit beside it, not under it.
  const onMap=scene.space==='geo';if(onMap)ground.visible=false;
  const ringMaterial=new THREE.MeshBasicMaterial({color:'#7fd6f0',transparent:true,opacity:.92,depthTest:false,side:THREE.DoubleSide});
  const ring=new THREE.Mesh(new THREE.RingGeometry(.82,1,72),ringMaterial);ring.renderOrder=6;ring.visible=false;if(!onMap)ring.rotation.x=-Math.PI/2;stage.add(ring);
  const shadowMaterial=new THREE.ShaderMaterial({vertexShader:SHADOW_VERTEX,fragmentShader:SHADOW_FRAGMENT,transparent:true,depthWrite:false,uniforms:{uProgress:material.uniforms.uProgress,uFloor:{value:ground.position.y+.002},uPixel:material.uniforms.uPixel,uSize:{value:Math.max(.05,solidSize*9)},uShadow:{value:Math.min(.05,5/Math.max(1,count)*12)}}});
  // A soft shadow needs few dots, and drawing every large one was the slowest part of a big scene.
  const shadowEvery=Math.max(1,Math.ceil(count/5000)),shadowGeometry=new THREE.BufferGeometry();
  for(const name of ['position','aFrom','aTo','aDelay'])shadowGeometry.setAttribute(name,geometry.getAttribute(name));
  shadowGeometry.setIndex(Array.from({length:Math.floor(count/shadowEvery)},(_,index)=>index*shadowEvery));
  shadowMaterial.uniforms.uSize.value*=Math.sqrt(shadowEvery);shadowMaterial.uniforms.uShadow.value=Math.min(.05,60/Math.min(count,5000));
  const shadow=new THREE.Points(shadowGeometry,shadowMaterial);shadow.frustumCulled=false;shadow.renderOrder=1;shadow.visible=solid&&!onMap;stage.add(shadow);
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const groundFor=(positions:Float32Array)=>{if(scene.space==='pitch'){let flat=true;for(let index=1;index<positions.length;index+=3)if(Math.abs(positions[index])>.02){flat=false;break;}return flat;}return true;};
  const sequence=scene.formations.length>STEP_LIMIT;
  const aspectOf=()=>box.clientWidth/Math.max(1,box.clientHeight),turning=scene.space!=='pitch';
  const frameFor=(positions:Float32Array)=>framingDistance(positions,aspectOf(),bestTilt(positions,scene.space),turning);
  let distance=frameFor(first.positions),distanceFrom=distance,distanceTo=distance,framedAt=distance,turnX=bestTilt(first.positions,scene.space),turnY=scene.space==='object'?-.55:0,tiltFrom=turnX,tiltTo=turnX;
  let frame=0,started=performance.now(),moving=!reduced&&!assembled,lastDraw=0,drifting=!still,dragging:null|{x:number;y:number;turnX:number;turnY:number;moved:boolean;panX:number;panY:number;pan:boolean}=null,current=first.positions,hoverIndex=-1,driftUntil=performance.now()+3500;
  material.uniforms.uProgress.value=moving?0:1;
  // Everything is drawn into a buffer first, so the depth pass can see it.
  const depthTexture=new THREE.DepthTexture(4,4,THREE.UnsignedIntType);
  const target=new THREE.WebGLRenderTarget(4,4,{samples:count>40000?0:4,depthTexture,depthBuffer:true});
  const postScene=new THREE.Scene(),postCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const postMaterial=new THREE.ShaderMaterial({vertexShader:POST_VERTEX,fragmentShader:POST_FRAGMENT,depthTest:false,depthWrite:false,transparent:false,blending:THREE.NoBlending,uniforms:{tColor:{value:target.texture},tDepth:{value:depthTexture},uTexel:{value:new THREE.Vector2(1/4,1/4)},uNear:{value:camera.near},uFar:{value:camera.far},uStrength:{value:solid?Math.max(14,60-count/2500):28}}});
  const postQuad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),postMaterial);postScene.add(postQuad);
  const labels=(scene.labels||[]).slice(0,MAX_LABELS),labelNodes=labelLayer.current?[...labelLayer.current.children] as HTMLElement[]:[],projected=new THREE.Vector3();
  const placeLabels=()=>{
   if(!labels.length||!labelNodes.length)return;
   stage.updateMatrixWorld();camera.updateMatrixWorld();
   const width=box.clientWidth,height=box.clientHeight,taken:Array<[number,number,number,number]>=[];
   labels.forEach((label,order)=>{
    const element=labelNodes[order];if(!element)return;
    const live=moving?null:current;
    if(!live){element.style.opacity='0';return;}
    projected.set(live[label.index*3],live[label.index*3+1],live[label.index*3+2]).applyMatrix4(stage.matrixWorld).project(camera);
    const x=(projected.x+1)/2*width,y=(1-projected.y)/2*height+14,w=element.offsetWidth,h=element.offsetHeight,left=x-w/2,top=y;
    const clash=taken.some(([a,b,c,d])=>left<c&&left+w>a&&top<d&&top+h>b);
    if(clash||dims[label.index]===0){element.style.opacity='0';return;}
    taken.push([left,top,left+w,top+h]);element.style.opacity='1';element.style.transform=`translate(${left}px,${top}px)`;
   });
  };
  let panX=0,panY=0;
  // A rebuilt scene of the same nodes keeps the operator's view (keepView), already in place.
  if(kept){distance=distanceTo=distanceFrom=kept.distance;framedAt=kept.framedAt;turnX=tiltFrom=tiltTo=kept.turnX;turnY=kept.turnY;panX=kept.panX;panY=kept.panY;moving=false;drifting=false;material.uniforms.uProgress.value=1;}
  const draw=()=>{
   // A map turns about its up axis (z), like a turntable; other scenes about y.
   stage.position.set(panX,panY,0);if(onMap)stage.rotation.set(turnX,0,turnY);else stage.rotation.set(turnX,turnY,0);camera.position.set(0,0,distance);material.uniforms.uDepth.value=distance;
   if(!solid)material.uniforms.uSize.value=baseSize*Math.max(1,framedAt/4.5);
   renderer.setRenderTarget(target);renderer.clear();renderer.render(world,camera);renderer.setRenderTarget(null);renderer.render(postScene,postCamera);
   placeLabels();
  };
  let framed=box.clientHeight>0;
  const size=()=>{const width=box.clientWidth,height=box.clientHeight;if(!width||!height)return;if(!framed){framed=true;if(!kept)distance=distanceTo=distanceFrom=framedAt=frameFor(first.positions);}renderer.setSize(width,height);camera.aspect=width/height;camera.updateProjectionMatrix();const pixels=renderer.getPixelRatio();material.uniforms.uPixel.value=height*pixels;target.setSize(Math.floor(width*pixels),Math.floor(height*pixels));postMaterial.uniforms.uTexel.value.set(1/(width*pixels),1/(height*pixels));draw();};
  let frameTotal=0,frameSeen=0;
  const tick=(now:number)=>{
   frame=0;
   if(lastDraw&&now-lastDraw<200){frameTotal+=now-lastDraw;frameSeen+=1;if(frameSeen>=30){if(speed.current)speed.current.textContent=`, about ${(frameTotal/frameSeen).toFixed(0)} ms a frame`;frameTotal=0;frameSeen=0;}}
   if(moving){
    const progress=Math.min(1,(now-started)/(sequence?240:MOVE_MS));material.uniforms.uProgress.value=progress;
    const eased=progress<.5?2*progress*progress:1-Math.pow(-2*progress+2,2)/2;turnX=tiltFrom+(tiltTo-tiltFrom)*eased;distance=distanceFrom+(distanceTo-distanceFrom)*eased;
    if(progress>=1)moving=false;
   }
   if(turning&&drifting&&!cameraLock.current&&!dragging&&!reduced&&!document.hidden&&now<driftUntil&&lastDraw){turnY+=(now-lastDraw)*.00011;}
   lastDraw=now;draw();
   if(moving||(turning&&drifting&&!cameraLock.current&&!reduced&&now<driftUntil))frame=requestAnimationFrame(tick);
  };
  const wake=()=>{if(!frame)frame=requestAnimationFrame(tick);};
  drive.current={
   go(id){
    const next=scene.formations.find(item=>item.id===id);if(!next)return;
    const from=current;
    fromAttr.set(from);fromAttr.needsUpdate=true;toAttr.set(next.positions);toAttr.needsUpdate=true;
    if(next.normals)facingAttr.set(next.normals);else facingAttr.array.fill(0);facingAttr.needsUpdate=true;
    setLines(next.links??scene.links,next.linkWeights,from,next.positions);
    current=next.positions;material.uniforms.uProgress.value=reduced?1:0;started=performance.now();moving=!reduced;tiltFrom=turnX;tiltTo=bestTilt(next.positions,scene.space);distanceFrom=distance;distanceTo=frameFor(next.positions);framedAt=Math.max(framedAt,distanceTo);
    ground.visible=!onMap&&groundFor(next.positions);shadow.visible=solid&&!!next.normals&&!onMap;if(scene.space!=='pitch'){ground.position.y=Math.min(-.2,lowest(next.positions)-.12);shadowMaterial.uniforms.uFloor.value=ground.position.y+.002;}
    if(reduced){turnX=tiltTo;distance=distanceTo;draw();}else wake();
   },
   focus(value){ring.visible=!!value;if(value){ring.position.set(value.at[0],value.at[1],value.at[2]+(onMap?.01:0));ring.scale.setScalar(Math.max(.01,value.radius));}draw();},
   zoom(factor){if(cameraLock.current)return;drifting=false;distance=Math.max(.12,Math.min(30,distance*factor));distanceTo=distance;distanceFrom=distance;draw();},
   fit(){if(cameraLock.current)return;drifting=false;panX=panY=0;distance=frameFor(current);distanceTo=distance;distanceFrom=distance;draw();},
   isolate(group){for(let index=0;index<count;index+=1)dims[index]=!group||sceneGroup(scene,index)===group?1:0;dimAttr.needsUpdate=true;draw();},
  };
  // Picking is done on screen, so it never hits an empty gap. A solid's far side can't be picked.
  const project=new THREE.Vector3(),facing=new THREE.Vector3(),normalMatrix=new THREE.Matrix3(),pointerAt=(event:PointerEvent)=>{
   const bounds=renderer.domElement.getBoundingClientRect(),px=event.clientX-bounds.left,py=event.clientY-bounds.top;
   stage.updateMatrixWorld();camera.updateMatrixWorld();normalMatrix.getNormalMatrix(stage.matrixWorld);
   const live=scene.formations.find(item=>item.positions===current)?.normals;
   let best=-1,bestScore=Infinity;
   const reach=Math.max(9,(solid?solidSize*.689:baseSize)*bounds.height/distance*1.2);
   for(let index=0;index<count;index+=1){
    if(!dims[index])continue;
    project.set(current[index*3],current[index*3+1],current[index*3+2]).applyMatrix4(stage.matrixWorld).project(camera);
    if(project.z>1)continue;
    const dx=(project.x+1)/2*bounds.width-px,dy=(1-project.y)/2*bounds.height-py,flat=dx*dx+dy*dy;
    if(flat>reach*reach)continue;
    if(solid&&live){facing.set(live[index*3],live[index*3+1],live[index*3+2]).applyMatrix3(normalMatrix);if(facing.z<-.08)continue;}
    const score=flat+project.z*.01;
    if(score<bestScore){bestScore=score;best=index;}
   }
   return {index:best,x:px,y:py};
  };
  const down=(event:PointerEvent)=>{if(cameraLock.current)return;dragging={x:event.clientX,y:event.clientY,turnX,turnY,moved:false,panX,panY,pan:event.button===2||event.shiftKey};renderer.domElement.setPointerCapture?.(event.pointerId);};
  let hoverFrame=0;
  const move=(event:PointerEvent)=>{
   if(dragging){
    const dx=event.clientX-dragging.x,dy=event.clientY-dragging.y;
    if(Math.hypot(dx,dy)>3)dragging.moved=true;
    if(dragging.moved&&dragging.pan){drifting=false;const scale=distance*2*Math.tan(camera.fov*Math.PI/360)/Math.max(1,box.clientHeight);panX=dragging.panX+dx*scale;panY=dragging.panY-dy*scale;draw();}else if(dragging.moved){drifting=false;turnY=dragging.turnY+dx*.008;turnX=Math.max(-1.5,Math.min(1.5,dragging.turnX+dy*.008));tiltTo=turnX;draw();}
    return;
   }
   if(hoverFrame||count>60000)return;
   hoverFrame=requestAnimationFrame(()=>{
    hoverFrame=0;if(moving)return;
    const hit=pointerAt(event);
    if(hit.index!==hoverIndex){hoverIndex=hit.index;material.uniforms.uHover.value=hit.index;draw();}
    setHovered(hit.index>=0?{label:sceneNodeAt(scene,hit.index).label,x:hit.x,y:hit.y}:null);
   });
  };
  const up=(event:PointerEvent)=>{
   const wasDrag=dragging?.moved;dragging=null;if(wasDrag)return;
   const hit=pointerAt(event),node=hit.index>=0?sceneNodeAt(scene,hit.index):null;
   if(pickRef.current){pickRef.current(node);return;}
   setPicked(node);
  };
  const leave=()=>{setHovered(null);if(hoverIndex>=0){hoverIndex=-1;material.uniforms.uHover.value=-1;draw();}};
  const wheel=(event:WheelEvent)=>{event.preventDefault();if(cameraLock.current)return;drifting=false;const wheel=event.deltaMode===1?event.deltaY*16:event.deltaY;distance=Math.max(.12,Math.min(30,distance*Math.exp(Math.max(-300,Math.min(300,wheel))*.003)));distanceTo=distance;distanceFrom=distance;draw();};
  const element=renderer.domElement;
  const contextMenu=(event:Event)=>event.preventDefault();element.addEventListener('contextmenu',contextMenu);
  element.addEventListener('pointerdown',down);element.addEventListener('pointermove',move);element.addEventListener('pointerup',up);element.addEventListener('pointerleave',leave);element.addEventListener('pointercancel',()=>{dragging=null;leave();});element.addEventListener('wheel',wheel,{passive:false});
  const observer=new ResizeObserver(size);observer.observe(box);size();
  resting.current={renderer,composer:{setSize:(width,height)=>target.setSize(Math.floor(width*renderer.getPixelRatio()),Math.floor(height*renderer.getPixelRatio()))},size:()=>({width:box.clientWidth,height:box.clientHeight}),draw};
  // A rebuilt scene (an edit) keeps the host's ring.
  if(focusRef.current)drive.current?.focus(focusRef.current);
  ground.visible=groundFor(first.positions);
  wake();
  return()=>{if(keepView)viewRef.current={distance,framedAt,turnX,turnY,panX,panY,formation:formationRef.current||first.id};cancelAnimationFrame(frame);cancelAnimationFrame(hoverFrame);observer.disconnect();drive.current=null;resting.current=null;element.removeEventListener('contextmenu',contextMenu);geometry.dispose();material.dispose();lineGeometry.dispose();lineMaterial.dispose();groundGeometry.dispose();groundMaterial.dispose();shadowMaterial.dispose();shadowGeometry.dispose();ring.geometry.dispose();ringMaterial.dispose();target.dispose();depthTexture.dispose();postMaterial.dispose();postQuad.geometry.dispose();element.remove();renderer.dispose();};
 },[scene,problems.length,groupColor,count,assembled,keepView,still]);
 const choose=(id:string)=>{if(id===formationId)return;setFormationId(id);setPicked(null);drive.current?.go(id);};
 // Playing just steps through the arrangements, so anything that has them can be watched as a sequence.
 const [playing,setPlaying]=useState(false);
 useEffect(()=>{setPlaying(false);},[scene]);
 const ownerWindow = useOwnerWindow();
 useEffect(()=>{
  if(!playing)return;
  // Playback pauses while the window is hidden and continues from the same step.
  const timer=startVisibilityOwnedInterval(()=>{setFormationId(current=>{const at=scene.formations.findIndex(item=>item.id===current),next=scene.formations[(at+1)%scene.formations.length];drive.current?.go(next.id);return next.id;});setPicked(null);},scene.formations.length>STEP_LIMIT?120:MOVE_MS+700,{runOnResume:false,ownerWindow});
  return()=>timer.stop();
 },[playing,scene]);
 useEffect(()=>{drive.current?.focus(focus);},[focus?.at[0],focus?.at[1],focus?.at[2],focus?.radius]);// eslint-disable-line react-hooks/exhaustive-deps
 const isolate=(group:string)=>{const next=isolated===group?null:group;setIsolated(next);drive.current?.isolate(next);};
 if(problems.length)return <p role="alert" className="node-engine-note">This view can't be drawn: {problems[0]}</p>;
 return <div className="node-engine" data-fill={fill||undefined} data-testid="node-engine" data-formation={formation.id}>
  <header>{scene.formations.length>STEP_LIMIT&&<div className="node-engine-steps"><button type="button" className="ge-btn ge-btn-small" aria-pressed={playing} onClick={()=>setPlaying(value=>!value)}>{playing?'Pause':'Play'}</button><input type="range" aria-label="Step" min={0} max={scene.formations.length-1} value={Math.max(0,scene.formations.findIndex(item=>item.id===formation.id))} onChange={event=>{setPlaying(false);choose(scene.formations[Number(event.target.value)].id);}}/></div>}{scene.formations.length>1&&scene.formations.length<=STEP_LIMIT&&<div role="group" aria-label="Arrange nodes">{scene.formations.map(item=><button key={item.id} type="button" className="ge-btn ge-btn-small" aria-pressed={item.id===formation.id} onClick={()=>choose(item.id)}>{item.label}</button>)}{scene.formations.length>2&&<button type="button" className="ge-btn ge-btn-small" aria-pressed={playing} onClick={()=>setPlaying(value=>!value)}>{playing?'Pause':'Play'}</button>}</div>}<small>{formation.description}</small></header>
  <div className="node-engine-stage">
   <div ref={holder} className="node-engine-canvas" role="img" aria-label={`${scene.title}. ${count} nodes. ${formation.description}`}/>
   {!!scene.labels?.length&&<div ref={labelLayer} className="node-engine-labels" aria-hidden="true">{scene.labels.slice(0,MAX_LABELS).map(label=><span key={label.index}>{label.text}</span>)}</div>}
   <ul className="node-engine-axes">{formation.axes.map(axis=><li key={axis.label}>{axis.low&&<span>{axis.low}</span>}<strong>{axis.label}</strong>{axis.high&&<span>{axis.high}</span>}</li>)}</ul>
   {!!scene.groups?.length&&scene.groups.length<=16&&<div className="node-engine-groups" role="group" aria-label="Show one group">{scene.groups.map(group=><button key={group.id} type="button" aria-pressed={isolated===group.id} onClick={()=>isolate(group.id)}><i style={{background:group.color}}/>{group.label}</button>)}</div>}
   <div className="node-engine-camera" role="group" aria-label="Construct camera"><button type="button" aria-label={cameraLocked?'Unlock construct camera':'Lock construct camera'} aria-pressed={cameraLocked} onClick={()=>setCameraLocked(value=>!value)}>{cameraLocked?<Lock size={16}/>:<Unlock size={16}/>}</button><button type="button" aria-label="Fit construct" disabled={cameraLocked} onClick={()=>drive.current?.fit()}><ScanEye size={16}/></button><button type="button" aria-label="Zoom in construct" disabled={cameraLocked} onClick={()=>drive.current?.zoom(.78)}><ZoomIn size={16}/></button><button type="button" aria-label="Zoom out construct" disabled={cameraLocked} onClick={()=>drive.current?.zoom(1/.78)}><ZoomOut size={16}/></button></div>
   {hovered&&!picked&&<span className="node-engine-hover" style={{left:hovered.x+12,top:hovered.y+10}}>{hovered.label}</span>}
   {picked&&<aside className="node-engine-picked" data-testid="node-picked"><header><strong>{picked.label}</strong><button type="button" aria-label="Close node details" onClick={()=>setPicked(null)}>×</button></header><dl>{picked.details.map(([name,value],index)=><div key={name+index}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>{picked.ref.kind==='record'&&onOpenRecord&&<button type="button" className="ge-btn ge-btn-small" onClick={()=>onOpenRecord(picked.ref.id)}>Open full record ↗</button>}</aside>}
   {failed&&<p className="node-engine-note">{failed}</p>}
  </div>
  <small className="node-engine-foot">{scene.basis&&<b data-basis={scene.basis.kind}>{BASIS_LABEL[scene.basis.kind]}</b>}{scene.basis?.note?` ${scene.basis.note} `:''}{scene.legend} <span data-testid="node-count">{count.toLocaleString()} nodes<span ref={speed}/></span>. Select a dot to open it. Drag to turn, right-drag to pan, scroll to zoom. Source: {scene.source}.</small>
 </div>;
}
const sceneGroup=(scene:NodeScene,index:number)=>scene.cloud?scene.cloud.parts[scene.cloud.part[index]].group:scene.nodes[index].group;
