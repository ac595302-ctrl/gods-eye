import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {constructsToPrintSolid,printSolidTo3mf,printSolidToStl,type PrintSolid} from '../src/components/nodeEngine/manifoldExport';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// Watertight print export: one closed, outward-facing solid per construct, real holes from cut parts, exact
// volumes in millimetres, and well-formed STL and 3MF files.
const base={version:1,summary:'x',space:'object',basis:{kind:'illustration',note:'x'},points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'mm'}],layout:'as-built'}]};
const make=(title:string,units:string,groups:unknown[],parts:unknown[])=>nodeSceneSpecSchema.parse({...base,title,units,groups,parts});
/** Every directed edge appears once and its reverse appears once: closed, consistently oriented, two-manifold. */
function watertight(solid:PrintSolid){
 const edges=new Map<string,number>(),t=solid.triangles;
 for(let i=0;i<t.length;i+=3)for(const [a,b] of [[t[i],t[i+1]],[t[i+1],t[i+2]],[t[i+2],t[i]]]){const key=`${a},${b}`;edges.set(key,(edges.get(key)||0)+1);}
 for(const [key,count] of edges){const [a,b]=key.split(',');if(count!==1||edges.get(`${b},${a}`)!==1)return false;}
 return true;
}

// A 40 × 10 × 40 mm plate with a 12 mm bore through it.
{
 const plate=make('Plate','mm',[{id:'steel',label:'Steel',color:'#8899aa'}],[{id:'plate',label:'Plate',group:'steel',shape:'box',size:[40,10,40],fillet:1,at:[0,0,0],count:4000,details:[]},
  {id:'bore',label:'Bore',group:'steel',shape:'cylinder',size:[12,14,12],at:[0,0,0],cut:true,count:2000,details:[]}]);
 const solid=await constructsToPrintSolid([{spec:plate}]);
 // A rounded box loses (4 − π) r² per unit of edge length and (8 − 4π/3) r³ at the corners.
 const r=1,edges=4*(40-2*r)+4*(10-2*r)+4*(40-2*r),box=40*10*40-(4-Math.PI)*r*r*edges/4-(8-4*Math.PI/3)*r**3,exact=box-Math.PI*36*10;
 assert.ok(Math.abs(solid.volume-exact)/exact<.01,`plate volume ${solid.volume.toFixed(1)} vs ${exact.toFixed(1)} mm³`);
 assert.ok(watertight(solid),'the plate is one watertight solid');
 // The hole is real: the plate's centre column has no material.
 let insideBore=0;for(let v=0;v<solid.positions.length/3;v++)if(Math.hypot(solid.positions[v*3],solid.positions[v*3+2])<5.9)insideBore++;
 assert.equal(insideBore,0,'no vertex inside the bore');
 const stl=new DataView(printSolidToStl(solid,'Plate'));assert.equal(stl.getUint32(80,true),solid.triangles.length/3);assert.equal(stl.byteLength,84+50*solid.triangles.length/3);
 console.log('plate with bore ok');
}

// Repeats, mirror, a loft, a torus, a revolve and a tube in centimetres: one solid, scaled to millimetres.
{
 const spec=make('Mixed','cm',[{id:'g',label:'G',color:'#c0392b'},{id:'h',label:'H',color:'#2e86c1'}],[
  {id:'block',label:'Block',group:'g',shape:'box',size:[2,1,.5],at:[3,1,0],rotate:[20,30,40],repeat:{times:3,move:[0,0,4],turn:[0,15,0]},mirror:'x',count:300,details:[]},
  {id:'hull',label:'Hull',group:'h',shape:'loft',size:[1,1,1],at:[0,0,0],sections:[{center:[0,0,-6],across:[1,0,0],up:[0,.6,0]},{center:[0,0,-3],across:[1.4,0,0],up:[0,.8,0]},{center:[0,.5,0],across:[.6,0,0],up:[0,.4,0]}],count:300,details:[]},
  {id:'ring',label:'Ring',group:'g',shape:'torus',size:[3,.4,3],at:[0,4,0],rotate:[90,0,0],count:300,details:[]},
  {id:'knob',label:'Knob',group:'h',shape:'revolve',outline:[[0,0],[1,0],[1,.5],[.4,1],[0,1]],size:[1,1,1],at:[0,-3,0],count:300,details:[]},
  {id:'cable',label:'Cable',group:'g',shape:'path',path:[[0,-3,0],[2,-4,1],[4,-3,2]],size:[1,1,1],at:[0,0,0],count:100,details:[]}]);
 const solid=await constructsToPrintSolid([{spec}]);
 assert.ok(watertight(solid),'mixed construct is watertight');assert.ok(solid.volume>0,'faces outward');
 assert.deepEqual(solid.skipped,[],'every part made it into the solid');
 assert.equal(solid.colours.length,2,'both group colours survive the union');
 const extent=[0,1,2].map(axis=>{let lo=Infinity,hi=-Infinity;for(let v=0;v<solid.positions.length/3;v++){lo=Math.min(lo,solid.positions[v*3+axis]);hi=Math.max(hi,solid.positions[v*3+axis]);}return hi-lo;});
 assert.ok(extent[2]>100&&extent[2]<200,`centimetres become millimetres (depth ${extent[2].toFixed(1)} mm)`);
 // Two constructs side by side merge into one print.
 const two=await constructsToPrintSolid([{spec},{spec,offset:[30,0,0]}]);assert.ok(Math.abs(two.volume-2*solid.volume)/solid.volume<.001,'two separated copies have twice the volume');
 const dir=mkdtempSync(join(tmpdir(),'ge-3mf-')),file=join(dir,'mixed.3mf');
 try{writeFileSync(file,new Uint8Array(printSolidTo3mf(solid,'Mixed & <test>')));const check=spawnSync('unzip',['-t',file],{encoding:'utf8'});assert.equal(check.status,0,check.stdout+check.stderr);
  const model=spawnSync('unzip',['-p',file,'3D/3dmodel.model'],{encoding:'utf8'}).stdout;assert.match(model,/unit="millimeter"/);assert.match(model,/Mixed &amp; &lt;test&gt;/);assert.match(model,/displaycolor="#C0392BFF"/);
  assert.equal((model.match(/<triangle /g)||[]).length,solid.triangles.length/3);}
 finally{rmSync(dir,{recursive:true,force:true});}
 console.log('mixed construct ok');
}

// Limits are explicit, not silent.
{
 const many=make('Many','mm',[{id:'g',label:'G'}],[{id:'tile',label:'Tile',group:'g',shape:'box',size:[1,1,1],at:[0,0,0],repeat:{times:400,move:[2,0,0]},count:2,details:[]},{id:'tile2',label:'Tile',group:'g',shape:'box',size:[1,1,1],at:[0,3,0],repeat:{times:400,move:[2,0,0]},mirror:'z',count:2,details:[]},
  ...Array.from({length:12},(_,i)=>({id:`t${i}`,label:'T',group:'g',shape:'box',size:[1,1,1],at:[0,6+i*2,0],repeat:{times:300,move:[2,0,0]},count:2,details:[]}))]);
 await assert.rejects(constructsToPrintSolid([{spec:many}]),/limited to 4000/);
 const flat=make('Flat','mm',[{id:'g',label:'G'}],[{id:'sheet',label:'Sheet',group:'g',shape:'plane',size:[5,1,5],at:[0,0,0],count:20,details:[]}]);
 await assert.rejects(constructsToPrintSolid([{spec:flat}]),/no closed solid parts/);
 console.log('print limits ok');
}
console.log('nodeManifoldExport ok');
