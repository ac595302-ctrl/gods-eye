import assert from 'node:assert/strict';
import {packNodeScene,readNodeSceneSnapshot,unpackNodeScene,snapshotNodeCount,MAX_SCENE_SNAPSHOT_BYTES} from '../src/shared/nodeSceneSnapshot';
import {readNodeConstruct} from '../src/shared/nodeConstruct';
import {EXAMPLE_RNA,rnaScene} from '../src/components/nodeEngine/translators/rnaScene';
import {tacticsScene} from '../src/components/nodeEngine/translators/soccerScene';
import {clothScene} from '../src/components/nodeEngine/translators/simulationScene';
import {sceneCount,type NodeScene} from '../src/components/nodeEngine/nodeScene';
const cases=[
 {scene:rnaScene(EXAMPLE_RNA,'Snapshot RNA'),recipe:{version:1 as const,translator:'rna' as const,sequence:EXAMPLE_RNA,name:'Snapshot RNA'}},
 {scene:tacticsScene([4,3,3],[4,4,2],'Snapshot tactics'),recipe:{version:1 as const,translator:'tactics' as const,home:[4,3,3],away:[4,4,2],name:'Snapshot tactics'}},
 {scene:clothScene(),recipe:{version:1 as const,translator:'cloth' as const}},
];
for(const {scene,recipe} of cases){
 const packed=packNodeScene(scene,recipe),copy=JSON.parse(JSON.stringify(packed)),opened=unpackNodeScene(copy);
 assert.equal(snapshotNodeCount(packed),sceneCount(scene));assert.deepEqual(opened.nodes,scene.nodes);assert.deepEqual(opened.groups,scene.groups);assert.deepEqual(opened.basis,scene.basis);assert.equal(opened.source,scene.source);assert.equal(opened.legend,scene.legend);
 assert.equal(opened.formations.length,scene.formations.length);
 for(let i=0;i<scene.formations.length;i++){const before=scene.formations[i],after=opened.formations[i];assert.equal(after.id,before.id);assert.equal(after.description,before.description);assert.deepEqual(after.axes,before.axes);for(const key of ['positions','normals','links','linkWeights'] as const)assert.deepEqual(after[key],before[key],`${recipe.translator}: ${key} is byte-exact, not regenerated or rounded`);}
 const saved=readNodeConstruct({content:{constructVersion:2,snapshot:copy,request:'Keep every view'}});assert.ok(saved?.snapshot);assert.deepEqual(saved.snapshot.recipe,recipe);
 assert.equal(readNodeConstruct({content:{constructVersion:99,snapshot:copy}}),null);assert.equal(readNodeConstruct({content:{snapshot:copy}}),null,'a new save format cannot masquerade as a legacy procedural save');
 assert.equal(readNodeConstruct({content:{constructVersion:2,snapshot:copy,layoutRecordIds:['foreign']}}),null);
 if(recipe.translator==='cloth'){assert.equal(sceneCount(opened),3136);assert.equal(opened.formations.length,30);assert.equal(opened.links,opened.formations[29].links,'one shared link array survives reopening');assert.equal(packed.buffers.length,31,'30 position arrays plus one shared link array');assert.ok(Buffer.byteLength(JSON.stringify(packed))<MAX_SCENE_SNAPSHOT_BYTES);}
}
const source=cases[0].scene,recipe=cases[0].recipe;
assert.throws(()=>packNodeScene({...source,basis:{kind:'source',note:'External bytes'}},recipe),/original dataset/);
const forbidden:NodeScene={...source,nodes:source.nodes.map((node,i)=>i?node:{...node,ref:{kind:'observation',id:'private-original'}})};assert.throws(()=>packNodeScene(forbidden,recipe),/original dataset/);
// F-165: a table drawn from an attached file keeps its observed rows; the construct record keeps the file whole.
{
 const {tableScene}=await import('../src/features/neural-map/ui/nodeTableScene');
 const table=tableScene('station,zone,level\nA,North,1.5\nB,South,2.25\nC,North,3\n','readings.csv')!;
 const packedTable=packNodeScene(table,{version:1,translator:'table',name:'readings.csv'});
 assert.deepEqual(unpackNodeScene(packedTable).nodes,table.nodes,'observed rows round-trip exactly');
 assert.throws(()=>packNodeScene(table,recipe),/original dataset/,'another translator cannot carry observed rows');
 assert.equal(readNodeSceneSnapshot({...JSON.parse(JSON.stringify(packedTable)),recipe}),null,'a non-table snapshot with observed rows is refused');
 const kept={originalId:'orig-table',sha256:'c'.repeat(64),bytes:64};
 const construct={constructVersion:2,snapshot:packedTable,request:'',evidenceIds:[],memoryRecordIds:[],attachmentExcerpt:{id:'readings.csv',title:'readings.csv',text:'station,zone,level',original:kept}};
 assert.ok(readNodeConstruct({content:{...construct,originalIds:['orig-table']}}),'readable with its file attached');
 assert.equal(readNodeConstruct({content:construct}),null,'a table view without its attached file is not opened');
}
const bad=()=>JSON.parse(JSON.stringify(packNodeScene(source,recipe)));
let altered=bad();altered.buffers[altered.scene.formations[0].positions].length++;assert.equal(readNodeSceneSnapshot(altered),null);
altered=bad();altered.buffers[altered.scene.formations[0].positions].type='u32-le';assert.equal(readNodeSceneSnapshot(altered),null);
altered=bad();altered.scene.labels=[{index:source.nodes.length,text:'Outside the scene'}];assert.equal(readNodeSceneSnapshot(altered),null);
altered=bad();const at=altered.scene.formations[0].positions;const bytes=Buffer.from(altered.buffers[at].data,'base64');bytes.writeFloatLE(NaN,0);altered.buffers[at].data=bytes.toString('base64');assert.throws(()=>unpackNodeScene(altered),/numeric/);
altered=bad();altered.scene.nodes[0].ref.kind='record';assert.equal(readNodeSceneSnapshot(altered),null);
altered=bad();altered.scene.groups[0].label='x'.repeat(MAX_SCENE_SNAPSHOT_BYTES);assert.equal(readNodeSceneSnapshot(altered),null);
console.log('Complete local snapshots: RNA, tactics, 30 cloth frames, shared buffers, exact metadata, source refusal, malformed/oversize/unsupported versions pass.');
