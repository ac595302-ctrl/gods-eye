import assert from 'node:assert/strict';
import {translateNodeScene} from '../src/features/neural-map/server/nodeSceneTranslator';
import {readNodeSceneReply} from '../src/features/neural-map/server/nodeSceneReply';
import {NodeReplyIncremental} from '../src/features/neural-map/server/nodeSceneIncremental';
import type {NodePreviewEvent} from '../src/shared/nodeBuildPreview';

// A Build whose model replies with a scene script: streamed as text, previewed part by part, read into the same
// checked scene as a JSON reply, with its program kept for adjustment and refinement. Mocked transport, no model run.
const status:any={id:'codex',installed:true,authenticated:true,models:[{id:'fixture',efforts:['high']}]};
const script=`\`\`\`js
scene({title: "Stool", summary: "A three-legged stool.", space: "object", units: "cm", basis: "Illustration; typical stool dimensions."})
const legs = param("legs", 3, {min: 3, max: 6, step: 1})
const height = param("height", 45, {min: 30, max: 75, unit: "cm"})
group("wood", {color: "#a77b52", material: "matte"})
assembly("stool", {at: [0, 0, 0]})
within("stool", () => {
  cylinder("seat", {size: [34, 3, 34], at: [0, height - 1.5, 0], fillet: 0.8})
  for (let i = 0; i < legs; i++) {
    const a = i / legs * Math.PI * 2, foot = [Math.cos(a) * 15, 0, Math.sin(a) * 15], top = [Math.cos(a) * 11, height - 2, Math.sin(a) * 11]
    path(\`leg-\${i + 1}\`, {points: [foot, vec.lerp(foot, top, 0.5), top]})
  }
})
\`\`\``;
const runs:any[]=[];
const chunks=(text:string,size:number)=>Array.from({length:Math.ceil(text.length/size)},(_,i)=>text.slice(i*size,i*size+size));
const engine:any={id:'codex',run:async(input:any)=>{runs.push(input);for(const chunk of chunks(script,23))input.onText(chunk);return script;}};
const events:NodePreviewEvent[]=[];
const result=await translateNodeScene({model:'fixture',effort:'high',request:'A three-legged stool',maxNodes:20000},engine,status,new AbortController().signal,undefined,event=>events.push(event));
assert.match(runs[0].developerInstructions,/# 11\. Scene scripts/,'the model is told about scene scripts');
assert.match(runs[0].developerInstructions,/Reply with ONE scene only, in one of two forms/);
// The preview: a header, then the seat and the legs as their statements arrive (the last waits for the whole reply).
assert.equal(events[0].type,'preview-start');
assert.deepEqual(events.filter(e=>e.type==='preview-part').map(e=>(e as {part:{id:string}}).part.id),['seat','leg-1','leg-2','leg-3']);
// The scene that is kept: checked like a JSON reply, with the script and its params.
assert.deepEqual(result.spec.parts.map(part=>part.id),['seat','leg-1','leg-2','leg-3']);
assert.equal(result.spec.program?.language,'scene-script');
assert.deepEqual(result.spec.program?.params.map(p=>[p.id,p.value]),[['legs',3],['height',45]]);
assert.ok(result.spec.parts.reduce((sum,part)=>sum+part.count,0)<=20000,'auto counts respect maxNodes');
assert.equal(result.spec.parts[0].assembly,'stool');

// Refining a scripted construct sends its script, param values and an outline, not every part.
const refined=`scene({title: "Stool", summary: "A taller four-legged stool.", space: "object", units: "cm", basis: "Illustration."})
const legs = param("legs", 4, {min: 3, max: 6, step: 1})
group("wood", {color: "#8a5f3a", material: "matte"})
cylinder("seat", {size: [34, 3, 34], at: [0, 60, 0]})
for (let i = 0; i < legs; i++) cylinder(\`leg-\${i + 1}\`, {size: [3, 60, 3], at: [Math.cos(i / legs * 6.283) * 13, 30, Math.sin(i / legs * 6.283) * 13]})`;
const refineEngine:any={id:'codex',run:async(input:any)=>{runs.push(input);input.onText(refined);return refined;}};
const second=await translateNodeScene({model:'fixture',effort:'high',request:'Make it taller with four legs',maxNodes:20000,previousScene:result.spec},refineEngine,status,new AbortController().signal,undefined,()=>undefined);
const prompt=JSON.parse(runs[1].prompt);
assert.equal(prompt.previousScript,result.spec.program!.source);
assert.deepEqual(prompt.previousParams,{legs:3,height:45});
assert.equal(prompt.previousScene,undefined,'the full previous parts are not resent');
assert.deepEqual(prompt.previousSceneOutline.parts.map((p:{id:string})=>p.id),['seat','leg-1','leg-2','leg-3']);
assert.deepEqual(second.spec.parts.map(part=>part.id),['seat','leg-1','leg-2','leg-3','leg-4']);
assert.equal(second.spec.groups.find(group=>group.id==='wood')!.color,'#8a5f3a','a script’s own groups replace the previous ones');

// A JSON reply still works, never carries a program, and is told apart from a script by its first character.
const json={version:1,title:'Box',summary:'A box.',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],parts:[{id:'b',label:'B',group:'g',shape:'box',size:[1,1,1],at:[0,0,0],count:100,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'u'}],layout:'as-built'}],program:{language:'scene-script',version:1,source:'x',params:[]}};
const fromJson=readNodeSceneReply(JSON.stringify(json));
assert.ok('spec' in fromJson&&fromJson.spec.program===undefined,'a model cannot write the program field');
assert.ok('spec' in readNodeSceneReply('Here is the scene: '+JSON.stringify({...json,program:undefined})),'commentary before a JSON object is still JSON');
const prose=readNodeSceneReply('I cannot build that request.');
assert.ok('problem' in prose&&prose.problem==='The model returned text instead of a scene.');
const broken=readNodeSceneReply('group("g", {})\nbox("b", {size: [1, 1]})');
assert.ok('problem' in broken&&/The scene script could not run\. Line 2: box "b": size/.test(broken.problem),'a script problem names its line');
// A script's preview problem never stops the build: the complete reply decides.
{
 const seen:NodePreviewEvent[]=[];const stream=new NodeReplyIncremental(20000,[],event=>seen.push(event));
 stream.feed('group("g", {})\nbox("a", {size: [1, 1, 1]})\nmissing()\nbox("b", {size: [1, 1, 1]})\n');
 assert.equal(seen.filter(e=>e.type==='preview-part').length,1);assert.match(stream.previewStopped||'',/missing is not defined/);
 const json2:NodePreviewEvent[]=[];const other=new NodeReplyIncremental(20000,[],event=>json2.push(event));
 for(const piece of chunks(JSON.stringify({...json,program:undefined}),17))other.feed(piece);
 assert.deepEqual(json2.map(e=>e.type),['preview-start','preview-part'],'a JSON reply previews as before');
}
// A script that refines a record scene: the canonical record points it leaves out are restored with their group and
// links, and an adjustment keeps them (they are host additions, not script output).
{
 const {rerunSceneProgram}=await import('../src/shared/sceneScript/rerunSceneProgram');
 const base:any={version:1,title:'Port strike',summary:'Two synthetic records.',space:'abstract',basis:{kind:'data',note:'Synthetic records.'},
  groups:[{id:'article',label:'Articles'}],parts:[],strokes:[],
  points:[{id:'a1',label:'Synthetic strike begins',group:'article',at:[0,0,0],details:[],evidenceId:'rec-1'},{id:'a2',label:'Synthetic talks stall',group:'article',at:[10,0,0],details:[],evidenceId:'rec-2'}],
  links:[['a1','a2']],arrangements:[{id:'x',label:'Placed',description:'x',axes:[{label:'Order'}],layout:'as-built'}]};
 const reply=`scene({title: "Port strike with a quay", summary: "Two synthetic records over an illustrated quay.", space: "abstract", basis: "Records from the scene; the quay is an illustration."})
const quay = param("quay-length", 40, {min: 20, max: 80})
group("quay", {color: "#6b7785", material: "matte"})
box("quay", {size: [quay, 1, 6], at: [5, -3, 0]})`;
 const read=readNodeSceneReply(reply,base);
 assert.ok('spec' in read,'problem' in read?read.problem:'');
 if('spec' in read){
  assert.deepEqual(read.spec.points.map(point=>point.id),['a1','a2'],'the records stay');
  assert.deepEqual(read.spec.groups.map(group=>group.id).sort(),['article','quay']);
  const longer=rerunSceneProgram(read.spec,{'quay-length':70});
  assert.ok('spec' in longer,'problem' in longer?longer.problem:'');
  if('spec' in longer){
   assert.deepEqual(longer.spec.points.map(point=>[point.id,point.evidenceId]),[['a1','rec-1'],['a2','rec-2']],'records survive an adjustment with their ids');
   assert.deepEqual(longer.spec.links,[['a1','a2']]);
   assert.equal((longer.spec.parts.find(part=>part.id==='quay')!.size as number[])[0],70);
  }
 }
}
console.log('scene script builds: preview, kept program, refinement, record scenes and JSON compatibility checked');
