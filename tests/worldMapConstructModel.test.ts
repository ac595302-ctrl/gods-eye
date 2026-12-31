import assert from 'node:assert/strict';
import * as THREE from 'three';

// A construct placed on World Map is drawn as itself (owner, 23 Nov: the map showed a generic pin). SYNTHETIC saved
// construct served by a fake fetch; expectations written out here.
const spec:any={version:1,title:'Harbour tug',summary:'x',space:'object',units:'m',basis:{kind:'illustration',note:'x'},groups:[{id:'hull',label:'Hull',color:'#c0392b'}],
 parts:[{id:'hull',label:'Hull',group:'hull',shape:'box',size:[8,3,30],at:[0,1.5,0],count:2000,details:[]},
  {id:'cabin',label:'Cabin',group:'hull',shape:'box',size:[6,4,8],at:[0,5,-4],count:800,details:[]}],
 points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'m'}],layout:'as-built'}]};
const calls:string[]=[];
(globalThis as any).fetch=async(url:string)=>{calls.push(String(url));
 if(String(url).startsWith('/api/world-memory/objects/by-ids'))return new Response(JSON.stringify({objects:[{id:'tug',metadata:{originSourceId:'src-tug',payloadNamespace:'node-scenes'}}]}));
 if(String(url).startsWith('/api/world-memory/records/tug/source-data'))return new Response(JSON.stringify({feature:'node-scenes',id:'tug',content:{constructVersion:1,spec,evidenceIds:[],memoryRecordIds:[]}}));
 return new Response('{}',{status:404});};
const {loadConstructModel}=await import('../src/features/world-map/ui/components/constructModelRenderer');
const model=await loadConstructModel('tug',new AbortController().signal);
assert.equal(model.parts,2,'both solid parts are built');
assert.ok(Math.abs(model.sizeMetres-30)<0.5,`true size in metres from the construct's units (got ${model.sizeMetres})`);
model.object.updateMatrixWorld(true);
const box=new THREE.Box3().setFromObject(model.object);
assert.ok(Math.abs(box.min.y)<1e-6,'stands on the ground');
assert.ok(Math.abs((box.min.x+box.max.x)/2)<1e-6&&Math.abs((box.min.z+box.max.z)/2)<1e-6,'centred on its place');
assert.ok(calls.some(url=>url.includes('sourceId=src-tug')&&url.includes('namespace=node-scenes')),'reads the retained source named by the record');
// A record that is not a saved construct is reported, not drawn as a pin.
(globalThis as any).fetch=async()=>new Response(JSON.stringify({objects:[{id:'x',metadata:{}}]}));
await assert.rejects(loadConstructModel('x',new AbortController().signal),/not a saved construct/);
console.log('worldMapConstructModel: saved construct built as solid meshes in metres, standing on the ground at its place');
