import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

const base={version:1,title:'Cap coverage',summary:'Synthetic test',space:'object',units:'mm',basis:{kind:'illustration',note:'Synthetic test'},groups:[{id:'g',label:'G'}],points:[],links:[],arrangements:[{id:'built',label:'Built',description:'As authored',axes:[{label:'mm'}],layout:'as-built'}]};
function inspect(depth:number,capped:boolean){
 const spec=nodeSceneSpecSchema.parse({...base,parts:[{id:'plate',label:'Plate',group:'g',shape:'loft',size:[20,20,depth],at:[0,0,0],count:4000,capped,details:[],sections:[{center:[0,0,-depth/2],across:[10,0,0],up:[0,10,0]},{center:[0,0,depth/2],across:[10,0,0],up:[0,10,0]}]}]});
 const scene=buildSceneFromSpec(spec,{sourceCoordinates:true}),f=scene.formations[0];assert.equal(f.positions.length/3,4000,'the requested node budget is unchanged');
 let caps=0,front=0,back=0;
 for(let i=0;i<4000;i++){
  const x=f.positions[i*3],y=f.positions[i*3+1],z=f.positions[i*3+2],nz=f.normals![i*3+2];
  if(Math.abs(Math.abs(z)-depth/2)<1e-5&&Math.abs(nz)>.99){caps++;if(z>0){front++;assert(nz>0);}else{back++;assert(nz<0);}assert(Math.hypot(x,y)<=10.001);}
 }
 return {caps,front,back,f,spec};
}
// Radius 10, depth .1: cap area 200π, side area 2π. The closed faces occupy 99% of the surface.
const thin=inspect(.1,true);assert(thin.caps>3600,`thin panel needs broad face coverage, got ${thin.caps}/4000`);assert(thin.front>1700&&thin.back>1700);
// Radius 10, depth 20: caps are one third of the total area. Blue-noise thinning may shift the share slightly.
const thick=inspect(20,true);assert(thick.caps>900&&thick.caps<1800,`thick cylinder cap share should follow area, got ${thick.caps}/4000`);
assert.equal(inspect(20,false).caps,0,'an open loft does not acquire invented end faces');
assert.deepEqual(buildSceneFromSpec(thin.spec,{sourceCoordinates:true}).formations[0].positions,thin.f.positions,'the same source remains deterministic');
console.log('Loft cap area, outward normals, unchanged budgets, open ends and deterministic rebuild pass.');
