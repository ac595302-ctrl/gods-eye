import assert from 'node:assert/strict';
import * as THREE from 'three';
import {nodeSceneSpecSchema,type NodeSceneSpec} from '../src/shared/nodeSceneSpec';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {constructToObject} from '../src/components/nodeEngine/exportConstruct';
import {assemblyTransform,placeInAssembly,toAssembly,toScene} from '../src/components/nodeEngine/assemblies';

// Owner, 25 Nov 2026: a real Build of two people put both bodies, hair caps and ears at the same spot, because the
// model moved each person with `at` and lofts ignore `at`. An assembly places a group of parts as one: the same person,
// written once in its own coordinates, lands where its assembly says, lofts and paths included.
const torso=(id:string,assembly:string)=>({id,label:'Torso',group:'cloth',shape:'loft' as const,assembly,size:[1,1,1],at:[0,0,0],count:3000,capped:true,
 sections:[[-300,180],[-150,220],[-40,120]].map(([y,w])=>({center:[0,y,0],across:[w,0,0],up:[0,0,w*.55]}))});
const spec=nodeSceneSpecSchema.parse({version:1,title:'Two figures',summary:'Two figures side by side.',space:'object',units:'mm',
 basis:{kind:'illustration',note:'Test figures.'},groups:[{id:'cloth',label:'Cloth',color:'#334455',material:'matte'},{id:'skin',label:'Skin',color:'#c8957a',material:'skin'}],
 assemblies:[{id:'left',label:'Left person',at:[-260,0,0]},{id:'right',label:'Right person',at:[260,0,0],rotate:[0,-20,0]}],
 parts:[torso('torso-left','left'),torso('torso-right','right'),
  {id:'head-left',label:'Head',group:'skin',shape:'sphere',assembly:'left',size:[150,220,180],at:[0,40,0],count:2000},
  // A ball half sunk into the left torso's front: interior culling must hide the sunk half inside its assembly.
  {id:'inner',label:'Half-sunk ball',group:'skin',shape:'sphere',assembly:'left',size:[60,60,60],at:[0,-180,118],count:600},
  {id:'loose',label:'Loose loft',group:'cloth',shape:'loft',size:[1,1,1],at:[999,999,999],count:300,sections:[{center:[0,500,0],across:[30,0,0],up:[0,0,30]},{center:[0,560,0],across:[30,0,0],up:[0,0,30]}]}],
 strokes:[{id:'chain',label:'Chain',group:'cloth',assembly:'right',path:[[-40,-60,90],[40,-60,90]]}],
 arrangements:[{id:'built',label:'Built',description:'As built.',axes:[{label:'Shape'}],layout:'as-built'}]}) as NodeSceneSpec;

// Unknown assembly ids are refused.
assert.equal(nodeSceneSpecSchema.safeParse({...spec,parts:[{...spec.parts[0],assembly:'nobody'}]}).success,false);

const scene=buildSceneFromSpec(spec,{sourceCoordinates:true}),view=scene.formations[0],owners=scene.cloud!.parts;
const span=(id:string)=>{let low=Infinity,high=-Infinity,count=0;for(let index=0;index<scene.cloud!.part.length;index++){if(!owners[scene.cloud!.part[index]].id.startsWith(id+'#')&&owners[scene.cloud!.part[index]].id!==id)continue;const x=view.positions[index*3];low=Math.min(low,x);high=Math.max(high,x);count++;}return {low,high,mid:(low+high)/2,count};};
const left=span('torso-left'),right=span('torso-right');
assert.ok(Math.abs(left.mid+260)<15,`the left torso sits at its assembly (${left.mid.toFixed(0)})`);
assert.ok(Math.abs(right.mid-260)<25,`the right torso sits at its assembly (${right.mid.toFixed(0)})`);
assert.ok(left.high<right.low,'the two people do not overlap');
assert.ok(Math.abs(span('head-left').mid+260)<10,'the head moves with its person');
assert.ok(Math.abs(span('loose').mid)<5,'a loft outside any assembly keeps its absolute coordinates (at is not applied)');
const chain=span('chain');assert.ok(chain.low>150&&chain.high<370,'a stroke moves with its assembly');
// Interior culling inside an assembly: the core inside the left torso is hidden in the as-built view.
const hidden=view.hidden!;let core=0,coreHidden=0;
for(let index=0;index<scene.cloud!.part.length;index++)if(owners[scene.cloud!.part[index]].id.startsWith('inner#')){core++;if(hidden[index])coreHidden++;}
assert.ok(core>0&&coreHidden>core*.2&&coreHidden<core*.8,`the sunk half of a part is hidden inside its own assembly (${coreHidden}/${core})`);
// The right person is turned 20 degrees about Y: the average facing of its torso's front turns with it.
const facing=(id:string)=>{let nx=0,nz=0;for(let index=0;index<scene.cloud!.part.length;index++)if(owners[scene.cloud!.part[index]].id.startsWith(id+'#')&&view.normals![index*3+2]>.3){nx+=view.normals![index*3];nz+=view.normals![index*3+2];}return Math.atan2(nx,nz)*180/Math.PI;};
assert.ok(Math.abs(facing('torso-left'))<3,`unturned front faces +Z (${facing('torso-left').toFixed(1)}°)`);
// (A one-sided filter on the turned normals reads short of the full 20°; the exact turn is checked below.)
assert.ok(facing('torso-right')<-8,`turned assembly turns its normals (${facing('torso-right').toFixed(1)}°)`);
{const position=[0,0,0],normal=[0,0,1],shape=[1/50,1/50,0,0,0,0];placeInAssembly(assemblyTransform({id:'r',label:'R',at:[260,0,0],rotate:[0,-20,0],scale:2}),position,normal,shape);
 assert.ok(Math.abs(normal[0]+Math.sin(20*Math.PI/180))<1e-9&&Math.abs(normal[2]-Math.cos(20*Math.PI/180))<1e-9,'a normal turns exactly with its assembly');
 assert.ok(Math.abs(position[0]-260)<1e-9,'the origin lands at the assembly position');
 // A sphere of radius 50 scaled by 2 has curvature 1/100 in every tangent direction; turning keeps it.
 assert.ok(Math.abs(shape[1]-1/100)<1e-9&&Math.abs(shape[0]+shape[2]-1/100)<1e-9,'curvature scales and turns');}

// The transform and its inverse agree.
const t=assemblyTransform({id:'a',label:'A',at:[10,20,30],rotate:[15,-40,70],scale:2});
const back=toAssembly(t,toScene(t,[3,-4,5]));assert.ok(back.every((value,i)=>Math.abs(value-[3,-4,5][i])<1e-9));

// Exports place assembly members as the screen does.
const exported=constructToObject(spec),box=(name:string)=>{const found=exported.object.getObjectByName(name)!;return new THREE.Box3().setFromObject(found);};
exported.object.scale.setScalar(1);exported.object.updateMatrixWorld(true);
const leftBox=box('torso-left'),rightBox=box('torso-right');
assert.ok(Math.abs((leftBox.min.x+leftBox.max.x)/2+260)<15&&Math.abs((rightBox.min.x+rightBox.max.x)/2-260)<25,'exported torsos sit at their assemblies');
console.log('assemblies: lofts, primitives and strokes move with their group; culling and exports agree');
