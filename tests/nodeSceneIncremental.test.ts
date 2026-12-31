import assert from 'node:assert/strict';
import {NodeSceneIncremental} from '../src/features/neural-map/server/nodeSceneIncremental';
import {NodePreviewValidator} from '../src/shared/nodeBuildPreview';
import {buildSceneFromSpec,type PartSampleCache} from '../src/components/nodeEngine/buildSceneFromSpec';
import {seededRandom} from '../src/components/nodeEngine/nodeScene';
import {rubberDuckSpec} from '../src/components/nodeEngine/translators/goldenObjects';
const spec=rubberDuckSpec(),text=JSON.stringify(spec),events:any[]=[];
const stream=new NodeSceneIncremental(250000,[],event=>events.push(event));
const firstEnd=text.indexOf(JSON.stringify(spec.parts[0]))+JSON.stringify(spec.parts[0]).length;
stream.feed(text.slice(0,firstEnd));assert.equal(events[0].type,'preview-start');assert.equal(events[1].type,'preview-part','first part delivered without the rest of the reply');
for(const char of text.slice(firstEnd))stream.feed(char);
assert.equal(events.filter(x=>x.type==='preview-part').length,spec.parts.length);
const escaped={...spec,title:'Duck "α" \\ {x}',summary:'Text with [braces] and escaped quote " .'};
const escapedEvents:any[]=[];const other=new NodeSceneIncremental(250000,[],event=>escapedEvents.push(event));for(const char of JSON.stringify(escaped))other.feed(char);assert.equal(escapedEvents[0].header.title,escaped.title);
const start=events[0],part=events[1];
// Over the budget the preview checks the item but does not draw it (the final reply is scaled to fit, nodeBudget.ts).
const limited=new NodePreviewValidator(100);limited.accept(start);assert.equal(limited.accept({...part,part:{...part.part,count:100,repeat:{times:2},mirror:'x'}}),null);assert.equal(limited.overBudget,1);
const duplicate=new NodePreviewValidator(250000);duplicate.accept(start);duplicate.accept(part);assert.throws(()=>duplicate.accept(part),/Duplicate/);
const unknown=new NodePreviewValidator(250000);unknown.accept(start);assert.throws(()=>unknown.accept({...part,part:{...part.part,group:'missing'}}));
assert.throws(()=>unknown.accept({type:'preview-point',point:{id:'x',label:'Unsupported',group:spec.groups[0].id,at:[0,0,0],evidenceId:'not-supplied'}}),/evidence/);
const beforeHeader:any[]=[];const reordered={parts:spec.parts,...Object.fromEntries(Object.entries(spec).filter(([key])=>key!=='parts'))};new NodeSceneIncremental(250000,[],event=>beforeHeader.push(event)).feed(JSON.stringify(reordered));assert.equal(beforeHeader.filter(x=>x.type==='preview-part').length,spec.parts.length);
assert.throws(()=>new NodeSceneIncremental(250000,[],()=>{}).feed('{"version":1,"version":1,'),/Duplicate/);
assert.throws(()=>new NodeSceneIncremental(250000,[],()=>{}).feed(' '.repeat(1500001)),/budget/);
const cache:PartSampleCache=new Map(),sampleRandom=seededRandom(20261101);for(const part of spec.parts)buildSceneFromSpec({...spec,parts:[part],points:[],links:[],arrangements:[{id:'a',label:'A',description:'Source positions',layout:'as-built',axes:[{label:'Source'}]}]},{sourceCoordinates:true,sampleCache:cache,sampleRandom});
const snapshots=[...cache.values()].flatMap(item=>item.copies.map(copy=>copy.position));
const built=buildSceneFromSpec(spec,{sampleCache:cache});assert.ok(built.formations[0].positions.length>0);assert.deepEqual([...cache.values()].flatMap(item=>item.copies.map(copy=>copy.position)),snapshots,'final assembly reuses previously sampled geometry');
assert.deepEqual(built.formations[0].positions,buildSceneFromSpec(spec).formations[0].positions,'saving/reopening reproduces the same geometry as the streamed result');
console.log('Incremental parts before final text, split JSON/Unicode, ordering, validation/budgets and final sample reuse pass.');
// An invalid streamed item must stop the engine callback, rather than spend the
// remainder of a paid response waiting to reject it only at completion.
const {translateNodeScene}=await import('../src/features/neural-map/server/nodeSceneTranslator');
let reachedTail=false;
await assert.rejects(()=>translateNodeScene({model:'fixture',effort:'low',request:'A bridge'}, {id:'codex',run:async(input:any)=>{input.onText(JSON.stringify({...spec,parts:[{...spec.parts[0],group:'absent'}]}));reachedTail=true;return text;}} as any,{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',efforts:['low']}]} as any,new AbortController().signal,undefined,()=>{}));
assert.equal(reachedTail,false,'invalid geometry interrupts rather than consuming the remaining response');

// Refinement keepParts: kept parts are restored exactly (optionally moved), previewed from the base scene,
// and the base scene's groups count as declared during streaming.
{
 const {readNodeSceneReply,restoreKeptParts}=await import('../src/features/neural-map/server/nodeSceneReply');
 const {NodeSceneIncremental}=await import('../src/features/neural-map/server/nodeSceneIncremental');
 const base:any={version:1,title:'Ring on hand',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'gold',label:'Ring',material:'metal'},{id:'skin',label:'Skin',material:'skin'}],
  parts:[{id:'ring-band',label:'Band',group:'gold',shape:'torus',size:[2,.4,2],at:[0,5,0],count:300,details:[]},
   {id:'ring-face',label:'Face',group:'gold',shape:'loft',sections:[{center:[0,5.4,0],across:[.6,0,0],up:[0,0,.6]},{center:[0,5.6,0],across:[.6,0,0],up:[0,0,.6]}],capped:true,size:[1,1,1],at:[0,0,0],count:200,details:[]},
   {id:'finger',label:'Finger',group:'skin',shape:'capsule',size:[1.6,8,1.6],at:[0,4,0],count:600,details:[]}],
  points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'mm'}],layout:'as-built'}]};
 const reply={version:1,title:'Ring on a slimmer hand',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'skin',label:'Skin',material:'skin'}],
  keepParts:['ring-band',{id:'ring-face',offset:[0,-.5,0]}],
  parts:[{id:'finger',label:'Finger',group:'skin',shape:'capsule',size:[1.4,8.5,1.4],at:[0,4,0],count:700,details:[]}],points:[],links:[],arrangements:base.arrangements};
 const read=readNodeSceneReply(JSON.stringify(reply),base);
 assert.ok('spec' in read,JSON.stringify(read));
 const spec=(read as any).spec;
 assert.deepEqual(spec.parts.map((p:any)=>p.id),['ring-band','ring-face','finger'],'kept parts first, then written ones');
 assert.deepEqual(spec.parts[0],base.parts[0],'kept exactly');
 assert.deepEqual(spec.parts[1].sections.map((s:any)=>s.center[1]),[4.9,5.1],'a kept loft moves by its offset');
 assert.equal(spec.parts[2].count,700,'the rewritten part is the new one');
 assert.ok(spec.groups.some((g:any)=>g.id==='gold'),'base groups stay available');
 assert.ok('problem' in readNodeSceneReply(JSON.stringify({...reply,keepParts:['no-such-part']}),base),'an unknown kept id is refused');
 assert.ok('problem' in restoreKeptParts({keepParts:['ring-band']},undefined),'keepParts needs a scene to refine');
 assert.deepEqual((restoreKeptParts({keepParts:['finger'],parts:[reply.parts[0]]},base) as any).value.parts.map((p:any)=>p.count),[700],'kept and rewritten: the rewrite wins');
 // Streaming: kept parts preview from the base; base groups are declared; a later rewrite of a kept id is skipped.
 const events:any[]=[];const stream=new NodeSceneIncremental(10000,[],event=>events.push(event),base);
 stream.feed(JSON.stringify({...reply,parts:[{...reply.parts[0],id:'nail',group:'gold',shape:'box',size:[.5,.1,.5],at:[0,8,0],count:40,details:[]},{...base.parts[0]}]}));
 const previewed=events.filter(e=>e.type==='preview-part').map(e=>e.part.id);
 assert.deepEqual(previewed,['ring-band','ring-face','nail'],`kept parts preview once (${previewed})`);
 assert.ok(events[0].header.groups.some((g:any)=>g.id==='gold'),'base groups declared in the preview header');
 console.log('keepParts ok');
}
