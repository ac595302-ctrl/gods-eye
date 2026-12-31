import assert from 'node:assert/strict';
import {Object3D,PerspectiveCamera} from 'three';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {LOD_FLOOR,PartLod,encodeRound} from '../src/features/neural-map/ui/partLod';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// Level of detail per part. The builder's order must make any prefix of a part an even thinning of its surface;
// a far part keeps a fraction sized to its pixels, a near or small part keeps everything.
const spec=nodeSceneSpecSchema.parse({version:1,title:'LOD',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],points:[],links:[],
 arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'u'}],layout:'as-built'}],
 parts:[{id:'ball',label:'Ball',group:'g',shape:'sphere',size:[2,2,2],at:[0,0,0],count:40000,details:[]},
  {id:'hull',label:'Hull',group:'g',shape:'loft',sections:[{center:[3,0,-3],across:[1,0,0],up:[0,.7,0]},{center:[3,0,0],across:[1.4,0,0],up:[0,1,0]},{center:[3,0,3],across:[.6,0,0],up:[0,.5,0]}],size:[1,1,1],at:[0,0,0],count:30000,details:[]},
  {id:'pin',label:'Pin',group:'g',shape:'cylinder',size:[.2,1,.2],at:[0,2,0],count:500,details:[]}]});
const scene=buildSceneFromSpec(spec,{sourceCoordinates:true}),p=scene.formations[0].positions,part=scene.cloud!.part,n=p.length/3;
// Evenly spread prefixes: the first 5% of the ball's nodes split across its eight octants within ±20% of equal.
{const ball=[...Array(n).keys()].filter(i=>scene.cloud!.parts[part[i]].id.startsWith('ball#')),prefix=ball.slice(0,Math.floor(ball.length*.05)),octants=new Array(8).fill(0);
 for(const i of prefix)octants[(p[i*3]>0?1:0)+(p[i*3+1]>0?2:0)+(p[i*3+2]>0?4:0)]++;
 const even=prefix.length/8;assert.ok(octants.every(count=>Math.abs(count-even)<even*.2),`prefix spread over octants: ${octants.join(', ')}`);}
const lod=new PartLod(),lodData=new Float32Array(n*2);
assert.equal(lod.assign(p,i=>part[i],0,n,lodData),3,'all sampled parts have bounds; only the two large parts may thin');
for(let i=0;i<n;i++){const id=scene.cloud!.parts[part[i]].id;if(id.startsWith('pin#'))assert.equal(lodData[i*2],3);else{assert.ok(lodData[i*2]>=1);assert.ok(lodData[i*2+1]>=0&&lodData[i*2+1]<1);}}
const camera=new PerspectiveCamera(50,1.6,.01,1e5),object=new Object3D();object.updateMatrixWorld();
const look=(distance:number)=>{camera.position.set(1.5,0,distance);camera.lookAt(1.5,0,0);camera.updateMatrixWorld();camera.updateProjectionMatrix();return lod.update(camera,object,1000);};
assert.ok(look(400),'far away: fractions change');
const ball=lod.fraction(1),hull=lod.fraction(2);
assert.ok(ball<.05&&ball>=LOD_FLOOR/40000-1e-9,`a far ball keeps a few percent (${ball.toFixed(4)})`);assert.ok(hull<.05,`and so does the hull (${hull.toFixed(4)})`);
assert.equal(lod.fraction(3),1,'the small bounded pin stays whole even far away');
assert.equal(look(400),false,'the same camera does nothing');
// Draw groups skip hidden nodes without dropping a kept one: every node the shader keeps (no part slot, or rank below
// its part's fraction) lies in a group, and far away the groups cover only a few percent more than that.
const covered=()=>{const inside=new Uint8Array(n);for(const group of lod.drawGroups)for(let i=group.start;i<Math.min(n,group.start+group.count);i++)inside[i]=1;return inside;};
const checkGroups=(label:string)=>{const inside=covered();let kept=0;
 for(let i=0;i<n;i++){const slot=lodData[i*2],keeps=slot<.5||lodData[i*2+1]<lod.fraction(slot);if(keeps){kept++;assert.equal(inside[i],1,`${label}: kept node ${i} is drawn`);}}
 const drawn=lod.drawnBy(n);assert.ok(drawn>=kept&&drawn<=kept+lod.drawGroups.length*2,`${label}: groups draw ${drawn} for ${kept} kept`);return drawn;};
assert.ok(checkGroups('far')<n*.1,'far away the groups draw under a tenth of the nodes');
look(1.2);assert.equal(checkGroups('near'),n,'up close the groups draw every node');
assert.equal(lod.fraction(1),1,'inside or close to a part: every node');
look(12);const mid=lod.fraction(1);assert.ok(mid>ball&&mid<=1,`at middle distance more nodes (${mid.toFixed(3)})`);
// Kept fraction follows screen area (above the floor).
assert.ok(Math.abs(PartLod.keep(1e6,200)/PartLod.keep(1e6,100)-4)<1e-9,"twice the radius on screen keeps four times the nodes");
lod.reset();assert.equal(lod.slotCount,0);assert.deepEqual(lod.drawGroups,[{start:0,count:Infinity,materialIndex:0}],'reset draws everything');
// A part split into separate runs (records or another part between them) keeps its prefix across the runs in order.
{const split=new PartLod(),count=6000,pos=new Float32Array(count*3),attrs=new Float32Array(count*2);for(let i=0;i<count;i++)pos[i*3]=i*.001;
 const owner=(i:number)=>i<2500?1:i<3500?-1:1;split.assign(pos,owner,0,count,attrs);
 assert.equal(split.drawGroups.length,3,'two runs and the open tail');
 const cam=new PerspectiveCamera(50,1.6,.01,1e5);cam.position.set(3,0,800);cam.lookAt(3,0,0);cam.updateMatrixWorld();split.update(cam,object,1000);
 const f=split.fraction(1),k=Math.ceil(f*5000)+1;assert.ok(f<.3,`far: kept fraction ${f.toFixed(3)}`);
 assert.deepEqual(split.drawGroups[0],{start:0,count:Math.min(2500,k),materialIndex:0});
 assert.equal(split.drawGroups[1].start,2500,'the second group starts at the unparted nodes');
 assert.equal(split.drawGroups[1].count,1000+Math.max(0,Math.min(2500,k-2500)),'and covers them, plus any prefix left for the second run');split.dispose();}
// Edge dots, rims and lines are made in order along their length. Their order is spread, so a prefix still has dots on
// every edge and both rims, and covers a whole cable. (Before, a 10% prefix of a box had dots on 2 of its 12 edges, a
// cylinder had none on its top rim, and a cable was drawn for the first tenth of its length.)
{const ordered=nodeSceneSpecSchema.parse({version:1,title:'Ordered',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],points:[],links:[],
  arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'u'}],layout:'as-built'}],
  parts:[{id:'box',label:'Box',group:'g',shape:'box',size:[2,2,2],at:[0,0,0],count:20000,details:[]},
   {id:'can',label:'Can',group:'g',shape:'cylinder',size:[2,2,2],at:[5,0,0],count:20000,details:[]},
   {id:'wire',label:'Wire',group:'g',shape:'path',path:[[0,5,0],[10,5,0]],size:[1,1,1],at:[0,0,0],count:4000,details:[]},
   {id:'coil',label:'Coil',group:'g',shape:'helix',size:[1,8,6],at:[0,-9,0],count:4000,details:[]}]});
 const built=buildSceneFromSpec(ordered,{sourceCoordinates:true}),q=built.formations[0].positions,owner=built.cloud!.part,total=q.length/3;
 const of=(id:string)=>[...Array(total).keys()].filter(i=>built.cloud!.parts[owner[i]].id.startsWith(id+'#'));
 for(const share of [.3,.1]){
  const edges=new Set<string>();
  for(const i of of('box').slice(0,Math.floor(of('box').length*share))){const on=[0,1,2].map(a=>Math.abs(Math.abs(q[i*3+a])-1)<1e-6);if(on.filter(Boolean).length>=2)edges.add(on.map((hit,a)=>hit?(q[i*3+a]>0?'+':'-'):'.').join(''));}
  assert.equal(edges.size,12,`a ${share*100}% prefix of a box has dots on all 12 edges (${edges.size})`);
  let top=0,bottom=0;const angles:number[]=[];
  for(const i of of('can').slice(0,Math.floor(of('can').length*share))){if(Math.abs(Math.hypot(q[i*3]-5,q[i*3+2])-1)<1e-5&&Math.abs(Math.abs(q[i*3+1])-1)<1e-6){if(q[i*3+1]>0)top++;else{bottom++;angles.push(Math.atan2(q[i*3+2],q[i*3]-5));}}}
  assert.ok(top>0&&bottom>0&&Math.abs(top-bottom)<=Math.max(3,top*.2),`both rims of a cylinder keep their share (${bottom} and ${top})`);
  assert.ok(Math.max(...angles)-Math.min(...angles)>5.5,'and the kept rim dots go all the way round');
  const wire=of('wire').slice(0,Math.floor(of('wire').length*share)).map(i=>q[i*3]);
  assert.ok(Math.min(...wire)<.5&&Math.max(...wire)>9.5,`a ${share*100}% prefix of a cable covers its whole length (${Math.min(...wire).toFixed(2)} to ${Math.max(...wire).toFixed(2)})`);
  const coil=of('coil').slice(0,Math.floor(of('coil').length*share)).map(i=>q[i*3+1]+9);
  assert.ok(Math.min(...coil)<-3.6&&Math.max(...coil)>3.6,'and of a spring');
 }}
console.log('nodePartLod ok');

// Crossing the original one-row texture capacity preserves the last part's bounds and kept fraction.
{const owners=600,per=20,positions=new Float32Array(owners*per*3),attributes=new Float32Array(owners*per*2),many=new PartLod();
 for(let part=0;part<owners;part++)for(let i=0;i<per;i++)positions[(part*per+i)*3]=part*10+i*.01;
 assert.equal(many.assign(positions,i=>Math.floor(i/per),0,owners*per,attributes),owners);
 const image=many.uniform.value.image as {data:Float32Array;width:number;height:number},at=owners*8;
 // The second texel's w is the part's rounded-box edge radius: 0 for a part that is not a filleted box.
 assert.equal(image.data[at],1);assert.equal(image.data[at+1],5990);assert(Math.abs(image.data[at+4]-5990.19)<.001);assert.equal(image.data[at+7],0);
 assert(image.width*image.height*4>=at+8);many.dispose();}
// A filleted box's edge radius (in drawn units) reaches its slot exactly (negative), so the shader can trim discs to the
// rounded box. A loft's three radii (edges along x, y, z) are 8-bit fractions of the largest radius each edge can have,
// rounded down so the trim never cuts the surface.
{const per=40,positions=new Float32Array(2*per*3),attributes=new Float32Array(2*per*2),rounded=new PartLod();
 for(let i=0;i<2*per;i++){positions[i*3]=i;positions[i*3+1]=i%2?6:0;positions[i*3+2]=i%3?6:0;}
 rounded.assign(positions,i=>Math.floor(i/per),0,2*per,attributes,part=>part===1?2.5:0);
 const data=(rounded.uniform.value.image as {data:Float32Array}).data;
 assert.equal(data[8+7],0,'plain part');assert.equal(data[16+7],-2.5,'filleted part: its exact radius, marked negative');
 const decode=(code:number,half:number[])=>[code>>16,(code>>8)&255,code&255].map((value,axis)=>value/255*Math.min(...half.filter((_,other)=>other!==axis)));
 rounded.dispose();
 // A loft's three radii: its 25 x 4.5 x 3.2 bar keeps 0.17 on the edges along x and y and 1.26 on those along z.
 const code=encodeRound([.17,.17,1.26],[12.55,2.23,1.61]),back=decode(Math.fround(code),[12.55,2.23,1.61]);
 [.17,.17,1.26].forEach((radius,axis)=>assert.ok(back[axis]<=radius&&back[axis]>radius-.01,`axis ${axis}: ${back[axis]}`));
 assert.equal(encodeRound(undefined,[1,1,1]),0);assert.equal(encodeRound([0,0,0],[1,1,1]),0,'no radius, no trim');}


// A torus uses its cross-section trim only if the visible bounds still
// match the authored circular outer and tube radii.
const torusTrim = {axis:2,outer:12,tube:1.2} as const;
assert.equal(Math.fround(encodeRound(torusTrim,[12,12,1.2])),16777220);
assert.equal(encodeRound(torusTrim,[12,11.5,1.2]),0);
assert.equal(encodeRound(torusTrim,[12,12,.9]),0);
