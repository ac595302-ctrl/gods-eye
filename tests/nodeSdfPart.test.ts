import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {polygonizeSdf} from '../src/components/nodeEngine/sdfSurface';
import {partGeometry} from '../src/components/nodeEngine/exportConstruct';
import {constructToCadQuery} from '../src/components/nodeEngine/cadQueryExport';
import {constructsToPrintSolid} from '../src/components/nodeEngine/manifoldExport';
import {groupParts,ungroupAssembly} from '../src/shared/constructGrouping';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// sdf parts inside the scene: schema, placement (at, rotate, repeat, mirror), curvature, level of detail,
// interior culling, cuts, grouping and exports. Expectations come from the geometry, not from the sampler.
const base={version:1,title:'Sdf',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},points:[],links:[],arrangements:[{id:'built',label:'Built',description:'x',axes:[{label:'u'}],layout:'as-built'}],groups:[{id:'g',label:'G'},{id:'h',label:'H'}]};
const make=(parts:unknown[],extra:Record<string,unknown>={})=>nodeSceneSpecSchema.parse({...base,...extra,parts});
const sdfPart=(id:string,sdf:unknown,more:Record<string,unknown>={})=>({id,label:id,group:'g',shape:'sdf',size:[1,1,1],at:[0,0,0],count:3000,details:[],sdf,...more});
const nodesOf=(scene:ReturnType<typeof buildSceneFromSpec>,id:string)=>{
 // The nodes drawn for a part (buried and cut-away nodes are hidden in the as-built view).
 const view=scene.formations[0],p=view.positions,cloud=scene.cloud!,out:number[][]=[];
 for(let i=0;i<p.length/3;i++)if(!view.hidden?.[i]&&cloud.parts[cloud.part[i]]?.id.startsWith(`${id}#`))out.push([p[i*3],p[i*3+1],p[i*3+2]]);
 return out;
};

// 1. Schema: valid sdf parts parse; problems name the part and the node path.
{
 const ok=make([sdfPart('ball',{op:'sphere',r:1})]);
 assert.equal(ok.parts[0].shape,'sdf');
 const refuse=(parts:unknown[])=>{const parsed=nodeSceneSpecSchema.safeParse({...base,parts});assert.equal(parsed.success,false);return parsed.success?'':parsed.error.issues.map(issue=>issue.message).join(' | ');};
 assert.match(refuse([sdfPart('ball',{op:'sphere',r:-1})]),/ball: sdf \(sphere\): r must be a positive number/);
 assert.match(refuse([{...sdfPart('ball',undefined),sdf:undefined}]),/ball is an sdf part with no sdf shape tree/);
 assert.match(refuse([{...sdfPart('ball',{op:'sphere',r:1}),shape:'box'}]),/ball carries an sdf shape tree but its shape is box/);
 assert.match(refuse([sdfPart('ball',{op:'union',of:[{op:'sphere',r:1},{op:'box',size:[1,1]}]})]),/sdf\.of\[1\] \(box\): size must be three positive numbers/);
 // Older specs (no sdf part) parse to the same JSON as before: the field is optional without a default.
 const old=make([{id:'b',label:'b',group:'g',shape:'box',size:[1,1,1],at:[0,0,0],count:10,details:[]}]);
 assert.equal('sdf' in old.parts[0],false);
}

// 2. Placement: a capsule-ended bar turned 30° about Z, moved, repeated three times along X and mirrored in Z.
// Every node lies on its copy's surface, normals point out of it, and curvature on the round end is 1/r.
{
 const rotate=[0,0,30],at=[0,1,2],r=.25;
 const spec=make([sdfPart('bar',{op:'capsule',r,h:2,rotate:[0,0,90]},{at,rotate,count:4000,repeat:{times:3,move:[2,0,0]},mirror:'z'})]);
 const scene=buildSceneFromSpec(spec),view=scene.formations[0],p=view.positions,n=view.normals!,S=view.shape!;
 const count=p.length/3;assert.equal(count,4000*3*2,'every copy has its nodes');
 // The capsule runs along Y; its tree turn (90° about Z) lays it along −X, and the part's turn (30° about Z) then
 // points it at 210°, the same line as 30°.
 const angle=210*Math.PI/180,axis=[Math.cos(angle),Math.sin(angle),0],straight=1-r;
 const fit=view.fit?.scale??1,centre=view.fit?.centre??[0,0,0];
 let worst=0,worstNormal=0,ends=0,endCurvature=0;
 for(let i=0;i<count;i++){
  // Back to scene coordinates (the view fits the construct), then to the nearest copy.
  const q=[p[i*3]/fit+centre[0],p[i*3+1]/fit+centre[1],p[i*3+2]/fit+centre[2]];
  const z=q[2];const mirrored=z<0?[q[0],q[1],-q[2]]:q;
  let best=Infinity,bestNormal=[0,0,0],onEnd=false;
  for(let copy=0;copy<3;copy++){
   const d=[mirrored[0]-at[0]-2*copy,mirrored[1]-at[1],mirrored[2]-at[2]],along=d[0]*axis[0]+d[1]*axis[1]+d[2]*axis[2],t=Math.max(-straight,Math.min(straight,along));
   const off=[d[0]-axis[0]*t,d[1]-axis[1]*t,d[2]-axis[2]*t],distance=Math.hypot(...off)-r;
   if(Math.abs(distance)<Math.abs(best)){best=distance;const l=Math.hypot(...off);bestNormal=off.map(v=>v/l);onEnd=Math.abs(along)>straight+.05;}
  }
  worst=Math.max(worst,Math.abs(best));
  const facing=[n[i*3],n[i*3+1],n[i*3+2]];if(z<0)bestNormal[2]*=-1;
  worstNormal=Math.max(worstNormal,1-(facing[0]*bestNormal[0]+facing[1]*bestNormal[1]+facing[2]*bestNormal[2]));
  if(onEnd){ends++;endCurvature=Math.max(endCurvature,Math.abs(S[i*6]+S[i*6+1]+S[i*6+2]-2/r));}
 }
 assert.ok(worst<2e-3,`nodes off their copy's surface by ${worst}`);
 assert.ok(worstNormal<1e-3,`normal error ${worstNormal}`);
 // Caps away from their seam with the straight part (curvature jumps there from 1/r to 2/r).
 assert.ok(ends>300,'round ends sampled');
 assert.ok(endCurvature<.05*2/r,`round-end curvature trace off by ${endCurvature} (expected 2/r = ${2/r})`);
}

// 3. Level of detail: the renderer keeps a prefix of each part, so a short prefix must cover the whole surface.
{
 const scene=buildSceneFromSpec(make([sdfPart('plate',{op:'box',size:[4,.2,4],round:.05},{count:6000})])),p=scene.formations[0].positions,fit=scene.formations[0].fit?.scale??1;
 const prefix=600,quadrants=new Set<string>();
 for(let i=0;i<prefix;i++)quadrants.add(`${Math.sign(p[i*3])},${Math.sign(p[i*3+1])},${Math.sign(p[i*3+2])}`);
 assert.equal(quadrants.size,8,'a tenth of the nodes already spans both faces and all four corners');
 assert.ok(fit>0);
}

// 4. Interior culling and cuts with sdf parts on both sides.
{
 // A ball half inside an sdf block: its buried half is hidden; the block's own nodes are kept.
 const spec=make([sdfPart('block',{op:'box',size:[2,2,2]},{count:6000}),{id:'ball',label:'ball',group:'h',shape:'sphere',size:[1,1,1],at:[1,0,0],count:2000,details:[]}]);
 const scene=buildSceneFromSpec(spec),view=scene.formations[0],fit=view.fit?.scale??1,centre=view.fit?.centre??[0,0,0];
 const ball=nodesOf(scene,'ball').map(q=>[q[0]/fit+centre[0],q[1]/fit+centre[1],q[2]/fit+centre[2]]);
 assert.ok(ball.length>800&&ball.length<1300,`about half the ball stays (${ball.length} of 2000)`);
 assert.ok(ball.every(q=>q[0]>1-.02),'only the ball outside the block is drawn');
 assert.ok(nodesOf(scene,'block').length>5000,'the block keeps its surface');
 // An sdf cylinder cut through a primitive plate makes a hole of radius 0.5.
 const cut=make([{id:'plate',label:'plate',group:'g',shape:'box',size:[3,.4,3],at:[0,0,0],count:8000,details:[]},sdfPart('bore',{op:'cylinder',r:.5,h:1},{cut:true,count:2000,group:'h'})]);
 const holed=buildSceneFromSpec(cut),hv=holed.formations[0],hf=hv.fit?.scale??1,hc=hv.fit?.centre??[0,0,0];
 const plate=nodesOf(holed,'plate').map(q=>[q[0]/hf+hc[0],q[1]/hf+hc[1],q[2]/hf+hc[2]]);
 assert.ok(plate.every(q=>Math.hypot(q[0],q[2])>.5-.01),'no plate nodes inside the bore');
 const wall=nodesOf(holed,'bore').map(q=>[q[0]/hf+hc[0],q[1]/hf+hc[1],q[2]/hf+hc[2]]);
 assert.ok(wall.length>100&&wall.every(q=>Math.abs(q[1])<=.2+.01),'the bore keeps only its wall inside the plate');
}

// 5. Exports: the polygonised surface is closed and its volume is the shape's.
{
 const closed=(triangles:Uint32Array)=>{const edges=new Map<string,number>();for(let i=0;i<triangles.length;i+=3)for(const [a,b] of [[triangles[i],triangles[i+1]],[triangles[i+1],triangles[i+2]],[triangles[i+2],triangles[i]]]){const key=`${a},${b}`;edges.set(key,(edges.get(key)||0)+1);}
  for(const [key,count] of edges){const [a,b]=key.split(',');if(count!==1||edges.get(`${b},${a}`)!==1)return false;}return true;};
 const volume=({positions:P,triangles:T}:{positions:Float32Array;triangles:Uint32Array})=>{let v=0;for(let i=0;i<T.length;i+=3){const a=T[i]*3,b=T[i+1]*3,c=T[i+2]*3;v+=P[a]*(P[b+1]*P[c+2]-P[b+2]*P[c+1])-P[a+1]*(P[b]*P[c+2]-P[b+2]*P[c])+P[a+2]*(P[b]*P[c+1]-P[b+1]*P[c]);}return v/6;};
 const ball=polygonizeSdf({op:'sphere',r:1},20000);
 assert.ok(closed(ball.triangles),'sphere mesh is closed and consistently oriented');
 assert.ok(Math.abs(volume(ball)/(4/3*Math.PI)-1)<.02,`sphere volume ${volume(ball)}`);
 const plate=polygonizeSdf({op:'subtract',of:[{op:'box',size:[4,1,4]},{op:'cylinder',r:.75,h:2}]},20000);
 assert.ok(closed(plate.triangles),'holed plate mesh is closed');
 const expected=16-Math.PI*.75*.75;assert.ok(Math.abs(volume(plate)/expected-1)<.02,`holed plate volume ${volume(plate)} vs ${expected}`);
 // GLB/STL/OBJ/OpenSCAD use partGeometry; CadQuery writes a closed mesh with an honest note.
 const spec=make([sdfPart('knob',{op:'union',blend:.1,of:[{op:'cylinder',r:.5,h:.3},{op:'sphere',r:.3,at:[0,.2,0]}]},{count:4000})],{units:'mm'});
 const geometry=partGeometry(spec.parts[0],.01);assert.ok(geometry&&geometry.getAttribute('position').count>500,'partGeometry polygonises an sdf part');
 const python=constructToCadQuery(spec);assert.match(python,/signed-distance shape, written as a closed mesh of flat triangles/);
}

// 6. Grouping: baking a turned, scaled group puts the sdf surface where the group drew it.
{
 const spec=make([sdfPart('nut',{op:'subtract',of:[{op:'cylinder',r:1,h:.6},{op:'cylinder',r:.4,h:1}],at:[.5,0,0]},{count:3000,at:[1,0,0]})]);
 const grouped=groupParts(spec,['nut'],'Nut'),assembly=grouped.assemblies![0];
 const turned={...grouped,assemblies:[{...assembly,rotate:[0,40,0],scale:2,at:[3,1,0]}]};
 const baked=ungroupAssembly(turned,assembly.id);
 assert.equal(baked.parts[0].assembly,undefined);assert.equal(baked.parts[0].sdf?.scale,2);
 const world=(scene:ReturnType<typeof buildSceneFromSpec>)=>{const view=scene.formations[0],fit=view.fit?.scale??1,c=view.fit?.centre??[0,0,0];return nodesOf(scene,'nut').map(q=>[q[0]/fit+c[0],q[1]/fit+c[1],q[2]/fit+c[2]]);};
 const before=world(buildSceneFromSpec(turned)),after=world(buildSceneFromSpec(baked));
 const low=(list:number[][],k:number)=>Math.min(...list.map(q=>q[k])),high=(list:number[][],k:number)=>Math.max(...list.map(q=>q[k]));
 for(let k=0;k<3;k++){assert.ok(Math.abs(low(before,k)-low(after,k))<.03,`baked low ${k}`);assert.ok(Math.abs(high(before,k)-high(after,k))<.03,`baked high ${k}`);}
}

// 7. Print solid (Manifold): an sdf part becomes part of the watertight print with its own volume.
{
 const spec=make([sdfPart('cube',{op:'box',size:[10,10,10]},{count:4000})],{units:'mm'});
 const solid=await constructsToPrintSolid([{spec}]);
 assert.equal(solid.skipped.length,0,`skipped ${solid.skipped.join(', ')}`);
 assert.ok(Math.abs(solid.volume/1000-1)<.03,`print volume ${solid.volume} mm³ (expected 1000)`);
}
console.log('nodeSdfPart: ok');
