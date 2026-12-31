import assert from 'node:assert/strict';
import {finishBytes,FINISH_FRAGMENT_GLSL,FINISH_VERTEX_GLSL} from '../src/components/nodeEngine/surfaceFinish';
import {NODE_POINT_FRAGMENT} from '../src/components/nodeEngine/nodePointShader';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// Smart finish data path: groups without a finish carry nothing (existing scenes draw as before); groups with one
// carry four bytes per node; the fields survive the spec and the built scene. The shading itself
// (wear only on convex nodes, grime only in concave or occluded ones) runs on the GPU and is checked with the real
// GLSL in tests/e2e/node-surface-finish.spec.ts.

// 1. No finish field, or a material the finish does not shade: no bytes, so the shader skips the finish entirely.
for(const group of [{},{material:'plastic'},{material:'metal'},{material:'matte'}])assert.equal(finishBytes(group),null,`${JSON.stringify(group)} has no finish`);
for(const material of ['glass','skin','emissive','soft','screen'])assert.equal(finishBytes({material,roughness:.2,wear:1}),null,`${material} keeps its own look`);

// 2. Encoding: roughness 1..255 (0 is reserved for "no finish"), the rest 0..255; unset values follow the material.
assert.deepEqual(finishBytes({roughness:0}),[1,0,0,0]);
assert.deepEqual(finishBytes({roughness:1,metalness:1,wear:1,grime:1}),[255,255,255,255]);
assert.deepEqual(finishBytes({material:'metal',wear:.5}),[1+Math.round(.3*254),255,128,0],'metal defaults: roughness 0.3, metalness 1');
assert.deepEqual(finishBytes({material:'matte',grime:.25}),[1+Math.round(.85*254),0,0,64],'matte defaults: roughness 0.85');
assert.ok(finishBytes({roughness:0})![0]>0,'a finish is always flagged');

// 3. Schema: fields are optional, bounded 0..1, and absent from groups that do not set them.
const base={version:1,title:'Finish',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'u'}],layout:'as-built'}],
 parts:[{id:'p',label:'p',group:'paint',shape:'box',size:[1,1,1],at:[0,0,0],count:200,details:[]},{id:'q',label:'q',group:'plain',shape:'sphere',size:[1,1,1],at:[2,0,0],count:200,details:[]}]};
const spec=nodeSceneSpecSchema.parse({...base,groups:[{id:'paint',label:'Paint',color:'#c8c4b8',material:'plastic',roughness:.45,wear:.7,grime:.5},{id:'plain',label:'Plain'}]});
assert.deepEqual(Object.keys(spec.groups[1]).sort(),['id','label'],'a group without a finish gains no fields');
assert.equal(nodeSceneSpecSchema.safeParse({...base,groups:[{id:'paint',label:'Paint',wear:1.5},{id:'plain',label:'Plain'}]}).success,false,'wear above 1 is refused');
assert.equal(nodeSceneSpecSchema.safeParse({...base,groups:[{id:'paint',label:'Paint',shine:1},{id:'plain',label:'Plain'}]}).success,false,'unknown group fields are still refused');

// 4. The built scene keeps the fields (constructs are saved as specs, so the spec schema above is their persistence).
const scene=buildSceneFromSpec(spec),paint=scene.groups!.find(group=>group.id==='paint')!,plain=scene.groups!.find(group=>group.id==='plain')!;
assert.deepEqual([paint.roughness,paint.metalness,paint.wear,paint.grime],[.45,undefined,.7,.5]);
assert.equal(finishBytes(plain),null,'the plain group draws as before');

// 5. The point shader carries the finish only behind its define, so a renderer without it compiles as before.
const at=NODE_POINT_FRAGMENT.indexOf(FINISH_FRAGMENT_GLSL);
assert.ok(at>0&&NODE_POINT_FRAGMENT.lastIndexOf('#ifdef SURFACE_FINISH',at)>NODE_POINT_FRAGMENT.lastIndexOf('#endif',at),'finish functions sit inside #ifdef SURFACE_FINISH');
assert.match(FINISH_VERTEX_GLSL,/if\(f\.x<=0\.\)return vec2\(0\.\);/,'no finish byte: the vertex finish returns before touching the tint');
console.log('nodeSurfaceFinish: ok');
