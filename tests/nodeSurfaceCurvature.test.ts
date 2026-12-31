import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {composeBuiltConstructScenes} from '../src/shared/neuralSceneComposition';
import {fitScale} from '../src/components/nodeEngine/nodeScene';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// Exact surface curvature: every surface node carries the shape operator S of its part (dn = S dp). Checked
// independently by finite differences between neighbouring nodes: the change in normal between two close nodes must
// equal S times the step between them, for every shape kind, through rotation, repeat turns, mirrors and the view's fit.
const spec=nodeSceneSpecSchema.parse({version:1,title:'Curvature',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],points:[],links:[],
 arrangements:[{id:'built',label:'Built',description:'x',axes:[{label:'u'}],layout:'as-built'},{id:'apart',label:'Apart',description:'x',axes:[{label:'u'}],layout:'apart'}],
 parts:[
  {id:'ball',label:'Ball',group:'g',shape:'sphere',size:[2,2,2],at:[0,0,0],count:3000,details:[]},
  {id:'egg',label:'Egg',group:'g',shape:'sphere',size:[2,3,1.4],at:[4,0,0],rotate:[20,40,10],count:3000,details:[]},
  {id:'can',label:'Can',group:'g',shape:'cylinder',size:[2,3,1.5],at:[8,0,0],rotate:[0,0,30],count:3000,details:[]},
  {id:'cone',label:'Cone',group:'g',shape:'cone',size:[2,3,2],at:[12,0,0],count:3000,details:[]},
  {id:'ring',label:'Ring',group:'g',shape:'torus',size:[4,1,4],at:[0,6,0],rotate:[90,0,0],count:4000,details:[]},
  {id:'oval-ring',label:'Oval ring',group:'g',shape:'torus',size:[5,1,2],at:[16,6,0],rotate:[25,35,15],count:4000,details:[]},
  {id:'pill',label:'Pill',group:'g',shape:'capsule',size:[1.4,4,1.4],at:[4,6,0],count:3000,details:[]},
  {id:'phone',label:'Phone',group:'g',shape:'box',size:[3,1,5],fillet:.4,at:[8,6,0],count:5000,details:[]},
  {id:'vase',label:'Vase',group:'g',shape:'revolve',outline:[[0,0],[1.5,0],[1.8,1.5],[1.2,3],[0,3]],size:[1,1,1],at:[12,6,0],count:4000,details:[]},
  {id:'arm',label:'Arm',group:'g',shape:'loft',sections:[{center:[0,12,-2],across:[1,0,0],up:[0,.8,0]},{center:[0,12.3,0],across:[1.3,0,0],up:[0,1,0]},{center:[0,12,2],across:[.8,0,0],up:[0,.7,0]}],size:[1,1,1],at:[0,0,0],count:4000,details:[]},
  {id:'blade',label:'Blade',group:'g',shape:'capsule',size:[.8,3,.6],at:[6,12,0],rotate:[0,0,25],repeat:{times:3,move:[0,0,2],turn:[0,40,0]},mirror:'x',count:2000,details:[]},
 ]});
const scene=buildSceneFromSpec(spec);
function check(view:typeof scene.formations[number],label:string){
 const p=view.positions,n=view.normals!,S=view.shape!.map(value=>value*(view.shapeScale??1)),owner=scene.cloud!.part,count=p.length/3,residual=new Map<number,number[]>(),signal=new Map<number,number[]>();
 assert.equal(S.length,count*6,`${label}: one shape operator per node`);
 // Brute-force near neighbours within each part copy (counts are small).
 const byOwner=new Map<number,number[]>();for(let i=0;i<count;i++){const list=byOwner.get(owner[i])||[];list.push(i);byOwner.set(owner[i],list);}
 for(const [part,list] of byOwner){
  for(let a=0;a<list.length;a+=7){const i=list[a];let best=-1,bestD=Infinity;
   for(const j of list){if(j===i)continue;const d=(p[j*3]-p[i*3])**2+(p[j*3+1]-p[i*3+1])**2+(p[j*3+2]-p[i*3+2])**2;if(d<bestD){bestD=d;best=j;}}
   if(best<0)continue;const dp=[0,1,2].map(k=>p[best*3+k]-p[i*3+k]),dn=[0,1,2].map(k=>n[best*3+k]-n[i*3+k]);
   if(n[i*3]*n[best*3]+n[i*3+1]*n[best*3+1]+n[i*3+2]*n[best*3+2]<.97)continue;// across a crease (a cap edge)
   const m=(o:number)=>[[S[o],S[o+3],S[o+4]],[S[o+3],S[o+1],S[o+5]],[S[o+4],S[o+5],S[o+2]]],A=m(i*6),B=m(best*6);
   const predicted=[0,1,2].map(r=>[0,1,2].reduce((sum,c)=>sum+(A[r][c]+B[r][c])/2*dp[c],0)),length=Math.hypot(...dp);
   (residual.get(part)||residual.set(part,[]).get(part)!).push(Math.hypot(...[0,1,2].map(k=>dn[k]-predicted[k]))/length);
   (signal.get(part)||signal.set(part,[]).get(part)!).push(Math.hypot(...dn)/length);
  }
 }
 const median=(values:number[])=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
 for(const [part,values] of residual){const id=scene.cloud!.parts[part].id,curl=median(signal.get(part)!),error=median(values);
  // Flat faces of the rounded box dominate its median, so allow its residual against its curved edges' scale.
  assert.ok(error<Math.max(.12*curl,.02*Math.abs(curl)+1e-3),`${label} ${id}: dn − S·dp is ${error.toFixed(4)} per unit, against a turning rate of ${curl.toFixed(4)}`);}
}
check(scene.formations[0],'as-built');check(scene.formations[1],'apart');
// The view fit scales curvature: a radius-1 sphere's shape operator has trace 2 in model units, and 2/k on
// screen when the view is scaled by k.
{const raw=buildSceneFromSpec(spec,{sourceCoordinates:true}),i=raw.cloud!.part.findIndex(owner=>raw.cloud!.parts[owner].id.startsWith('ball#'));
 const trace=(view:typeof raw.formations[number])=>(view.shape![i*6]+view.shape![i*6+1]+view.shape![i*6+2])*(view.shapeScale??1),k=fitScale(raw.formations[0].positions,2.6);
 assert.ok(Math.abs(trace(raw.formations[0])-2)<1e-3,`unit sphere trace ${trace(raw.formations[0]).toFixed(4)}`);
 assert.ok(Math.abs(trace(scene.formations[0])-2/k)<1e-3*2/k,`fitted view trace ${trace(scene.formations[0]).toFixed(4)} vs ${(2/k).toFixed(4)}`);
 assert.equal(scene.formations[0].shape,scene.formations[1].shape,'views share one curvature array');}
// Composition (two placed constructs) keeps curvature (scaled by 1/s) and interior culling.
{const composed=composeBuiltConstructScenes([{construct:{constructId:'a',label:'A',visible:true,offset:[0,0,0],scale:1} as any,scene},{construct:{constructId:'b',label:'B',visible:true,offset:[5,0,0],scale:2} as any,scene}],'Two');
 assert.ok(composed&&composed.formations[0].shape,'composed scene keeps curvature');const n=scene.formations[0].positions.length/3,S=composed!.formations[0].shape!,T=scene.formations[0].shape!.map(value=>value*(scene.formations[0].shapeScale??1));
 assert.ok(Math.abs(S[n*6]-T[0]/2)<1e-6&&Math.abs(S[0]-T[0])<1e-6,'the second construct, drawn twice as large, curves half as fast');}
console.log('nodeSurfaceCurvature ok');
