import assert from 'node:assert/strict';
import * as THREE from 'three';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';
import {eonetModelCategory,type MapModelCategory} from '../src/features/world-map/runtime/categoryModels';
import {CATEGORY_MODELS} from '../src/features/world-map/runtime/categoryModelSpecs';
import {CATEGORY_MODEL_LIMITS,buildCategoryGeometry,placementMatrix} from '../src/features/world-map/ui/components/categoryModelRenderer';
import {orbitalBasis,orbitalPoint} from '../src/features/world-map/ui/components/orbitalModelRenderer';

/** Category models are ordinary Node Engine constructs, built by the engine's own solid builder into one cheap
 * geometry each, standing upright on the ellipsoid where the record says. No network, no model calls. */
const categories=Object.keys(CATEGORY_MODELS) as MapModelCategory[];
assert.ok(categories.length>=9);
for(const id of categories){
 const spec=CATEGORY_MODELS[id];
 // A valid construct: Build can open, refine and save it like any other.
 assert.deepEqual(nodeSceneSpecSchema.parse(spec).parts.length,spec.parts.length,id);
 assert.equal(spec.basis.kind,'illustration',`${id} is a symbol, never presented as data`);
 assert.match(spec.basis.note,/not/,`${id} says what it is not`);
 assert.equal(spec.units,'m');
 const built=buildCategoryGeometry(spec);
 assert.ok(built.triangles>0&&built.triangles<=CATEGORY_MODEL_LIMITS.trianglesPerModel,`${id}: ${built.triangles} triangles within ${CATEGORY_MODEL_LIMITS.trianglesPerModel}`);
 assert.ok(built.geometry.getAttribute('color')&&built.geometry.getAttribute('normal'),`${id} is painted per vertex with normals`);
 const box=new THREE.Box3().setFromBufferAttribute(built.geometry.getAttribute('position') as THREE.BufferAttribute);
 assert.ok(Math.abs(box.min.y)<1e-6,`${id} stands on its base`);
 assert.ok(Math.abs(box.min.x+box.max.x)<1e-6&&Math.abs(box.min.z+box.max.z)<1e-6,`${id} is centred over its position`);
 assert.ok(built.sizeMetres>1&&built.sizeMetres<40,`${id} has a symbol size in metres`);
 // Several group colours survive the merge (one draw call, still readable parts).
 const colours=new Set<string>(),attribute=built.geometry.getAttribute('color');
 for(let i=0;i<attribute.count;i+=9)colours.add([attribute.getX(i),attribute.getY(i),attribute.getZ(i)].map(v=>v.toFixed(3)).join());
 assert.ok(colours.size>=(spec.parts.length>1?2:1),`${id} keeps its part colours`);
 built.geometry.dispose();
}

// EONET categories by NASA's ID or title; anything else is a plain natural-event post, never a guessed type.
assert.equal(eonetModelCategory('wildfires'),'wildfire');assert.equal(eonetModelCategory('Severe Storms'),'storm');
assert.equal(eonetModelCategory('seaLakeIce'),'ice');assert.equal(eonetModelCategory('Volcanoes'),'volcano');
assert.equal(eonetModelCategory('Dust and Haze'),'natural_event');assert.equal(eonetModelCategory(undefined),'natural_event');

// Placement: upright (model Y along the ellipsoid normal), on the surface, east-facing X, at the given scale.
for(const at of [{lat:0,lng:0},{lat:30.27,lng:-97.74},{lat:-77.85,lng:166.67},{lat:64.1,lng:-21.9}]){
 const m=placementMatrix(at,3),x=new THREE.Vector3(),y=new THREE.Vector3(),z=new THREE.Vector3(),basis=orbitalBasis(at.lat,at.lng);
 m.extractBasis(x,y,z);
 assert.ok(Math.abs(y.length()-3)<1e-9&&y.clone().normalize().distanceTo(basis.up)<1e-9,'up along the surface normal');
 assert.ok(x.clone().normalize().distanceTo(basis.east)<1e-9,'X faces east');
 assert.ok(new THREE.Vector3().setFromMatrixPosition(m).distanceTo(orbitalPoint(at.lat,at.lng,0))<1e-6,'standing at the record position');
}
// A population column is drawn at its own size in metres: its top stands heightMetres above the ground.
{
 const THREE=await import('three');
 const {columnMatrix,buildCategoryGeometry}=await import('../src/features/world-map/ui/components/categoryModelRenderer');
 const {orbitalPoint}=await import('../src/features/world-map/ui/components/orbitalModelRenderer');
 const column=buildCategoryGeometry(CATEGORY_MODELS.population_column);
 const matrix=columnMatrix({lat:29.76,lng:-95.37,heightMetres:50_000,footprintMetres:26_000},column.extent);
 const top=new THREE.Vector3(0,column.extent.height,0).applyMatrix4(matrix),ground=orbitalPoint(29.76,-95.37,0);
 assert.ok(Math.abs(top.distanceTo(ground)-50_000)<1,`column top ${top.distanceTo(ground)} m above ground`);
 const edge=new THREE.Vector3(column.extent.width/2,0,0).applyMatrix4(matrix);
 assert.ok(Math.abs(edge.distanceTo(ground)-13_000)<1,'column footprint 26 km across');
}
console.log(`Category models: ${categories.length} constructs valid, each one geometry within ${CATEGORY_MODEL_LIMITS.trianglesPerModel} triangles, upright at its position.`);

// Long straight borders (Libya and Egypt share 25 E for about 1,000 km) are drawn in short steps: the chord between two
// far points dips under the globe, and the border went missing (native, 29 Nov 2026).
{
 const {withShortSteps,ringSegments}=await import('../src/features/world-map/ui/components/categoryModelRenderer');
 const border=[25,22,25,31.5,25.2,31.5],[line]=withShortSteps([border],false);
 assert.equal(line.length/2,9,'six 1.58-degree steps between the two far ends, then the short one');
 for(let i=0;i+3<line.length;i+=2)assert.ok(Math.abs(line[i+3]-line[i+1])<=1.6);
 assert.deepEqual([line[0],line[1],line[line.length-2],line[line.length-1]],[25,22,25.2,31.5],'its own points stay');
 const [ring]=withShortSteps([[0,0,10,0,10,10,0,10]],true);
 assert.equal(ring.length/2,28,'every side of a closed ring, the closing one too');
 const short=[0,0,1,0,1,1];assert.equal(withShortSteps([short],true)[0],short,'a line that needs no more points is not copied');
 const [edge]=withShortSteps([[179,0,-179,0]],false);assert.equal(edge.length/2,2,'no steps around the world across the antimeridian');
 // The lowest point of the drawn border stays above the Earth's surface.
 const at=ringSegments(withShortSteps([[25,22,25,31.5]],true),12_000);let lowest=Infinity;
 for(let i=0;i+5<at.length;i+=6)lowest=Math.min(lowest,Math.hypot((at[i]+at[i+3])/2,(at[i+1]+at[i+4])/2,(at[i+2]+at[i+5])/2));
 assert.ok(lowest>6_375_000,`lowest mid-step ${Math.round(lowest)} m from the Earth's centre`);
}

// Shared edges must stay byte-identical to projecting both ends independently, even at a layer's vertex cap.
{
 const {ringSegments,polylineSegments,withShortSteps}=await import('../src/features/world-map/ui/components/categoryModelRenderer');
 const lines=[[],[1,2],[179,0,-179,-3],[8,12,15,22,6,8,3,31],[111,43,110,-45,9]];
 assert.equal(withShortSteps([lines[2]],true)[0],lines[2]);
 for(const closed of [false,true]){
  const projected:number[]=[];
  for(const line of lines){
   const count=Math.floor(line.length/2);
   if(count<2)continue;
   for(let i=0;i<(closed?count:count-1);i++)for(const j of [i,(i+1)%count]){
    projected.push(...orbitalPoint(line[j*2+1],line[j*2],1820).toArray());
   }
  }
  for(const limit of [0,1,3,4,7,10,24,100]){
   const positions=closed?ringSegments(lines,1820,limit):polylineSegments(lines,1820,limit).positions;
   assert.deepEqual(positions,new Float32Array(projected.slice(0,Math.floor(limit/2)*6)));
  }
 }
 const one=new THREE.Vector3();
 assert.equal(orbitalPoint(34,50,201,one),one);
 assert.deepEqual(one,orbitalPoint(34,50,201));
}
