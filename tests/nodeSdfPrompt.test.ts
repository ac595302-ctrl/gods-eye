import assert from 'node:assert/strict';
import {NODE_TRANSLATOR_INSTRUCTIONS,SDF_INSTRUCTIONS,SDF_PROMPT_EXAMPLE,nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {compileSdf} from '../src/components/nodeEngine/sdfSurface';

// The prompt's sdf section: present once in the translator instructions, and its example is a real, valid part
// that builds the panel it describes (vent slots through, screw heads standing on the face, a seam groove).
assert.equal(NODE_TRANSLATOR_INSTRUCTIONS.split('# 11. Signed-distance parts and finishes').length,2,'one sdf section');
assert.ok(NODE_TRANSLATOR_INSTRUCTIONS.includes(SDF_INSTRUCTIONS),'the section is included whole');
assert.ok(SDF_INSTRUCTIONS.length<3600,`the section stays short (${SDF_INSTRUCTIONS.length} characters)`);
const example=JSON.parse(SDF_INSTRUCTIONS.slice(SDF_INSTRUCTIONS.indexOf('{"id":"panel"'),SDF_INSTRUCTIONS.lastIndexOf('}')+1));
assert.deepEqual(example,JSON.parse(JSON.stringify(SDF_PROMPT_EXAMPLE)),'the prompt shows the checked example');
const spec=nodeSceneSpecSchema.parse({version:1,title:'Panel',summary:'x',space:'object',units:'mm',basis:{kind:'illustration',note:'x'},
 groups:[{id:'paint',label:'Paint',color:'#c9c6bb',material:'plastic',roughness:.45,wear:.5,grime:.4}],points:[],links:[],
 arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'mm'}],layout:'as-built'}],parts:[example]});
const {distance}=compileSdf(spec.parts[0].sdf);
assert.ok(distance(0,0,0)<0,'solid panel');
// Six centred slots 9 mm apart: open at ±4.5, ±13.5 and ±22.5, solid between them and beyond.
for(const x of [-22.5,-13.5,-4.5,4.5,13.5,22.5])assert.ok(distance(x,0,12)>0,`a vent slot at x = ${x}`);
for(const x of [-27,-9,0,9,27])assert.ok(distance(x,0,12)<0,`solid between slots at x = ${x}`);
for(const [x,z] of [[52,32],[-52,32],[52,-32],[-52,-32]]){
 assert.ok(distance(x,4.2,z+1.8)<0,`screw head at ${x}, ${z} (beside its slot)`);
 assert.ok(distance(x,4.3,z)>0,`its slot at ${x}, ${z}`);
}
assert.ok(distance(0,2.8,-20)>0&&distance(0,2.4,-20)<0,'a 0.5 mm seam groove');
const scene=buildSceneFromSpec(spec);
assert.equal(scene.formations[0].positions.length/3,40000);
console.log(`nodeSdfPrompt: ok (${SDF_INSTRUCTIONS.length} characters)`);
