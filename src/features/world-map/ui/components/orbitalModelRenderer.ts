import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {SatelliteMapPosition} from './SatelliteLayer';
import {OVERLAY_ORDER,type MapOverlay} from './mapOverlay';
import {placedInstances} from './placedInstances';
import {compactMapPoints} from './compactMapPoints';
import {POINT_DETAIL_RANGE} from '../../runtime/mapPointStyles';
import {SATELLITE_MAP_CAPACITY} from '../../contracts/satelliteDisplay';
export {mapOverlay} from './mapOverlay';

const A=6378137,E2=6.69437999014e-3;
/** WGS84 Earth-centred metres, shared by the camera and every orbital object. */
export function orbitalPoint(lat:number,lng:number,altitude:number,target=new THREE.Vector3()){
 const p=lat*Math.PI/180,l=lng*Math.PI/180,n=A/Math.sqrt(1-E2*Math.sin(p)**2);
 const radius=(n+altitude)*Math.cos(p);
 return target.set(radius*Math.cos(l),radius*Math.sin(l),(n*(1-E2)+altitude)*Math.sin(p));
}
export function orbitalBasis(lat:number,lng:number){
 const p=lat*Math.PI/180,l=lng*Math.PI/180;
 return {east:new THREE.Vector3(-Math.sin(l),Math.cos(l),0),north:new THREE.Vector3(-Math.sin(p)*Math.cos(l),-Math.sin(p)*Math.sin(l),Math.cos(p)),up:new THREE.Vector3(Math.cos(p)*Math.cos(l),Math.cos(p)*Math.sin(l),Math.sin(p))};
}
type OverlayFrameCamera={pose?:{position:THREE.Vector3;up:THREE.Vector3;quaternion:THREE.Quaternion}};
export type MapView={center:any;cameraPosition?:any;range:number;heading:number;tilt:number;fov?:number;overlayFrameCamera?:OverlayFrameCamera};
export type MapCamera=HTMLElement&MapView;
/** Puts a three.js camera where the Google Maps 3D camera is, in the same Earth-centred metres. */
export function syncCameraToMap(camera:THREE.PerspectiveCamera,map:MapView,width:number,height:number){
 const center=map.center;if(!center)return false;
 camera.aspect=width/height;camera.fov=map.fov||35;
 const cached=map.overlayFrameCamera?.pose;
 if(cached){camera.position.copy(cached.position);camera.up.copy(cached.up);camera.quaternion.copy(cached.quaternion);}
 else{
  const basis=orbitalBasis(center.lat,center.lng),heading=(map.heading||0)*Math.PI/180,tilt=(map.tilt||0)*Math.PI/180;
  const north=basis.north.clone().multiplyScalar(Math.cos(heading)).addScaledVector(basis.east,Math.sin(heading));
  const target=orbitalPoint(center.lat,center.lng,center.altitude||0),eye=map.cameraPosition;
  camera.position.copy(eye?orbitalPoint(eye.lat,eye.lng,eye.altitude||0):target.clone().addScaledVector(basis.up,(map.range||20_000_000)*Math.cos(tilt)).addScaledVector(north,-(map.range||20_000_000)*Math.sin(tilt)));
  camera.up.copy(north);camera.lookAt(target);
  // Only a mapOverlay draw creates this cache, and its cameras are unparented.
  if(map.overlayFrameCamera)map.overlayFrameCamera.pose={position:camera.position.clone(),up:camera.up.clone(),quaternion:camera.quaternion.clone()};
 }
 camera.updateProjectionMatrix();
 return true;
}
export type SatelliteModelKind='starlink'|'generic';
type Paint=string|((x:number,y:number,z:number,nx:number,ny:number,nz:number)=>string);
type Add=(geometry:THREE.BufferGeometry,fill:Paint,x?:number,y?:number,z?:number,rx?:number,ry?:number,rz?:number)=>void;
// Stable per-position variation (foil crinkle, cell shading) without a texture.
const hash=(x:number,y:number,z:number)=>{const v=Math.sin(x*127.1+y*311.7+z*74.7)*43758.5453;return v-Math.floor(v);};
const shade=(base:string,amount:number,t:number)=>'#'+new THREE.Color(base).offsetHSL(0,0,(t-.5)*amount).getHexString();

/** Builds one model from simple parts painted per vertex (one material, one instanced draw per kind),
 * then normalises it so its wingspan is 1 along X. Frame: +Y away from the Earth, +Z along the
 * direction of travel, X across it. Measurements are metres before normalising. */
function assemble(build:(add:Add)=>void){
 const parts:THREE.BufferGeometry[]=[],colour=new THREE.Color();
 build((geometry,fill,x=0,y=0,z=0,rx=0,ry=0,rz=0)=>{geometry.rotateX(rx);geometry.rotateY(ry);geometry.rotateZ(rz);geometry.translate(x,y,z);
  // Normals from the indexed shape: boxes keep flat faces, round parts stay smooth.
  geometry.computeVertexNormals();const flat=geometry.index?geometry.toNonIndexed():geometry;if(flat!==geometry)geometry.dispose();flat.deleteAttribute('uv');
  const position=flat.attributes.position as THREE.BufferAttribute,normal=flat.attributes.normal as THREE.BufferAttribute,colours=new Float32Array(position.count*3);
  for(let i=0;i<position.count;i++)colour.set(typeof fill==='string'?fill:fill(position.getX(i),position.getY(i),position.getZ(i),normal.getX(i),normal.getY(i),normal.getZ(i))).toArray(colours,i*3);
  flat.setAttribute('color',new THREE.BufferAttribute(colours,3));parts.push(flat);});
 const merged=mergeGeometries(parts)!;parts.forEach(part=>part.dispose());
 merged.computeBoundingBox();const box=merged.boundingBox!,span=box.max.x-box.min.x;
 merged.scale(1/span,1/span,1/span);merged.computeBoundingBox();merged.computeBoundingSphere();
 return {geometry:merged,spanMetres:span};
}

/** A solar wing from x0 to x1 at height y, tilted about X toward the Sun: a thin frame (silver back,
 * grey front) with raised glass-covered cells; the gaps between cells read as the frame's grid. */
function solarWing(add:Add,x0:number,x1:number,y:number,depth:number,columns:number,rows:number,tilt:number){
 const length=x1-x0,cellX=length/columns,cellZ=depth/rows;
 const frame=new THREE.BoxGeometry(length,.05,depth);frame.translate((x0+x1)/2,0,0);
 add(frame,(_x,_y,_z,_nx,ny)=>ny>.5?'#8693a1':'#e1e5e9',0,y,0,tilt);
 for(let c=0;c<columns;c++)for(let r=0;r<rows;r++){
  const base=hash(c,r,x0)>.5?'#2b5c9f':'#3164a8',left=x0+c*cellX;
  const cell=new THREE.BoxGeometry(cellX-.08,.03,cellZ-.08);cell.translate(left+cellX/2,.04,-depth/2+(r+.5)*cellZ);
  // A soft sheen across each cell, so a wing reads as cells under glass rather than one painted plate.
  add(cell,(x,_y,_z,_nx,ny)=>ny>.5?shade(base,.22,(x-left)/cellX):'#16223a',0,y,0,tilt);
 }
}

/** Starlink V2 Mini, schematic: a flat-panel bus whose Earth-facing side carries the phased-array
 * antenna tiles and two gateway dishes, laser terminals on its upper edges, a Hall thruster at the back,
 * and two long solar wings on a mast. About 30 m tip to tip. An illustration, not a survey model. */
export function starlinkGeometry(){
 return assemble(add=>{
  add(new THREE.BoxGeometry(4.1,.34,2.8),(_x,_y,_z,_nx,ny)=>ny>.5?'#e7ebef':ny<-.5?'#262c34':'#97a1ac');
  for(const [x,z] of [[-1.02,-.68],[1.02,-.68],[-1.02,.68],[1.02,.68]])add(new THREE.BoxGeometry(1.86,.06,1.18),(_x,_y,_z,_nx,ny)=>ny<-.5?'#39434e':'#4a5560',x,-.2,z); // phased-array tiles
  for(const x of [-1.55,1.55]){const dish=new THREE.SphereGeometry(.26,14,6,0,Math.PI*2,Math.PI/2,Math.PI/2);add(dish,'#d5dbe1',x,-.23,0);} // gateway antennas
  for(const [x,z] of [[-1.85,1.2],[1.85,1.2],[0,-1.25]]){add(new THREE.CylinderGeometry(.13,.15,.26,14),'#30363d',x,.3,z);add(new THREE.CircleGeometry(.1,14),'#6e9fcf',x,.432,z,-Math.PI/2);} // laser links
  add(new THREE.ConeGeometry(.16,.34,14,1,true),'#717a84',0,0,-1.55,-Math.PI/2); // Hall thruster
  add(new THREE.CylinderGeometry(.07,.07,1.1,10),'#8f99a4',0,.72,0);              // mast
  add(new THREE.CylinderGeometry(.09,.09,1.6,10),'#8f99a4',0,1.27,0,0,0,Math.PI/2); // yoke
  for(const side of [-1,1])solarWing(add,side<0?-15.1:.8,side<0?-.8:15.1,1.27,4.1,8,2,-.32);
 });
}

/** A generic satellite (weather, navigation, station sample): a gold-foil box bus, two symmetric
 * solar wings on short booms, an Earth-pointing dish and a small upper antenna. */
export function genericSatelliteGeometry(){
 return assemble(add=>{
  // Multi-layer insulation: subdivided faces with a crinkled gold variation.
  add(new THREE.BoxGeometry(1.8,1.8,1.8,4,4,4),(x,y,z)=>shade('#c79a3e',.22,hash(Math.round(x*9),Math.round(y*9),Math.round(z*9))));
  for(const side of [-1,1]){add(new THREE.CylinderGeometry(.05,.05,.8,8),'#9aa3ad',side*1.3,0,0,0,0,Math.PI/2);solarWing(add,side<0?-6.7:1.7,side<0?-1.7:6.7,0,1.7,5,1,0);}
  const dish=new THREE.LatheGeometry(Array.from({length:7},(_,i)=>new THREE.Vector2(i*.12,(i*.12)**2*.9)),18);add(dish,'#eef1f4',0,-1.25,0,Math.PI); // dish
  add(new THREE.CylinderGeometry(.04,.04,.36,8),'#9aa3ad',0,-1.06,0);                // feed
  add(new THREE.CylinderGeometry(.03,.03,.9,8),'#c9d0d7',.5,1.35,.5);                // upper antenna
 });
}

// Up close a model keeps a fixed, labelled exaggeration; further out it keeps a share of the view height,
// so it stays readable from a whole-Earth view without crowding it (an illustration, not a measurement).
const EXAGGERATION=800;
const VIEW_FRACTION:Record<SatelliteModelKind,number>={starlink:.028,generic:.023};
// A click within this share of a model's half wingspan (and never less than PICK_MIN_PX) selects it.
const PICK_REACH=.8,PICK_MIN_PX=16,CLICK_SLOP_PX=5;
export const SATELLITE_MODEL_CAPACITY=SATELLITE_MAP_CAPACITY;
const modelKind=(row:{layerId:string}):SatelliteModelKind=>row.layerId==='satellitesStarlink'?'starlink':'generic';

/** Keep the globe markers legible, allow close inspection, and cap the
 * projection as the camera nears an orbit. Picking uses the same span. */
export function satelliteDisplaySpan(kind:SatelliteModelKind,metres:number,distance:number,viewHeightPerMetre:number,viewportHeight:number) {
 const metresPerPixel=distance*viewHeightPerMetre/viewportHeight;
 const minimumPixels=THREE.MathUtils.clamp(viewportHeight*VIEW_FRACTION[kind],12,kind==='starlink'?28:23);
 const maximumPixels=Math.max(minimumPixels,Math.min(64,viewportHeight*.075));
 return THREE.MathUtils.clamp(metres*EXAGGERATION,minimumPixels*metresPerPixel,maximumPixels*metresPerPixel);
}

/** True when the straight line from the camera to the point passes through the Earth (sphere of the
 * equatorial radius, slightly generous so limb objects stay pickable). */
export function hiddenByEarth(camera:THREE.Vector3,point:THREE.Vector3,radius=A*.998){
 const dx=point.x-camera.x,dy=point.y-camera.y,dz=point.z-camera.z;
 const a=dx*dx+dy*dy+dz*dz,b=2*(camera.x*dx+camera.y*dy+camera.z*dz),c=camera.lengthSq()-radius*radius;
 const disc=b*b-4*a*c;if(disc<=0)return false;
 const root=Math.sqrt(disc),t1=(-b-root)/(2*a),t2=(-b+root)/(2*a);
 return (t1>0&&t1<1)||(t2>0&&t2<1);
}

/** The row whose drawn model is under a screen point (CSS px from the canvas's top-left), nearest first;
 * null when none is. `size` is the model's drawn size in metres at that distance (the drawing rule), so the
 * clickable area is the model itself; `reach` is the share of half that size that counts as a hit. */
export function pickModel<T>(rows:readonly T[],camera:THREE.PerspectiveCamera,width:number,height:number,x:number,y:number,position:(row:T)=>THREE.Vector3,size:(row:T,distance:number,viewHeightPerMetre:number)=>number,reach=PICK_REACH){
 const viewHeightPerMetre=2*Math.tan(camera.fov*Math.PI/360),screen=new THREE.Vector3();
 camera.updateMatrixWorld();let best:T|null=null,bestDistance=Infinity;
 for(const row of rows){
  const at=position(row),distance=camera.position.distanceTo(at);if(hiddenByEarth(camera.position,at))continue;
  screen.copy(at).applyMatrix4(camera.matrixWorldInverse);if(screen.z>=0)continue;
  screen.copy(at).project(camera);const sx=(screen.x+1)/2*width,sy=(1-screen.y)/2*height;
  const px=size(row,distance,viewHeightPerMetre)/(distance*viewHeightPerMetre)*height,d=Math.hypot(sx-x,sy-y);
  if(d<=Math.max(PICK_MIN_PX,px/2*reach)&&d<bestDistance){best=row;bestDistance=d;}
 }
 return best;
}
export function pickSatellite<T extends {lat:number;lng:number;altitudeKm:number;layerId:string}>(rows:readonly T[],camera:THREE.PerspectiveCamera,width:number,height:number,x:number,y:number,spans:Record<SatelliteModelKind,number>){
 return pickModel(rows,camera,width,height,x,y,row=>orbitalPoint(row.lat,row.lng,row.altitudeKm*1000),(row,distance,perMetre)=>{const kind=modelKind(row);return satelliteDisplaySpan(kind,spans[kind],distance,perMetre,height);});
}

/** Click-to-select on the map for a model overlay: a press and release within a few px (never a drag), resolved by
 * `pick` against the map's current camera. Returns a remover. */
export function attachModelPicking<T>(overlay:MapOverlay,camera:THREE.PerspectiveCamera,pick:(x:number,y:number,width:number,height:number)=>T|null,onPick:(row:T)=>void){
 const map=overlay.map;let down:{x:number;y:number}|null=null;
 const onDown=(event:Event)=>{const pointer=event as PointerEvent;down=pointer.button===0?{x:pointer.clientX,y:pointer.clientY}:null;};
 const onUp=(event:Event)=>{const pointer=event as PointerEvent,start=down;down=null;if(!start||Math.hypot(pointer.clientX-start.x,pointer.clientY-start.y)>CLICK_SLOP_PX)return;
  const rect=overlay.canvas?.getBoundingClientRect();if(!rect)return;const x=pointer.clientX-rect.left,y=pointer.clientY-rect.top;if(!rect.width||!rect.height||!syncCameraToMap(camera,map,rect.width,rect.height))return;
  const hit=pick(x,y,rect.width,rect.height);if(hit)onPick(hit);};
 map.addEventListener('pointerdown',onDown);map.addEventListener('pointerup',onUp);
 return ()=>{map.removeEventListener('pointerdown',onDown);map.removeEventListener('pointerup',onUp);};
}

/** The world matrix for one satellite at its position, flat side down, travelling along its heading. */
export function satelliteMatrix(row:{lat:number;lng:number;altitudeKm:number;noradId:number;headingDeg?:number},span:number,target=new THREE.Matrix4()){
 const basis=orbitalBasis(row.lat,row.lng),heading=(Number.isFinite(row.headingDeg)?Number(row.headingDeg):row.noradId%360)*Math.PI/180;
 const forward=basis.north.clone().multiplyScalar(Math.cos(heading)).addScaledVector(basis.east,Math.sin(heading));
 const across=new THREE.Vector3().crossVectors(basis.up,forward);
 target.makeBasis(across,basis.up,forward).scale(new THREE.Vector3(span,span,span));
 return target.setPosition(orbitalPoint(row.lat,row.lng,row.altitudeKm*1000));
}

// Build heavy close-up geometry only when the camera first needs it.
function detailedSatelliteScene(){
 const scene=new THREE.Scene();
 const earth=new THREE.Mesh(new THREE.SphereGeometry(1,96,64),new THREE.MeshBasicMaterial({colorWrite:false}));earth.scale.set(A,A,A*Math.sqrt(1-E2));scene.add(earth);
 scene.add(new THREE.HemisphereLight(0xe4ecf5,0x2a3440,1.9));const sun=new THREE.DirectionalLight(0xffffff,2.6);scene.add(sun);
 const material=new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,metalness:.35,roughness:.42});
 const models={starlink:starlinkGeometry(),generic:genericSatelliteGeometry()};
 const meshes={starlink:new THREE.InstancedMesh(models.starlink.geometry,material,SATELLITE_MODEL_CAPACITY),generic:new THREE.InstancedMesh(models.generic.geometry,material,SATELLITE_MODEL_CAPACITY)};
 for(const mesh of Object.values(meshes)){mesh.count=0;mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);scene.add(mesh);}
 const placed={starlink:placedInstances(meshes.starlink),generic:placedInstances(meshes.generic)};
 const dispose=()=>{
  earth.geometry.dispose();(earth.material as THREE.Material).dispose();for(const mesh of Object.values(meshes)){mesh.geometry.dispose();mesh.dispose();}material.dispose();};
 return {scene,sun,placed,dispose,models,meshes};
}

/** Satellites as one pass of the map's overlay; no animation loop, asset fetch or provider calls. `status` carries what is drawn (counts, the first model's screen point) for checks. */
export async function createSatelliteScene(overlay:MapOverlay,status:HTMLElement,signal:AbortSignal,onPick?:(row:SatelliteMapPosition)=>void){
 signal.throwIfAborted();
 const camera=new THREE.PerspectiveCamera(35,1,10,150_000_000);
 let detail:ReturnType<typeof detailedSatelliteScene>|undefined;
 let rows:SatelliteMapPosition[]=[],disposed=false,compact:boolean|undefined;
 const symbols=compactMapPoints();
 const styles:Record<string,{symbol:number;color:string}>={
  satellites:{symbol:14,color:'#c6d4f5'},satellitesGps:{symbol:15,color:'#9fd8c4'},
  satellitesWeather:{symbol:16,color:'#a9cbe8'},satellitesStarlink:{symbol:17,color:'#a6c2e4'},
  satellitesMilitary:{symbol:14,color:'#a3a9b5'},
 };
 const at=new THREE.Vector3(),lift=new THREE.Vector3(),tint=new THREE.Color(),kinds=['starlink','generic'] as const;
 const draw=({renderer,width,height,view}:import('./mapOverlay').OverlayFrame)=>{if(disposed||signal.aborted)return;
  if(!syncCameraToMap(camera,view,width,height))return;
  const far=view.range>=POINT_DETAIL_RANGE;
  if(far){
   if(compact!==far)symbols.update(rows,(row,target)=>orbitalPoint(row.lat,row.lng,row.altitudeKm*1000,target),
    row=>row.missionColor??styles[row.layerId]?.color??'#c6d4f5',row=>styles[row.layerId]?.symbol??14);
   symbols.draw(renderer,camera);
  }else{
   const {scene,sun,placed,models,meshes}=detail??=detailedSatelliteScene();
   if(compact!==far)for(const kind of kinds){
    const own=rows.filter(row=>modelKind(row)===kind);
    placed[kind].set(own.length,(index,target)=>satelliteMatrix(own[index],1,target));
    // One instance colour per model keeps the existing geometry and draw
    // calls. White restores the original material for non-mission objects.
    const mesh=meshes[kind];
    if(mesh.instanceColor||own.some(row=>row.missionColor)){
     own.forEach((row,index)=>mesh.setColorAt(index,tint.set(row.missionColor||'#ffffff')));
     if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
   }
   // Light from just above the viewer, so the bus top and the wings' cells catch a highlight.
   sun.position.copy(camera.position).add(lift.copy(camera.up).multiplyScalar(camera.position.length()*.35));
   const viewHeightPerMetre=2*Math.tan(camera.fov*Math.PI/360);
   for(const kind of kinds)placed[kind].fit(camera.position,viewHeightPerMetre*1e5+height,distance=>satelliteDisplaySpan(kind,models[kind].spanMetres,distance,viewHeightPerMetre,height));
   renderer.render(scene,camera);
  }
  compact=far;
  status.dataset.modelCount=String(rows.length);status.dataset.drawCalls=String(renderer.info.render.calls);
  // Where the first model is on screen (CSS px in this canvas), so checks can click the model itself.
  if(rows.length){at.copy(orbitalPoint(rows[0].lat,rows[0].lng,rows[0].altitudeKm*1000)).project(camera);status.dataset.firstModelPoint=`${Math.round((at.x+1)/2*width)},${Math.round((1-at.y)/2*height)}`;}else delete status.dataset.firstModelPoint;
 };
 const schedule=()=>overlay.schedule(),removePass=overlay.add({order:OVERLAY_ORDER.satellites,draw});
 // Selecting a model: a click on the map within a drawn model opens that satellite.
 const detachPicking=onPick?attachModelPicking(overlay,camera,(x,y,width,height)=>
  compact||!detail
   ?pickModel(rows,camera,width,height,x,y,row=>orbitalPoint(row.lat,row.lng,row.altitudeKm*1000),()=>0)
   :pickSatellite(rows,camera,width,height,x,y,{starlink:detail.models.starlink.spanMetres,generic:detail.models.generic.spanMetres}),onPick):()=>{};
 const release=()=>{if(disposed)return;disposed=true;removePass();detachPicking();symbols.dispose();
  detail?.dispose();detail=undefined;};
 signal.addEventListener('abort',release,{once:true});
 return {update(next:SatelliteMapPosition[]){rows=next.slice(0,SATELLITE_MODEL_CAPACITY).filter(row=>Number.isFinite(row.lat)&&Number.isFinite(row.lng)&&Number.isFinite(row.altitudeKm));
  compact=undefined;
  schedule();},dispose:release};
}
