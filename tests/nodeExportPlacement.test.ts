import assert from 'node:assert/strict';
import * as THREE from 'three';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {constructToOpenScad,constructsToObject,exportPlacements} from '../src/components/nodeEngine/exportConstruct';
import {constructsToCadQuery} from '../src/components/nodeEngine/cadQueryExport';
import {constructsToPrintSolid} from '../src/components/nodeEngine/manifoldExport';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// Several constructs in one scene are exported as the screen arranges them. On screen each construct is first fitted
// to the room (shown = (p − centre) × fit), then scaled and moved by its own scale and offset, which are in fitted
// screen units. Expected values here are worked out by hand from that rule, not from the exporter.
const cube=(units:'mm'|'m',side:number)=>nodeSceneSpecSchema.parse({version:1,title:'Cube',summary:'x',space:'object',units,basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],points:[],links:[],
 arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'u'}],layout:'as-built'}],
 parts:[{id:'cube',label:'Cube',group:'g',shape:'box',size:[side,side,side],at:[0,0,0],count:600,details:[]}]});

// 1. The matrices, from given fits. A: fit 0.26 around (5, 0, 0), not moved. B: fit 0.13 around (0, 10, 0), twice as
// large on screen, 3.2 screen units to the right. B is drawn at 0.13 × 2 = 0.26 screen units per spec unit, the same as
// A, so its factor is 1; its centre is shown 3.2 screen units from A's, which is 3.2 ÷ 0.26 = 12.3077 of A's units.
{const [a,b]=exportPlacements([{spec:cube('mm',10),fit:{scale:.26,centre:[5,0,0]}},{spec:cube('mm',10),fit:{scale:.13,centre:[0,10,0]},offset:[3.2,0,0],scale:2}]);
 assert.ok(a.equals(new THREE.Matrix4()),'the first construct is exported exactly as written');
 const centre=new THREE.Vector3(0,10,0).applyMatrix4(b),corner=new THREE.Vector3(1,10,0).applyMatrix4(b);
 assert.ok(Math.abs(centre.x-(5+3.2/.26))<1e-9&&Math.abs(centre.y)<1e-9&&Math.abs(centre.z)<1e-9,`B's centre lands 12.3077 beside A's (${centre.toArray().map(v=>v.toFixed(4)).join(', ')})`);
 assert.ok(Math.abs(corner.x-centre.x-1)<1e-9,'and B keeps the size the screen shows it at');
 assert.ok(exportPlacements([{spec:cube('mm',10),offset:[9,9,9],scale:3}])[0].equals(new THREE.Matrix4()),'one construct alone ignores its screen offset and scale');}

// 2. Two 10 mm cubes at the default second place (3.2 screen units to the right). A 10 mm cube is fitted at
// 2.6 ÷ 10 = 0.26, so the second cube is 3.2 ÷ 0.26 = 12.31 mm away: a 2.31 mm gap, two solids, 2,000 mm³, and a box
// 22.31 mm wide. (Read as millimetres, the offset fused them into one 13.2 mm block of 1,320 mm³.)
{const spec=cube('mm',10),fit=buildSceneFromSpec(spec).formations[0].fit!;
 assert.ok(Math.abs(fit.scale-.26)<1e-6&&fit.centre.every(value=>Math.abs(value)<1e-6),'a built scene records how it was fitted');
 for(const [label,constructs] of [['fit from the built scene',[{spec,fit},{spec,fit,offset:[3.2,0,0]}]],['fit estimated by the exporter',[{spec},{spec,offset:[3.2,0,0]}]]] as const){
  const solid=await constructsToPrintSolid(constructs);let low=Infinity,high=-Infinity;
  for(let i=0;i<solid.positions.length;i+=3){low=Math.min(low,solid.positions[i]);high=Math.max(high,solid.positions[i]);}
  assert.ok(Math.abs(solid.volume-2000)<2,`${label}: two separate cubes, ${solid.volume.toFixed(1)} mm³`);
  assert.ok(Math.abs(high-low-(10+3.2/.26))<.05,`${label}: ${(high-low).toFixed(3)} mm wide`);}
 // The mesh files (STL shells, OBJ, GLB) use the same placement.
 const root=constructsToObject([{spec,fit},{spec,fit,offset:[3.2,0,0]}],'Two','mm'),box=new THREE.Box3().setFromObject(root),size=box.getSize(new THREE.Vector3());
 assert.ok(Math.abs(size.x-(10+3.2/.26))<1e-3&&Math.abs(size.y-10)<1e-3,`mesh export is ${size.x.toFixed(3)} mm wide`);}

// 3. Units. A 10 mm cube and a 0.01 m cube are the same real size and are drawn the same size, 3.2 screen units apart.
// The script has one SCALE, the first construct's (1 for millimetres); the second cube's own matrix carries the factor
// 1000 from metres. (Before, the second was written at 0.01 mm.) The watertight solid agrees: 2,000 mm³.
{const mm=cube('mm',10),m=cube('m',.01),script=constructsToCadQuery([{spec:mm},{spec:m,offset:[3.2,0,0]}]);
 assert.equal((script.match(/^SCALE = 1  # /gm)||[]).length,1,'one scale, the first construct\'s');
 const row=/c1_shape_0, \[\[([-\d.e]+), 0, 0, ([-\d.e]+)\]/.exec(script);assert.ok(row,'the second construct is placed by its own matrix');
 assert.ok(Math.abs(Number(row![1])-1000)<1e-3,`metres to the first construct's millimetres (${row![1]})`);assert.ok(Math.abs(Number(row![2])-3.2/.26)<1e-3,`and 12.31 mm to the right (${row![2]})`);
 const solid=await constructsToPrintSolid([{spec:mm},{spec:m,offset:[3.2,0,0]}]);assert.ok(Math.abs(solid.volume-2000)<2,`mixed units: ${solid.volume.toFixed(1)} mm³`);}

// 4. OpenSCAD: a placed construct is wrapped in its matrix, in the first construct's units; one alone is unchanged.
{const spec=cube('mm',10),[,second]=exportPlacements([{spec},{spec,offset:[3.2,0,0]}]);
 assert.match(constructToOpenScad(spec,{matrix:second,toMm:1}),/rotate\(\[90,0,0\]\) scale\(1\) multmatrix\(\[\[1,0,0,12\.30769\]/);
 assert.doesNotMatch(constructToOpenScad(spec),/multmatrix\(\[\[1,0,0,12/);}
// 5. The print solid is made in short steps: it says how far it is, it can be stopped, and the result is the same
// solid as one large union. 800 separate balls (400 repeats, mirrored) have 800 times the volume of one.
{const balls=(times:number,mirror:boolean)=>nodeSceneSpecSchema.parse({version:1,title:'Balls',summary:'x',space:'object',units:'mm',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],points:[],links:[],
  arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'u'}],layout:'as-built'}],
  parts:[{id:'ball',label:'Ball',group:'g',shape:'sphere',size:[4,4,4],at:[10,0,0],count:100,...(times>1?{repeat:{times,move:[0,6,0]}}:{}),...(mirror?{mirror:'x'}:{}),details:[]}]});
 const one=(await constructsToPrintSolid([{spec:balls(1,false)}])).volume,messages:string[]=[];
 const all=await constructsToPrintSolid([{spec:balls(400,true)}],{onProgress:message=>messages.push(message)});
 assert.ok(Math.abs(all.volume-800*one)<800*one*1e-4,`800 balls: ${all.volume.toFixed(1)} mm³ against ${(800*one).toFixed(1)}`);
 assert.ok(messages.some(message=>/^(Making solids|Joining parts): \d+ of \d+$/.test(message)),`progress was reported (${messages.length} messages)`);
 const stopped=new AbortController();stopped.abort();
 await assert.rejects(constructsToPrintSolid([{spec:balls(400,true)}],{signal:stopped.signal}),'a stop before the start ends it');
 const midway=new AbortController();let heard=0;
 await assert.rejects(constructsToPrintSolid([{spec:balls(400,true)}],{signal:midway.signal,onProgress:()=>{if(++heard===3)midway.abort();}}),'a stop during the work ends it');
 assert.ok(heard>=3&&heard<messages.length,`the stopped run did less work (${heard} steps against ${messages.length})`);}
console.log('nodeExportPlacement ok');
