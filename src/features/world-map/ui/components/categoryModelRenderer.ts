import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {constructToObject} from '../../../../components/nodeEngine/exportConstruct';
import type {NodeSceneSpec} from '../../../../shared/nodeSceneSpec';
import type {CategoryModelRow,MapModelCategory} from '../../runtime/categoryModels';
import {CATEGORY_MODELS} from '../../runtime/categoryModelSpecs';
import {orbitalBasis,orbitalPoint,syncCameraToMap} from './orbitalModelRenderer';
import {OVERLAY_ORDER,type MapOverlay,type OverlayFrame} from './mapOverlay';
import {placedInstances} from './placedInstances';
import {startVisibilityOwnedInterval} from '../../../../utils/visibilityScheduler';
export {mapOverlay} from './mapOverlay';

/** The World Map's shared overlay for category models: one renderer and one WebGL context for every category, one
 * instanced mesh (one draw call) per category, however many records it shows. Each category's model is its Node Engine
 * construct (`runtime/categoryModels.ts`), built once by the engine's own solid builder and painted per vertex. The
 * overlay renders only when the Google camera changes; nothing moves on its own. Markers stay the click targets. */

export const CATEGORY_MODEL_LIMITS={trianglesPerModel:2_000,instancesPerCategory:4_096};
/** Smallest drawn size: this share of the view height, so a symbol stays readable from orbit and true size near. Dense
 * categories (fire detections come in clusters of hundreds) draw smaller so neighbours stay apart. */
const MIN_VIEW_FRACTION=.03;
const CATEGORY_VIEW_FRACTION:Partial<Record<MapModelCategory,number>>={fire_detection:.013,earthquake:.024,
 // World dataset symbols come by the hundred in view (27 Nov 2026, native: 400 per layer at 3% of the view height piled
 // into clusters): they draw small, and only from a regional zoom in (useWorldDatasetScene).
 airport:.011,airfield:.009,heliport:.008,power_nuclear:.012,power_coal:.011,power_gas:.01,power_thermal:.01,power_hydro:.011,power_wind:.01,power_solar:.009,power_storage:.009,power_other:.009,conflict_event:.009};
const A=6378137,E2=6.69437999014e-3;

export type CategoryModelGeometry={geometry:THREE.BufferGeometry;sizeMetres:number;triangles:number;extent:{width:number;height:number}};

/** One construct as one geometry: every solid part placed by the engine, coloured by its group, merged. */
export function buildCategoryGeometry(spec:NodeSceneSpec):CategoryModelGeometry{
 const {object}=constructToObject(spec,'m'),parts:THREE.BufferGeometry[]=[];
 object.updateMatrixWorld(true);
 object.traverse(node=>{
  const mesh=node as THREE.Mesh;if(!mesh.isMesh)return;
  const placed=(mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone()).applyMatrix4(mesh.matrixWorld);
  if(!placed.getAttribute('normal'))placed.computeVertexNormals();
  const colour=new THREE.Color((mesh.material as THREE.MeshStandardMaterial).color),count=placed.getAttribute('position').count,colours=new Float32Array(count*3);
  for(let i=0;i<count;i++){colours[i*3]=colour.r;colours[i*3+1]=colour.g;colours[i*3+2]=colour.b;}
  const clean=new THREE.BufferGeometry();
  clean.setAttribute('position',placed.getAttribute('position'));clean.setAttribute('normal',placed.getAttribute('normal'));clean.setAttribute('color',new THREE.BufferAttribute(colours,3));
  parts.push(clean);placed.dispose();
 });
 object.traverse(node=>{const mesh=node as THREE.Mesh;if(mesh.isMesh){mesh.geometry.dispose();(mesh.material as THREE.Material).dispose();}});
 const geometry=parts.length?mergeGeometries(parts):null;
 parts.forEach(part=>part.dispose());
 if(!geometry)throw Error(`${spec.title} has no solid parts.`);
 geometry.computeBoundingBox();
 const box=geometry.boundingBox!,size=box.getSize(new THREE.Vector3());
 // Standing on its base, centred over its position.
 geometry.translate(-(box.min.x+box.max.x)/2,-box.min.y,-(box.min.z+box.max.z)/2);
 geometry.computeBoundingSphere();
 return {geometry,sizeMetres:Math.max(size.x,size.y,size.z,1e-3),triangles:geometry.getAttribute('position').count/3,extent:{width:Math.max(size.x,size.z,1e-3),height:Math.max(size.y,1e-3)}};
}

/** Where one copy stands: upright on the ellipsoid at its position, model X east, Y up, Z south, at this scale. */
export function placementMatrix(row:Pick<CategoryModelRow,'lat'|'lng'>,scale:number,target=new THREE.Matrix4()){
 const basis=orbitalBasis(row.lat,row.lng);
 return target.makeBasis(basis.east,basis.up,basis.north.negate()).scale(new THREE.Vector3(scale,scale,scale)).setPosition(orbitalPoint(row.lat,row.lng,0));
}
/** A measured column at its own size in metres: the model's width scaled to the footprint and its height to the row's. */
export function columnMatrix(row:Pick<CategoryModelRow,'lat'|'lng'|'heightMetres'|'footprintMetres'>,model:{width:number;height:number},target=new THREE.Matrix4()){
 const basis=orbitalBasis(row.lat,row.lng),across=(row.footprintMetres||1)/Math.max(1e-6,model.width),up=(row.heightMetres||1)/Math.max(1e-6,model.height);
 return target.makeBasis(basis.east,basis.up,basis.north.negate()).scale(new THREE.Vector3(across,up,across)).setPosition(orbitalPoint(row.lat,row.lng,0));
}
const LOW_SHADE=new THREE.Color('#2a5a78'),HIGH_SHADE=new THREE.Color('#f4fbff');

type Category={mesh:THREE.InstancedMesh;placed:ReturnType<typeof placedInstances>;model:CategoryModelGeometry;rows:CategoryModelRow[];revealAt:number;growing:boolean};
/** Outlines drawn on the same overlay (country and state borders): one line batch per key, rings as interleaved
 * longitude/latitude degrees. A thin line a little above the ellipsoid; the Earth mask hides the far side. */
export type OverlayLineLayer={key:string;color:string;opacity:number;rings:readonly ArrayLike<number>[];
 /** Polylines (cables, plate boundaries) rather than closed rings. */
 open?:boolean;
 /** A light pulse travelling along each line (0 none, 1 bright): cable flow. Continuous while shown, at most 30 frames
  * a second, never under reduced motion or a hidden page. */
 flow?:number;
 /** Metres above the ellipsoid (default OVERLAY_LINE_LIMITS.altitudeMetres). */
 altitude?:number};
export const OVERLAY_LINE_LIMITS={verticesPerLayer:600_000,altitudeMetres:40};

/** Segment pairs (x,y,z per end) for closed rings on the ellipsoid, at most `limit` vertices. */
export function ringSegments(rings:readonly ArrayLike<number>[],altitude=OVERLAY_LINE_LIMITS.altitudeMetres,limit=OVERLAY_LINE_LIMITS.verticesPerLayer){
 let pairs=0;for(const ring of rings)pairs+=Math.floor(ring.length/2);
 const positions=new Float32Array(Math.min(pairs,Math.floor(limit/2))*6);let at=0;
 const point=new THREE.Vector3();
 // Adjacent segments share an endpoint. Project each point once, including the closing seam.
 for(const ring of rings){
  const count=Math.floor(ring.length/2);
  if(at>=positions.length)break;
  if(count<2)continue;
  const first=at;
  orbitalPoint(ring[1],ring[0],altitude,point);
  for(let i=1;i<=count&&at<positions.length;i++){
   positions[at++]=point.x;positions[at++]=point.y;positions[at++]=point.z;
   if(i===count)point.fromArray(positions,first);
   else orbitalPoint(ring[i*2+1],ring[i*2],altitude,point);
   positions[at++]=point.x;positions[at++]=point.y;positions[at++]=point.z;
  }
 }
 return positions.subarray(0,at);
}

/** Segment pairs for open polylines (no closing segment), with each vertex's share of its line (0..1) and its distance
 * from the line's start (km), in the same order: for trace-in and the flow pulse. */
export function polylineSegments(lines:readonly ArrayLike<number>[],altitude=OVERLAY_LINE_LIMITS.altitudeMetres,limit=OVERLAY_LINE_LIMITS.verticesPerLayer){
 let pairs=0;for(const line of lines)pairs+=Math.max(0,Math.floor(line.length/2)-1);
 const count=Math.min(pairs,Math.floor(limit/2)),positions=new Float32Array(count*6),along=new Float32Array(count*2),distance=new Float32Array(count*2);
 let at=0,pair=0;const point=new THREE.Vector3();
 for(const line of lines){
  if(pair>=count)break;
  const n=Math.floor(line.length/2);if(n<2)continue;
  const km=[0];for(let i=1;i<n;i++){const a=line[i*2-1]*Math.PI/180,b=line[i*2+1]*Math.PI/180,dl=(line[i*2]-line[i*2-2])*Math.PI/180;
   km.push(km[i-1]+6371*Math.acos(Math.max(-1,Math.min(1,Math.sin(a)*Math.sin(b)+Math.cos(a)*Math.cos(b)*Math.cos(dl)))));}
  const total=km[n-1]||1;
  orbitalPoint(line[1],line[0],altitude,point);
  for(let i=0;i+1<n&&pair<count;i++){
   positions[at++]=point.x;positions[at++]=point.y;positions[at++]=point.z;
   orbitalPoint(line[i*2+3],line[i*2+2],altitude,point);
   positions[at++]=point.x;positions[at++]=point.y;positions[at++]=point.z;
   along[pair*2]=km[i]/total;along[pair*2+1]=km[i+1]/total;distance[pair*2]=km[i];distance[pair*2+1]=km[i+1];pair++;}}
 return {positions:positions.subarray(0,at),along:along.subarray(0,pair*2),distance:distance.subarray(0,pair*2)};
}

/** Rings or lines with no step longer than `degrees`: a long straight border (a parallel, a desert boundary) has only its
 * two ends, and the chord between them dips under the globe. Steps are straight in longitude and latitude, as the
 * outlines' own lines are. Lines that need none are returned as they are. */
export function withShortSteps(lines:readonly ArrayLike<number>[],closed:boolean,degrees=1.5):readonly ArrayLike<number>[]{
 return lines.map(line=>{
  const count=Math.floor(line.length/2),last=closed?count:count-1;let extra=0;
  for(let i=0;i<last;i++){const j=(i+1)%count,dx=Math.abs(line[j*2]-line[i*2]);if(dx>180)continue;extra+=Math.max(0,Math.ceil(Math.max(dx,Math.abs(line[j*2+1]-line[i*2+1]))/degrees)-1);}
  if(!extra)return line;
  const out=new Float64Array((count+extra)*2);let at=0;
  for(let i=0;i<count;i++){out[at++]=line[i*2];out[at++]=line[i*2+1];if(i>=last)continue;
   const j=(i+1)%count,dx=line[j*2]-line[i*2],dy=line[j*2+1]-line[i*2+1],steps=Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))/degrees);
   // A step across the antimeridian is an edge of the map, not a line around the world.
   if(Math.abs(dx)>180)continue;
   for(let k=1;k<steps;k++){out[at++]=line[i*2]+dx*k/steps;out[at++]=line[i*2+1]+dy*k/steps;}}
  return out.subarray(0,at);
 });
}
/** Position of each vertex along its ring (0 at the first point, 1 back at it), in the same order as ringSegments, so an
 * outline can trace itself in (construct reveal). */
export function ringAlong(rings:readonly ArrayLike<number>[],limit=OVERLAY_LINE_LIMITS.verticesPerLayer){
 let pairs=0;for(const ring of rings)pairs+=Math.floor(ring.length/2);
 const along=new Float32Array(Math.min(pairs,Math.floor(limit/2))*2);let at=0;
 outer:for(const ring of rings){const count=Math.floor(ring.length/2);if(count<2)continue;
  for(let i=0;i<count;i++){if(at+2>along.length)break outer;along[at++]=i/count;along[at++]=(i+1)/count;}}
 return along.subarray(0,at);
}
/** Static outlines retain a normalized reveal coordinate, but need no per-point
 * cable distance. Index only if doing so saves space. A closing endpoint uses
 * its own reveal value (1), so it cannot reuse the ring's first vertex (0). */
export function staticLineGeometry(paths: readonly ArrayLike<number>[], open: boolean,
 altitude = OVERLAY_LINE_LIMITS.altitudeMetres, limit = OVERLAY_LINE_LIMITS.verticesPerLayer) {
 const maxPairs = Math.floor(limit / 2);
 let pairs = 0, vertices = 0;
 for (const path of paths) {
  const n = Math.floor(path.length / 2);
  if (n < 2) continue;
  const steps = Math.min(maxPairs - pairs, open ? n - 1 : n);
  pairs += steps;
  vertices += steps + 1;
  if (pairs === maxPairs) break;
 }
 const Index = vertices >= 65535 ? Uint32Array : Uint16Array;
 const refs = pairs * 2;
 const indexed = vertices * 14 + refs * Index.BYTES_PER_ELEMENT < refs * 14;
 const count = indexed ? vertices : refs;
 const index = indexed ? new Index(refs) : null;
 const positions = new Float32Array(count * 3), along = new Uint16Array(count);
 const point = new THREE.Vector3();
 let at = 0, pair = 0;
 for (const path of paths) {
  if (pair >= pairs) break;
  const n = Math.floor(path.length / 2);
  if (n < 2) continue;
  const steps = open ? n - 1 : n;
  const end = Math.min(steps, pairs - pair);
  for (let i = 0; i <= end; i++) {
   if (!index && i > 1) {
    positions.copyWithin(at * 3, (at - 1) * 3, at * 3);
    along[at] = along[at - 1];
    at++;
   }
   const j = i === n ? 0 : i * 2;
   orbitalPoint(path[j + 1], path[j], altitude, point).toArray(positions, at * 3);
   along[at] = Math.round(i / steps * 65535);
   if (i) {
    if (index) { index[pair * 2] = at - 1; index[pair * 2 + 1] = at; }
    pair++;
   }
   at++;
  }
 }
 const geometry = new THREE.BufferGeometry();
 geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
 geometry.setAttribute('along', new THREE.BufferAttribute(along, 1, true));
 if (index) geometry.setIndex(new THREE.BufferAttribute(index, 1));
 return geometry;
}

/** Construct reveal timing (ms): models grow in after the reveal's pixels converge, staggered; outlines trace in. */
export const MODEL_REVEAL={delayMs:380,staggerMs:520,growMs:520,traceMs:1100};
const easeOutBack=(t:number)=>{const c=1.4;return 1+(c+1)*Math.pow(t-1,3)+c*Math.pow(t-1,2);};
/** Scale of instance `index` `elapsed` ms after its category appeared: 0 before its turn, a slight overshoot, then 1. */
export function revealScale(elapsed:number,index:number){
 if(elapsed>=MODEL_REVEAL.delayMs+MODEL_REVEAL.staggerMs+MODEL_REVEAL.growMs)return 1;
 const start=MODEL_REVEAL.delayMs+((index*7919)%48)/48*MODEL_REVEAL.staggerMs;
 const t=Math.max(0,Math.min(1,(elapsed-start)/MODEL_REVEAL.growMs));
 return t<=0?0:easeOutBack(t);
}
/** Where a record stands: a measured column at its own size, a symbol at a size of 1 (the view decides the rest). */
const standing=(row:CategoryModelRow,model:CategoryModelGeometry,target:THREE.Matrix4)=>row.heightMetres!==undefined?columnMatrix(row,model.extent,target):placementMatrix(row,1,target);
const reducedMotion=()=>{try{return window.matchMedia('(prefers-reduced-motion: reduce)').matches;}catch{return false;}};

export function createCategoryModelScene(overlay:MapOverlay,status:HTMLElement,signal:AbortSignal){
 // The overlay's depth is logarithmic: the near plane is 5 cm and the far one past the Moon, so from a continental view
 // a linear buffer made population columns z-fight with the Earth mask (27 Nov 2026).
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,1,.05,150_000_000);
 // Hides models on the far side of the Earth; writes depth only.
 const earth=new THREE.Mesh(new THREE.SphereGeometry(1,96,64),new THREE.MeshBasicMaterial({colorWrite:false}));earth.scale.set(A*.99999,A*.99999,A*Math.sqrt(1-E2)*.99999);scene.add(earth);
 scene.add(new THREE.HemisphereLight(0xe6eef7,0x2a3440,2.2));const sun=new THREE.DirectionalLight(0xffffff,2.2);scene.add(sun);
 const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.62,metalness:.08});
 const categories=new Map<MapModelCategory,Category>();
 const lines=new Map<string,{mesh:THREE.LineSegments;layer:OverlayLineLayer;revealAt:number;progress:{value:number};flow:{value:number}}>();
 const flowTime={value:0};let flowClock:{stop():void}|null=null;
 let disposed=false;
 const category=(id:MapModelCategory,count:number)=>{
  let entry=categories.get(id);
  const capacity=Math.min(CATEGORY_MODEL_LIMITS.instancesPerCategory,Math.max(16,2**Math.ceil(Math.log2(Math.max(1,count)))));
  if(entry&&entry.mesh.instanceMatrix.count>=Math.min(count,CATEGORY_MODEL_LIMITS.instancesPerCategory))return entry;
  const model=entry?.model||buildCategoryGeometry(CATEGORY_MODELS[id]);
  if(entry){scene.remove(entry.mesh);entry.mesh.dispose();}
  const mesh=new THREE.InstancedMesh(model.geometry,material,capacity);mesh.name=id;mesh.frustumCulled=false;mesh.count=0;scene.add(mesh);
  entry={mesh,placed:placedInstances(mesh),model,rows:entry?.rows||[],revealAt:entry?.revealAt??0,growing:false};categories.set(id,entry);return entry;
 };
 const draw=({renderer,width,height,now,view}:OverlayFrame)=>{if(disposed||signal.aborted)return;
  if(!syncCameraToMap(camera,view,width,height))return;sun.position.copy(camera.position);
  const perMetre=2*Math.tan(camera.fov*Math.PI/360);
  let drawn=0,revealing=false;
  for(const [id,entry] of categories){
   const {mesh,placed,model,rows,revealAt}=entry,elapsed=now-revealAt,growing=elapsed<MODEL_REVEAL.delayMs+MODEL_REVEAL.staggerMs+MODEL_REVEAL.growMs;if(growing)revealing=true;
   const shown=Math.min(rows.length,mesh.instanceMatrix.count),fraction=CATEGORY_VIEW_FRACTION[id]??MIN_VIEW_FRACTION;
   // The same position and basis serve the reveal and the steady view. Only the size changes.
   if(growing||entry.growing)placed.touch();
   entry.growing=growing;
   placed.fit(camera.position,perMetre,(distance,index)=>{
    if(rows[index].heightMetres!==undefined)return 1;
    const size=Math.max(1,distance*perMetre*fraction/model.sizeMetres);
    return growing?size*Math.max(revealScale(elapsed,index),1e-4):size;
   },growing?(index,size)=>rows[index].heightMetres?Math.max(revealScale(elapsed,index),1e-4):size:undefined);
   drawn+=shown;
  }
  let tracing=false;
  for(const entry of lines.values()){const progress=Math.min(1,(now-entry.revealAt)/MODEL_REVEAL.traceMs);entry.progress.value=progress;if(progress<1)tracing=true;}
  renderer.render(scene,camera);
  // While a reveal plays the overlay draws every frame; afterwards it draws only when the camera changes again. Flowing
  // lines keep a 30-frames-a-second clock while they are shown.
  const flowing=!reducedMotion()&&[...lines.values()].some(entry=>entry.flow.value>0);
  flowTime.value=(now/1000)%100_000;
  // The shared clock: it stops in a hidden window and with nobody at the computer, and slows while another app is used.
  if(flowing&&!flowClock)flowClock=startVisibilityOwnedInterval(()=>{if(overlay.resting()){flowClock?.stop();flowClock=null;}else schedule();},33);
  else if(!flowing&&flowClock){flowClock.stop();flowClock=null;}
  status.dataset.lineVertices=String([...lines.values()].reduce((sum,entry)=>sum+(entry.mesh.geometry.index?.count??entry.mesh.geometry.getAttribute('position').count),0));
  status.dataset.modelCount=String(drawn);status.dataset.drawCalls=String([...categories.values()].filter(entry=>entry.mesh.count>0).length);
  return revealing||tracing;
 };
 const schedule=()=>overlay.schedule(),removePass=overlay.add({order:OVERLAY_ORDER.categories,draw});
 const release=()=>{if(disposed)return;disposed=true;removePass();flowClock?.stop();flowClock=null;
  for(const {mesh,model} of categories.values()){mesh.dispose();model.geometry.dispose();}categories.clear();material.dispose();
  for(const {mesh} of lines.values()){mesh.geometry.dispose();(mesh.material as THREE.Material).dispose();}lines.clear();earth.geometry.dispose();(earth.material as THREE.Material).dispose();};
 signal.addEventListener('abort',release,{once:true});
 return {
  /** Replaces the drawn records. Each category keeps its one mesh; only instance matrices change. */
  update(rows:readonly CategoryModelRow[]){
   if(disposed)return;
   const grouped=new Map<MapModelCategory,CategoryModelRow[]>();
   for(const row of rows)if(CATEGORY_MODELS[row.category]&&Number.isFinite(row.lat)&&Number.isFinite(row.lng)){const list=grouped.get(row.category);if(list)list.push(row);else grouped.set(row.category,[row]);}
   for(const [id,entry] of categories)if(!grouped.has(id)){entry.rows=[];entry.placed.set(0,(_index,target)=>target);}
   for(const [id,list] of grouped){
    const entry=category(id,list.length);
    // A category that was empty forms in (construct reveal); one already showing keeps its records in place.
    if(!entry.rows.length)entry.revealAt=reducedMotion()?0:performance.now();
    entry.rows=list.slice(0,CATEGORY_MODEL_LIMITS.instancesPerCategory);const {rows,model}=entry;
    entry.placed.set(rows.length,(index,target)=>standing(rows[index],model,target));
    // Shaded rows (population columns): low dim blue to high near-white, set once per update, not per frame.
    if(entry.rows.some(row=>row.shade!==undefined)){
     const colour=new THREE.Color();
     entry.rows.forEach((row,index)=>entry.mesh.setColorAt(index,colour.copy(LOW_SHADE).lerp(HIGH_SHADE,Math.max(0,Math.min(1,row.shade??1)))));
     if(entry.mesh.instanceColor)entry.mesh.instanceColor.needsUpdate=true;
    }
   }
   schedule();
  },
  /** Plays the construct reveal again for everything shown (Ask Map's hologram view re-forms the map). */
  replay(){if(disposed||reducedMotion())return;const now=performance.now();for(const entry of categories.values())if(entry.rows.length)entry.revealAt=now;for(const entry of lines.values()){entry.revealAt=now;entry.progress.value=0;}schedule();},
  /** Replaces the outline layers. A layer whose rings are the same array as before keeps its geometry. */
  setLines(next:readonly OverlayLineLayer[]){
   if(disposed)return;
   const keep=new Set(next.map(layer=>layer.key));
   for(const [key,entry] of lines)if(!keep.has(key)){scene.remove(entry.mesh);entry.mesh.geometry.dispose();(entry.mesh.material as THREE.Material).dispose();lines.delete(key);}
   for(const layer of next){
    const held=lines.get(layer.key),material=held?.mesh.material as THREE.LineBasicMaterial|undefined;
    const cable=Boolean(layer.open && layer.flow);
    const previous=held?.layer;
    const sameFormat=previous && Boolean(previous.open && previous.flow)===cable;
    if(held && sameFormat && previous.rings===layer.rings && previous.altitude===layer.altitude && previous.open===layer.open){
     material!.color.set(layer.color);material!.opacity=layer.opacity;held.flow.value=layer.flow||0;continue;
    }
    const rings=withShortSteps(layer.rings,!layer.open,(layer.altitude??0)>=5_000?1.5:.25);
    let geometry:THREE.BufferGeometry;
    if(cable){
     const built=polylineSegments(rings,layer.altitude);
     geometry=new THREE.BufferGeometry();
     geometry.setAttribute('position',new THREE.BufferAttribute(built.positions,3));
     geometry.setAttribute('along',new THREE.BufferAttribute(built.along,1));
     geometry.setAttribute('lineKm',new THREE.BufferAttribute(built.distance,1));
    }else geometry=staticLineGeometry(rings,!!layer.open,layer.altitude);
    if(held){
     held.mesh.geometry.dispose();
     if(sameFormat){held.mesh.geometry=geometry;held.layer=layer;material!.color.set(layer.color);material!.opacity=layer.opacity;held.flow.value=layer.flow||0;continue;}
     scene.remove(held.mesh);material!.dispose();
    }
    const progress={value:reducedMotion()?1:0},flow={value:layer.flow||0},lineMaterial=new THREE.LineBasicMaterial({color:layer.color,transparent:true,opacity:layer.opacity,depthWrite:false});
    // Trace-in: a vertex past the reveal's progress along its ring is not drawn yet; the leading edge is brighter.
    lineMaterial.customProgramCacheKey=()=>cable?'overlay-cable':'overlay-static';
    lineMaterial.onBeforeCompile=shader=>{
     shader.uniforms.revealProgress=progress;shader.uniforms.flowStrength=flow;shader.uniforms.flowTime=flowTime;
     shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute float along;\nattribute float lineKm;\nvarying float vAlong;\nvarying float vDistance;').replace('#include <begin_vertex>','#include <begin_vertex>\nvAlong=along;vDistance=lineKm;');
     if(!cable)shader.vertexShader=shader.vertexShader.replace('attribute float lineKm;','const float lineKm = 0.0;');
     // Flow: a short bright dash every 900 km, moving at 600 km a second along the line's own direction.
     shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nuniform float revealProgress;\nuniform float flowStrength;\nuniform float flowTime;\nvarying float vAlong;\nvarying float vDistance;')
      .replace('#include <opaque_fragment>','if(vAlong>revealProgress)discard;\nfloat edge=revealProgress<1.0?smoothstep(revealProgress-0.06,revealProgress,vAlong):0.0;\nfloat phase=fract(vDistance/900.0-flowTime*0.6667);\nfloat dash=flowStrength*smoothstep(0.0,0.05,phase)*(1.0-smoothstep(0.05,0.2,phase));\noutgoingLight=mix(outgoingLight,vec3(1.0),max(edge*0.7,dash*0.85));\ndiffuseColor.a=min(1.0,diffuseColor.a+edge*0.6+dash*0.7);\n#include <opaque_fragment>');
    };
    const mesh=new THREE.LineSegments(geometry,lineMaterial);
    mesh.name='lines:'+layer.key;mesh.frustumCulled=false;mesh.renderOrder=-1;scene.add(mesh);lines.set(layer.key,{mesh,layer,revealAt:performance.now(),progress,flow});
   }
   schedule();
  },
  dispose:release,
 };
}
