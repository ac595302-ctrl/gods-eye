import assert from 'node:assert/strict';
import {canOcclude,insideSolid,toPartFrame,unrotate,buriedPoints} from '../src/components/nodeEngine/interiorCulling';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {turbofanSpec} from '../src/components/nodeEngine/translators/turbofanSpec';

// Points buried where one part pierces another are hidden in the as-built view only; parts wholly inside
// another (engine internals) are kept; exploded views show everything.
const part=(shape:string,size:number[],at=[0,0,0],rotate?:number[])=>({id:shape,label:shape,group:'g',shape,size,at,...(rotate?{rotate}:{}),count:400,details:[]}) as any;

// unrotate inverts the builder's X-then-Y-then-Z turn.
{
 const turn=[30,-50,70],v:[number,number,number]=[.3,-1.2,2.5],[ax,ay,az]=turn.map(d=>d*Math.PI/180);
 let [x,y,z]=v;let y1=y*Math.cos(ax)-z*Math.sin(ax),z1=y*Math.sin(ax)+z*Math.cos(ax),x1=x*Math.cos(ay)+z1*Math.sin(ay);z1=-x*Math.sin(ay)+z1*Math.cos(ay);const x2=x1*Math.cos(az)-y1*Math.sin(az);y1=x1*Math.sin(az)+y1*Math.cos(az);
 const back=unrotate([x2,y1,z1],turn);back.forEach((value,axis)=>assert.ok(Math.abs(value-v[axis])<1e-9,'round trip'));
}
// Inside tests per shape (part frame), with a surface margin.
assert.ok(insideSolid(part('box',[2,2,2]),[0,0,0],.01)&&!insideSolid(part('box',[2,2,2]),[.999,0,0],.01),'box');
assert.ok(insideSolid(part('sphere',[2,4,2]),[0,1.8,0],.01)&&!insideSolid(part('sphere',[2,4,2]),[.9,1.5,0],.01),'ellipsoid');
assert.ok(insideSolid(part('cylinder',[2,4,2]),[.5,1.9,0],.01)&&!insideSolid(part('cylinder',[2,4,2]),[0,2.1,0],.01),'cylinder');
assert.ok(insideSolid(part('capsule',[2,6,2]),[0,2.8,0],.01)&&!insideSolid(part('capsule',[2,6,2]),[.8,2.8,0],.01),'capsule end cap');
assert.ok(insideSolid(part('torus',[4,1,4]),[1.5,0,0],.01)&&!insideSolid(part('torus',[4,1,4]),[0,0,0],.01),'torus tube, not its hole');
assert.ok(insideSolid(part('cone',[2,2,2]),[0,-.9,0],.01)&&!insideSolid(part('cone',[2,2,2]),[.6,.5,0],.01),'cone narrows toward its tip');
{
 const sloped = {...part('loft',[8,8,8]),capped:true,sections:[
   {center:[0,0,0],across:[4,0,0],up:[0,3,4]},
   {center:[0,8,0],across:[4,0,0],up:[0,3,4]},
 ]};
 assert.ok(insideSolid(sloped,[0,3,3],.01),'a point between the actual sloped cap planes is inside');
 assert.ok(!insideSolid(sloped,[0,1,3],.01),'the sloped hairline must not erase exposed forehead in front of its cap');
 assert.ok(!insideSolid(sloped,[0,2.25,3],.01),'a point on the cap is not safely inside');
 assert.equal(canOcclude({...sloped,capped:false}),false,'an open skin cannot erase other geometry');
}
// Placement is undone: a rotated, moved box.
{const box=part('box',[4,1,1],[10,0,0],[0,0,90]);const occluder={part:box,copy:0,flipAxis:-1,move:[0,0,0],turn:[0,0,0],low:[0,0,0],high:[0,0,0],owner:0} as any;
 assert.ok(insideSolid(box,toPartFrame([10,1.5,0],occluder),.01),'turned upright about Z');assert.ok(!insideSolid(box,toPartFrame([11.5,0,0],occluder),.01));}

// Piercing versus enclosed: a finger entering a palm loses its buried part; a fan wholly inside a casing stays.
{
 const occluder={part:part('box',[4,4,4]),copy:0,flipAxis:-1,move:[0,0,0],turn:[0,0,0],low:[-2,-2,-2],high:[2,2,2],owner:0} as any;
 const positions=[0,0,0, 1,0,0, 3,0,0, 4,0,0, /* finger: 2 inside, 2 outside */ .5,.5,.5, -.5,-.5,-.5 /* fan: wholly inside */];
 const owners=[1,1,1,1,2,2];
 assert.deepEqual([...buriedPoints(positions,owners,[occluder])],[1,1,0,0,0,0]);
}

// Real scene: the turbofan keeps its internals in every view; as-built hides only piercing overlaps.
{
 const scene=buildSceneFromSpec(turbofanSpec());const asBuilt=scene.formations.find(f=>f.id===scene.formations[0].id)!;
 const apart=scene.formations.find((_,index)=>index>0&&!scene.formations[index].hidden);
 assert.ok(asBuilt.hidden,'as-built hides buried points');assert.ok(apart,'other views hide nothing');
 const hidden=asBuilt.hidden!.reduce((sum,value)=>sum+value,0),fanParts=new Set(scene.cloud!.parts.map((p,index)=>p.id.startsWith('fan-')?index:-1).filter(index=>index>=0));
 let fanHidden=0;scene.cloud!.part.forEach((owner,index)=>{if(fanParts.has(owner)&&asBuilt.hidden![index])fanHidden++;});
 assert.equal(fanHidden,0,'fan blades inside the nacelle are internal structure, never hidden');
 assert.ok(hidden>0&&hidden<scene.cloud!.part.length*.4,`a bounded share is hidden (${hidden})`);
}
console.log('nodeInteriorCulling ok');

// Crisp outlines: boxes get dots along their 12 edges, cylinders along both rims, within 15% of the part.
{
 const {primitiveEdgePoints}=await import('../src/components/nodeEngine/buildSceneFromSpec');
 const box=primitiveEdgePoints({id:'bar',label:'bar',group:'g',shape:'box',size:[1.5,.22,.16],at:[0,0,0],count:400,details:[]} as any,400);
 const boxCount=box.position.length/3;assert.ok(boxCount>=24&&boxCount<=60,`box edge dots bounded (${boxCount})`);
 for(let i=0;i<box.position.length;i+=3){const onEdges=[Math.abs(box.position[i])>.749,Math.abs(box.position[i+1])>.109,Math.abs(box.position[i+2])>.079].filter(Boolean).length;assert.ok(onEdges>=2,'every dot lies on an edge (two faces meet)');}
 const coin=primitiveEdgePoints({id:'face',label:'face',group:'g',shape:'cylinder',size:[2.4,.45,2.4],at:[0,0,0],count:3000,details:[]} as any,3000);
 const rim=coin.position.length/3;assert.ok(rim>=16&&rim<=450,`cylinder rim dots bounded (${rim})`);
 for(let i=0;i<coin.position.length;i+=3){assert.ok(Math.abs(Math.hypot(coin.position[i],coin.position[i+2])-1.2)<1e-9&&Math.abs(Math.abs(coin.position[i+1])-.225)<1e-9,'on a rim');}
 assert.equal(primitiveEdgePoints({id:'s',label:'s',group:'g',shape:'sphere',size:[1,1,1],at:[0,0,0],count:400,details:[]} as any,400).position.length,0,'spheres have no edges');
 console.log('primitive edges ok');
}

// Lofts are occluders too: a finger capsule entering a lofted palm hides only its buried end.
{
 const palm={id:'palm',label:'Palm',group:'skin',shape:'loft',size:[1,1,1],at:[99,99,99],count:4000,details:[],capped:true,
  sections:[{center:[0,0,0],across:[4,0,0],up:[0,0,1.2]},{center:[0,4,0],across:[4.2,0,0],up:[0,0,1.3]},{center:[0,8,0],across:[4,0,0],up:[0,0,1.1]}]} as any;
 assert.ok(insideSolid(palm,toPartFrame([0,4,0],{part:palm,copy:0,flipAxis:-1,move:[0,0,0],turn:[0,0,0],low:[0,0,0],high:[0,0,0],owner:0} as any),.01),'the centre of a loft is inside (its `at` is ignored, as the builder does)');
 assert.ok(!insideSolid(palm,[0,4,1.5],.01),'beyond its cross-section is outside');
 assert.ok(!insideSolid(palm,[0,9,0],.01),'beyond its end is outside');
 assert.ok(insideSolid(palm,[3.5,4,0],.01)&&!insideSolid(palm,[4.5,4,0],.01),'its width follows the sections');
 const scene=buildSceneFromSpec({version:1,title:'Hand',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'skin',label:'Skin',material:'skin'}],
  parts:[palm,{id:'finger',label:'Finger',group:'skin',shape:'capsule',size:[1.4,8,1.4],at:[0,10,0],count:1500,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'cm'}],layout:'as-built'}]} as any);
 const hidden=scene.formations[0].hidden!;let fingerHidden=0,finger=0;
 scene.cloud!.part.forEach((owner,index)=>{if(scene.cloud!.parts[owner].id.startsWith('finger')){finger++;if(hidden[index])fingerHidden++;}});
 assert.ok(fingerHidden>finger*.05&&fingerHidden<finger*.4,`the finger's buried root is hidden (${fingerHidden}/${finger})`);
 console.log('loft occluders ok');
}
