import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {attachModelPicking,orbitalBasis,orbitalPoint,pickModel,syncCameraToMap} from './orbitalModelRenderer';
import {OVERLAY_ORDER,type MapOverlay,type OverlayFrame} from './mapOverlay';
import {placedInstances} from './placedInstances';
import {compactMapPoints} from './compactMapPoints';
import {flightPointSymbol, POINT_DETAIL_RANGE} from '../../runtime/mapPointStyles';
export {mapOverlay} from './mapOverlay';

/** One reported aircraft position. Heading is degrees clockwise from true north, as reported. */
export type AircraftMapPosition={id:string;lat:number;lng:number;altitude:number;heading:number|null;military:boolean;/** What its marker opens. */detail?:unknown};
/** Drawn length in metres at a distance: real size up close, a share of the view height further out. */
export const aircraftDrawnLength=(distance:number,viewHeightPerMetre:number)=>Math.max(REAL_LENGTH_M,distance*viewHeightPerMetre*VIEW_FRACTION);

// One model per marker: each aviation layer shows at most 500 markers, so 1,000 covers both at once.
const A=6378137,E2=6.69437999014e-3,CAPACITY=1000;
// Real aircraft are ~40 m long. Up close they keep that size; further out they keep about 1.4% of the
// view height so they stay readable, like the satellite models (an illustration, not a measurement).
const REAL_LENGTH_M=40,VIEW_FRACTION=.014;
// The livery carries the detail; the instance colour only tints it, keeping the layers' blue/violet identity.
const CIVIL=new THREE.Color('#f2f7fc'),MILITARY=new THREE.Color('#e7defa');
export type AircraftLivery='civil'|'military';
type Paint=string|((x:number,y:number,z:number)=>string);
const LIVERY:Record<AircraftLivery,Record<'top'|'belly'|'windows'|'cockpit'|'wing'|'tip'|'fin'|'nacelle'|'intake'|'pylon'|'nose',string>>={
 civil:{top:'#f4f7fa',belly:'#c2cbd4',windows:'#26303a',cockpit:'#1a222b',wing:'#d3dae1',tip:'#f4f7fa',fin:'#3d5a78',nacelle:'#e4e9ee',intake:'#1e242b',pylon:'#c2cbd4',nose:'#f4f7fa'},
 military:{top:'#909ba6',belly:'#7e8994',windows:'#909ba6',cockpit:'#1a222b',wing:'#87929d',tip:'#87929d',fin:'#7b8691',nacelle:'#76818c',intake:'#1e242b',pylon:'#7e8994',nose:'#616c76'},
};

/** A generic low-poly airliner, 1 unit long, nose along +Z, wings along X (+X = port, since
 * aircraftMatrix maps X to up × forward), fin up +Y.
 * Detail is painted per vertex (windows, cockpit, belly, tail, intakes, wingtip lights), so each livery
 * stays a single instanced draw call. No asset fetch. Military rows use the same airframe in grey: the
 * feed gives no aircraft type, so no fighter silhouette is implied. */
export function aircraftGeometry(livery:AircraftLivery='civil'){
 const paint=LIVERY[livery],parts:THREE.BufferGeometry[]=[],colour=new THREE.Color();
 const add=(geometry:THREE.BufferGeometry,fill:Paint,x:number,y:number,z:number,rx=0,ry=0,rz=0)=>{geometry.rotateX(rx);geometry.rotateY(ry);geometry.rotateZ(rz);geometry.translate(x,y,z);
  // Smooth normals from the indexed shape (a box keeps its flat faces), so curved parts don't show facets.
  geometry.computeVertexNormals();const flat=geometry.toNonIndexed();geometry.dispose();flat.deleteAttribute('uv');const position=flat.attributes.position as THREE.BufferAttribute,colours=new Float32Array(position.count*3);
  for(let i=0;i<position.count;i++){colour.set(typeof fill==='string'?fill:fill(position.getX(i),position.getY(i),position.getZ(i))).toArray(colours,i*3);}
  flat.setAttribute('color',new THREE.BufferAttribute(colours,3));parts.push(flat);};
 // Tapered, swept surface: the tip chord shrinks and moves aft with the distance from the centreline.
 const swept=(span:number,thickness:number,root:number,taper:number,sweep:number)=>{const geometry=new THREE.BoxGeometry(span,thickness,root,8,1,1),position=geometry.attributes.position as THREE.BufferAttribute;
  for(let i=0;i<position.count;i++){const out=Math.abs(position.getX(i))/(span/2);position.setZ(i,position.getZ(i)*(1-taper*out)-out*sweep);}return geometry;};
 const hull=(_x:number,y:number)=>y<-.024?paint.belly:paint.top;
 add(new THREE.CylinderGeometry(.062,.056,.78,18,1),hull,0,0,-.02,Math.PI/2);       // fuselage, two-tone
 const nose=new THREE.SphereGeometry(.062,24,16);nose.scale(1,1,2.1);add(nose,(_x,y,z)=>z>.485?paint.nose:y<-.024?paint.belly:paint.top,0,0,.37); // rounded nose
 // Cockpit glazing: a thin curved patch of the same ellipsoid, a hair proud of the nose, upper front only.
 const glazing=new THREE.SphereGeometry(.0634,16,4,Math.PI/2-.62,1.24,.6,.36);glazing.scale(1,1,2.1);add(glazing,paint.cockpit,0,0,.37);
 const tail=new THREE.ConeGeometry(.056,.16,18,1);add(tail,hull,0,.014,-.49,-Math.PI/2); // tail cone, slightly raised
 if(livery==='civil')for(const side of [-1,1])add(new THREE.BoxGeometry(.003,.011,.56),paint.windows,side*.0605,.02,-.02); // cabin window bands
 add(swept(1,.02,.24,.62,.2),(x)=>Math.abs(x)>.47?paint.tip:paint.wing,0,-.025,.06);     // main wing
 for(const side of [-1,1]){const winglet=new THREE.BoxGeometry(.008,.06,.045);add(winglet,paint.tip,side*.502,.004,-.15,0,0,side*-.18);} // winglets
 add(new THREE.BoxGeometry(.012,.012,.012),'#e5484d',.5,-.022,-.11);add(new THREE.BoxGeometry(.012,.012,.012),'#3fb950',-.5,-.022,-.11); // nav lights: port (+X) red, starboard green
 add(swept(.38,.014,.11,.5,.08),paint.wing,0,.018,-.44);                             // tailplane
 const fin=new THREE.BoxGeometry(.016,.17,.14,1,4,1),finPosition=fin.attributes.position as THREE.BufferAttribute;
 for(let i=0;i<finPosition.count;i++){const up=(finPosition.getY(i)+.085)/.17;finPosition.setZ(i,finPosition.getZ(i)*(1-.5*up)-up*.08);}
 add(fin,paint.fin,0,.1,-.43);                                                       // swept fin
 for(const side of [-1,1]){
  add(new THREE.CylinderGeometry(.03,.026,.13,16,1,true),paint.nacelle,side*.2,-.06,.12,Math.PI/2); // nacelle
  add(new THREE.CircleGeometry(.029,16),paint.intake,side*.2,-.06,.184);              // intake face
  add(new THREE.CircleGeometry(.025,16),paint.intake,side*.2,-.06,.056,0,Math.PI);    // exhaust
  add(new THREE.BoxGeometry(.012,.035,.06),paint.pylon,side*.2,-.04,.11);              // pylon
 }
 const merged=mergeGeometries(parts)!;
 parts.forEach(part=>part.dispose());
 return merged;
}

/** The world matrix for one aircraft: at its reported position and altitude, nose along its heading. */
export function aircraftMatrix(row:AircraftMapPosition,length:number,target=new THREE.Matrix4()){
 const basis=orbitalBasis(row.lat,row.lng),heading=(Number.isFinite(row.heading)?Number(row.heading):0)*Math.PI/180;
 const forward=basis.north.clone().multiplyScalar(Math.cos(heading)).addScaledVector(basis.east,Math.sin(heading));
 // X = Y x Z keeps a proper rotation (no mirrored winding); the model is symmetric across X.
 const right=new THREE.Vector3().crossVectors(basis.up,forward);
 target.makeBasis(right,basis.up,forward).scale(new THREE.Vector3(length,length,length));
 return target.setPosition(orbitalPoint(row.lat,row.lng,Math.max(0,row.altitude)));
}

// Build heavy close-up geometry only when the camera first needs it.
function detailedAircraftScene(){
 const scene=new THREE.Scene();
 // The Earth hides aircraft behind it without drawing anything itself.
 const earth=new THREE.Mesh(new THREE.SphereGeometry(1,96,64),new THREE.MeshBasicMaterial({colorWrite:false}));earth.scale.set(A,A,A*Math.sqrt(1-E2));scene.add(earth);
 scene.add(new THREE.HemisphereLight(0xdfe9f5,0x26313d,2.2));const sun=new THREE.DirectionalLight(0xffffff,2.2);scene.add(sun);
 // Two liveries, two instanced draw calls in all, whatever the number of flights.
 const material=new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,metalness:.25,roughness:.5});
 const meshes={civil:new THREE.InstancedMesh(aircraftGeometry('civil'),material,CAPACITY),military:new THREE.InstancedMesh(aircraftGeometry('military'),material,CAPACITY)};
 const liveries=['civil','military'] as const,placed={civil:placedInstances(meshes.civil),military:placedInstances(meshes.military)};
 // Each livery has one tint: it is written once, not with every frame.
 for(const livery of liveries){const mesh=meshes[livery];mesh.count=0;mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);for(let index=0;index<CAPACITY;index++)mesh.setColorAt(index,livery==='military'?MILITARY:CIVIL);scene.add(mesh);}
 const dispose=()=>{
  earth.geometry.dispose();(earth.material as THREE.Material).dispose();for(const mesh of Object.values(meshes)){mesh.geometry.dispose();mesh.dispose();}material.dispose();};
 return {scene,sun,placed,dispose,meshes,liveries};
}

/** Aircraft as one pass of the map's overlay; no animation loop or provider calls. `status` carries what is drawn. */
export function createAircraftScene(overlay:MapOverlay,status:HTMLElement,signal:AbortSignal,onPick?:(row:AircraftMapPosition)=>void){
 signal.throwIfAborted();
 const camera=new THREE.PerspectiveCamera(35,1,10,150_000_000);
 let detail:ReturnType<typeof detailedAircraftScene>|undefined;
 let rows:AircraftMapPosition[]=[],disposed=false;
 const at=new THREE.Vector3(), symbols=compactMapPoints();
 let military:AircraftMapPosition[]=[], civil:AircraftMapPosition[]=[], compact:boolean|undefined;
 const draw=({renderer,width,height,view}:OverlayFrame)=>{if(disposed||signal.aborted)return;
  if(!syncCameraToMap(camera,view,width,height))return;
  const far=view.range>=POINT_DETAIL_RANGE;
  if(civil.length||!far){
   const {scene,sun,placed,meshes,liveries}=detail??=detailedAircraftScene();
   if(compact!==far){
    meshes.military.visible=!far;
    placed.civil.set(civil.length,(index,target)=>aircraftMatrix(civil[index],1,target));
    if(!far)placed.military.set(military.length,(index,target)=>aircraftMatrix(military[index],1,target));
   }
   sun.position.copy(camera.position);
   const viewHeightPerMetre=2*Math.tan(camera.fov*Math.PI/360);
   for(const livery of liveries)if(meshes[livery].visible)placed[livery].fit(camera.position,viewHeightPerMetre,distance=>aircraftDrawnLength(distance,viewHeightPerMetre));
   renderer.render(scene,camera);
  }
  if(far){
   if(compact!==far)symbols.update(military,(row,target)=>orbitalPoint(row.lat,row.lng,Math.max(0,row.altitude),target),()=>'#e2cbff',row=>flightPointSymbol(row.heading));
   symbols.draw(renderer,camera);
  }
  compact=far;
  status.dataset.modelCount=String(civil.length+military.length);status.dataset.drawCalls=String(renderer.info.render.calls);
  // Where the first model is on screen (CSS px in this canvas), so checks can click the model itself.
  if(rows.length){at.copy(orbitalPoint(rows[0].lat,rows[0].lng,Math.max(0,rows[0].altitude))).project(camera);status.dataset.firstModelPoint=`${Math.round((at.x+1)/2*width)},${Math.round((1-at.y)/2*height)}`;}else delete status.dataset.firstModelPoint;
 };
 const schedule=()=>overlay.schedule(),removePass=overlay.add({order:OVERLAY_ORDER.aircraft,draw});
 // Clicking a drawn aircraft opens the same card as its marker (no ring is drawn over the model).
 const detachPicking=onPick?attachModelPicking(overlay,camera,(x,y,width,height)=>pickModel(rows,camera,width,height,x,y,row=>orbitalPoint(row.lat,row.lng,Math.max(0,row.altitude)),(_row,distance,perMetre)=>aircraftDrawnLength(distance,perMetre)),onPick):()=>{};
 const release=()=>{if(disposed)return;disposed=true;removePass();detachPicking();symbols.dispose();
  detail?.dispose();detail=undefined;};
 signal.addEventListener('abort',release,{once:true});
 return {update(next:AircraftMapPosition[]){rows=next.filter(row=>Number.isFinite(row.lat)&&Number.isFinite(row.lng));
  civil=rows.filter(row=>!row.military).slice(0,CAPACITY);
  military=rows.filter(row=>row.military).slice(0,CAPACITY);compact=undefined;
  schedule();},dispose:release};
}
