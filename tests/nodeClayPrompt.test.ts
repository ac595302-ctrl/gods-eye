import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {CLAY_INSTRUCTIONS,CLAY_PROMPT_EXAMPLE,NODE_TRANSLATOR_INSTRUCTIONS,SDF_INSTRUCTIONS,nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';
import {checkSdfTree,MAX_SDF_COST} from '../src/shared/sdfTree';

// The clay and sculpt prompt section (K.2): short, included whole right after the sdf section, and its example is
// a real scene part that parses, stays within the cost limit and builds.
assert.ok(NODE_TRANSLATOR_INSTRUCTIONS.includes(SDF_INSTRUCTIONS+CLAY_INSTRUCTIONS),'the section follows the sdf section whole');
assert.ok(CLAY_INSTRUCTIONS.length<2200,`the section stays short (${CLAY_INSTRUCTIONS.length} characters)`);
const shown=JSON.parse(CLAY_INSTRUCTIONS.slice(CLAY_INSTRUCTIONS.indexOf('{"id":"hood"'),CLAY_INSTRUCTIONS.lastIndexOf('}')+1));
assert.deepEqual(shown,JSON.parse(JSON.stringify(CLAY_PROMPT_EXAMPLE)),'the prompt shows the checked example');
const check=checkSdfTree(shown.sdf);
assert.ok(check.ok,check.problems.join('; '));assert.ok(check.cost<=MAX_SDF_COST/4,`the example is cheap (${check.cost})`);
for(const brush of ['grab','draw','inflate','smooth','crease','flatten'])assert.ok(CLAY_INSTRUCTIONS.includes(brush),`${brush} is taught`);
const spec=nodeSceneSpecSchema.parse({version:1,title:'Hood',summary:'Clay example.',space:'object',units:'cm',basis:{kind:'illustration',note:'Example.'},groups:[{id:'rubber',label:'Rubber',material:'matte'}],parts:[shown],points:[],links:[],arrangements:[{id:'built',label:'As built',description:'As built.',axes:[{label:'Shape'}],layout:'as-built'}]});
const scene=buildSceneFromSpec(spec),count=scene.cloud!.part.length;
assert.ok(count>=22000,`the example builds ${count} nodes`);
const positions=scene.formations[0].positions,fit=scene.formations[0].fit!;let front=-Infinity;
for(let i=0;i<count;i++)front=Math.max(front,positions[i*3+2]/fit.scale+fit.centre[2]);
// The grabbed snout reaches past the clay's own front (blob at z = 7 + 5) by part of the grab's 3 cm.
assert.ok(front>12.5,`the grab pulls the snout forward (front at z = ${front.toFixed(2)} cm)`);
console.log(`nodeClayPrompt: ok (${CLAY_INSTRUCTIONS.length} characters, ${count} nodes)`);
