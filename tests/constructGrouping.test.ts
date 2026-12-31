import assert from 'node:assert/strict';
import {nodeSceneSpecSchema,type NodeSceneSpec} from '../src/shared/nodeSceneSpec';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {turn} from '../src/components/nodeEngine/assemblies';
import {ConstructGroupingError,composeTurns,groupParts,moveAssembly,ungroupAssembly} from '../src/shared/constructGrouping';

// Owner, 25 Nov 2026: select and group nodes like merging cells, then move the group around the 3D plane.
const close=(a:readonly number[],b:readonly number[],tolerance:number,message:string)=>assert.ok(a.length===b.length&&a.every((value,i)=>Math.abs(value-b[i])<=tolerance),`${message}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
const base=nodeSceneSpecSchema.parse({version:1,title:'Grouping',summary:'Parts to group.',space:'object',units:'mm',
 basis:{kind:'illustration',note:'Test parts.'},groups:[{id:'g',label:'G',color:'#334455',material:'matte'}],
 parts:[
  {id:'box',label:'Box',group:'g',shape:'box',size:[40,20,10],at:[100,0,0],rotate:[0,30,0],count:400},
  {id:'loft',label:'Loft',group:'g',shape:'loft',size:[1,1,1],at:[0,0,0],count:600,capped:true,
   sections:[{center:[0,0,0],across:[20,0,0],up:[0,0,12]},{center:[0,40,0],across:[30,0,0],up:[0,0,18]},{center:[0,80,0],across:[15,0,0],up:[0,0,9]}]},
  {id:'pipe',label:'Pipe',group:'g',shape:'path',size:[1,1,1],at:[0,0,0],count:200,path:[[-50,10,0],[-50,60,20],[-20,90,30]]},
  {id:'far',label:'Far ball',group:'g',shape:'sphere',size:[30,30,30],at:[0,-200,0],count:300}],
 points:[{id:'dot',label:'Dot',group:'g',at:[5,6,7]}],
 strokes:[{id:'wire',label:'Wire',group:'g',path:[[0,100,0],[40,120,10]]}],
 arrangements:[{id:'built',label:'Built',description:'As built.',axes:[{label:'Shape'}],layout:'as-built'}]}) as NodeSceneSpec;
const members=['box','loft','pipe','dot','wire'];

// 1. The centroid of the members' anchors (box at, loft and path mean centres, point at, stroke mean vertex).
const grouped=groupParts(base,members,'Machine');
assert.equal(nodeSceneSpecSchema.safeParse(grouped).success,true,'a grouped spec is still valid');
const expected=[(100+0+(-40)+5+20)/5,(0+40+(160/3)+6+110)/5,(0+0+(50/3)+7+5)/5];
close(grouped.assemblies![0].at as number[],expected,1e-6,'the group sits at the members\' centroid');
assert.equal(grouped.assemblies![0].label,'Machine');
assert.deepEqual(grouped.parts.map(part=>part.id),base.parts.map(part=>part.id),'part ids and order are kept');
assert.equal(grouped.parts.find(part=>part.id==='far')!.assembly,undefined,'an unselected part stays out of the group');
close(grouped.parts[0].at as number[],[100-expected[0],-expected[1],-expected[2]],1e-6,'a primitive is written relative to the group');

// 2. Group then ungroup returns the original coordinates for a box, a loft, a path, a stroke and a point.
const back=ungroupAssembly(grouped,grouped.assemblies![0].id);
assert.equal(back.assemblies,undefined,'ungrouping the only group removes the list');
close(back.parts[0].at as number[],[100,0,0],1e-6,'box at');close(back.parts[0].rotate as number[],[0,30,0],1e-6,'box rotate');
back.parts[1].sections!.forEach((section,i)=>{close(section.center as number[],base.parts[1].sections![i].center as number[],1e-6,'loft centre');close(section.across as number[],base.parts[1].sections![i].across as number[],1e-6,'loft across');});
back.parts[2].path!.forEach((point,i)=>close(point as number[],base.parts[2].path![i] as number[],1e-6,'path point'));
back.strokes![0].path.forEach((vertex,i)=>close(vertex as number[],base.strokes![0].path[i] as number[],1e-6,'stroke vertex'));
close(back.points[0].at as number[],[5,6,7],1e-6,'point at');
assert.equal(back.parts.some(part=>part.assembly)||back.points[0].assembly!==undefined,false,'no member keeps the removed group');

// 3. Moving the group moves only its members in the built scene.
const centres=(spec:NodeSceneSpec)=>{const scene=buildSceneFromSpec(spec,{sourceCoordinates:true}),view=scene.formations[0],owners=scene.cloud!.parts,sums=new Map<string,number[]>();
 for(let index=0;index<scene.cloud!.part.length;index++){const id=owners[scene.cloud!.part[index]].id.split('#')[0],sum=sums.get(id)||[0,0,0,0];for(let k=0;k<3;k++)sum[k]+=view.positions[index*3+k];sum[3]++;sums.set(id,sum);}
 return new Map([...sums].map(([id,sum])=>[id,[sum[0]/sum[3],sum[1]/sum[3],sum[2]/sum[3]]]));};
const before=centres(base),same=centres(grouped);
for(const [id,centre] of before)close(same.get(id)!,centre,1e-3,`grouping alone does not move ${id}`);
const moved=centres(moveAssembly(grouped,grouped.assemblies![0].id,{dx:50,dy:-10,dz:5}));
for(const id of ['box','loft','pipe','dot','wire'])close(moved.get(id)!,[before.get(id)![0]+50,before.get(id)![1]-10,before.get(id)![2]+5],1e-3,`${id} moves with its group`);
close(moved.get('far')!,before.get('far')!,1e-9,'a part outside the group does not move');

// 4. Ungrouping a turned, scaled loft group matches the built positions before and after.
const loftGroup=groupParts(base,['loft'],'Body'),gid=loftGroup.assemblies![0].id;
let turned=moveAssembly(loftGroup,gid,{turnY:15,scaleBy:1.5});
turned={...turned,assemblies:turned.assemblies!.map(item=>({...item,rotate:composeTurns(item.rotate,[20,0,-10])}))};
const positions=(spec:NodeSceneSpec)=>{const scene=buildSceneFromSpec(spec,{sourceCoordinates:true}),out:number[]=[];for(let index=0;index<scene.cloud!.part.length;index++)if(scene.cloud!.parts[scene.cloud!.part[index]].id.startsWith('loft'))out.push(...scene.formations[0].positions.slice(index*3,index*3+3));return out;};
const inGroup=positions(turned),flat=ungroupAssembly(turned,gid),baked=positions(flat);
assert.ok(inGroup.length>0&&inGroup.length===baked.length,'the loft keeps its node count');
let worst=0;for(let i=0;i<inGroup.length;i++)worst=Math.max(worst,Math.abs(inGroup[i]-baked[i]));
assert.ok(worst<1e-3,`the ungrouped loft is where the turned, scaled group put it (worst ${worst.toExponential(2)})`);
assert.equal(flat.parts[1].id,'loft');

// composeTurns agrees with turning twice (X then Y then Z each time).
for(const v of [[1,0,0],[0,1,0],[3,-4,5]]){const outer=[20,-35,50],inner=[-15,60,10];close(turn(v,composeTurns(outer,inner)),turn(turn(v,inner),outer),1e-9,'composed turn');}

// 5. Turning a group about Y keeps its position and scale stays bounded.
const spun=moveAssembly(grouped,grouped.assemblies![0].id,{turnY:15,scaleBy:1000});
close(spun.assemblies![0].at as number[],grouped.assemblies![0].at as number[],1e-9,'a turn keeps the group in place');
assert.equal(spun.assemblies![0].scale,20,'scale is bounded at 20');
assert.equal(moveAssembly(spun,spun.assemblies![0].id,{scaleBy:1e-9}).assemblies![0].scale,.05,'scale is bounded at 0.05');

// 6. Measured surfaces: the payload is kept exactly, and a turned or scaled group refuses to ungroup them.
const mesh={kind:'face',payload:[1,2,3]} as unknown as NonNullable<NodeSceneSpec['parts'][number]['mesh']>;
const withMesh={...base,parts:[...base.parts,{id:'face',label:'Face',group:'g',shape:'mesh' as const,size:[1,1,1] as [number,number,number],at:[10,20,30] as [number,number,number],count:100,mesh,details:[['Source','scan']] as [string,string][]}]} as NodeSceneSpec;
const meshGroup=groupParts(withMesh,['face','dot'],'Head'),face=meshGroup.parts.find(part=>part.id==='face')!;
assert.equal(face.mesh,mesh,'the measured surface payload is the same object');assert.deepEqual(face.details,[['Source','scan']]);
close(ungroupAssembly(moveAssembly(meshGroup,meshGroup.assemblies![0].id,{dx:3}),meshGroup.assemblies![0].id).parts.find(part=>part.id==='face')!.at as number[],[13,20,30],1e-6,'a moved mesh group ungroups');
assert.throws(()=>ungroupAssembly(moveAssembly(meshGroup,meshGroup.assemblies![0].id,{scaleBy:2}),meshGroup.assemblies![0].id),ConstructGroupingError,'a scaled mesh group refuses to ungroup');
assert.throws(()=>groupParts(base,[],'Empty'),ConstructGroupingError);
assert.throws(()=>groupParts(base,['nobody'],'Missing'),ConstructGroupingError);

// 7. Regrouping a member of another group bakes it first and removes the emptied group; mirrors keep their plane.
const regrouped=groupParts(grouped,['far','dot'],'Pair');
close(centres(regrouped).get('dot')!,before.get('dot')!,1e-6,'a regrouped point stays where it was');
assert.equal(regrouped.assemblies!.length,2,'the first group keeps its other members');
const mirrored=groupParts({...base,parts:base.parts.map(part=>part.id==='box'?{...part,mirror:'x' as const}:part)},['box','dot'],'Mirrored');
assert.equal((mirrored.assemblies![0].at as number[])[0],0,'a group of a mirrored part keeps the mirror plane at x = 0');
console.log('construct grouping: group, move, turn, scale and ungroup are exact; ids and measured surfaces are kept');
