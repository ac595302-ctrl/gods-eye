import * as THREE from 'three';
import {constructToObject} from '../../../../components/nodeEngine/exportConstruct';
import {readNodeConstruct} from '../../../../shared/nodeConstruct';
import {receiveAppRecord} from '../../../../platform/memory/adapter/appDataReceiver';
import {orbitalBasis,orbitalPoint,syncCameraToMap} from './orbitalModelRenderer';
import {OVERLAY_ORDER,type MapOverlay,type OverlayFrame} from './mapOverlay';
export {mapOverlay} from './mapOverlay';

/** A construct placed on World Map (owner, 23 Nov: the map showed a generic pin; "ship models for supply chains or
 * military aircraft" must appear as themselves). The saved construct is read from its retained source, built as
 * solid meshes in metres, stood on the ground at its place and drawn over the Google 3D camera. True size when that
 * is visible; otherwise enlarged to a readable size, and the enlargement is reported, never hidden. */
export type PlacedConstruct={id:string;label:string;lat:number;lng:number};
export type LoadedConstructModel={object:THREE.Group;sizeMetres:number;parts:number};

const A=6378137,E2=6.69437999014e-3;
/** Smallest drawn size: this share of the view height, so a 4 cm watch or a 300 m ship can both be seen. */
const MIN_VIEW_FRACTION=.08;

/** Reads the saved construct behind a placed record (its record names the retained source) and builds its meshes. */
export async function loadConstructModel(recordId:string,signal:AbortSignal):Promise<LoadedConstructModel>{
 const response=await fetch('/api/world-memory/objects/by-ids?ids='+encodeURIComponent(recordId),{signal,credentials:'same-origin',cache:'no-store'});
 if(!response.ok)throw Error(`Memory answered ${response.status}.`);
 const body=await response.json() as {objects?:Array<{metadata?:Record<string,unknown>}>};
 const meta=body.objects?.[0]?.metadata||{};
 if(typeof meta.originSourceId!=='string'||typeof meta.payloadNamespace!=='string')throw Error('This record is not a saved construct with retained geometry.');
 const received=await receiveAppRecord({recordId,sourceId:meta.originSourceId,namespace:meta.payloadNamespace,title:''},readNodeConstruct,signal);
 if(received.status!=='received')throw Error(received.status==='unavailable'?'The saved construct is unavailable; its source may have been withdrawn.':'This build cannot read the saved construct format.');
 const saved=received.value,body3d=new THREE.Group();
 const specs=saved.spec?[{spec:saved.spec,offset:[0,0,0] as [number,number,number],scale:1}]
  :(saved.composedScene?.constructs||[]).filter(item=>item.visible!==false&&item.spec).map(item=>({spec:item.spec!,offset:item.offset as [number,number,number],scale:item.scale}));
 let parts=0;
 for(const {spec,offset,scale} of specs){const built=constructToObject(spec,'m'),unit=built.object.scale.x;
  built.object.scale.multiplyScalar(scale);built.object.position.set(offset[0]*unit,offset[1]*unit,offset[2]*unit);body3d.add(built.object);parts+=built.parts;}
 if(!parts)throw Error('This construct has no solid parts to draw (only points or a capture).');
 // Stand it on the ground, centred on its place.
 body3d.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(body3d),centre=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
 body3d.position.sub(new THREE.Vector3(centre.x,box.min.y,centre.z));const holder=new THREE.Group();holder.add(body3d);holder.matrixAutoUpdate=false;
 return {object:holder,sizeMetres:Math.max(size.x,size.y,size.z,1e-4),parts};
}

/** Placed constructs as one pass of the map's overlay; reports how much each is enlarged so the map can say so. */
export function createConstructScene(overlay:MapOverlay,status:HTMLElement,signal:AbortSignal,onScale:(scales:Record<string,number>)=>void){
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,1,.05,150_000_000);
 const earth=new THREE.Mesh(new THREE.SphereGeometry(1,96,64),new THREE.MeshBasicMaterial({colorWrite:false}));earth.scale.set(A*.99999,A*.99999,A*Math.sqrt(1-E2)*.99999);scene.add(earth);
 scene.add(new THREE.HemisphereLight(0xe6eef7,0x2a3440,2.4));const sun=new THREE.DirectionalLight(0xffffff,2.4);scene.add(sun);
 let entries:Array<{at:PlacedConstruct;model:LoadedConstructModel}>=[],disposed=false,lastReport='';
 const draw=({renderer,width,height,view}:OverlayFrame)=>{if(disposed||signal.aborted)return;
  if(!syncCameraToMap(camera,view,width,height))return;sun.position.copy(camera.position);
  const perMetre=2*Math.tan(camera.fov*Math.PI/360),scales:Record<string,number>={};
  for(const {at,model} of entries){const basis=orbitalBasis(at.lat,at.lng),point=orbitalPoint(at.lat,at.lng,0);
   const shown=Math.max(model.sizeMetres,camera.position.distanceTo(point)*perMetre*MIN_VIEW_FRACTION),factor=shown/model.sizeMetres;scales[at.id]=factor;
   // Model X east, Y up, Z south (X x Y), so it stands upright on the ground.
   model.object.matrix.makeBasis(basis.east,basis.up,basis.north.clone().negate()).scale(new THREE.Vector3(factor,factor,factor)).setPosition(point);model.object.matrixWorldNeedsUpdate=true;}
  renderer.render(scene,camera);
  status.dataset.modelCount=String(entries.length);
  const report=Object.entries(scales).map(([id,f])=>id+':'+(f<1.05?1:Math.round(f))).join('|');if(report!==lastReport){lastReport=report;onScale(scales);}
 };
 const schedule=()=>overlay.schedule(),removePass=overlay.add({order:OVERLAY_ORDER.constructs,draw});
 const release=()=>{if(disposed)return;disposed=true;removePass();
  scene.traverse(node=>{const mesh=node as THREE.Mesh;if(mesh.isMesh){mesh.geometry.dispose();const material=mesh.material;(Array.isArray(material)?material:[material]).forEach(item=>item.dispose());}});};
 signal.addEventListener('abort',release,{once:true});
 return {
  set(next:Array<{at:PlacedConstruct;model:LoadedConstructModel}>){for(const old of entries)if(!next.some(item=>item.model===old.model))scene.remove(old.model.object);
   for(const item of next)if(!entries.some(old=>old.model===item.model))scene.add(item.model.object);entries=next;schedule();},
  dispose:release};
}
