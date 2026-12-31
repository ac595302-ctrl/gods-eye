import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {constructToCadQuery,constructsToCadQuery} from '../src/components/nodeEngine/cadQueryExport';
import {constructsToPrintSolid} from '../src/components/nodeEngine/manifoldExport';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// STEP export through a CadQuery script: exact B-rep solids (true fillets, smooth lofts) placed as the node
// builder places them. The script's structure is always checked; when GE_CADQUERY_PYTHON names a Python with
// CadQuery installed, the script is run for real and its STEP volume is compared with the watertight print solid.
const spec=nodeSceneSpecSchema.parse({version:1,title:'Bracket "kit"',summary:'x',space:'object',units:'cm',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],
 parts:[{id:'plate',label:'Plate',group:'g',shape:'box',size:[4,1,4],fillet:.2,at:[0,0,0],count:400,details:[]},
  {id:'bore',label:'Bore',group:'g',shape:'cylinder',size:[1.2,1.4,1.2],at:[0,0,0],cut:true,count:200,details:[]},
  {id:'post',label:'Post',group:'g',shape:'cylinder',size:[.8,3,.6],fillet:.1,at:[1.5,2,1.5],rotate:[0,30,0],mirror:'x',count:200,details:[]},
  {id:'knob',label:'Knob',group:'g',shape:'revolve',outline:[[0,0],[.5,0],[.5,.3],[.2,.6],[0,.6]],size:[1,1,1],at:[-1.5,.4,-1.5],count:200,details:[]},
  {id:'tab',label:'Tab',group:'g',shape:'extrude',outline:[[0,0],[1,0],[1,.5],[0,1]],size:[1,.3,1],at:[0,.6,-1.8],repeat:{times:2,move:[1.2,0,0]},count:200,details:[]},
  {id:'ball',label:'Ball',group:'g',shape:'sphere',size:[1,.6,.8],at:[-1.5,1.2,1.5],count:200,details:[]},
  {id:'arm',label:'Arm',group:'g',shape:'loft',size:[1,1,1],at:[0,0,0],capped:true,sections:[{center:[0,.5,1.5],across:[.3,0,0],up:[0,.3,0]},{center:[0,1.5,2.5],across:[.25,0,0],up:[0,.2,0]},{center:[0,2.5,2.8],across:[.2,0,0],up:[0,.15,0]}],count:200,details:[]},
  {id:'wire',label:'Wire',group:'g',shape:'path',path:[[-1.5,.6,-1.5],[-1,1.5,0],[-1.5,1.2,1.5]],size:[1,1,1],at:[0,0,0],count:50,details:[]},
  {id:'ring',label:'Ring',group:'g',shape:'torus',size:[1.4,.2,1.4],at:[1.5,3.2,1.5],count:200,details:[]},
  {id:'cap',label:'Cap',group:'g',shape:'capsule',size:[.4,1.2,.4],at:[-1.5,2,-1.5],count:200,details:[]},
  {id:'tip',label:'Tip',group:'g',shape:'cone',size:[.5,.6,.5],at:[1.5,.8,-1.5],count:200,details:[]}],
 points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'cm'}],layout:'as-built'}]});
const script=constructToCadQuery(spec);
assert.match(script,/^import cadquery as cq$/m);assert.match(script,/^from OCP\.gp import gp_Trsf$/m);assert.match(script,/^SCALE = 10 {2}# scene cm to millimetres$/m);
assert.match(script,/TITLE = "Bracket \\"kit\\""/,'the title is a safe Python string');
assert.match(script,/\.edges\(\)\.fillet\(0\.1998\)/,'the plate keeps a true fillet');
assert.match(script,/^cuts\.append\(moved\(shape_\d+, /m,'the bore is subtracted');
assert.match(script,/warped\(/,'scaled and mirrored copies use a general transform');
assert.equal((script.match(/  # tab$/gm)||[]).length,1,'a repeated part is built once and placed twice');
assert.equal((script.match(/^parts\.append/gm)||[]).length,1+2+1+2+1+1+1+1+1+1,'every placed copy of every solid part');
const two=constructsToCadQuery([{spec},{spec,offset:[10,0,0]}]);
assert.match(two,/c1_shape_0 = /,'two constructs keep separate shape names');assert.equal((two.match(/^result = parts\[0\]$/gm)||[]).length,1,'and one union');
console.log('cadquery script ok');

const python=process.env.GE_CADQUERY_PYTHON;
if(python&&existsSync(python)){
 const dir=mkdtempSync(join(tmpdir(),'ge-cq-'));
 try{
  writeFileSync(join(dir,'bracket.py'),script);
  const run=spawnSync(python,['bracket.py'],{cwd:dir,encoding:'utf8',timeout:300000});
  assert.equal(run.status,0,run.stdout+run.stderr);
  const step=readFileSync(join(dir,'Bracket-kit.step'),'utf8');assert.match(step,/^ISO-10303-21;/);assert.match(step,/MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS/);
  const volume=Number(/volume mm3: ([\d.]+)/.exec(run.stdout)?.[1]);
  const print=await constructsToPrintSolid([{spec}]);
  // Two independent kernels (OpenCascade B-rep, Manifold mesh) agree on the volume within tessellation error.
  assert.ok(Math.abs(volume-print.volume)/print.volume<.03,`STEP volume ${volume} vs watertight print ${print.volume.toFixed(1)} mm³`);
  // Same placement: the STEP solid's bounding box matches the print solid's (Z up in the STEP, Y up in the print).
  const box=spawnSync(python,['-c','import cadquery as cq;b=cq.importers.importStep("Bracket-kit.step").val().BoundingBox();print(b.xmin,b.xmax,b.ymin,b.ymax,b.zmin,b.zmax)'],{cwd:dir,encoding:'utf8'});
  const [xmin,xmax,ymin,ymax,zmin,zmax]=box.stdout.trim().split(/\s+/).map(Number),p=print.positions,range=(axis:number,sign=1)=>{let lo=Infinity,hi=-Infinity;for(let v=0;v<p.length/3;v++){lo=Math.min(lo,sign*p[v*3+axis]);hi=Math.max(hi,sign*p[v*3+axis]);}return [lo,hi];};
  const [px,py,pz]=[range(0),range(2,-1),range(1)];
  for(const [a,b,label] of [[[xmin,xmax],px,'x'],[[ymin,ymax],py,'y'],[[zmin,zmax],pz,'z']] as const)assert.ok(Math.abs(a[0]-b[0])<.6&&Math.abs(a[1]-b[1])<.6,`${label}: STEP [${a.map(v=>v.toFixed(2))}] vs print [${b.map(v=>v.toFixed(2))}]`);
  console.log(`cadquery run ok: STEP volume ${volume} mm³, print ${print.volume.toFixed(1)} mm³`);
 }finally{rmSync(dir,{recursive:true,force:true});}
}else console.log('cadquery run skipped (set GE_CADQUERY_PYTHON to a Python with CadQuery)');
console.log('nodeCadQueryExport ok');
