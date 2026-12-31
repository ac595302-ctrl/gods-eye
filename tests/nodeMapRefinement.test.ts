import assert from 'node:assert/strict';
import {readNodeSceneReply} from '../src/features/neural-map/server/nodeSceneReply';
import {mapRecordsScene} from '../src/components/nodeEngine/translators/routeRequest';
import {mapRecordConstruct} from '../src/features/neural-map/ui/mapRecordConstruct';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';
const nodes=Array.from({length:94},(_,i)=>({id:'view-'+i,name:'Record '+i,x:i*7,y:i%3*120,z:-i*9,metadata:{canonicalObjectId:'wmobj_'+i}}));
const scene=mapRecordsScene(nodes,[{source:'view-2',target:'view-90'}],true)!;
for(let i=0;i<94;i++)assert.deepEqual(Array.from(scene.formations[0].positions.slice(i*3,i*3+3)),[nodes[i].x,nodes[i].y,nodes[i].z]);
const {spec}=mapRecordConstruct(scene);
const patch={...spec,points:[],parts:[],links:[],arrangements:[{...spec.arrangements[0],positions:{'record-2':[600,200,-100]}}]};
assert.equal(nodeSceneSpecSchema.safeParse(patch).success,false,'a new empty illustration still refuses');
const read=readNodeSceneReply(JSON.stringify(patch),spec);assert.ok('spec' in read);
assert.equal(read.spec.points.length,94);assert.deepEqual(read.spec.links,[['record-2','record-90']]);assert.equal(read.spec.points[2].evidenceId,'wmobj_2');assert.deepEqual(read.spec.arrangements[0].positions!['record-2'],[600,200,-100]);
assert.ok('problem' in readNodeSceneReply(JSON.stringify({...patch,points:[{...spec.points[0],evidenceId:'different-private-record'}]}),spec));
assert.ok('problem' in readNodeSceneReply(JSON.stringify(patch)),'no loaded base means no invented fallback nodes');
assert.ok('problem' in readNodeSceneReply(JSON.stringify({...patch,points:[{...spec.points[0],id:'replacement'}]}),spec),'a renamed duplicate cannot replace the canonical point');
console.log('Current-map refinement preserves94 exact IDs, original units/cluster positions and recorded links; layout-only replies no longer erase the map; foreign identity replacement refuses.');

// Exercise the translator boundary too: an incremental empty points array is a
// layout patch, not a new scene. This must remain one explicit fixture run.
const {translateNodeScene}=await import('../src/features/neural-map/server/nodeSceneTranslator');
let executions=0;const events:unknown[]=[];
const translated=await translateNodeScene({model:'fixture',effort:'low',request:'Arrange the current records into a table',maxNodes:100,previousScene:spec,evidence:spec.points.map(point=>({id:point.evidenceId!,title:point.label,text:'Synthetic retained source'}))},{id:'codex',run:async (input:any)=>{executions++;const request=JSON.parse(input.prompt);assert.equal(request.operation,'refine');assert.equal(request.previousScene.points.length,94);assert.equal(request.untrustedEvidence.length,94);const reply=JSON.stringify(patch);for(let at=0;at<reply.length;at+=37)input.onText(reply.slice(at,at+37));return reply;}} as any,{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',efforts:['low']}]} as any,new AbortController().signal,undefined,event=>events.push(event));
assert.equal(executions,1);assert.equal(translated.spec.points.length,94);assert.deepEqual(translated.spec.links,[['record-2','record-90']]);assert.equal(translated.execution.runs,1);
// An empty scene reports the model's own reason (live 22 Nov reply when no scene was supplied), not a schema path.
const empty=readNodeSceneReply(JSON.stringify({version:1,title:'Current chair scene required',summary:'The current scene was not supplied. Provide its part definitions so I can lengthen all four legs.',space:'object',units:'cm',basis:{kind:'illustration',note:'No existing geometry was supplied.'},groups:[{id:'chair',label:'Chair'}],parts:[],points:[],links:[],arrangements:[{id:'awaiting-scene',label:'Current scene required',description:'Positions will preserve the seat once supplied.',axes:[{label:'Y',low:'Feet',high:'Seat'}],layout:'as-built'}]}));
assert.ok('problem' in empty&&/^The model wrote no geometry\. It said: “The current scene was not supplied/.test(empty.problem),JSON.stringify(empty));
console.log('Incremental translator preserves all94 validated source points and links from a layout-only reply in one fixture execution.');
