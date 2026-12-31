import {meshShell} from './meshSurface';
import {polygonizeSdf,sdfExportCells} from './sdfSurface';
import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type {NodeSceneSpec} from '../../shared/nodeSceneSpec';
import {buildSceneFromSpec,loftPoint} from './buildSceneFromSpec';
import {filletRadius,outlineOf,roundedCylinderOutline,type Outline} from './profileShapes';

/** CAD and 3D-print export of a construct: each part becomes its exact solid (box, ellipsoid, cylinder, cone,
 * torus, capsule) or a closed triangle surface (loft, tube), placed exactly as the node builder places its
 * nodes (rotation, repeat steps, mirror). Nodes are a rendering of these solids; the export is the solids. */
type Part=NodeSceneSpec['parts'][number];
export type ConstructUnit=NonNullable<NodeSceneSpec['units']>;
export const TO_MM:Record<ConstructUnit,number>={mm:1,cm:10,m:1000,km:1_000_000,in:25.4,ft:304.8};

/** The builder's rotate(): X, then Y, then Z, in degrees (matrix Rz·Ry·Rx). */
const rotation=(degrees?:readonly number[])=>new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...(degrees||[0,0,0]).map(d=>d*Math.PI/180) as [number,number,number],'ZYX'));

/** A construct as it stands in a scene: its spec, its offset and scale on screen, and how its view was fitted there
 * (from the built scene's first view; estimated when not given). */
export type PlacedConstruct={spec:NodeSceneSpec;offset?:readonly number[];scale?:number;fit?:{scale:number;centre:readonly number[]}};
/** The fit the screen uses for a construct, from a light build (a few hundred nodes per part): the bounds of the
 * sampled nodes are what the screen fits, so the same builder gives the same frame to within the sampling. */
function estimatedFit(spec:NodeSceneSpec):{scale:number;centre:readonly number[]}{
 try{
  const light={...spec,parts:spec.parts.map(part=>({...part,count:Math.min(part.count,Math.max(24,Math.floor(4000/((part.repeat?.times||1)*(part.mirror?2:1)))))}))} as NodeSceneSpec;
  return buildSceneFromSpec(light).formations[0]?.fit||{scale:1,centre:[0,0,0]};
 }catch{return {scale:1,centre:[0,0,0]};}
}
/** Where each construct stands in an export, as a matrix from its own spec units into the first construct's units.
 * On screen every construct is first fitted to the room, then scaled and moved:
 *   shown = (p − centre) × fit × scale + offset.
 * The screen is the only place the operator arranged the constructs, so an export keeps that arrangement and gives
 * the first construct its real size: exported = (shown − offset₀) ÷ (fit₀ × scale₀) + centre₀.
 * (Offsets are in fitted screen units, not in a spec's units: using them as millimetres fused parts that stand side
 * by side on screen.) One construct alone is exported exactly as its spec is written. */
export function exportPlacements(constructs:readonly PlacedConstruct[]):THREE.Matrix4[]{
 if(constructs.length<=1)return constructs.map(()=>new THREE.Matrix4());
 const frames=constructs.map(construct=>({fit:construct.fit||estimatedFit(construct.spec),offset:construct.offset||[0,0,0],scale:construct.scale??1}));
 const first=frames[0],unit=(first.fit.scale*first.scale)||1;
 return frames.map(({fit,offset,scale})=>{
  const factor=fit.scale*scale/unit,move=[0,1,2].map(axis=>(offset[axis]-first.offset[axis])/unit+first.fit.centre[axis]-fit.centre[axis]*factor);
  return new THREE.Matrix4().makeTranslation(move[0],move[1],move[2]).multiply(new THREE.Matrix4().makeScale(factor,factor,factor));
 });
}

/** Every placed copy of a part: the part's own placement, then its repeat step, then its mirror. */
/** The part's copies (repeat, mirror) placed in the scene; a part in an assembly is placed by its assembly too. */
export function partCopies(part:Part,assemblies?:NodeSceneSpec['assemblies']){
 const group=part.assembly?assemblies?.find(item=>item.id===part.assembly):undefined;
 const placement=group?new THREE.Matrix4().makeTranslation(...(group.at as [number,number,number])).multiply(rotation(group.rotate as number[]|undefined)).multiply(new THREE.Matrix4().makeScale(group.scale??1,group.scale??1,group.scale??1)):null;
 const own=new THREE.Matrix4();
 if(part.shape!=='loft'&&part.shape!=='path')own.makeTranslation(...(part.at as [number,number,number]));
 own.multiply(rotation(part.rotate as number[]|undefined));
 const times=part.repeat?.times||1,move=(part.repeat?.move||[0,0,0]) as number[],turn=(part.repeat?.turn||[0,0,0]) as number[];
 const copies:Array<{matrix:THREE.Matrix4;mirrored:boolean}>=[];
 for(let copy=0;copy<times;copy++){
  const step=new THREE.Matrix4().makeTranslation(move[0]*copy,move[1]*copy,move[2]*copy).multiply(rotation(turn.map(t=>t*copy))).multiply(own);
  copies.push({matrix:placement?placement.clone().multiply(step):step,mirrored:false});
  if(part.mirror){const axis={x:0,y:1,z:2}[part.mirror],flip=new THREE.Matrix4().makeScale(axis===0?-1:1,axis===1?-1:1,axis===2?-1:1).multiply(step.clone());copies.push({matrix:placement?placement.clone().multiply(flip):flip,mirrored:true});}
 }
 return copies;
}

/** The part's solid in its own frame (centred at the origin, Y up), or in scene space for lofts and paths. */
export function partGeometry(part:Part,tube:number):THREE.BufferGeometry|null{
 const [sx,sy,sz]=part.size as number[],fillet=filletRadius(part);
 if(fillet>0&&part.shape==='box')return outward(new RoundedBoxGeometry(sx,sy,sz,4,fillet));
 if(fillet>0&&part.shape==='cylinder'){const {outline,radius}=roundedCylinderOutline(part);return lathe(outline).scale(sx/(2*radius),1,sz/(2*radius));}
 switch(part.shape){
  case 'revolve':return part.outline?lathe(outlineOf(part)):null;
  case 'extrude':{if(!part.outline)return null;const shape=new THREE.Shape(outlineOf(part).map(([x,z])=>new THREE.Vector2(x,-z)));
   // Extruded along +Z from 0, then turned so the thickness runs along Y, centred: (x, y, z) to (x, z, -y).
   return outward(new THREE.ExtrudeGeometry(shape,{depth:sy,bevelEnabled:false,curveSegments:1}).translate(0,0,-sy/2).rotateX(-Math.PI/2));}
  case 'box':return new THREE.BoxGeometry(sx,sy,sz);
  case 'sphere':return new THREE.SphereGeometry(.5,48,32).scale(sx,sy,sz);
  case 'cylinder':return new THREE.CylinderGeometry(.5,.5,sy,48).scale(sx,1,sz);
  case 'cone':return new THREE.ConeGeometry(.5,sy,48).scale(sx,1,sz);
  case 'disc':return new THREE.CylinderGeometry(.5,.5,Math.max(sx,sz)*.01,48).scale(sx,1,sz);
  case 'plane':return new THREE.BoxGeometry(sx,Math.max(sx,sz)*.01,sz);
  case 'torus':{const biggest=Math.max(sx,sz,1e-9),minor=sy/2,major=Math.max(biggest/2-minor,minor*.1);return new THREE.TorusGeometry(major,minor,24,64).rotateX(Math.PI/2).scale(sx/biggest,1,sz/biggest);}
  case 'capsule':{const radius=Math.max(sx,sz)/2;return new THREE.CapsuleGeometry(radius,Math.max(0,sy-2*radius),16,32).scale(sx/(2*radius||1),1,sz/(2*radius||1));}
  case 'loft':return part.sections?loftGeometry(part):null;
  // A measured surface: closed into a thin shell along its normals, in the part's own frame (scaled to its size).
  case 'mesh':{if(!part.mesh)return null;const {positions,triangles}=meshShell(part),geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setIndex(Array.from(triangles));geometry.computeVertexNormals();return outward(geometry);}
  // A signed-distance shape: its surface polygonised (closed marching tetrahedra) in the part's own frame.
  case 'sdf':{if(!part.sdf)return null;const {positions,triangles}=polygonizeSdf(part.sdf,sdfExportCells(part)),geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setIndex(Array.from(triangles));geometry.computeVertexNormals();return outward(geometry);}
  case 'path':return part.path&&part.path.length>1?new THREE.TubeGeometry(new THREE.CatmullRomCurve3(part.path.map(p=>new THREE.Vector3(...(p as [number,number,number]))),false,'centripetal'),Math.max(16,part.path.length*8),tube,12,false):null;
  case 'helix':{const [radius,length,turns]=part.size as number[],count=Math.max(32,Math.ceil(turns*48)),points=Array.from({length:count},(_,i)=>{const t=i/(count-1),a=t*turns*Math.PI*2;return new THREE.Vector3(Math.cos(a)*radius,(t-.5)*length,Math.sin(a)*radius);});return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),points.length*2,tube,10,false);}
  default:return null;
 }
}
/** A closed revolve outline as a lathe (96 steps around), facing outward whatever direction the outline runs. */
function lathe(outline:Outline){return outward(new THREE.LatheGeometry([...outline,outline[0]].map(([r,y])=>new THREE.Vector2(Math.max(0,r),y)),96));}
/** Flips a closed surface's winding when its signed volume is negative, so solids always face outward. */
export function outward(geometry:THREE.BufferGeometry){
 const p=geometry.getAttribute('position'),index=geometry.index?geometry.index.array:null,count=index?index.length:p.count,a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();let volume=0;
 for(let t=0;t<count;t+=3){a.fromBufferAttribute(p,index?index[t]:t);b.fromBufferAttribute(p,index?index[t+1]:t+1);c.fromBufferAttribute(p,index?index[t+2]:t+2);volume+=a.dot(b.cross(c));}
 if(volume>=0)return geometry;
 if(!geometry.index)geometry.setIndex(Array.from({length:p.count},(_,i)=>i));
 const i=geometry.index!.array as Uint16Array|Uint32Array;for(let t=0;t<i.length;t+=3){const swap=i[t+1];i[t+1]=i[t+2];i[t+2]=swap;}
 geometry.computeVertexNormals();return geometry;
}
/** A loft as a closed surface: rings along its length (capped ends when the part is capped). */
export function loftGeometry(part:Part){
 const sections=part.sections!,rows=Math.max(8,sections.length*6),around=48,position:number[]=[],index:number[]=[];
 for(let r=0;r<=rows;r++)for(let a=0;a<around;a++)position.push(...loftPoint(sections,r/rows,a/around*Math.PI*2));
 for(let r=0;r<rows;r++)for(let a=0;a<around;a++){const i=r*around+a,j=r*around+(a+1)%around,k=i+around,l=j+around;index.push(i,k,j,j,k,l);}
 if(part.capped)for(const [row,flip] of [[0,false],[rows,true]] as const){const centre=[0,1,2].map(axis=>{let sum=0;for(let a=0;a<around;a++)sum+=position[(row*around+a)*3+axis];return sum/around;}),c=position.length/3;position.push(...centre);
  for(let a=0;a<around;a++){const i=row*around+a,j=row*around+(a+1)%around;index.push(...(flip?[c,j,i]:[c,i,j]));}}
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));geometry.setIndex(index);geometry.computeVertexNormals();return outward(geometry);
}

/** The whole construct as meshes, one per part copy, coloured by group and scaled to millimetres
 * (or metres for glTF). Points and strokes are data overlays, not solids, and are not exported. */
export function constructToObject(spec:NodeSceneSpec,target:'mm'|'m'='mm'){
 const unit=(spec.units||'mm') as ConstructUnit,scale=TO_MM[unit]/(target==='m'?1000:1);
 const root=new THREE.Group();root.name=spec.title;root.scale.setScalar(scale);
 const extent=new THREE.Box3();for(const part of spec.parts)extent.expandByPoint(new THREE.Vector3(...(part.at as [number,number,number])));
 const tube=Math.max(1e-6,extent.getSize(new THREE.Vector3()).length()*.004);
 const colours=new Map(spec.groups.map(group=>[group.id,group.color||'#b9c2cc']));
 const materials=new Map<string,THREE.MeshStandardMaterial>();
 let skipped=0;
 for(const part of spec.parts){
  // A mesh file has no booleans: cut parts (holes) are left out here and kept as difference() in OpenSCAD.
  if(part.cut){skipped++;continue;}
  const geometry=partGeometry(part,tube);if(!geometry){skipped++;continue;}
  const colour=part.color||colours.get(part.group)||'#b9c2cc';
  let material=materials.get(colour);if(!material){material=new THREE.MeshStandardMaterial({color:colour,roughness:.6,metalness:.1});materials.set(colour,material);}
  for(const [at,{matrix,mirrored}] of partCopies(part,spec.assemblies).entries()){
   const placed=geometry.clone().applyMatrix4(matrix);
   // A mirror reverses winding; flip it back so every solid still faces outward.
   if(mirrored&&placed.index){const i=placed.index.array as Uint16Array|Uint32Array;for(let t=0;t<i.length;t+=3){const swap=i[t+1];i[t+1]=i[t+2];i[t+2]=swap;}placed.computeVertexNormals();}
   const mesh=new THREE.Mesh(placed,material);mesh.name=`${part.id}${at?`-${at+1}`:''}`;root.add(mesh);
  }
  geometry.dispose();
 }
 root.updateMatrixWorld(true);
 return {object:root,unit,skipped,parts:root.children.length};
}

/** One merged mesh in millimetres, for STL. */
export function constructToMergedMesh(spec:NodeSceneSpec){
 const {object}=constructToObject(spec,'mm');const parts:THREE.BufferGeometry[]=[];
 object.traverse(node=>{const mesh=node as THREE.Mesh;if(mesh.isMesh){const g=mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);parts.push(g.index?g.toNonIndexed():g);}});
 const merged=parts.length?mergeGeometries(parts.map(g=>{const out=new THREE.BufferGeometry();out.setAttribute('position',g.getAttribute('position'));return out;})):null;
 return merged;
}

const fmt=(n:number)=>Number(n.toFixed(5));
/** An editable OpenSCAD model: exact primitives (CSG) with each part's matrix, lofts and tubes as polyhedra.
 * Millimetres, Z up. Open it in OpenSCAD to edit, then export STL/3MF; FreeCAD imports .scad and writes STEP for SolidWorks. */
export function constructToOpenScad(spec:NodeSceneSpec,placed?:{matrix:THREE.Matrix4;toMm:number}){
 const unit=(spec.units||'mm') as ConstructUnit,scale=placed?.toMm??TO_MM[unit];
 // In a scene of several constructs, each one is first placed (in the first construct's units), then scaled and turned.
 const place=placed?(()=>{const e=placed.matrix.elements;return `multmatrix([${[0,1,2,3].map(r=>`[${[0,1,2,3].map(c=>fmt(e[c*4+r])).join(',')}]`).join(',')}]) `;})():'';
 const colours=new Map(spec.groups.map(group=>[group.id,group.color||'#b9c2cc']));
 const lines=[`// ${spec.title.replace(/\n/g,' ')} — exported from the God's Eye node engine.`,`// Units: millimetres (source scene in ${unit}). Y-up scene rotated to OpenSCAD's Z-up.`,`// Parts are exact primitives; lofts and tubes are polyhedra. Overlapping parts are unioned; cut parts are subtracted.`,'$fn=64;',...(spec.parts.some(part=>part.cut)?['rotate([90,0,0]) scale('+scale+') '+place+'difference() {','union() {']:['rotate([90,0,0]) scale('+scale+') '+place+'union() {'])];
 const cuts:string[]=[];
 const extent=new THREE.Box3();for(const part of spec.parts)extent.expandByPoint(new THREE.Vector3(...(part.at as [number,number,number])));
 const tube=Math.max(1e-6,extent.getSize(new THREE.Vector3()).length()*.004);
 for(const part of spec.parts){
  const [sx,sy,sz]=(part.size as number[]).map(fmt),solid=openScadSolid(part,tube,[sx,sy,sz]);if(!solid)continue;
  const colour=part.color||colours.get(part.group)||'#b9c2cc';
  for(const {matrix} of partCopies(part,spec.assemblies)){
   const e=matrix.elements,rows=[0,1,2,3].map(r=>`[${[0,1,2,3].map(c=>fmt(e[c*4+r])).join(',')}]`).join(',');
   (part.cut?cuts:lines).push(`  ${part.cut?'':`color("${colour}") `}multmatrix([${rows}]) ${solid} // ${part.cut?'cut: ':''}${part.label.replace(/\n/g,' ')}`);
  }
 }
 lines.push('}');if(spec.parts.some(part=>part.cut))lines.push('// Cut parts: holes removed from the solids above.','union() {',...cuts,'}','}');return lines.join('\n');
}
const polygon=(points:Outline)=>`polygon([${points.map(([a,b])=>`[${fmt(a)},${fmt(b)}]`).join(',')}]);`;
function openScadSolid(part:Part,tube:number,[sx,sy,sz]:number[]):string|null{
 const thin=fmt(Math.max(sx,sz)*.01),fillet=filletRadius(part);
 // Scene Y is OpenSCAD's extrusion axis turned by rotate([-90,0,0]): (x, y, z) to (x, z, -y).
 if(fillet>0&&part.shape==='box'){const [a,b,c]=[sx/2-fillet,sy/2-fillet,sz/2-fillet].map(fmt);return `hull(){for(i=[-1,1],j=[-1,1],k=[-1,1]) translate([i*${a},j*${b},k*${c}]) sphere(r=${fmt(fillet)});}`;}
 if(fillet>0&&part.shape==='cylinder'){const {outline,radius}=roundedCylinderOutline(part);return `scale([${fmt(sx/(2*radius))},1,${fmt(sz/(2*radius))}]) rotate([-90,0,0]) rotate_extrude($fn=96) ${polygon(outline)}`;}
 switch(part.shape){
  case 'revolve':return part.outline?`rotate([-90,0,0]) rotate_extrude($fn=96) ${polygon(outlineOf(part).map(([r,y])=>[Math.max(0,r),y]))}`:null;
  case 'extrude':return part.outline?`rotate([-90,0,0]) translate([0,0,${fmt(-sy/2)}]) linear_extrude(height=${sy}) ${polygon(outlineOf(part).map(([x,z])=>[x,-z]))}`:null;
  case 'box':return `cube([${sx},${sy},${sz}],center=true);`;
  case 'sphere':return `scale([${fmt(sx/2)},${fmt(sy/2)},${fmt(sz/2)}]) sphere(1);`;
  case 'cylinder':return `scale([${sx},1,${sz}]) rotate([-90,0,0]) cylinder(h=${sy},r=.5,center=true);`;
  case 'cone':return `scale([${sx},1,${sz}]) rotate([-90,0,0]) cylinder(h=${sy},r1=.5,r2=0,center=true);`;
  case 'disc':return `scale([${sx},1,${sz}]) rotate([-90,0,0]) cylinder(h=${thin},r=.5,center=true);`;
  case 'plane':return `cube([${sx},${thin},${sz}],center=true);`;
  case 'torus':{const biggest=Math.max(sx,sz,1e-9),minor=sy/2,major=Math.max(biggest/2-minor,minor*.1);return `scale([${fmt(sx/biggest)},1,${fmt(sz/biggest)}]) rotate([-90,0,0]) rotate_extrude() translate([${fmt(major)},0,0]) circle(r=${fmt(minor)});`;}
  case 'capsule':{const radius=Math.max(sx,sz)/2,straight=Math.max(0,sy-2*radius);return `scale([${fmt(sx/(2*radius||1))},1,${fmt(sz/(2*radius||1))}]) hull(){translate([0,${fmt(straight/2)},0]) sphere(${fmt(radius)});translate([0,${fmt(-straight/2)},0]) sphere(${fmt(radius)});}`;}
  default:{const geometry=partGeometry(part,tube);if(!geometry)return null;const g=geometry.index?geometry:geometry;const p=g.getAttribute('position'),points:string[]=[];for(let i=0;i<p.count;i++)points.push(`[${fmt(p.getX(i))},${fmt(p.getY(i))},${fmt(p.getZ(i))}]`);
   const index=g.index?Array.from(g.index.array):Array.from({length:p.count},(_,i)=>i),faces:string[]=[];for(let t=0;t<index.length;t+=3)faces.push(`[${index[t]},${index[t+2]},${index[t+1]}]`);geometry.dispose();
   return `polyhedron(points=[${points.join(',')}],faces=[${faces.join(',')}]);`;}
 }
}

/** Several placed constructs under one root, arranged as the screen shows them (see exportPlacements), in the first
 * construct's real size. */
export function constructsToObject(constructs:readonly PlacedConstruct[],title:string,target:'mm'|'m'){
 const root=new THREE.Group();root.name=title;if(!constructs.length)return root;
 const placements=exportPlacements(constructs);
 root.scale.setScalar(TO_MM[(constructs[0].spec.units||'mm') as ConstructUnit]/(target==='m'?1000:1));
 constructs.forEach(({spec},index)=>{const {object}=constructToObject(spec,target);object.scale.setScalar(1);const holder=new THREE.Group();holder.applyMatrix4(placements[index]);holder.add(object);root.add(holder);});
 root.updateMatrixWorld(true);return root;
}
