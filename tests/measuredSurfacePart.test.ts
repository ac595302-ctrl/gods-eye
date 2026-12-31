import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {FaceLandmarker} from '@mediapipe/tasks-vision';
import {faceCrop,faceMeasurement,type Landmark} from '../src/components/nodeEngine/measure/faceSurface';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {meshShell} from '../src/components/nodeEngine/meshSurface';
import {constructToObject} from '../src/components/nodeEngine/exportConstruct';
import {nodeSceneSpecSchema,type NodeSceneSpec} from '../src/shared/nodeSceneSpec';
import {measurementBrief,promptSceneSpec,resolveMeasuredParts,type BuildMeasurement} from '../src/shared/measuredSurface';
import {readNodeSceneReply} from '../src/features/neural-map/server/nodeSceneReply';

// A measured surface (mesh part) is part of the Node Engine, not a separate viewer: it is sampled like every other
// part, coloured from its texture, wins over illustrated skin drawn on it, resolves only from the host, and exports.
const canonical=JSON.parse(readFileSync(new URL('./fixtures/mediapipe-canonical-face.json',import.meta.url),'utf8')) as {positions:number[][]};
const edges=FaceLandmarker.FACE_LANDMARKS_TESSELATION,tessellation=edges.filter((_,index)=>index%3===0).flatMap((_,t)=>[edges[t*3].start,edges[t*3+1].start,edges[t*3+2].start]);
const eye=(indices:number[])=>[0,1,2].map(axis=>indices.reduce((sum,index)=>sum+canonical.positions[index][axis],0)/indices.length);
const head=[...canonical.positions,...Array(5).fill(eye([33,133,159,145])),...Array(5).fill(eye([263,362,386,374]))];
const W=900,H=1100,landmarks:Landmark[]=head.map(([x,y,z])=>({x:(W/2+x*22)/W,y:(H*.45-y*22)/H,z:-z*22/W}));
// A 2 x 1 texture: left half red, right half blue (in the crop's own coordinates).
const texture={mime:'image/png' as const,width:2,height:1,data:'iVBORw0KGgo='};
const measured:BuildMeasurement=faceMeasurement('face-1',landmarks,W,H,tessellation,faceCrop(landmarks,W,H),{texture,tone:'#c8957a'});
const decodedTexture={width:2,height:1,data:Uint8Array.from([255,0,0,255,0,0,255,255])};

// The model places the measurement by name; the host fills it in.
const ext=measured.surface.extent;
const modelReply={version:1,title:'Measured portrait',summary:'A head built around a measured face.',space:'object',units:'mm',basis:{kind:'illustration',note:'Head illustrated around a measured face.'},
 groups:[{id:'skin',label:'Skin',color:'#c8957a',material:'skin'},{id:'frames',label:'Glasses',color:'#202020',material:'metal'}],
 parts:[
  {id:'face',label:'Measured face',group:'skin',shape:'mesh',measured:'face-1',size:ext,at:[0,0,0],count:6000},
  // An illustrated cranium deliberately fitted too far forward: it pokes through the measured face.
  {id:'cranium',label:'Cranium',group:'skin',shape:'sphere',size:[150,200,170],at:[0,-10,-50],count:6000},
  {id:'rim',label:'Glasses rim',group:'frames',shape:'torus',size:[44,3,44],at:[32,0,45],rotate:[90,0,0],count:600},
 ],arrangements:[{id:'built',label:'Built',description:'As built.',axes:[{label:'Shape'}],layout:'as-built'}]};
const read=readNodeSceneReply(JSON.stringify(modelReply),undefined,[measured]);
assert.ok('spec' in read,`the reply resolves: ${'problem' in read?read.problem:''}`);
// The host, not the model, places the measured head: its own part in assembly person-1, skin group skin-1 in the
// measured tone; the model's mesh part for the same measurement is dropped.
const spec=(read as {spec:NodeSceneSpec}).spec,face=spec.parts.find(part=>part.id==='measured-head-1')!;
assert.ok(face&&face.assembly==='person-1'&&face.group==='skin-1'&&!spec.parts.some(part=>part.id==='face'),'the host placed the measured head');
assert.equal(spec.groups.find(group=>group.id==='skin-1')?.color,'#c8957a');assert.ok(spec.assemblies?.some(item=>item.id==='person-1'));
assert.ok(face.mesh?.vertices===measured.surface.vertices&&face.mesh.texture?.data===texture.data,'the host filled in the measured surface');

// Refused: an unknown measurement, a model-written payload, a mesh with no surface.
assert.ok('problem' in readNodeSceneReply(JSON.stringify({...modelReply,parts:[{...modelReply.parts[0],measured:'face-9'}]}),undefined,[measured]));
assert.ok('problem' in readNodeSceneReply(JSON.stringify({...modelReply,parts:[{...modelReply.parts[0],measured:'face-2',mesh:measured.surface}]}),undefined,[measured]),'a model-written payload for a measurement not offered is refused');
assert.equal(nodeSceneSpecSchema.safeParse({...spec,parts:[{...face,mesh:undefined}]}).success,false);
assert.ok('problem' in resolveMeasuredParts([{id:'x',shape:'mesh'}],[]));

// The model's copy of a scene carries the name, never the payload; a refinement that keeps or rewrites the part
// gets the same surface back.
const prompt=promptSceneSpec(spec) as unknown as {parts:Array<Record<string,unknown>>};
assert.equal(prompt.parts[0].mesh,undefined);assert.equal(prompt.parts[0].measured,'face-1');assert.equal(prompt.parts[0].assembly,'person-1');
assert.ok(JSON.stringify(prompt).length<JSON.stringify(spec).length/3,'the prompt copy is small');
const refineReply={...modelReply,groups:spec.groups,assemblies:spec.assemblies};
const kept=readNodeSceneReply(JSON.stringify({...refineReply,parts:modelReply.parts.slice(1),keepParts:['measured-head-1']}),spec,[]);
assert.ok('spec' in kept&&kept.spec.parts.some(part=>part.id==='measured-head-1'&&part.mesh?.vertices===face.mesh!.vertices),'keepParts restores the measured surface');
const rewritten=readNodeSceneReply(JSON.stringify({...refineReply,parts:[{...modelReply.parts[0],id:'measured-head-1',group:'skin-1',assembly:'person-1',at:[0,5,0]},...modelReply.parts.slice(1)]}),spec,[]);
assert.ok('spec' in rewritten&&rewritten.spec.parts[0].mesh?.vertices===face.mesh!.vertices,'a moved measured part keeps its surface without resending it');
const brief=measurementBrief(measured);
assert.ok(brief.landmarks['nose tip']&&brief.units==='mm'&&!JSON.stringify(brief).includes(measured.surface.vertices.slice(0,40)),'the brief has landmarks, not the payload');

// Built: even dots on the measured surface, facing the viewer, coloured from the texture.
const scene=buildSceneFromSpec(spec,{textureOf:value=>value===face.mesh!.texture?decodedTexture:undefined});
const parts=scene.cloud!.parts,owner=(index:number)=>{const id=parts[scene.cloud!.part[index]].id.split('#')[0];return id==='measured-head-1'?'face':id;};
const view=scene.formations[0],normals=view.normals!,tints=scene.cloud!.tints!;
// The mesh part is the whole head: measured face dots take the texture; the estimated skull takes the skin tone.
const tone=[0xc8,0x95,0x7a].map(value=>{const c=value/255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);});
let headNodes=0,measuredNodes=0,toned=0,forward=0,red=0,blue=0,otherTinted=0,untinted=0;
for(let index=0;index<scene.cloud!.part.length;index++){
 const at=index*3,tint=tints[at]===tints[at];
 if(owner(index)!=='face'){if(tint)otherTinted++;continue;}
 headNodes++;if(!tint){untinted++;continue;}
 if(Math.abs(tints[at]-tone[0])<1e-4&&Math.abs(tints[at+2]-tone[2])<1e-4){toned++;continue;}
 // Strongly red or blue: coloured from the texture (the measured face, and the estimate where it faces the camera).
 const isRed=tints[at]>.5&&tints[at+2]<.2,isBlue=tints[at+2]>.5&&tints[at]<.2;if(!isRed&&!isBlue)continue;
 measuredNodes++;if(normals[at+2]>.1)forward++;if(isRed)red++;if(isBlue)blue++;
}
assert.equal(headNodes,face.count);assert.equal(untinted,0,'every head dot has a colour: texture or skin tone');
assert.ok(measuredNodes>headNodes*.03&&toned>headNodes*.02,`face and skull both present (${measuredNodes} measured, ${toned} estimated)`);
assert.ok(forward/measuredNodes>.8,`measured face faces the viewer (${(forward/measuredNodes*100).toFixed(0)}%)`);
assert.equal(otherTinted,0,'illustrated parts keep their own colour');
assert.ok(red>measuredNodes*.25&&blue>measuredNodes*.25,'texture coordinates span the face (both halves used)');
assert.ok(view.shape&&[...view.shape.subarray(0,6000*6)].some(value=>value!==0),'exact curvature for measured dots');

// Measured skin wins: cranium dots inside the face outline and in front of it are hidden; the face never is; the
// glasses (another material, in front of the eyes) are untouched.
const hidden=view.hidden!;
let faceHidden=0,craniumHidden=0,craniumFront=0,rimHidden=0;
for(let index=0;index<hidden.length;index++){
 const id=owner(index);
 if(id==='face'&&hidden[index])faceHidden++;
 if(id==='cranium'){if(hidden[index])craniumHidden++;}
 if(id==='rim'&&hidden[index])rimHidden++;
}
for(let index=0;index<hidden.length;index++)if(owner(index)==='cranium'&&!hidden[index]){
 // A visible cranium dot inside the face outline must lie behind the face (more than the tolerance).
 const fit=view.fit!,x=view.positions[index*3]/fit.scale+fit.centre[0],y=view.positions[index*3+1]/fit.scale+fit.centre[1],z=view.positions[index*3+2]/fit.scale+fit.centre[2];
 // Brows, eyes and forehead lie within 20 mm of the pupils' depth (the nose, further forward, is left out of this check).
 if(Math.abs(x)<35&&y>-8&&y<30&&z>20)craniumFront++;
}
assert.equal(faceHidden,0,'the measured face is never hidden');
assert.ok(craniumHidden>200,`illustrated skin over the face is hidden (${craniumHidden})`);
assert.equal(craniumFront,0,'no illustrated skin stays in front of the measured face');
assert.equal(rimHidden,0,'glasses in front of the face stay visible');

// A scene without measured surfaces is unchanged: no tints, and no mesh code path involved.
const plain=buildSceneFromSpec({...spec,parts:spec.parts.filter(part=>part.shape!=='mesh')});
assert.equal(plain.cloud!.tints,undefined);

// Export: a closed shell (every edge shared by exactly two triangles), present in the mesh export.
const shell=meshShell(face),uses=new Map<string,number>();
for(let t=0;t<shell.triangles.length;t+=3)for(let side=0;side<3;side++){const a=shell.triangles[t+side],b=shell.triangles[t+(side+1)%3],key=a<b?`${a},${b}`:`${b},${a}`;uses.set(key,(uses.get(key)||0)+1);}
assert.ok([...uses.values()].every(count=>count===2),'the export shell is closed');
const exported=constructToObject(spec);let meshes=0;exported.object.traverse(child=>{if(child.name==='measured-head-1')meshes++;});
assert.equal(meshes,1,'the measured face is in the 3D export');
// The same build written as a scene script: the script uses the host's person assembly and skin group without
// declaring them; the host places the measured head; an adjustment keeps it.
{
 const {rerunSceneProgram}=await import('../src/shared/sceneScript/rerunSceneProgram');
 const {NodeReplyIncremental}=await import('../src/features/neural-map/server/nodeSceneIncremental');
 const script=`scene({title: "Measured portrait", summary: "A body under a measured head.", space: "object", units: "mm", basis: "Body illustrated under a measured head."})
const width = param("shoulder-width", 420, {min: 300, max: 520, unit: "mm"})
group("coat", {color: "#2b3a4a", material: "matte"})
within("person-1", () => {
  box("torso", {group: "coat", size: [width, 520, 240], at: [0, -480, 0], fillet: 40})
  capsule("left-hand", {group: "skin-1", size: [80, 160, 60], at: [-width / 2 - 60, -620, 0]})
})`;
 const scripted=readNodeSceneReply(script,undefined,[measured]);
 assert.ok('spec' in scripted,'problem' in scripted?scripted.problem:'');
 if('spec' in scripted){
  assert.deepEqual(scripted.spec.parts.map(part=>part.id).sort(),['left-hand','measured-head-1','torso']);
  assert.equal(scripted.spec.groups.find(group=>group.id==='skin-1')?.color,'#c8957a','the host sets the measured tone');
  assert.ok(scripted.spec.program&&scripted.spec.parts.find(part=>part.id==='torso')!.assembly==='person-1');
  const wider=rerunSceneProgram(scripted.spec,{'shoulder-width':500});
  assert.ok('spec' in wider,'problem' in wider?wider.problem:'');
  if('spec' in wider){
   assert.deepEqual(wider.spec.parts.map(part=>part.id).sort(),['left-hand','measured-head-1','torso'],'the measured head stays after an adjustment');
   assert.ok(wider.spec.parts.find(part=>part.id==='measured-head-1')!.mesh,'with its measured surface');
   assert.equal((wider.spec.parts.find(part=>part.id==='torso')!.size as number[])[0],500);
   assert.equal(wider.spec.groups.find(group=>group.id==='skin-1')?.color,'#c8957a');
  }
 }
 // The live preview of a scripted measured build shows the host's head too.
 const events:string[]=[];const stream=new NodeReplyIncremental(200000,[],event=>{if(event.type==='preview-part')events.push(event.part.id);},undefined,[measured]);
 // (A statement previews once the next one starts; the last one waits for the complete reply.)
 stream.feed(script+'\nconsole.log("done")');
 assert.deepEqual(events,['measured-head-1','torso','left-hand']);assert.equal(stream.previewStopped,undefined);
}
console.log('measured surface part: sampling, texture colour, measured-skin precedence, host-only resolution, export, scene scripts');
