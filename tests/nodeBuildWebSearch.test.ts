import assert from 'node:assert/strict';
import {decodeBuildImages,translateNodeScene} from '../src/features/neural-map/server/nodeSceneTranslator';

// Build runs as a scene-building turn: native web search only without private Memory evidence, images
// checked by their real format before any run, and each search reported as progress. Mocked transport.
const status:any={id:'codex',installed:true,authenticated:true,models:[{id:'fixture',efforts:['high']}]};
const scene={version:1,title:'Hand',summary:'A hand.',space:'object',basis:{kind:'illustration',note:'Shape only.'},groups:[{id:'skin',label:'Skin',material:'skin'}],
 parts:[{id:'palm',label:'Palm',group:'skin',shape:'box',size:[8,2,9],at:[0,0,0],count:400,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'cm'}],layout:'as-built'}]};
const runs:any[]=[];
const engine:any={id:'codex',run:async(input:any)=>{runs.push(input);input.onNativeWebSearch?.({id:'w1',summary:'Search',state:'running'});input.onNativeWebSearch?.({id:'w1',summary:'Search · human hand proportions',state:'completed'});input.onNativeWebSearch?.({id:'w1',summary:'Search · human hand proportions',state:'completed'});return JSON.stringify(scene);}};
const base={model:'fixture',effort:'high',request:'A glowing ring hand',maxNodes:5000};
const searches:string[]=[];
await translateNodeScene(base,engine,status,new AbortController().signal,undefined,undefined,summary=>searches.push(summary));
assert.equal(runs[0].capabilityProfile,'scene-building');assert.equal(runs[0].allowNativeWebSearch,true,'web search for an illustrative build');
assert.deepEqual(runs[0].tools,[]);assert.equal(runs[0].allowNativeExperts,false);
assert.deepEqual(searches,['Search · human hand proportions'],'each search is reported once, on completion, with its query');

await translateNodeScene({...base,evidence:[{id:'rec-1',title:'Private',text:'x'}]},engine,status,new AbortController().signal);
assert.equal(runs[1].allowNativeWebSearch,false,'no web search with private evidence in the request');
await translateNodeScene({...base,previousScene:{...scene,points:[{id:'p',label:'P',group:'skin',at:[0,0,0],evidenceId:'rec-1'}]},previousMemoryIds:['rec-1']},engine,status,new AbortController().signal).catch(()=>undefined);
assert.equal(runs[2].allowNativeWebSearch,false,'nor when refining a source-backed scene');

// Images: real PNG/JPEG bytes only, bounded; they reach the run as image attachments.
const png=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,1,2,3,4]).toString('base64');
await translateNodeScene({...base,images:[{label:'Render of the current scene',mime:'image/png',data:png}]},engine,status,new AbortController().signal);
assert.equal(runs[3].attachments.length,1);assert.equal(runs[3].attachments[0].kind,'image');assert.equal(runs[3].attachments[0].name,'Render of the current scene');
assert.throws(()=>decodeBuildImages([{label:'x',mime:'image/jpeg',data:png}]),/not a readable JPEG/,'a PNG labelled JPEG is refused');
const before=runs.length;
await assert.rejects(translateNodeScene({...base,images:[{label:'x',mime:'image/png',data:Buffer.from('not an image at all, just text').toString('base64')}]},engine,status,new AbortController().signal),/No model request was started/);
assert.equal(runs.length,before,'a bad image never starts a run');
console.log('nodeBuildWebSearch ok');
