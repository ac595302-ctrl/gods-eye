import assert from 'node:assert/strict';
import {artifactContextsEqual} from '../src/features/analytics/contracts/artifactContextIdentity';
const context={kind:'artifact',title:'Result',artifactId:'10000000-0000-4000-8000-000000000001',artifactRevision:'a'.repeat(64),artifactType:'chart',capturedAt:'2026-10-18T00:00:00Z',operation:'sum',summary:'13',inputs:[{kind:'memory',title:'First input',objectId:'first',timeRange:{basis:'publication',start:'2026-10-17T00:00:00Z',end:'2026-10-18T00:00:00Z'}},{kind:'memory',title:'Second input',objectId:'second'}]};
const reorder=(value:unknown):unknown=>Array.isArray(value)?value.map(reorder):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).reverse().map(([key,value])=>[key,reorder(value)])):value;
assert.ok(artifactContextsEqual(context,reorder(context)));
for(const changed of [{...context,summary:'14'},{...context,extra:true},{...context,inputs:[...context.inputs].reverse()},{...context,inputs:[{...context.inputs[0],textRevision:'b'.repeat(64)},context.inputs[1]]},null])assert.equal(artifactContextsEqual(context,changed),false);
console.log('Artifact identity validates all fields and ordered inputs while ignoring JSON object property order.');
