import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {windowOf, useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {buildMotionResolution} from './buildMotionResolution';
import {Info,Pause,Play} from 'lucide-react';
import {detailsMenu} from '../../../shared/ui/closeOnOutside';
import * as THREE from 'three';
import type {NeuralGraphEngineHandle} from './neuralGraphEngine';
import type {LiveNodeBuild} from './liveNodeBuild';
import type {BuildFrameStage} from './buildFrameStage';
import {clothColliderGuide,tacticsPitchGuide} from './constructGuides';
import {cameraReachFor,constructFitFrame,constructViewDirection,readConstructBand,readConstructWidth} from './neuralPresentationFrame';
import {fitScale, sceneCount, sceneNodeAt, type NodeScene} from '../../../components/nodeEngine/nodeScene';
import {placeNeuralLabels, type LabelAnchor} from './neuralLabelPlacement';
import {useNeuralOverlayBounds} from './neuralOverlayBounds';
import {NODE_BLOOM_FRAGMENT,NODE_POINT_FRAGMENT,NODE_SOFT_FRAGMENT} from '../../../components/nodeEngine/nodePointShader';
import {constructKeyLight,KEY_SHADOW_CASTER_BUDGET,KEY_SHADOW_CASTER_DECL,KEY_SHADOW_CASTER_FRAGMENT,KEY_SHADOW_VERTEX_DECL,KeyShadow,keyShadowCasterVertex,keyShadowVertex} from '../../../components/nodeEngine/keyShadow';
import {depthRowChanged,sortSplatsBackToFront} from '../../../components/nodeEngine/softSplatOrder';
import {partDetailWeight,partSpacingScale,surfaceSpacing} from '../../../components/nodeEngine/sampling';
import {occlusionJob} from '../../../components/nodeEngine/surfaceOcclusion';
import {OcclusionSpread,occlusionSubset} from '../../../components/nodeEngine/occlusionSampling';
import {PartLod} from './partLod';
import {mapRecordObjectId, type MapNodeLike} from '../../../components/nodeEngine/translators/routeRequest';
import {isMapRecordScene} from '../../../components/nodeEngine/translators/recordShape';
import {outcomeColor} from '../../../components/visual/dataVisuals';
import '../../../components/nodeEngine/nodeEngine.css';
import {startVisibilityOwnedInterval} from '../../../utils/visibilityScheduler';
import { useScreenShown } from '../../../platform/sessions/screenShown';

/** A named node of the construct, captioned beside it (F-160): its key, its own name and where the group draws it. */
type BuildName = {key:string; label:string};
const NO_NAMES:readonly BuildName[] = [];
/** A construct with more named nodes than the map's own label bound is not a diagram read by its names. */
const MAX_BUILD_NAMES = 140;
const BASIS_LABEL = {source:'From source data', calculation:'Calculated', template:'Template, not data', illustration:'Illustration, not data'} as const;
const VERTEX = `attribute vec2 aLod;uniform sampler2D uLod;attribute vec3 aNormal;attribute vec3 aColor;attribute float aSize;attribute float aGlyph;attribute float aOcc;attribute float aMaterial;attribute vec3 aShapeA;attribute vec3 aShapeB;attribute float aDetail;attribute vec4 aFinish;
uniform float uHeight;uniform float uSolid;uniform float uSmooth;uniform float uMaxPoint;uniform float uSoftPass;uniform float uBloomPass;uniform float uGlassPass;
varying vec3 vTint;varying vec3 vFacing;varying float vHas;varying float vGlyph;
varying float vFade;varying float vDim;varying float vHot;varying float vOcc;varying float vMat;varying vec3 vShapeA;varying vec3 vShapeB;varying float vDepth;varying float vRadius;varying float vDetail;varying float vVary;varying vec2 vFinish;
#if defined(PART_BOUNDS) && defined(SOFT_DEPTH)
flat varying vec3 vClipLow;flat varying vec3 vClipHigh;flat varying float vClipBounds;flat varying vec3 vCenter;uniform mat3 uViewToLocal;
flat varying vec3 vBoxC;flat varying vec3 vBoxH;flat varying float vRound;flat varying vec3 vRadii;
#endif
${KEY_SHADOW_VERTEX_DECL}vec4 partTexel(float index){return texelFetch(uLod,ivec2(int(mod(index,1024.)),int(index/1024.)),0);}
${FINISH_VERTEX_GLSL}
void main(){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;vFinish=vec2(0.);
#ifdef KEY_SHADOW
vShadowL=vec3(0.);vShadowRad=0.;vShadowV=1.;
#endif
// Level of detail per part (see partLod.ts): keep the first fraction of the part's evenly spread nodes, drawn larger
// (by the spacing they cover, plus a fifth, since a random prefix leaves gaps wider than its average spacing).
// A rejected dot never reaches rasterization. End its vertex work here, before curvature, lighting or bounds:
// otherwise a 10M scene still pays those costs for millions of dots the LOD has already hidden.
vec4 partLow=vec4(1.);float lodKeep=1.;if(uSoftPass<.5&&aLod.x>.5){partLow=partTexel(aLod.x*2.);lodKeep=max(partLow.r,1e-4);if(aLod.y>=lodKeep)return;}
// Gaussian (soft) nodes and retained captures (8) are drawn only by the sorted translucent pass.
if(uSoftPass<.5&&uBloomPass<.5&&(aMaterial>5.5&&aMaterial<6.5||aMaterial>7.5))return;
// Glass is drawn only by its own two passes (depth, then one translucent layer), never as opaque.
if(uGlassPass<.5&&uSoftPass<.5&&uBloomPass<.5&&aMaterial>2.5&&aMaterial<3.5)return;
vec4 p=modelViewMatrix*vec4(position,1.0);vHas=step(0.1,length(aNormal));vFacing=vHas>0.5?normalize(normalMatrix*aNormal):vec3(0.,0.,1.);
if(uSoftPass<.5&&uBloomPass<.5&&uSolid>.5&&vHas>.5&&dot(vFacing,normalize(-p.xyz))<-.08)return;
vMat=aMaterial;vVary=fract(sin(dot(position,vec3(12.9898,78.233,37.719)))*43758.5453);vDetail=aDetail;vOcc=mix(1.,aOcc,uSmooth);
vTint=aColor;vGlyph=aGlyph;vFade=0.;vDim=1.;vHot=0.;gl_Position=projectionMatrix*p;
gl_PointSize=clamp(aSize*(lodKeep<1.?1.2*inversesqrt(lodKeep):1.)*mix(mix(mix(1.,1.7,uSmooth*vHas),2.6,uSoftPass),4.2,uBloomPass)*uHeight/max(.001,-p.z),1.2,uMaxPoint*(1.+2.*uBloomPass));
// The disc's world radius, from its drawn size (uHeight is the viewport height in px / .7).
vDepth=-p.z;vRadius=uSmooth*vHas*gl_PointSize*vDepth/(projectionMatrix[1][1]*uHeight*.7);${keyShadowVertex('p.xyz','vFacing','vRadius')}// The shape operator in view space, times the disc's drawn radius: how the normal turns from centre to rim.
mat3 W=mat3(aShapeA.x,aShapeB.x,aShapeB.y,aShapeB.x,aShapeA.y,aShapeB.z,aShapeB.y,aShapeB.z,aShapeA.z);mat3 V=normalMatrix*W*transpose(normalMatrix)*vRadius;
vShapeA=clamp(vec3(V[0][0],V[1][1],V[2][2]),-6.,6.);vShapeB=clamp(vec3(V[1][0],V[2][0],V[2][1]),-6.,6.);
// Smart finish (surfaceFinish.ts): wear and grime from curvature and occlusion. Curvature is taken per node spacing
// (the disc's undrawn radius), not per drawn disc, so a camera move that thins the level of detail cannot shift it.
if(aFinish.x>0.)vFinish=surfaceFinish(vTint,(V[0][0]+V[1][1]+V[2][2])/max(vRadius,1e-12)*uSmooth*vHas*aSize*1.7/(projectionMatrix[1][1]*.7),vOcc,finishNoise(position/max(aSize*2.5,1e-9)),aMaterial<2.5?aFinish:vec4(0.));
#if defined(PART_BOUNDS) && defined(SOFT_DEPTH)
vClipBounds=0.;vCenter=p.xyz;vClipLow=vec3(0.);vClipHigh=vec3(0.);vRound=0.;vBoxC=vec3(0.);vBoxH=vec3(0.);vRadii=vec3(0.);
if(aLod.x>.5&&aLod.y<lodKeep&&vHas>.5&&vGlyph<.5){vec4 high=partTexel(aLod.x*2.+1.);
// One bounds read per retained dot (reusing the LOD read), never per pixel. Keep the same curved-patch padding.
vec3 normal=abs(normalize(uViewToLocal*vFacing));float curve=min(.2,length(vShapeA)+length(vShapeB));
// The base pad uses the part's largest extent, so a zero-thickness axis (a lake, a sheet) is not held to float rounding.
// A flat disc seen at a grazing angle is tested where each pixel's ray meets its plane (see NODE_POINT_FRAGMENT), so it
// needs no extra pad; that point can lie several radii away, so such a disc is always tested.
float span=max(high.x-partLow.y,max(high.y-partLow.z,high.z-partLow.w));
vec3 pad=vec3(max(span*.0001,.00001))+normal*curve*vRadius;
vClipLow=partLow.yzw-pad-position;vClipHigh=high.xyz+pad-position;
// Bound the whole reconstructed disc, including tilt and second-order depth. A centre +/- radius test alone
// misses tilted/curved patches. Flat discs use tangent extents, so even thin-panel interiors can skip clipping.
float nz=vFacing.z>=0.?max(vFacing.z,.3):min(vFacing.z,-.3);
float tilt=(abs(vFacing.x)+abs(vFacing.y))/abs(nz);
float bend=sqrt(dot(vShapeA,vShapeA)+2.*dot(vShapeB,vShapeB));
float depth=.5*bend*(2.+tilt*tilt)*abs(vFacing.z);
vec3 extent=(abs(uViewToLocal*vec3(1.,0.,-vFacing.x/nz))+abs(uViewToLocal*vec3(0.,1.,-vFacing.y/nz))+abs(uViewToLocal[2])*depth)*vRadius;
if(any(lessThan(-extent,vClipLow))||any(greaterThan(extent,vClipHigh))||(curve<1e-6&&abs(vFacing.z)<.3))vClipBounds=1.;
// A rounded box (high.w = its edge radius): a disc near two of its faces lies on a rounded edge or corner and may
// overhang it inside the bounding box, so it is trimmed to the rounded box as well (see NODE_POINT_FRAGMENT).
// The rounded-edge trim (see encodeRound in partLod.ts). A filleted box (negative): one exact radius, so the disc is
// trimmed to the rounded box and shaded with its normal. A loft: three 8-bit radii, for its edges along x, y and z,
// each a fraction of the largest radius that edge can have. A disc near two faces may lie on a rounded edge.
if(high.w!=0.){vBoxC=(partLow.yzw+high.xyz)*.5-position;vBoxH=(high.xyz-partLow.yzw)*.5;vec3 radii=vec3(-high.w);
 if(high.w>=16777216.){vRadii=vec3(-2.,(high.w-16777216.)*.5,0.);vRound=1.;vClipBounds=1.;}
 else{
 if(high.w>0.){int packed=int(high.w+.5);radii=vec3(float(packed>>16),float((packed>>8)&255),float(packed&255))/255.*vec3(min(vBoxH.y,vBoxH.z),min(vBoxH.x,vBoxH.z),min(vBoxH.x,vBoxH.y));}
 float widest=max(radii.x,max(radii.y,radii.z));vec3 nearFace=step(vBoxH-widest-extent,abs(vBoxC));
 if(widest>0.&&nearFace.x+nearFace.y+nearFace.z>1.5){vRadii=high.w<0.?vec3(-1.):radii;vRound=widest;vClipBounds=1.;}}}}
#endif
}`;
/** The shadow pass draws the same surfels as the colour pass (position, facing, radius, level of detail) from the key
 * light, depth only, over all of them (not only those the camera's level of detail keeps). Glass, Gaussian nodes, retained captures and record glyphs cast nothing. */
const CAST_VERTEX=`attribute vec2 aLod;uniform sampler2D uLod;attribute vec3 aNormal;attribute float aSize;attribute float aGlyph;attribute float aMaterial;
uniform mat4 uCastModelView;uniform mat3 uCastNormal;uniform float uCastScale;uniform float uCastKeep;
flat varying vec3 vCastLow;flat varying vec3 vCastHigh;flat varying float vCastClip;
${KEY_SHADOW_CASTER_DECL}vec4 partTexel(float index){return texelFetch(uLod,ivec2(int(mod(index,1024.)),int(index/1024.)),0);}
void main(){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;vCastN=vec3(0.,0.,1.);vCastZ=0.;vCastR=0.;vCastLow=vec3(0.);vCastHigh=vec3(0.);vCastClip=0.;
// Its own even thinning (uCastKeep), not the camera's level of detail: the map must not change as the camera moves.
float lodKeep=1.;if(aLod.x>.5){vec4 low=partTexel(aLod.x*2.),high=partTexel(aLod.x*2.+1.);lodKeep=uCastKeep;if(aLod.y>=lodKeep)return;
// The part's own bounds, with the colour pass's small padding plus a little of the node's radius.
vec3 pad=max((high.xyz-low.yzw)*.0001,vec3(.00001))+aSize*uCastScale*.06;vCastLow=low.yzw-pad-position;vCastHigh=high.xyz+pad-position;vCastClip=1.;}
if(aGlyph>.5||length(aNormal)<.1||(aMaterial>2.5&&aMaterial<3.5)||(aMaterial>5.5&&aMaterial<6.5)||aMaterial>7.5)return;
vec3 v=(uCastModelView*vec4(position,1.)).xyz;vec3 n=normalize(uCastNormal*aNormal);
float r=aSize*(lodKeep<1.?1.2*inversesqrt(lodKeep):1.)*uCastScale;${keyShadowCasterVertex('v','n','r')}}`;
/** localStorage 'gods-eye:build-key-shadow' = 'off' draws without cast shadows (comparison and escape hatch). */
const keyShadowOff=()=>{try{return localStorage.getItem('gods-eye:build-key-shadow')==='off';}catch{return false;}};
/** F-242: above this many drawn dots, a high-density screen renders at one pixel per CSS pixel while the camera moves.
 * The 10M-node orbit harness draws about 1.86M dots at Fit and ran at p50 50 ms on a 2x screen, 16.7 ms at 1x. */
const MOTION_SCALE_NODES=1_500_000;
// Captured Gaussians cost fill (overlapping translucent splats), so a smaller capture already earns motion resolution.
const MOTION_SCALE_SPLATS=300_000;
/** localStorage 'gods-eye:build-motion-scale' = 'off' keeps full resolution while moving (comparison and escape hatch). */
const motionScaleOff=()=>{try{return localStorage.getItem('gods-eye:build-motion-scale')==='off';}catch{return false;}};
/** A live build's buffers start at this many nodes and double as nodes arrive. */
const BUFFER_START=262144;
/** The largest dot the GPU draws, capped at 256 px. A fixed 48 px cap opened gaps between surface
 * discs on close views of small builds (a ~1,000-node toy), showing the dark back of the surface. */
function maxPointSize(canvas:HTMLCanvasElement|null|undefined){
  // Asking for the existing context type returns the renderer's own context; it never creates one.
  try{const gl=(canvas?.getContext('webgl2')||canvas?.getContext('webgl')) as WebGLRenderingContext|null|undefined;const range=gl?.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array|undefined;if(range&&range[1]>0)return Math.min(256,range[1]);}catch{}
  return 64;
}
/** Smooth = oriented surface discs with baked occlusion (default); Points = the original particles. */
export type BuildQuality='smooth'|'points';
const QUALITY_KEY='gods-eye:node-engine-quality';
function readQuality():BuildQuality{try{return localStorage.getItem(QUALITY_KEY)==='points'?'points':'smooth';}catch{return 'smooth';}}

/** Attaches presentation geometry to the existing map world. Canonical records
 * move their original graph data; no duplicate records, camera or WebGL context. */
import {wellInView} from './buildViewFit';
import {CaptureSplats} from '../../../components/nodeEngine/splat/captureSplatMesh';
import {strokeCurves,strokeTubeMesh,tubeCentreSegments} from './strokeTubes';
import {FINISH_VERTEX_GLSL,finishBytes} from '../../../components/nodeEngine/surfaceFinish';
/** A tube line's own nodes are drawn at this fraction of their size, inside the tube (the tube radius is unchanged). */
const TUBE_DOT_SCALE=.8;
const NO_CAPTURES:readonly NodeScene[]=[];

export default function NeuralBuildPresentation({engine, scene, run, mapNodes, captures=NO_CAPTURES, sourceCoordinates=false, cloth=false, tactics=false, cameraLocked, presentationId, newConstruct=false, runEnded=false, frameOnOpen='', open,
  showNames=false, onNamedScene, onDraw, onReady, onFailure, onOpenRecord, stageRef}: {
  /** Filled while a finished scene is drawn: timelapse export borrows the renderer through it (buildFrameStage.ts). */
  stageRef?:React.MutableRefObject<BuildFrameStage|null>;
  engine:React.MutableRefObject<NeuralGraphEngineHandle|null>;
  scene:NodeScene|null; run:LiveNodeBuild|null; mapNodes:readonly MapNodeLike[];
  /** Retained splat captures placed in this scene, drawn after it (see splat/sampleCapture.ts). */
  captures?:readonly NodeScene[];
  sourceCoordinates?:boolean; cloth?:boolean; tactics?:boolean; cameraLocked:boolean; open:boolean;
  /** Identity of the workspace's current construct/scene, independent of rebuilt render buffers. */
  presentationId:string;
  /** The live run builds a new construct, not a revision of the one on screen (a refine, an addition or a review pass). */
  newConstruct?:boolean;
  /** The run was interrupted: its geometry stays, and nothing is being built. */
  runEnded?:boolean;
  /** `<presentationId>:<n>` when the operator has just opened a saved construct: an explicit request to see it, so it is
   * framed once even over the entity graph (owner, 25 Nov 2026). Loads, reloads, refines and undo never send one. */
  frameOnOpen?:string;
  // Existing records reused from the map count toward the scene, but not
  // toward the number of additional map objects drawn by Build.
  onDraw(count:number, label:string, links:number, reusedMapNodes:number):void;
  onReady?(scene:NodeScene):void;
  onFailure(message:string):void; onOpenRecord(id:string):void;
  /** The map's Labels setting: the construct's individually named nodes show their names beside them (F-160). */
  /** The map's status line; the scene's source note is drawn there when given. */
  showNames?:boolean;
  /** Called once for each construct shown that is made only of named nodes (a diagram whose names are its content). */
  onNamedScene?():void;
}) {
  const [formationId,setFormationId] = useState(''), [playing,setPlaying] = useState(false);
  const [placed,setPlaced] = useState(0), [picked,setPicked] = useState<ReturnType<typeof sceneNodeAt>|null>(null);
  const [quality,setQuality] = useState<BuildQuality>(readQuality);
  const [exporting,setExporting] = useState(false);
  // Names of the construct's individually named nodes (F-160, 7 Dec 2026): a layout of records or subjects is read by its
  // names. They are DOM captions placed by the map's own collision rules, moved on each render of the map, never polled.
  const [names,setNames] = useState<readonly BuildName[]>(NO_NAMES);
  const nameRoot = useRef<HTMLDivElement>(null), namesAnnounced = useRef('');
  const nameBounds = useNeuralOverlayBounds(nameRoot,false,{enabled:showNames&&names.length>0,lastingOnly:true});
  const nameView = useRef({spans:new Map<string,HTMLSpanElement>(),sizes:new Map<string,{width:number;height:number}>(),sides:new Map<string,number>(),boxes:nameBounds.boxes});
  nameView.current.boxes = nameBounds.boxes;
  useLayoutEffect(()=>{
    const view=nameView.current;view.sizes.clear();
    for(const [key,span] of view.spans)view.sizes.set(key,{width:span.offsetWidth,height:span.offsetHeight});
    for(const key of view.sides.keys())if(!view.spans.has(key))view.sides.delete(key);
    engine.current?.invalidate?.();
  },[names,showNames,nameBounds,engine]);
  const qualityRef = useRef(quality); qualityRef.current = quality;
  const smoothUniform = useRef<{value:number}|null>(null);
  const pointMaterial = useRef<THREE.ShaderMaterial|null>(null),glassMaterials=useRef<THREE.ShaderMaterial[]>([]);
  // Shader depth writes switch off the GPU's early depth test, so only Smooth solids carry SOFT_DEPTH;
  // Points and data layouts keep the cheaper path. Changing it recompiles the shader once.
  const syncSoftDepth = useCallback(()=>{const material=pointMaterial.current;if(!material)return;const want=qualityRef.current==='smooth'&&material.uniforms.uSolid.value>.5;
    if(want===('SOFT_DEPTH' in material.defines))return;if(want)material.defines.SOFT_DEPTH=1;else delete material.defines.SOFT_DEPTH;material.needsUpdate=true;for(const glass of glassMaterials.current)glass.needsUpdate=true;},[]);
  useEffect(()=>{try{localStorage.setItem(QUALITY_KEY,quality);}catch{/* storage optional */}if(smoothUniform.current){smoothUniform.current.value=quality==='smooth'?1:0;syncSoftDepth();engine.current?.invalidate?.();}},[quality,engine,syncSoftDepth]);
  const latest = useRef({onDraw,onReady,onFailure,onOpenRecord,onNamedScene,mapNodes,cameraLocked,newConstruct,frameOnOpen});
  latest.current = {onDraw,onReady,onFailure,onOpenRecord,onNamedScene,mapNodes,cameraLocked,newConstruct,frameOnOpen};
  // The last open request already framed, so a rebuild of the same construct (quality, transform, undo) does not refit.
  const consumedOpen = useRef('');
  const frameIndex = useRef(0);
  // Render effects may retire while a composition is built asynchronously. Camera ownership lasts for the scene,
  // not for an effect or a short timeout: add, refine, transform and undo must not fit it again.
  const viewCarry = useRef<{identity:string;framed:boolean;moved:boolean;wasRun:boolean;movedInRun:boolean;newRun:boolean}>({identity:'',framed:false,moved:false,wasRun:false,movedInRun:false,newRun:false});
  const choose = useRef<(id:string)=>void>(()=>{}), pressed = useRef(false);
  useEffect(()=>{frameIndex.current=0;setFormationId(scene?.formations[0]?.id||'');setPlaying(false);setPicked(null);},[scene]);
  useEffect(()=>{if(!open)setPlaying(false);},[open]);

  useEffect(()=>{
    if(!scene&&!run&&!captures.length)return;
    const previous=viewCarry.current;
    // A newly completed Build acquires its durable identity after the live run. That handoff is the same view.
    const sameIdentity=previous.identity===presentationId,afterRun=Boolean(previous.wasRun&&scene&&!run);
    // Starting a replacement construct is a new view even before its durable identity is assigned. A refine or
    // addition keeps the existing view; a fresh build must not stream invisibly under an old scene's camera.
    const startsNew=Boolean(run&&latest.current.newConstruct&&!previous.wasRun),continues=(sameIdentity||afterRun)&&!startsNew;
    // The one exception. A construct that streamed in was fitted when its first part arrived, which frames that part
    // only. When it completes as a new scene and the camera was not moved while it streamed, the whole construct is
    // framed once. A revision (a review pass) is framed again only if the operator has not chosen a camera at all.
    const completesNew=afterRun&&!sameIdentity&&!previous.movedInRun&&(previous.newRun||!previous.moved);
    let group:THREE.Group|undefined, geometry:THREE.BufferGeometry|undefined;
    // Named nodes drawn by this presentation (group coordinates), and the hook that captions them on each render.
    let nameItems:Array<BuildName&{at:[number,number,number]}>=[], restoreNameHook=()=>{}, pickReach=0;
    let material:THREE.ShaderMaterial|undefined, frame=0, attempt=0, chunkAt=0, drawn=0, reusedMapNodes=0, extraLinks=0;
    // `reference` is the camera position this presentation last set or first saw: a different position at the end
    // means the camera was moved by any control (canvas, navigation buttons, Fit), not only by canvas gestures.
    let reference:{x:number;y:number;z:number}|null=null, movedHere=false;
    // What this presentation last framed by itself (bounds and view direction), for a refit when the view's height changes.
    let autoFit:{bounds:THREE.Box3;view:ReturnType<typeof constructViewDirection>}|null=null;
    // A large construct needs more camera reach than the map's default (see cameraReachFor). The originals come back when
    // this presentation ends, so ordinary record maps keep their usual zoom limits.
    let reachOriginal:{maxDistance:number;far:number}|null=null;
    const reachTargets=()=>{const handle=engine.current,controls=handle?.controls?.() as {maxDistance?:number}|null|undefined,camera=handle?.camera?.() as THREE.PerspectiveCamera|undefined;
      return controls&&typeof controls.maxDistance==='number'&&camera&&typeof camera.far==='number'?{controls:controls as {maxDistance:number},camera}:null;};
    const extendCameraReach=(bounds:THREE.Box3)=>{const target=reachTargets();if(!target)return;
      const current={maxDistance:target.controls.maxDistance,far:target.camera.far},next=cameraReachFor({min:bounds.min,max:bounds.max},current);
      if(next.maxDistance===current.maxDistance&&next.far===current.far)return;
      reachOriginal??=current;target.controls.maxDistance=next.maxDistance;target.camera.far=next.far;target.camera.updateProjectionMatrix();};
    // Zooming out has no fixed limit on the large-scene renderer, so the far plane follows the camera: each frame, the
    // construct's far side stays inside it. Without this a 1.7 m figure (about 250,000 units away when framed) was
    // clipped by the renderer's fixed 100,000 far plane and only the parts nearest the camera drew (native, 20 Nov).
    const constructCentre=new THREE.Vector3();let clipOriginal:{near:number;far:number}|null=null;
    const keepConstructInFarPlane=(camera:THREE.PerspectiveCamera)=>{const bounds=group?.userData.buildBounds as THREE.Box3|undefined;if(!bounds||bounds.isEmpty()||!camera.isPerspectiveCamera)return;
      bounds.getCenter(constructCentre);const radius=bounds.min.distanceTo(bounds.max)/2,distance=camera.position.distanceTo(constructCentre),reach=distance+radius;
      if(!Number.isFinite(reach))return;
      const base=clipOriginal??{near:camera.near,far:camera.far};
      // Depth precision: with a 0.1 near plane and a 24-bit depth buffer, surfaces 250,000 units away resolve only to
      // tens of thousands of units and draw in the wrong order. Only while the camera is far from the construct (beyond a
      // fifth of the renderer's own far plane) does the near plane move out to a tenth of the distance to its nearest point.
      const gap=distance-radius,far=Math.max(base.far,reach*1.5),near=gap>base.far*.2?Math.max(base.near,gap*.1):base.near;
      if(Math.abs(far-camera.far)<=camera.far*.02&&Math.abs(near-camera.near)<=camera.near*.02)return;
      if(far===base.far&&near===base.near){if(clipOriginal){camera.near=base.near;camera.far=base.far;camera.updateProjectionMatrix();clipOriginal=null;}return;}
      clipOriginal??=base;reachOriginal??={maxDistance:reachTargets()?.controls.maxDistance??Infinity,far:base.far};
      camera.near=near;camera.far=far;camera.updateProjectionMatrix();};
    // Never below where the camera already is: the controls would pull it in and the view would jump.
    const restoreCameraReach=()=>{const target=reachTargets();if(!target||!reachOriginal)return;
      const pivot=(target.controls as {target?:THREE.Vector3}).target,distance=pivot?target.camera.position.distanceTo(pivot):0;
      target.controls.maxDistance=Number.isFinite(reachOriginal.maxDistance)?Math.max(reachOriginal.maxDistance,distance*1.05):reachOriginal.maxDistance;
      target.camera.far=Math.max(reachOriginal.far,distance*1.25);
      if(clipOriginal){target.camera.near=clipOriginal.near;clipOriginal=null;}
      target.camera.updateProjectionMatrix();reachOriginal=null;};
    let contextFramed=false;const runAdded=new THREE.Box3();
    let framed=false, operatorMoved=continues&&previous.moved&&!completesNew, settleFrame=0, settleDone=()=>{}, occlusionEpoch=0, pendingBakes=0, readyFrame=0;
    // The occlusion bake runs in a worker (one per presentation); without one, or if it fails, it runs here in ~6 ms slices.
    type Baked={result:Float32Array;normals?:Float32Array;shape?:Float32Array};
    type BakeInput={positions:Float32Array;normals:Float32Array;parts:Uint32Array;surfaces:Uint32Array;spacing:number;surface:boolean};
    let occlusionWorker:Worker|null=null,workerBroken=false,bakeId=0;
    // A pending bake keeps how to rebuild its input: the buffers themselves go to the worker and cannot be used again.
    const bakes=new Map<number,{resolve:(value:Baked)=>void;reject:(reason:Error)=>void;input:()=>BakeInput;epoch:number}>();
    const sliceFrames=new Set<number>(),spreads=new Set<OcclusionSpread>();
    const bakeOnThread=(input:BakeInput,epoch:number)=>new Promise<Baked>((resolve,reject)=>{
      const job=occlusionJob(input.positions,input.normals,0,input.positions.length/3,input.spacing,.55,input.parts,input.surfaces);
      let id=0;
      const tick=()=>{sliceFrames.delete(id);if(epoch!==occlusionEpoch){reject(Error('Superseded by a newer view.'));return;}
        if(!job.step(6)){id=requestAnimationFrame(tick);sliceFrames.add(id);return;}
        resolve({result:job.result,...(input.surface?{normals:job.normals,shape:job.shape}:{})});};
      id=requestAnimationFrame(tick);sliceFrames.add(id);
    });
    const bakeOcclusion=(input:()=>BakeInput,epoch:number)=>new Promise<Baked>((resolve,reject)=>{
      if(!workerBroken&&!occlusionWorker&&typeof Worker!=='undefined'){
        try{
          occlusionWorker=new Worker(new URL('../../../components/nodeEngine/occlusion.worker.ts',import.meta.url),{type:'module'});
          occlusionWorker.onmessage=(event:MessageEvent<Baked&{id:number;error?:string}>)=>{const pending=bakes.get(event.data.id);if(!pending)return;bakes.delete(event.data.id);if(event.data.error)pending.reject(Error(event.data.error));else pending.resolve(event.data);};
          // A worker that cannot load or that stops: each bake it held is rebuilt and run on this thread, so the build
          // still gets its crease shading. Later bakes go straight to this thread.
          occlusionWorker.onerror=()=>{workerBroken=true;const waiting=[...bakes.values()];bakes.clear();occlusionWorker?.terminate();occlusionWorker=null;
            for(const pending of waiting){if(pending.epoch!==occlusionEpoch){pending.reject(Error('Superseded by a newer view.'));continue;}bakeOnThread(pending.input(),pending.epoch).then(pending.resolve,pending.reject);}};
        }catch{workerBroken=true;occlusionWorker=null;}
      }
      if(occlusionWorker){const id=++bakeId,data=input();bakes.set(id,{resolve,reject,input,epoch});occlusionWorker.postMessage({id,...data},[data.positions.buffer,data.normals.buffer,data.parts.buffer,data.surfaces.buffer]);return;}
      bakeOnThread(input(),epoch).then(resolve,reject);
    });
    /** A new view, or the end of this presentation: bakes for what was drawn before are stale. A worker cannot stop
     * a bake it has started, so a busy worker is replaced; nothing stale runs to its end or waits in a queue. */
    const retireBakes=()=>{
      occlusionEpoch++;pendingBakes=0;for(const id of sliceFrames)cancelAnimationFrame(id);sliceFrames.clear();spreads.clear();
      if(bakes.size){const waiting=[...bakes.values()];bakes.clear();occlusionWorker?.terminate();occlusionWorker=null;for(const pending of waiting)pending.reject(Error('Superseded by a newer view.'));}
    };
    const ready=()=>{if(!scene||pendingBakes>0)return;cancelAnimationFrame(readyFrame);engine.current?.invalidate?.();readyFrame=requestAnimationFrame(()=>{readyFrame=requestAnimationFrame(()=>latest.current.onReady?.(scene));});};
    let unsubscribe:(()=>void)|undefined, cleanupInput=()=>{}, endArrangement=()=>{}, canvas:HTMLCanvasElement|undefined, restoreWorldHook=()=>{}, shadowVersion=0, retireStage=()=>{}, exportLock=false;
    const captureNodes=captures.reduce((sum,capture)=>sum+sceneCount(capture),0);
    // A run may stream beside a context scene (the other constructs of a refinement or addition): room for both.
    const limit=(run?.limit||0)+(scene?sceneCount(scene):0)+captureNodes, scale=sourceCoordinates?1:100;
    // A live build is sized to the nodes that have arrived, not to its node budget: the buffers start small and
    // double (see grow). A finished scene knows its count and is sized once.
    let capacity=run?Math.min(limit,BUFFER_START):limit;
    let positions=new Float32Array(capacity*3), normals=new Float32Array(capacity*3);
    let colors=new Float32Array(capacity*3), sizes=new Float32Array(capacity), glyphs=new Float32Array(capacity), occlusion=new Float32Array(capacity).fill(1), materials=new Float32Array(capacity), shapeA=new Float32Array(capacity*3), shapeB=new Float32Array(capacity*3), detail=new Float32Array(capacity), lodData=new Float32Array(capacity*2), finish=new Uint8Array(capacity*4);
    const lod=new PartLod();
    // One typed index per point plus one description per chunk, rather than a
    // new JS object for each of 250,000 particles.
    // Gaussian (soft) nodes: their indices, and the same indices sorted back to front for blending.
    let softMembers=new Uint32Array(capacity), softOrder=new Uint32Array(capacity), bloomOrder=new Uint32Array(capacity), glassOrder=new Uint32Array(capacity), sourceIndices=new Uint32Array(capacity);
    const softScratch={}, lastView=new Float32Array(4), ranges:Array<{start:number;end:number;scene:NodeScene}>=[];let softCount=0, softDirty=true;
    // Retained captures with full Gaussians draw in their own renderer (one per capture scene), not the shared point pass.
    const captureMeshes=new Map<NodeScene,CaptureSplats>(),captureTotal=()=>[...captureMeshes.values()].reduce((sum,mesh)=>sum+mesh.count,0);
    const known=new Set(latest.current.mapNodes.flatMap(node=>mapRecordObjectId(node)?[mapRecordObjectId(node)!]:[]));
    // Older map items without a Memory id appear in a map-records scene as observations named by their map id. They
    // move like records (the map applies positions by either id), instead of being drawn a second time as extra dots.
    const legacy=new Set(latest.current.mapNodes.flatMap(node=>mapRecordObjectId(node)?[]:[String(node.id)]));
    const movesMapNode=(data:NodeScene,ref:{kind:string;id:string})=>ref.kind==='record'?known.has(ref.id):ref.kind==='observation'&&isMapRecordScene(data)&&legacy.has(ref.id);
    const connect=()=>{
      const handle=engine.current, world=handle?.scene?.() as THREE.Scene|undefined;
      if(!world||!handle?.camera?.()||!handle.canvas?.()){
        if(++attempt<1200)frame=requestAnimationFrame(connect);
        else latest.current.onFailure('The main map renderer is unavailable. Your scene is preserved.');
        return;
      }
      canvas=handle.canvas(); group=new THREE.Group(); group.name='neural-build-presentation'; world.add(group);
      // Captions follow every render of the map (a camera move, an arrangement change), and only then. Installed before
      // the key-shadow hook and restored after it, so each restores the hook it found.
      {const beforeNames=world.onBeforeRender,anchor=new THREE.Vector3();
       const placeNames=(camera:THREE.Camera)=>{
         const view=nameView.current,root=nameRoot.current;
         if(exportLock||!root||!group||!canvas||!view.spans.size)return;
         const area=root.getBoundingClientRect(),drawing=canvas.getBoundingClientRect(),anchors:LabelAnchor[]=[];
         group.updateWorldMatrix(true,false);
         for(const item of nameItems){
           const span=view.spans.get(item.key),size=view.sizes.get(item.key);if(!span)continue;
           span.style.visibility='hidden';if(!size?.width)continue;
           anchor.set(item.at[0],item.at[1],item.at[2]).applyMatrix4(group.matrixWorld).project(camera);
           if(anchor.z<-1||anchor.z>1)continue;
           anchors.push({id:item.key,x:drawing.left-area.left+(anchor.x+1)/2*drawing.width,y:drawing.top-area.top+(1-anchor.y)/2*drawing.height,radius:6,width:size.width,height:size.height,anyside:true}); // A construct's names keep every side; map records' names sit under them.
         }
         // Names stay above the map's lower edge (the Build bar) and clear of its panels, as the map's own names do.
         for(const placed of placeNeuralLabels(anchors,area.width,Math.min(area.height,drawing.bottom-area.top),view.boxes,view.sides)){
           view.sides.set(placed.id,placed.slot);const span=view.spans.get(placed.id)!;
           span.style.transform=`translate3d(${Math.round(placed.x)}px,${Math.round(placed.y)}px,0)`;span.style.visibility='visible';
         }
       };
       world.onBeforeRender=(renderer,drawnScene,camera,target)=>{beforeNames.call(world,renderer,drawnScene,camera,target);placeNames(camera);};
       restoreNameHook=()=>{world.onBeforeRender=beforeNames;};}
      const collider=cloth&&!sourceCoordinates?clothColliderGuide(scale):undefined;
      const pitch=tactics&&!sourceCoordinates?tacticsPitchGuide(scale):undefined;
      const guide=collider||pitch;
      if(guide)group.add(guide);
      // Frame the entire drop once. Fitting each frame would move the viewer
      // along with the cloth and hide the motion relative to the collider.
      const playbackBounds=collider&&scene?new THREE.Box3():undefined;
      if(playbackBounds&&collider&&scene){
        playbackBounds.expandByObject(collider);
        const corner=new THREE.Vector3();
        for(const {positions} of scene.formations)for(let at=0;at<positions.length;at+=3){
          playbackBounds.expandByPoint(corner.set(positions[at]*scale,positions[at+1]*scale,positions[at+2]*scale));
        }
      }
      const paletteColors=new Map<string,THREE.Color>();
      // One set of attributes shared by four geometries (opaque nodes, Gaussian, bloom, glass); the last three add an index.
      const names=['position','aNormal','aColor','aSize','aGlyph','aOcc','aMaterial','aShapeA','aShapeB','aDetail','aLod','aFinish'] as const, widths=[3,3,3,1,1,1,1,3,3,1,2,4];
      let attributes:THREE.BufferAttribute[]=[];
      let castGeometry!:THREE.BufferGeometry, softGeometry!:THREE.BufferGeometry, bloomGeometry!:THREE.BufferGeometry, glassGeometry!:THREE.BufferGeometry;
      let softIndex!:THREE.BufferAttribute, bloomIndex!:THREE.BufferAttribute, glassIndex!:THREE.BufferAttribute;
      const makeGeometries=()=>{
        // aFinish is four normalised bytes per node (surfaceFinish.ts): 0 for every group without a finish.
        attributes=[positions,normals,colors,sizes,glyphs,occlusion,materials,shapeA,shapeB,detail,lodData,finish].map((array,index)=>new THREE.BufferAttribute(array,widths[index],array instanceof Uint8Array).setUsage(THREE.DynamicDrawUsage));
        const make=(index?:THREE.BufferAttribute)=>{const made=new THREE.BufferGeometry();names.forEach((name,k)=>made.setAttribute(name,attributes[k]));if(index)made.setIndex(index);made.setDrawRange(0,0);return made;};
        softIndex=new THREE.BufferAttribute(softOrder,1).setUsage(THREE.DynamicDrawUsage);bloomIndex=new THREE.BufferAttribute(bloomOrder,1).setUsage(THREE.DynamicDrawUsage);glassIndex=new THREE.BufferAttribute(glassOrder,1).setUsage(THREE.DynamicDrawUsage);
        // The opaque pass draws one group per thinnable part run, so nodes hidden by LOD are never fetched (see PartLod.drawGroups).
        geometry=make();geometry.groups=lod.drawGroups;castGeometry=make();softGeometry=make(softIndex);bloomGeometry=make(bloomIndex);glassGeometry=make(glassIndex);
      };
      makeGeometries();
      /** Marks nodes [from, to) of one attribute for upload, so only that range goes to the GPU. */
      const touch=(name:typeof names[number],from:number,to:number)=>{if(to<=from)return;const k=names.indexOf(name),attribute=attributes[k];attribute.addUpdateRange(from*widths[k],(to-from)*widths[k]);attribute.needsUpdate=true;};
      // SOFT_DEPTH: each Smooth disc leans back toward its rim, so overlapping discs meet along clean
      // boundaries (the nearer centre wins) instead of showing circular edges.
      // Opaque nodes stay in the transparent list (drawn after the map), but never blend: their soft rims become
      // multisample coverage (alpha to coverage), which antialiases edges without any sorting.
      // Public blending settings replace RGB and retain destination alpha. The shader's alpha still controls
      // multisample coverage, without a private colour-mask lock or a draw callback that must run to unlock it.
      // Cast shadows from the key light (keyShadow.ts): a depth-only pass over the same geometry and draw groups.
      const castMaterial=keyShadowOff()?null:new THREE.ShaderMaterial({vertexShader:CAST_VERTEX,fragmentShader:KEY_SHADOW_CASTER_FRAGMENT,defines:{CAST_BOUNDS:1},colorWrite:false,depthWrite:true,depthTest:true,blending:THREE.NoBlending,
        uniforms:{uLod:lod.uniform,uCastModelView:{value:new THREE.Matrix4()},uCastNormal:{value:new THREE.Matrix3()},uCastToLocal:{value:new THREE.Matrix3()},uCastScale:{value:1},uCastKeep:{value:1}}});
      const castPoints=castMaterial?new THREE.Points(castGeometry,castMaterial):null,shadow=castPoints?new KeyShadow(castPoints):null;
      if(shadow&&castMaterial)Object.assign(castMaterial.uniforms,shadow.casterUniforms);
      material=new THREE.ShaderMaterial({transparent:true,depthWrite:true,blending:THREE.CustomBlending,
        blendEquation:THREE.AddEquation,blendSrc:THREE.OneFactor,blendDst:THREE.ZeroFactor,
        blendEquationAlpha:THREE.AddEquation,blendSrcAlpha:THREE.ZeroFactor,blendDstAlpha:THREE.OneFactor,
        alphaToCoverage:true,vertexShader:VERTEX,fragmentShader:NODE_POINT_FRAGMENT,defines:shadow?{PART_BOUNDS:1,KEY_SHADOW:1,KEY_VIEW:1,SURFACE_FINISH:1}:{PART_BOUNDS:1,SURFACE_FINISH:1},
        uniforms:{...(shadow?.uniforms),uLod:lod.uniform,uViewToLocal:{value:new THREE.Matrix3()},uMaxPoint:{value:maxPointSize(canvas)},uHeight:{value:canvas!.height/.7},uSolid:{value:scene?.solid?1:0},uSmooth:{value:qualityRef.current==='smooth'?1:0},uSoftPass:{value:0},uBloomPass:{value:0},uGlassPass:{value:0}}});
      smoothUniform.current=material.uniforms.uSmooth;pointMaterial.current=material;syncSoftDepth();
      // A one-material array: three.js draws a geometry's groups only for an array of materials.
      const points=new THREE.Points(geometry!,[material]);points.frustumCulled=false;group.add(points);
      // Sizes follow the drawing buffer's real height (a renderer may cap its pixel ratio below the display's).
      const pointView=new THREE.Matrix4();
      // Multiple part runs share the camera and point transform for this pass.
      // A separate render (including an audit capture with another camera) recomputes them.
      let preparedFrame=-1;
      const prepare=(camera:THREE.Camera)=>{
        // An export camera sets its own depth range; it must not change the operator camera's (see buildTimelapse).
        if(!exportLock||camera===handle.camera?.())keepConstructInFarPlane(camera as THREE.PerspectiveCamera);
        material!.uniforms.uHeight.value=canvas!.height/.7;
        if(lod.update(camera,points,canvas!.height))canvas!.dataset.lodDrawn=String(lod.drawnBy(drawn));
        material!.uniforms.uViewToLocal.value.setFromMatrix4(pointView.multiplyMatrices(camera.matrixWorldInverse,points.matrixWorld)).invert();
      };
      points.onBeforeRender=(renderer,_scene,camera)=>{
        if(preparedFrame===renderer.info.render.frame)return;
        preparedFrame=renderer.info.render.frame;
        prepare(camera);
      };
      // The shadow map is drawn before the colour pass starts (the scene's own hook runs before anything is drawn), so the
      // frame never switches render targets half way. The key light is fixed to the construct, so the map is drawn again
      // only when the nodes change; turning, panning, zooming and idle frames only update uniforms. The frame counter is
      // +1 after this hook (and +1 more for a shadow draw), which is the value the points' own hook then sees.
      if(shadow&&castMaterial){
        const before=world.onBeforeRender,light=new THREE.Vector3(),lightToView=new THREE.Matrix3();
        world.onBeforeRender=(renderer,scene,camera,target)=>{
          before.call(world,renderer,scene,camera,target);
          if(!points.visible||!group?.parent)return;
          points.updateWorldMatrix(true,false);prepare(camera);
          // canvas.dataset.keyShadow='off' switches the shadows and the construct light off at run time (measurement A/B).
          const on=material!.uniforms.uSolid.value>.5&&material!.uniforms.uSmooth.value>.5&&canvas!.dataset.keyShadow!=='off',bounds=group.userData.buildBounds as THREE.Box3|undefined;
          castMaterial.uniforms.uCastModelView.value.copy(pointView);castMaterial.uniforms.uCastNormal.value.getNormalMatrix(pointView);
          castMaterial.uniforms.uCastScale.value=1.7/(.7*camera.projectionMatrix.elements[5]);
          castMaterial.uniforms.uCastKeep.value=Math.min(1,KEY_SHADOW_CASTER_BUDGET/Math.max(1,drawn));
          constructKeyLight(group.userData.buildViewDirection as {x:number;y:number;z:number}|undefined,light);
          // Light coordinates (in bounding radii) back to the nodes' space, for trimming caster discs to their parts.
          const toLight=shadow.uniforms.uToLight.value;
          const drew=shadow.update(renderer,pointView,light,bounds,shadowVersion,on,drawn,()=>
            castMaterial.uniforms.uCastToLocal.value.copy(material!.uniforms.uViewToLocal.value).multiply(lightToView.copy(toLight).transpose()).multiplyScalar(shadow.uniforms.uShadowR.value));
          if(drew)canvas!.dataset.keyShadowDraws=String(shadow.renders);
          preparedFrame=renderer.info.render.frame+1;
        };
        restoreWorldHook=()=>{world.onBeforeRender=before;shadow.dispose();castMaterial.dispose();castGeometry.dispose();if(canvas)delete canvas.dataset.keyShadowDraws;};
      }
      // The Gaussian pass shares every attribute; only its index (the sorted soft nodes) is its own.
      const softMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,depthTest:true,premultipliedAlpha:true,blending:THREE.NormalBlending,vertexShader:VERTEX,fragmentShader:NODE_SOFT_FRAGMENT,defines:shadow?{KEY_VIEW:1}:{},
        uniforms:{...(shadow?{uKeyView:shadow.uniforms.uKeyView}:{}),uLod:lod.uniform,uMaxPoint:material.uniforms.uMaxPoint,uHeight:material.uniforms.uHeight,uSolid:material.uniforms.uSolid,uSmooth:material.uniforms.uSmooth,uSoftPass:{value:1},uBloomPass:{value:0},uGlassPass:{value:0},uSoftAlpha:{value:.5}}});
      const softPoints=new THREE.Points(softGeometry,softMaterial);softPoints.frustumCulled=false;softPoints.renderOrder=10;softPoints.visible=false;softPoints.name='neural-build-gaussian-splats';group.add(softPoints);
      const modelView=new THREE.Matrix4();
      // Re-sorted only when the view's depth axis moves; the index upload covers the soft nodes alone.
      softPoints.onBeforeRender=(_renderer,_scene,camera)=>{if(!softCount)return;modelView.multiplyMatrices(camera.matrixWorldInverse,softPoints.matrixWorld);
        if(!depthRowChanged(lastView,modelView.elements)&&!softDirty)return;softDirty=false;
        sortSplatsBackToFront(positions,softMembers,softCount,modelView.elements,softOrder,softScratch);softIndex.clearUpdateRanges();softIndex.addUpdateRange(0,softCount);softIndex.needsUpdate=true;};
      // Bloom: self-lit nodes (emissive, screen) also draw a Gaussian halo, larger and without depth
      // writes, so lights, neon and emblems glow. Only those nodes are indexed; nothing else pays for it.
      // Max blending: a pixel takes the brightest halo over it, so thousands of overlapping halos never stack to white.
      const bloomMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,depthTest:true,blending:THREE.CustomBlending,blendEquation:THREE.MaxEquation,blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor,vertexShader:VERTEX,fragmentShader:NODE_BLOOM_FRAGMENT,
        uniforms:{uLod:lod.uniform,uMaxPoint:material.uniforms.uMaxPoint,uHeight:material.uniforms.uHeight,uSolid:material.uniforms.uSolid,uSmooth:material.uniforms.uSmooth,uSoftPass:{value:0},uBloomPass:{value:1},uGlassPass:{value:0},uBloom:{value:1}}});
      const bloomPoints=new THREE.Points(bloomGeometry,bloomMaterial);bloomPoints.frustumCulled=false;bloomPoints.renderOrder=11;bloomPoints.visible=false;bloomPoints.name='neural-build-bloom';group.add(bloomPoints);
      // See-through glass: a depth-only pass finds the nearest glass disc at each pixel; the colour pass matches that
      // depth exactly and the stencil lets only the first matching fragment blend (tied discs never stack).
      const glassUniforms={...(shadow?.uniforms),uLod:lod.uniform,uViewToLocal:material.uniforms.uViewToLocal,uMaxPoint:material.uniforms.uMaxPoint,uHeight:material.uniforms.uHeight,uSolid:material.uniforms.uSolid,uSmooth:material.uniforms.uSmooth,uSoftPass:{value:0},uBloomPass:{value:0},uGlassPass:{value:1}};
      const glassDepth=new THREE.ShaderMaterial({transparent:true,depthWrite:true,colorWrite:false,vertexShader:VERTEX,fragmentShader:NODE_POINT_FRAGMENT,defines:material.defines,uniforms:glassUniforms});
      const glassColor=new THREE.ShaderMaterial({transparent:true,depthWrite:false,depthFunc:THREE.EqualDepth,stencilWrite:true,stencilRef:0,stencilFunc:THREE.EqualStencilFunc,stencilZPass:THREE.IncrementStencilOp,vertexShader:VERTEX,fragmentShader:NODE_POINT_FRAGMENT,defines:material.defines,uniforms:glassUniforms});
      glassMaterials.current=[glassDepth,glassColor];
      const glassDepthPoints=new THREE.Points(glassGeometry,glassDepth),glassPoints=new THREE.Points(glassGeometry,glassColor);
      for(const [points,order,name] of [[glassDepthPoints,5,'neural-build-glass-depth'],[glassPoints,6,'neural-build-glass']] as const){points.frustumCulled=false;points.renderOrder=order;points.visible=false;points.name=name;group.add(points);}
      const collectGlass=()=>{let count=0;for(let k=0;k<drawn;k++)if(materials[k]===3)glassOrder[count++]=k;glassIndex.clearUpdateRanges();glassIndex.addUpdateRange(0,count);glassIndex.needsUpdate=true;glassGeometry.setDrawRange(0,count);glassDepthPoints.visible=glassPoints.visible=count>0;canvas!.dataset.glassNodes=String(count);};
      const collectBloom=()=>{let count=0;for(let k=0;k<drawn;k++)if(materials[k]===5||materials[k]===7)bloomOrder[count++]=k;bloomIndex.clearUpdateRanges();bloomIndex.addUpdateRange(0,count);bloomIndex.needsUpdate=true;bloomGeometry.setDrawRange(0,count);bloomPoints.visible=count>0;canvas!.dataset.bloomNodes=String(count);};
      const collectSoft=()=>{softCount=0;for(let k=0;k<drawn;k++)if(materials[k]===6||materials[k]===8)softMembers[softCount++]=k;softGeometry.setDrawRange(0,softCount);softPoints.visible=softCount>0;softDirty=true;canvas!.dataset.gaussianSplats=String(softCount+captureTotal());};
      /** Room for `needed` nodes: larger arrays with what is drawn copied over, and new geometries, because a GPU
       * buffer cannot change size. Disposing the old geometries frees their buffers. */
      const grow=(needed:number)=>{
        if(needed<=capacity||capacity>=limit)return;
        const next=Math.min(limit,Math.max(needed,capacity*2));
        const floats=(old:Float32Array,width:number)=>{const out=new Float32Array(next*width);out.set(old.subarray(0,drawn*width));return out;};
        const indices=(old:Uint32Array)=>{const out=new Uint32Array(next);out.set(old.subarray(0,drawn));return out;};
        positions=floats(positions,3);normals=floats(normals,3);colors=floats(colors,3);sizes=floats(sizes,1);glyphs=floats(glyphs,1);occlusion=floats(occlusion,1);materials=floats(materials,1);
        shapeA=floats(shapeA,3);shapeB=floats(shapeB,3);detail=floats(detail,1);lodData=floats(lodData,2);
        {const out=new Uint8Array(next*4);out.set(finish.subarray(0,drawn*4));finish=out;}
        softMembers=indices(softMembers);softOrder=indices(softOrder);bloomOrder=indices(bloomOrder);glassOrder=indices(glassOrder);sourceIndices=indices(sourceIndices);
        capacity=next;
        const retired=[geometry!,castGeometry,softGeometry,bloomGeometry,glassGeometry];
        makeGeometries();
        points.geometry=geometry!;if(castPoints){castPoints.geometry=castGeometry;castGeometry.setDrawRange(0,drawn);}softPoints.geometry=softGeometry;bloomPoints.geometry=bloomGeometry;glassDepthPoints.geometry=glassPoints.geometry=glassGeometry;
        for(const old of retired)old.dispose();
        for(const spread of spreads)spread.retarget(positions,occlusion);
        softDirty=true;
      };
      let currentArrangement=0;
      const originalPositions=new Map<string,[number,number,number]>();
      for(const node of latest.current.mapNodes){const id=mapRecordObjectId(node);if(id&&[node.x,node.y,node.z].every(Number.isFinite))originalPositions.set(id,[Number(node.x),Number(node.y),Number(node.z)]);}
      const append=(data:NodeScene, arrangement=0, moveRecords=true, streamed=false)=>{
        const formation=data.formations[arrangement], count=sceneCount(data), start=drawn;
        const palette=new Map(data.groups?.map(g=>[g.id,g.color]));
        const MATERIAL_CODE={plastic:0,matte:1,metal:2,glass:3,skin:4,emissive:5,soft:6,screen:7} as const;
        const materialOf=new Map(data.groups?.map(g=>[g.id,g.material?MATERIAL_CODE[g.material]:0]));
        const softAspect=new Map(data.groups?.flatMap(g=>g.softAspect===undefined?[]:[[g.id,g.softAspect] as const]));
        const finishOf=new Map(data.groups?.flatMap(g=>{const bytes=finishBytes(g);return bytes?[[g.id,bytes] as const]:[];}));
        const canonical=new Map<string,[number,number,number]>(), extra=new Uint8Array(count);
        // A construct without surfaces sizes its dots to a fitted view's extent (2.6). A model's construct keeps its own
        // units (fit scale 1), so its dots are scaled to its extent too: a 120-unit layout drew dots 46 times too small to
        // see, and only its links showed (F-160, 7 Dec 2026).
        const ownUnits=!data.solid&&!sourceCoordinates&&formation.fit?.scale===1&&count>1?1/fitScale(formation.positions,1):0;
        const spacing=data.solid?surfaceSpacing(formation.positions,count)*1.8:(sourceCoordinates?3.5:ownUnits>1e-6?.035*ownUnits/2.6:.035);
        if(!data.solid)pickReach=Math.max(pickReach,spacing*scale);
        // Parts drawn as one node (points, not sampled surfaces or line vertices) are the construct's named nodes.
        let single:Uint8Array|null=null;
        if(data.cloud&&!data.cloud.splat){const counts=new Uint32Array(data.cloud.parts.length);for(let k=0;k<count;k++)counts[data.cloud.part[k]]++;
          single=Uint8Array.from(counts,(value,part)=>value===1&&!data.cloud!.parts[part].stroke?1:0);}
        // Each part's dots follow that part's own spacing (as in the standalone engine), so sparse hulls close up.
        const partScale=data.solid&&data.cloud?partSpacingScale(formation.positions,count,data.cloud.part):null;
        const partDetail=data.solid&&data.cloud?partDetailWeight(formation.positions,count,data.cloud.part):null;
        const ownTints=data.cloud?.tints,splat=data.cloud?.splat,gaussians=splat?.gaussians&&splat.transform?splat.gaussians:undefined,proj11=(handle.camera?.() as THREE.PerspectiveCamera|undefined)?.projectionMatrix.elements[5]||2,splatSize=proj11*.7/2.6;
        const bounds=(group!.userData.buildBounds as THREE.Box3|undefined)||new THREE.Box3(),added=new THREE.Box3();
        const pointPosition=new THREE.Vector3();
        grow(drawn+count);
        for(let index=0;index<count;index++){
          // Packed samples share a descriptor. Construct a per-node identity
          // only for a pick, where the exact sample index is visible.
          const node=data.cloud?data.cloud.parts[data.cloud.part[index]]:data.nodes[index],at=index*3;
          pointPosition.set(formation.positions[at]*scale,formation.positions[at+1]*scale,formation.positions[at+2]*scale);bounds.expandByPoint(pointPosition);added.expandByPoint(pointPosition);
          if(gaussians)continue;
          if(movesMapNode(data,node.ref)){
            reusedMapNodes++;
            if(moveRecords)canonical.set(node.ref.id,[pointPosition.x,pointPosition.y,pointPosition.z]);
            continue;
          }
          // Buried where parts pierce each other: never visible in this view, so not drawn (cleaner seams, less overdraw).
          if(formation.hidden?.[index])continue;
          if(drawn>=capacity)throw Error('Build geometry exceeded its declared node limit.');
          extra[index]=1;
          if(nameItems.length<=MAX_BUILD_NAMES&&(single?single[data.cloud!.part[index]]:!data.cloud)&&node.label?.trim())
            nameItems.push({key:`${drawn}:${node.label}`,label:node.label.trim(),at:[pointPosition.x,pointPosition.y,pointPosition.z]});
          const i=drawn*3;
          positions[i]=pointPosition.x;positions[i+1]=pointPosition.y;positions[i+2]=pointPosition.z;
          if(formation.normals){normals[i]=formation.normals[at];normals[i+1]=formation.normals[at+1];normals[i+2]=formation.normals[at+2];}
          // Exact curvature from the builder (1/length, so divided by this view's scale); otherwise baked below.
          if(formation.shape){const c=index*6,f=(formation.shapeScale??1)/scale;shapeA[i]=formation.shape[c]*f;shapeA[i+1]=formation.shape[c+1]*f;shapeA[i+2]=formation.shape[c+2]*f;shapeB[i]=formation.shape[c+3]*f;shapeB[i+1]=formation.shape[c+4]*f;shapeB[i+2]=formation.shape[c+5]*f;}
          const tint=node.color||palette.get(node.group||'')||outcomeColor(node.tone);
          let color=paletteColors.get(tint);
          if(!color){color=new THREE.Color(tint);if(paletteColors.size<256)paletteColors.set(tint,color);}
          colors[i]=color.r;colors[i+1]=color.g;colors[i+2]=color.b;
          // A measured surface's own colour from its texture (NaN: the node keeps its part colour).
          if(ownTints&&ownTints[at]===ownTints[at]){colors[i]=ownTints[at];colors[i+1]=ownTints[at+1];colors[i+2]=ownTints[at+2];}
          sizes[drawn]=spacing*(node.size||1)*scale*(partScale?partScale[index]:1);
          glyphs[drawn]=Math.max(0,['round','square','diamond','triangle','ring'].indexOf(node.nodeShape||'round'));
          materials[drawn]=materialOf.get(node.group||'')||0;
          {const own=finishOf.get(node.group||''),at4=drawn*4;finish[at4]=own?own[0]:0;finish[at4+1]=own?own[1]:0;finish[at4+2]=own?own[2]:0;finish[at4+3]=own?own[3]:0;}
          // The soft pass has no depth bias, so its shared detail channel carries the normal-axis scale.
          detail[drawn]=materials[drawn]===6?(softAspect.get(node.group||'')??1):(partDetail?.[index]??0);
          // A captured splat keeps its own colour, opacity, size and thickness. Its drawn diameter in the soft pass is
          // aSize*2.6*uHeight/depth px, i.e. a world radius of aSize*2.6/(proj11*.7) (see vRadius in the shader).
          if(splat){const at3=index*3;colors[i]=splat.tints[at3];colors[i+1]=splat.tints[at3+1];colors[i+2]=splat.tints[at3+2];
            sizes[drawn]=splat.radius[index]*scale*splatSize;materials[drawn]=8;detail[drawn]=splat.aspect[index];glyphs[drawn]=splat.alpha[index];}
          sourceIndices[drawn]=index;drawn++;
        }
        if(gaussians){
          const placed=new THREE.Matrix4().makeScale(scale,scale,scale).multiply(new THREE.Matrix4().fromArray(splat!.transform!));
          let mesh=captureMeshes.get(data);
          if(!mesh){mesh=new CaptureSplats(gaussians,placed.elements,()=>handle.invalidate?.());captureMeshes.set(data,mesh);group!.add(mesh.mesh);}else mesh.setTransform(placed.elements);
          canvas!.dataset.captureSplats=String(captureTotal());canvas!.dataset.captureShDegree=String(Math.max(...[...captureMeshes.values()].map(item=>item.shDegree)));
        }
        // Level-of-detail slots for this range: each part's nodes in their builder order (evenly spread prefixes).
        // Only sampled surfaces thin out: nodes that stand for records or data rows are always all drawn.
        lod.assign(positions,node=>data.solid&&data.cloud?data.cloud.part[sourceIndices[node]]:-1,start,drawn,lodData,part=>{const cloudPart=data.cloud?.parts[part],unit=(formation.fit?.scale??1)*scale;
          if(cloudPart?.torusTrim&&formation.normals){const {axis,outer,tube}=cloudPart.torusTrim;return {axis,outer:outer*unit,tube:tube*unit};}
          return cloudPart?.roundEdges?cloudPart.roundEdges.map(radius=>radius*unit) as [number,number,number]:(cloudPart?.round||0)*unit;});canvas!.dataset.lodParts=String(lod.slotCount);
        occlusion.fill(1,start,drawn);
        // Crease shading (and, without exact curvature from the builder, smoothed normals and estimated curvature) is
        // baked in a worker on an evenly spread subset of the nodes, then spread to every node in small slices, so a
        // build of any size gets it and the main thread stays free. Both qualities share it (instant toggle).
        // A range stays valid while later chunks are appended, so each chunk of a live build keeps its own bake.
        const partOf=(node:number)=>data.cloud?data.cloud.part[sourceIndices[node]]:0;
        // Every skin part is one continuous surface for shading (head, jaw, chin, neck, lips and ears, whichever group
        // they are in); any other part is its own surface, so edges between different parts stay crisp (occlusionJob).
        const SKIN_SURFACE=0x80000000;
        const surfaceOf=(node:number)=>{const part=partOf(node),group=data.cloud?.parts[part]?.group;
          return group!==undefined&&materialOf.get(group)===MATERIAL_CODE.skin?SKIN_SURFACE:part;};
        const bakeRange=(from:number,to:number,exact:boolean)=>{
          if(!exact){shapeA.fill(0,from*3,to*3);shapeB.fill(0,from*3,to*3);}
          if(!data.solid||to-from<8||(!exact&&to-from>300000))return;
          pendingBakes++;
          const epoch=occlusionEpoch,subset=exact?occlusionSubset(lodData,from,to):Int32Array.from({length:to-from},(_,k)=>from+k),whole=subset.length===to-from;
          const sampleSpacing=spacing*scale/1.8/Math.sqrt(subset.length/(to-from));
          const input=()=>{const subPositions=new Float32Array(subset.length*3),subNormals=new Float32Array(subset.length*3),subParts=new Uint32Array(subset.length),subSurfaces=new Uint32Array(subset.length);
            subset.forEach((node,k)=>{for(let axis=0;axis<3;axis++){subPositions[k*3+axis]=positions[node*3+axis];subNormals[k*3+axis]=normals[node*3+axis];}subParts[k]=partOf(node);subSurfaces[k]=surfaceOf(node);});
            return {positions:subPositions,normals:subNormals,parts:subParts,surfaces:subSurfaces,spacing:sampleSpacing,surface:!exact};};
          const settle=(report:string)=>{canvas!.dataset.occlusionBake=report;pendingBakes=Math.max(0,pendingBakes-1);ready();};
          const finish=()=>{shadowVersion++;for(const name of ['aShapeA','aShapeB','aOcc','aNormal'] as const)touch(name,from,to);handle.invalidate?.();settle(`${occlusionWorker?'worker':'thread'}:${subset.length}/${to-from}`);};
          void bakeOcclusion(input,epoch).then(baked=>{
            if(epoch!==occlusionEpoch||!geometry)return;
            if(baked.normals&&baked.shape&&whole){normals.set(baked.normals,from*3);for(let k=0;k<baked.result.length;k++){const at=(from+k)*3,c=k*6;shapeA[at]=baked.shape[c];shapeA[at+1]=baked.shape[c+1];shapeA[at+2]=baked.shape[c+2];shapeB[at]=baked.shape[c+3];shapeB[at+1]=baked.shape[c+4];shapeB[at+2]=baked.shape[c+5];}}
            if(whole){occlusion.set(baked.result,from);finish();return;}
            const spread=new OcclusionSpread(positions,from,to,partOf,subset,baked.result,sampleSpacing,occlusion);spreads.add(spread);
            let id=0;
            const tick=()=>{sliceFrames.delete(id);if(epoch!==occlusionEpoch||!geometry){spreads.delete(spread);return;}if(!spread.step(6)){id=requestAnimationFrame(tick);sliceFrames.add(id);return;}spreads.delete(spread);finish();};
            id=requestAnimationFrame(tick);sliceFrames.add(id);
          }).catch(reason=>{if(epoch===occlusionEpoch)settle(`failed:${reason instanceof Error?reason.message:'unknown reason'}`);});
        };
        // A composed scene can hold constructs with exact curvature beside constructs without it (a mesh, a saved
        // snapshot): each run of nodes is baked for what it has.
        const inexact=formation.shape?formation.shapeInexact:undefined;
        if(!inexact?.length)bakeRange(start,drawn,Boolean(formation.shape));
        else{const exactAt=(node:number)=>{const index=sourceIndices[node];return !inexact.some(([low,high])=>index>=low&&index<high);};
          for(let from=start,node=start+1;node<=drawn;node++)if(node===drawn||exactAt(node)!==exactAt(from)){bakeRange(from,node,exactAt(from));from=node;}}
        ranges.push({start,end:drawn,scene:data});
        const view=constructViewDirection(bounds,data.space,Boolean(collider));
        if(pitch)bounds.expandByObject(pitch);
        const fitBounds=playbackBounds||bounds;
        group!.userData.buildBounds=fitBounds;
        extendCameraReach(fitBounds);
        group!.userData.buildViewDirection=view;
        // Another arrangement of the map's own records (By type) is a view, never saved as the map's layout. The records glide
        // to it; a Build's own output still appears where it is placed.
        if(canonical.size)handle.applyPositions?.(canonical,{temporary:arrangement>0&&data.source==='Records loaded on this Neural Map',animate:data.source==='Records loaded on this Neural Map',frame:pressed.current});
        // Only the nodes just placed are uploaded; a live build no longer sends every buffer again for each chunk.
        for(const name of names)touch(name,start,drawn);shadowVersion++;
        geometry!.setDrawRange(0,drawn);castGeometry.setDrawRange(0,drawn); material!.uniforms.uSolid.value=data.solid?1:0;syncSoftDepth();collectSoft();collectBloom();collectGlass();
        const links=formation.links??data.links;
        const tintOf=(index:number)=>{const node=data.cloud?data.cloud.parts[data.cloud.part[index]]:data.nodes[index];const tint=node.color||palette.get(node.group||'')||'#8eafc2';let color=paletteColors.get(tint);if(!color){color=new THREE.Color(tint);if(paletteColors.size<256)paletteColors.set(tint,color);}return color;};
        // Strokes in a solid construct, where surfaces keep their facing: smooth lit tubes through their vertices, sized
        // just over the vertex balls (drawn diameter aSize*2/(.7*proj11), see the vertex shader) so the balls only cap the ends.
        const curves=data.solid&&formation.normals&&!gaussians?strokeCurves(data,formation.positions,count,scale,node=>{const part=data.cloud!.parts[data.cloud!.part[node]];return spacing*(part.size||1)*scale*(partScale?partScale[node]:1)/(.7*proj11)*1.08;},tintOf):[];
        const tubes=strokeTubeMesh(curves);if(tubes)group!.add(tubes);
        const tubeStroke=new Map<number,number>();for(const curve of curves)for(const node of curve.nodes)tubeStroke.set(node,curve.part);
        // A tube's own nodes are drawn a little smaller than the tube, so the small-part depth bias cannot push them through
        // its surface as grain (native check on nov25a, 25 Nov 2026). Only parts that got a tube; the tube keeps its radius.
        if(curves.length){for(let k=start;k<drawn;k++)if(tubeStroke.has(sourceIndices[k]))sizes[k]*=TUBE_DOT_SCALE;touch('aSize',start,drawn);}
        if(links?.length){
          const edgePositions:number[]=[],edgeColors:number[]=[];let tubeLinks=0;
          for(let index=0;index<links.length;index+=2){
            const a=links[index],b=links[index+1];
            if(!extra[a]&&!extra[b])continue; // Already drawn as recorded links by the map.
            if(tubeStroke.has(a)&&tubeStroke.get(a)===tubeStroke.get(b)){tubeLinks++;continue;} // Drawn by its stroke's tube.
            for(const node of [a,b]){for(let axis=0;axis<3;axis++)edgePositions.push(formation.positions[node*3+axis]*scale);const color=tintOf(node);edgeColors.push(color.r,color.g,color.b);}
          }
          extraLinks+=edgePositions.length/6+tubeLinks;
          // Under a pixel wide a tube can vanish, so a hairline follows each tube's own centre curve (hidden inside it up close).
          for(const curve of curves){const centre=tubeCentreSegments(curve);edgePositions.push(...centre);for(let k=0;k<centre.length;k+=3)edgeColors.push(curve.color.r,curve.color.g,curve.color.b);}
          // Lines take their endpoints' colours (a stroke's own colour), like the map's record links.
          const g=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(edgePositions,3)).setAttribute('color',new THREE.Float32BufferAttribute(edgeColors,3));
          group!.add(new THREE.LineSegments(g,new THREE.LineBasicMaterial({vertexColors:true,transparent:true,opacity:.8})));
        }
        if(!framed&&drawn){
          framed=true;
          const openToken=latest.current.frameOnOpen||'',explicitOpen=Boolean(openToken)&&openToken!==consumedOpen.current&&openToken.slice(0,openToken.lastIndexOf(':'))===presentationId;
          if(explicitOpen)consumedOpen.current=openToken;
          if(!sourceCoordinates&&(!latest.current.mapNodes.length||explicitOpen)&&!latest.current.cameraLocked){
            // Fit a fresh scene/first chunk, and its untouched final bounds once. Revision, composition rebuild,
            // transform and undo do not authorize another fit; any operator movement wins over automatic framing.
            // Over the entity graph only an explicit open frames (the map's camera is the operator's otherwise).
            if(!(continues&&previous.framed)||completesNew||explicitOpen){
            let band=readConstructBand(canvas);
            const fit=constructFitFrame(fitBounds,readConstructWidth(canvas),canvas!.clientHeight,view,band);
            if(fit){
              handle.cameraPosition(fit.position,fit.target,0);reference={x:fit.position.x,y:fit.position.y,z:fit.position.z};autoFit={bounds:fitBounds,view};
              // The first fit reads the space the Build panel leaves at that instant; if the panel is still settling
              // (opening, collapsing, a cold start), follow it to its settled band for a moment, and stop for good at
              // the operator's first touch, wheel or camera lock. Without this, how long a build took decided the framing.
              const started=performance.now();let touched=false;const stop=()=>{touched=true;};
              canvas!.addEventListener('pointerdown',stop);canvas!.addEventListener('wheel',stop,{passive:true});
              settleDone=()=>{cancelAnimationFrame(settleFrame);canvas?.removeEventListener('pointerdown',stop);canvas?.removeEventListener('wheel',stop);};
              const follow=()=>{
                if(touched||operatorMoved||latest.current.cameraLocked||performance.now()-started>1500){settleDone();return;}
                const next=readConstructBand(canvas);
                if(next&&(!band||Math.abs(next.low-band.low)>.01||Math.abs(next.high-band.high)>.01)){band=next;const refit=constructFitFrame(fitBounds,readConstructWidth(canvas),canvas!.clientHeight,view,band);if(refit){handle.cameraPosition(refit.position,refit.target,0);reference={x:refit.position.x,y:refit.position.y,z:refit.position.z};}}
                settleFrame=requestAnimationFrame(follow);
              };
              settleFrame=requestAnimationFrame(follow);
            }
            }
          }
          if(!reference){const now=handle.camera?.()?.position;if(now)reference={x:now.x,y:now.y,z:now.z};}
        }
        // Context framing (owner, 22 Nov): an addition or refinement keeps the camera while what it adds is in view.
        // If any of it streams in out of view or under the Build panel, or too small to see, the view is fitted once to show it with what was
        // already there. A camera the operator moved or locked always wins.
        if(streamed&&continues&&!contextFramed&&!sourceCoordinates&&!latest.current.mapNodes.length&&!latest.current.cameraLocked&&!operatorMoved&&!movedHere&&!added.isEmpty()){
          runAdded.union(added);
          const camera=handle.camera?.() as THREE.PerspectiveCamera|undefined;
          group!.updateMatrixWorld();const seen=runAdded.clone().applyMatrix4(group!.matrixWorld);
          if(camera&&!wellInView(seen,camera,readConstructBand(canvas))){
            contextFramed=true;const fit=constructFitFrame(fitBounds,readConstructWidth(canvas),canvas!.clientHeight,view,readConstructBand(canvas));
            if(fit){handle.cameraPosition(fit.position,fit.target,400);reference={x:fit.position.x,y:fit.position.y,z:fit.position.z};autoFit={bounds:fitBounds,view};canvas!.dataset.contextFramed='true';}
          }
        }
        // Capture splats drawn by their own renderer count as placed too: a capture-only Build is not an empty map.
        handle.invalidate?.();setPlaced(drawn+captureTotal());latest.current.onDraw(drawn+captureTotal(),data.title,extraLinks,reusedMapNodes);canvas!.dataset.gaussianSplats=String(softCount+captureTotal());ready();
      };
      const update=()=>{try{if(run)while(chunkAt<run.chunks.length){append(run.chunks[chunkAt],0,false,true);chunkAt++;}}
        catch(error){latest.current.onFailure(error instanceof Error?error.message:'Geometry could not be applied.');}};
      // A finished construct's names (a live run shows none until it finishes). A construct made only of named nodes is
      // read by them, so the map's Labels setting is turned on once for it; the operator can turn it off.
      const publishNames=()=>{
        const shown=nameItems.length<=MAX_BUILD_NAMES?nameItems.map(({key,label})=>({key,label})):[];
        setNames(shown.length?shown:NO_NAMES);
        if(shown.length&&scene&&!scene.solid&&namesAnnounced.current!==presentationId){namesAnnounced.current=presentationId;latest.current.onNamedScene?.();}
      };
      const clearDrawn=(bounds?:THREE.Box3)=>{
        retireBakes();drawn=0;reusedMapNodes=0;extraLinks=0;nameItems=[];ranges.length=0;lod.reset();group!.userData.buildBounds=bounds?.clone();
        for(const child of [...group!.children])if((child instanceof THREE.LineSegments&&child!==guide)||child.userData.strokeTubes){(child as THREE.Mesh).geometry.dispose();((child as THREE.Mesh).material as THREE.Material).dispose();group!.remove(child);}
      };
      choose.current=id=>{
        if(!scene)return;const index=scene.formations.findIndex(f=>f.id===id);if(index<0)return;
        clearDrawn();
        const original=id===scene.formations[0].id&&scene.source==='Records loaded on this Neural Map';
        if(currentArrangement===0&&!original&&scene.source==='Records loaded on this Neural Map')for(const node of latest.current.mapNodes){const key=mapRecordObjectId(node);if(key&&[node.x,node.y,node.z].every(Number.isFinite))originalPositions.set(key,[Number(node.x),Number(node.y),Number(node.z)]);}
        currentArrangement=index;
        append(scene,index,!original);for(const capture of captures)append(capture,0,false);if(original)handle.applyPositions?.(originalPositions,{animate:true,frame:pressed.current});publishNames();
      };
      // Closing while another arrangement is shown puts the map's records back where the map placed them.
      endArrangement=()=>{if(currentArrangement>0&&scene?.source==='Records loaded on this Neural Map'&&originalPositions.size)handle.applyPositions?.(originalPositions,{animate:true});currentArrangement=0;};
      if(scene)append(scene,0,scene.source!=='Records loaded on this Neural Map');
      for(const capture of captures)append(capture,0,false);
      if(scene)publishNames();
      if(run){unsubscribe=run.subscribe(update);update();}
      if(stageRef&&scene&&!run){
        let alive=true,lent:[Set<string>,Set<string>]|null=null;const drawnGeometry=group;
        const stage:BuildFrameStage={scene,captures:captures.length,scale,formation:()=>currentArrangement,
          // While locked, the presentation draws every node itself, including records the map normally draws for it.
          lock:on=>{
            exportLock=on;
            if(on&&!lent){lent=[new Set(known),new Set(legacy)];known.clear();legacy.clear();}
            else if(!on&&lent){for(const id of lent[0])known.add(id);for(const id of lent[1])legacy.add(id);lent=null;}
            lod.setFull(on);setExporting(on);if(on)setPlaying(false);handle.invalidate?.();},
          clear:clearDrawn,append:(data,arrangement)=>append(data,arrangement,false),settled:()=>pendingBakes===0,
          render:(width,height,camera,read)=>{
            if(!handle.renderAt)return false;
            // The construct alone: map records and labels the operator keeps around it are not part of it.
            const others=((world.children||[]) as THREE.Object3D[]).filter(child=>child!==drawnGeometry&&child.visible);
            for(const child of others)child.visible=false;
            const show=()=>{for(const child of others)child.visible=true;};
            try{return handle.renderAt(width,height,camera,picture=>{try{read(picture);}finally{show();}});}finally{show();}
          },
          restore:()=>{if(alive)choose.current(scene.formations[currentArrangement].id);},alive:()=>alive};
        stageRef.current=stage;
        retireStage=()=>{exportLock=false;alive=false;if(stageRef.current===stage)stageRef.current=null;setExporting(false);};
      }
      let pointerStart:number[]=[];
      const down=(event:PointerEvent)=>{pointerStart=[event.clientX,event.clientY];};
      const up=(event:PointerEvent)=>{
        // A drag or a wheel turn is the operator moving the camera; a plain click only picks a node.
        const dragged=Math.hypot(event.clientX-pointerStart[0],event.clientY-pointerStart[1])>4;if(dragged)operatorMoved=movedHere=true;
        if(!geometry||dragged)return;
        const camera=handle.camera?.();if(!camera)return;
        const bounds=canvas!.getBoundingClientRect(),ray=new THREE.Raycaster();ray.params.Points!.threshold=Math.max(.02,scale*.04,pickReach);
        ray.setFromCamera(new THREE.Vector2((event.clientX-bounds.left)/bounds.width*2-1,-(event.clientY-bounds.top)/bounds.height*2+1),camera);
        const hit=ray.intersectObject(points)[0];
        if(hit?.index!==undefined){const range=ranges.find(range=>hit.index!>=range.start&&hit.index!<range.end);if(range)setPicked(sceneNodeAt(range.scene,sourceIndices[hit.index]));}
      };
      const wheel=()=>{operatorMoved=movedHere=true;};
      canvas!.addEventListener('pointerdown',down);canvas!.addEventListener('pointerup',up);canvas!.addEventListener('wheel',wheel,{passive:true});
      // Opening or collapsing Build changes the view's height, and a taller view draws everything larger: a construct framed
      // with Build open overflowed the view once Build collapsed (F-160, 7 Dec 2026). A construct this presentation framed,
      // with a camera nobody has moved since, is framed again for the new height. A moved or locked camera is never changed.
      let seenHeight=canvas!.clientHeight;
      const refitUntouched=()=>{
        const now=handle.camera?.()?.position;
        if(!autoFit||!reference||!now||operatorMoved||movedHere||latest.current.cameraLocked)return;
        if(Math.hypot(now.x-reference.x,now.y-reference.y,now.z-reference.z)>Math.max(.05,1e-4*Math.hypot(reference.x,reference.y,reference.z)))return;
        const fit=constructFitFrame(autoFit.bounds,readConstructWidth(canvas),canvas!.clientHeight,autoFit.view,readConstructBand(canvas));
        if(fit){handle.cameraPosition(fit.position,fit.target,0);reference={x:fit.position.x,y:fit.position.y,z:fit.position.z};}
      };
      const resize=new ResizeObserver(()=>{if(material&&canvas){material.uniforms.uHeight.value=canvas.height/.7;
        if(canvas.clientHeight!==seenHeight){seenHeight=canvas.clientHeight;refitUntouched();}handle.invalidate?.();}});resize.observe(canvas!);
      // F-242 motion mode: a very large Build on a high-density screen draws at one pixel per CSS pixel while the camera
      // moves, then returns to full resolution about 0.2 s after the input ends. Same dots, depth and level of detail: motion is
      // only slightly softer, never coarser. Small builds and standard screens are not affected.
      const win=windowOf(canvas),density=win.devicePixelRatio||1,controlsEvents=handle.controls?.() as unknown as {addEventListener?(type:string,listener:()=>void):void;removeEventListener?(type:string,listener:()=>void):void}|null;
      const motion=buildMotionResolution({density,eligible:()=>Boolean(handle.setRenderScale)&&!motionScaleOff()&&(lod.drawnBy(drawn)>=MOTION_SCALE_NODES||captureTotal()>=MOTION_SCALE_SPLATS),
        apply:scale=>{handle.setRenderScale?.(scale);if(canvas){if(scale===1)delete canvas.dataset.motionScale;else canvas.dataset.motionScale=String(+scale.toFixed(3));}handle.invalidate?.();}});
      controlsEvents?.addEventListener?.('start',motion.start);
      controlsEvents?.addEventListener?.('change',motion.change);
      controlsEvents?.addEventListener?.('end',motion.end);
      win.addEventListener('pointerup',motion.end);win.addEventListener('pointercancel',motion.end);win.addEventListener('blur',motion.end);
      cleanupInput=()=>{controlsEvents?.removeEventListener?.('start',motion.start);controlsEvents?.removeEventListener?.('change',motion.change);controlsEvents?.removeEventListener?.('end',motion.end);win.removeEventListener('pointerup',motion.end);win.removeEventListener('pointercancel',motion.end);win.removeEventListener('blur',motion.end);motion.dispose();resize.disconnect();if(canvas){delete canvas.dataset.gaussianSplats;delete canvas.dataset.bloomNodes;delete canvas.dataset.glassNodes;}delete canvas?.dataset.occlusionBake;canvas?.removeEventListener('pointerdown',down);canvas?.removeEventListener('pointerup',up);canvas?.removeEventListener('wheel',wheel);};
    };
    connect();
    return()=>{
      endArrangement();
      retireStage();
      restoreCameraReach();
      restoreWorldHook();restoreNameHook();setNames(NO_NAMES);settleDone();retireBakes();lod.dispose();occlusionWorker?.terminate();occlusionWorker=null;cancelAnimationFrame(frame);cancelAnimationFrame(readyFrame);unsubscribe?.();cleanupInput();choose.current=()=>{};
      {const now=engine.current?.camera?.()?.position,shifted=Boolean(reference&&now&&Math.hypot(now.x-reference.x,now.y-reference.y,now.z-reference.z)>Math.max(.05,1e-4*Math.hypot(reference.x,reference.y,reference.z)));
       viewCarry.current={identity:presentationId,framed:framed||Boolean(continues&&previous.framed),moved:operatorMoved||shifted,wasRun:Boolean(run),movedInRun:Boolean(run)&&(movedHere||shifted),newRun:Boolean(run)&&Boolean(latest.current.newConstruct)};}
      pointMaterial.current=null;smoothUniform.current=null;
      for(const mesh of captureMeshes.values())mesh.dispose();captureMeshes.clear();
      if(group){for(const child of group.children){const renderable=child as THREE.Points;renderable.geometry?.dispose();const materials=Array.isArray(renderable.material)?renderable.material:[renderable.material];materials.forEach(m=>m?.dispose());}group.removeFromParent();engine.current?.invalidate?.();}
    };
  },[scene,run,captures,engine,sourceCoordinates,cloth,tactics,presentationId,stageRef]);

  const shown=useScreenShown();
  const ownerWindow=useOwnerWindow();
  useEffect(()=>{
    if(!playing||!scene||!shown)return;
    const timer=startVisibilityOwnedInterval(()=>{
      const index=(frameIndex.current+1)%scene.formations.length, next=scene.formations[index];
      frameIndex.current=index;choose.current(next.id);setFormationId(next.id);
      if(cloth&&index===scene.formations.length-1)setPlaying(false);
    },cloth?150:1800,{runOnResume:false,ownerWindow});
    return()=>timer.stop();
  },[playing,scene,cloth,shown]);
  if(!scene&&!run)return null;
  const selectFormation=(id:string)=>{
    const index=scene?.formations.findIndex(f=>f.id===id)??-1;
    if(index<0)return;
    // Only the operator's press may move the camera to the new arrangement; a reload or the play-through never does.
    frameIndex.current=index;setPlaying(false);setFormationId(id);pressed.current=id!==formationId;try{choose.current(id);}finally{pressed.current=false;}
  };
  const togglePlayback=()=>{
    if(!playing&&cloth&&frameIndex.current===scene!.formations.length-1)selectFormation(scene!.formations[0].id);
    setPlaying(!playing);
  };
  // What the scene is made from: an icon beside the arrangements on a map of records, the named scene's basis on a construct.
  const note=(scene:NodeScene)=>{const basis=scene.basis?BASIS_LABEL[scene.basis.kind]:'Scene details',plain=isMapRecordScene(scene);return <details className="neural-build-provenance" data-plain={plain||undefined} onToggle={detailsMenu}><summary title={basis}><Info size={14} aria-hidden="true"/><span className={plain?'sr-only':undefined}>{basis}{plain?'':` · ${scene.title}`}</span></summary><div><p>{scene.basis?.note}</p><p>{scene.legend}</p><p>Source: {scene.source}</p></div></details>;};
  return <div className="neural-build-presentation" data-testid="node-engine" data-formation={formationId}>
    {showNames&&names.length>0&&<div ref={nameRoot} className="neural-build-names" role="list" aria-label="Names in this construct">{names.map(name=><span key={name.key} role="listitem" style={{visibility:'hidden'}} ref={span=>{if(span)nameView.current.spans.set(name.key,span);else nameView.current.spans.delete(name.key);}}>{name.label}</span>)}</div>}
    {scene&&<div data-neural-occlusion className="neural-build-arrangements" role="group" aria-label="Arrange nodes">
      {open&&<>{scene.formations.length<=24?scene.formations.length>1&&<div className="ge-tabs">{scene.formations.map(f=><button key={f.id} type="button" className="ge-tab" title={f.description} disabled={exporting} aria-pressed={formationId===f.id} onClick={()=>selectFormation(f.id)}>{f.label}</button>)}</div>:<label className="neural-build-step"><input type="range" disabled={exporting} aria-label="Step" aria-valuetext={`Step ${frameIndex.current+1} of ${scene.formations.length}`} min="0" max={scene.formations.length-1} value={frameIndex.current} onChange={event=>selectFormation(scene.formations[Number(event.target.value)].id)}/><span>{frameIndex.current+1} / {scene.formations.length}</span></label>}
      {scene.formations.length>1&&<button type="button" className="ge-btn ge-btn-small neural-build-play" disabled={exporting} aria-pressed={playing} aria-label={playing?'Pause':'Play'} title={playing?'Pause':'Play through the arrangements'} onClick={togglePlayback}>{playing?<Pause size={14} aria-hidden="true"/>:<Play size={14} aria-hidden="true"/>}</button>}
      {scene.solid&&<button type="button" className="ge-btn ge-btn-small" disabled={exporting} aria-pressed={quality==='smooth'} title={quality==='smooth'?'Smooth surfaces: oriented surface discs with soft shadowing. Switch to individual points.':'Individual points. Switch to smooth surfaces.'} onClick={()=>setQuality(value=>value==='smooth'?'points':'smooth')}>{quality==='smooth'?'Smooth':'Points'}</button>}
      {!isMapRecordScene(scene)&&<small>{scene.formations.find(f=>f.id===formationId)?.description}</small>}</>}
      {open&&isMapRecordScene(scene)&&['steps','publication'].includes(formationId)&&<small className="record-view-key">
        {formationId==='steps'?'Each ring adds one link · Rows below are disconnected':scene.formations.find(f=>f.id===formationId)?.axes[0]?.low+' – '+scene.formations.find(f=>f.id===formationId)?.axes[0]?.high+' UTC'}
      </small>}
      {note(scene)}
    </div>}
    {run&&<p data-neural-occlusion role="status" className="neural-build-arrangements" aria-label="Live construct preview" data-placed-nodes={placed}>{runEnded?'Received':'Building'} · {placed.toLocaleString()} nodes placed · {run.chunks.at(-1)?.cloud?.parts[0]?.label||run.chunks.at(-1)?.nodes[0]?.label}</p>}
    <span className="sr-only" data-testid="node-count">{(scene?sceneCount(scene):placed).toLocaleString()} nodes</span>
    {picked&&<aside className="node-engine-picked" data-testid="node-picked"><header><strong>{picked.label}</strong><button type="button" aria-label="Close node details" onClick={()=>setPicked(null)}>×</button></header><dl>{picked.details.map(([label,value],i)=><div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>{picked.ref.kind==='record'&&<button type="button" className="ge-btn" onClick={()=>latest.current.onOpenRecord(picked.ref.id)}>Open full record ↗</button>}</aside>}
  </div>;
}
