import assert from 'node:assert/strict';
import * as THREE from 'three';
import {STLExporter} from 'three/examples/jsm/exporters/STLExporter.js';
import {OBJExporter} from 'three/examples/jsm/exporters/OBJExporter.js';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {constructToMergedMesh,constructToObject,constructToOpenScad} from '../src/components/nodeEngine/exportConstruct';

// CAD / 3D-print export: the solids sit exactly where the node builder puts the nodes (rotation, repeat
// step and turn, mirror), sizes scale from the scene's units to millimetres, and the formats are well formed.
const spec:any={version:1,title:'Export fixture',summary:'x',space:'object',units:'cm',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G',color:'#c0392b'}],
 parts:[{id:'block',label:'Block',group:'g',shape:'box',size:[2,1,.5],at:[3,1,0],rotate:[20,30,40],repeat:{times:3,move:[0,0,4],turn:[0,15,0]},mirror:'x',count:3000,details:[]},
  {id:'hull',label:'Hull',group:'g',shape:'loft',size:[1,1,1],at:[0,0,0],capped:true,sections:[{center:[0,0,-6],across:[1,0,0],up:[0,.6,0]},{center:[0,0,-3],across:[1.4,0,0],up:[0,.8,0]},{center:[0,.5,0],across:[.6,0,0],up:[0,.4,0]}],count:3000,details:[]},
  {id:'ring',label:'Ring',group:'g',shape:'torus',size:[3,.4,3],at:[0,4,0],rotate:[90,0,0],count:1500,details:[]}],
 points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'cm'}],layout:'as-built'}]};
const scene=buildSceneFromSpec(spec,{sourceCoordinates:true});
const positions=scene.formations[0].positions;
const {object,unit,parts}=constructToObject(spec,'mm');
assert.equal(unit,'cm');assert.equal(parts,3*2+1+1,'every copy of every part (3 repeats x mirror, the loft, the torus)');
// Per part, the nodes' extent matches the exported solids' extent (in scene units; the root scales cm to mm).
const nodeBox=(prefix:string)=>{const box=new THREE.Box3();scene.cloud!.part.forEach((owner,i)=>{if(scene.cloud!.parts[owner].id.startsWith(prefix+'#'))box.expandByPoint(new THREE.Vector3(positions[i*3],positions[i*3+1],positions[i*3+2]));});return box;};
const meshBox=(prefix:string)=>{const box=new THREE.Box3();object.traverse(node=>{const mesh=node as THREE.Mesh;if(mesh.isMesh&&mesh.name.startsWith(prefix)){mesh.geometry.computeBoundingBox();box.union(mesh.geometry.boundingBox!);}});return box;};
for(const id of ['block','hull','ring']){
 const a=nodeBox(id),b=meshBox(id);
 for(const axis of ['x','y','z'] as const){assert.ok(Math.abs(a.min[axis]-b.min[axis])<.08&&Math.abs(a.max[axis]-b.max[axis])<.08,`${id} ${axis}: nodes [${a.min[axis].toFixed(2)},${a.max[axis].toFixed(2)}] vs solid [${b.min[axis].toFixed(2)},${b.max[axis].toFixed(2)}]`);}
}
assert.equal(object.scale.x,10,'centimetres scale to millimetres');
// Mirrored copies keep outward faces: signed volume of a mirrored closed box stays positive.
const signedVolume=(geometry:THREE.BufferGeometry)=>{const p=geometry.getAttribute('position'),i=geometry.index!.array;let v=0;for(let t=0;t<i.length;t+=3){const a=new THREE.Vector3().fromBufferAttribute(p,i[t]),b=new THREE.Vector3().fromBufferAttribute(p,i[t+1]),c=new THREE.Vector3().fromBufferAttribute(p,i[t+2]);v+=a.dot(b.cross(c))/6;}return v;};
object.traverse(node=>{const mesh=node as THREE.Mesh;if(mesh.isMesh&&mesh.name.startsWith('block'))assert.ok(signedVolume(mesh.geometry)>0,`${mesh.name} faces outward`);});
// Formats.
const merged=constructToMergedMesh(spec)!;assert.ok(merged.getAttribute('position').count>1000);
const stl=new STLExporter().parse(new THREE.Mesh(merged),{binary:true}) as unknown as DataView;
assert.equal(stl.getUint32(80,true),merged.getAttribute('position').count/3,'binary STL triangle count');
assert.match(new OBJExporter().parse(object),/^o block/m,'OBJ keeps one object per part');
const scad=constructToOpenScad(spec);
assert.match(scad,/Units: millimetres \(source scene in cm\)/);assert.match(scad,/scale\(10\) union\(\)/);
assert.equal((scad.match(/cube\(\[2,1,0\.5\],center=true\);/g)||[]).length,6,'six exact box copies');
assert.match(scad,/rotate_extrude\(\)/,'the torus stays an exact torus');assert.match(scad,/polyhedron\(points=/,'the loft becomes a closed polyhedron');
console.log('nodeConstructExport ok');

// Cut parts: a bore through a plate. Plate nodes inside the bore are hidden; the bore's wall nodes inside the
// plate stay and face into the hole; its caps (outside the plate) are hidden; OpenSCAD subtracts it.
{
 const plate:any={version:1,title:'Plate with a bore',summary:'x',space:'object',units:'mm',basis:{kind:'illustration',note:'x'},groups:[{id:'steel',label:'Steel',material:'metal'}],
  parts:[{id:'plate',label:'Plate',group:'steel',shape:'box',size:[40,10,40],at:[0,0,0],count:8000,details:[]},
   {id:'bore',label:'Bore',group:'steel',shape:'cylinder',size:[12,14,12],at:[0,0,0],cut:true,count:3000,details:[]}],
  points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'mm'}],layout:'as-built'},{id:'b',label:'Apart',description:'x',axes:[{label:'mm'}],layout:'apart'}]};
 const built=buildSceneFromSpec(plate,{sourceCoordinates:true}),hidden=built.formations[0].hidden!,p=built.formations[0].positions,nrm=built.formations[0].normals!;
 let plateInside=0,plateInsideHidden=0,wallKept=0,wallInward=0,capShown=0;
 built.cloud!.part.forEach((owner,i)=>{const id=built.cloud!.parts[owner].id,x=p[i*3],y=p[i*3+1],z=p[i*3+2],r=Math.hypot(x,z);
  if(id.startsWith('plate#')&&r<5.8){plateInside++;if(hidden[i])plateInsideHidden++;}
  if(id.startsWith('bore#')&&!hidden[i]){if(Math.abs(y)<4.9&&Math.abs(r-6)<.05){wallKept++;if(nrm[i*3]*x+nrm[i*3+2]*z<0)wallInward++;}if(Math.abs(y)>5.5)capShown++;}});
 assert.ok(plateInside>0&&plateInsideHidden===plateInside,`plate nodes inside the bore are hidden (${plateInsideHidden}/${plateInside})`);
 assert.ok(wallKept>200&&wallInward===wallKept,`bore walls kept and facing inward (${wallInward}/${wallKept})`);
 assert.equal(capShown,0,'the bore caps outside the plate are not drawn');
 assert.equal(built.formations[1].hidden,undefined,'the apart view shows every part');
 const scad=constructToOpenScad(plate);assert.match(scad,/difference\(\) \{/);assert.match(scad,/\/\/ cut: Bore/);
 const {parts:meshes,skipped}=constructToObject(plate);assert.equal(meshes,1);assert.equal(skipped,1,'a mesh file leaves the cut out');
 console.log('cut parts ok');
}

// GLB: a valid binary glTF 2.0 container with one mesh per exported part and a colour material.
{
 const {writeGlb}=await import('../src/components/nodeEngine/writeGlb');
 const {object}=constructToObject(spec,'m');const glb=new DataView(writeGlb(object));
 assert.equal(glb.getUint32(0,true),0x46546c67,'glTF magic');assert.equal(glb.getUint32(4,true),2,'version 2');assert.equal(glb.getUint32(8,true),glb.byteLength,'declared length');
 const jsonLength=glb.getUint32(12,true),json=JSON.parse(new TextDecoder().decode(new Uint8Array(glb.buffer,20,jsonLength)));
 assert.equal(json.meshes.length,8,'one mesh per part copy');assert.equal(json.materials.length,1);assert.equal(json.buffers[0].byteLength,glb.getUint32(20+jsonLength,true),'binary chunk length');
 assert.ok(Math.abs(json.accessors[0].max[0]-json.accessors[0].min[0])<1,'metres: the centimetre parts are well under a metre');
 console.log('glb ok');
}
