import assert from 'node:assert/strict';
import {arrangementFrames,constructionFrames,constructionPlan,holdFrames,nodesOfParts,sliceScene,timelapseFrameCount} from '../src/components/nodeEngine/timelapse/schedule';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {sceneCount,validateNodeScene} from '../src/components/nodeEngine/nodeScene';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

assert.equal(timelapseFrameCount(6,30),180);
assert.equal(timelapseFrameCount(3,10),30);
assert.throws(()=>timelapseFrameCount(600,30),/limited/);

// Three arrangements over ten frames: held in order, shares differing by at most one.
assert.deepEqual(arrangementFrames(3,10),[0,0,0,0,1,1,1,2,2,2]);
assert.deepEqual(arrangementFrames(1,3),[0,0,0]);
assert.throws(()=>arrangementFrames(5,4),/at least 5 frames/);

// Cloud part ids carry a copy suffix; arrivals name the authored part. A mirrored pair (two cloud parts) arrives once.
const ids=['body#0','wing#1','wing#2','eye#3','rivet','outline'];
const arrivals=[{id:'body',atMs:5000},{id:'wing',atMs:6000},{id:'eye',atMs:14000},{id:'rivet',atMs:14000}];
const timed=constructionPlan(ids,arrivals,15000);
assert.equal(timed.timed,true);
assert.deepEqual(timed.steps,[{atMs:5000,parts:[0]},{atMs:6000,parts:[1,2]},{atMs:14000,parts:[3]},{atMs:14000,parts:[4]},{atMs:15000,parts:[5]}],'strokes arrive with the finished reply');
// 11 build frames and 2 held: frame i shows what had arrived by 5 s + i·1 s (first part to finish is 10 s).
assert.deepEqual(constructionFrames(timed,13,2),[1,2,2,2,2,2,2,2,2,4,5,5,5]);
// A log for a different construct is ignored, and so are arrivals with no time between them.
assert.equal(constructionPlan(ids,[{id:'other',atMs:0},{id:'body',atMs:900}]).timed,false);
assert.equal(constructionPlan(ids,arrivals.map(a=>({...a,atMs:100})),100).timed,false);
const untimed=constructionPlan(ids);
assert.deepEqual(untimed.steps.map(step=>step.parts),[[0],[1,2],[3],[4],[5]]);
// Five steps over ten build frames: two frames each; the hold shows the finished construct.
assert.deepEqual(constructionFrames(untimed,13,3),[1,1,2,2,3,3,4,4,5,5,5,5,5]);
// Fewer build frames than steps: steps are skipped, and the last build frame is complete.
assert.deepEqual(constructionFrames(untimed,3,0),[1,2,5]);
assert.equal(holdFrames(180,30),45);assert.equal(holdFrames(30,10),7);
assert.throws(()=>constructionFrames({steps:[],timed:false},10,0),/no parts/);

// A slice of a built construct keeps its nodes exactly: positions, normals, part ids and the links between them.
const spec=nodeSceneSpecSchema.parse({version:1,title:'Slice',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],
 points:[{id:'p1',label:'P1',group:'g',at:[0,2,0]},{id:'p2',label:'P2',group:'g',at:[1,2,0]}],links:[['p1','p2']],
 parts:[{id:'box',label:'Box',group:'g',shape:'box',size:[1,1,1],at:[0,0,0],count:300,details:[]},{id:'ball',label:'Ball',group:'g',shape:'sphere',size:[1,1,1],at:[2,0,0],count:200,details:[]}],
 arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'u'}],layout:'as-built'},{id:'b',label:'B',description:'x',axes:[{label:'u'}],layout:'apart'}]});
const scene=buildSceneFromSpec(spec),part=scene.cloud!.part,names=scene.cloud!.parts.map(p=>p.id);
const ballAndP2=nodesOfParts(scene,names.flatMap((id,i)=>id.startsWith('ball')||id==='p2'?[i]:[]));
assert.equal(ballAndP2.length,201);
const slice=sliceScene(scene,0,ballAndP2);
assert.equal(sceneCount(slice),201);assert.equal(slice.formations.length,1);
assert.deepEqual(validateNodeScene(slice),[]);
for(let i=0;i<201;i++){const from=ballAndP2[i];
 for(let k=0;k<3;k++){assert.equal(slice.formations[0].positions[i*3+k],scene.formations[0].positions[from*3+k]);assert.equal(slice.formations[0].normals![i*3+k],scene.formations[0].normals![from*3+k]);}
 for(let k=0;k<6;k++)assert.equal(slice.formations[0].shape![i*6+k],scene.formations[0].shape![from*6+k]);
 assert.equal(slice.cloud!.part[i],part[from]);}
assert.equal(slice.formations[0].hidden,undefined,'a part drawn alone is not buried yet');
assert.equal(slice.formations[0].links!.length,0,'the p1–p2 link needs both ends');
const points=nodesOfParts(scene,names.flatMap((id,i)=>id==='p1'||id==='p2'?[i]:[]));
assert.deepEqual([...sliceScene(scene,0,points).formations[0].links!],[0,1]);
console.log('nodeTimelapseSchedule: ok');
