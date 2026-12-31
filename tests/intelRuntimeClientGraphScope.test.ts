import assert from 'node:assert/strict';
import {intelRuntimeClient} from '../src/application/clients/intelRuntimeClient';
const original=globalThis.fetch,calls:Array<{url:string;method:string;body:any}>=[];
globalThis.fetch=async(input,init)=>{calls.push({url:String(input),method:init?.method||'GET',body:init?.body?JSON.parse(String(init.body)):undefined});return new Response(JSON.stringify({graph:{seedNodes:[],contextNodes:[],edges:[]}}),{headers:{'content-type':'application/json'}});};
try{
  await intelRuntimeClient.getWorldMemoryGraphV2({objectIds:['one,exact-id'],sourceIds:['source-a'],limit:100,policyProfile:'investigative'});
  assert.equal(calls[0].method,'POST');assert.deepEqual(calls[0].body.objectIds,['one,exact-id']);assert.deepEqual(calls[0].body.sourceIds,['source-a']);
  await intelRuntimeClient.getWorldMemoryGraphV2({objectIds:['one-id'],sourceIds:['one,exact-source']});assert.equal(calls[1].method,'POST');assert.deepEqual(calls[1].body.sourceIds,['one,exact-source']);
  await intelRuntimeClient.getWorldMemoryGraphV2({objectIds:['one-id'],sourceIds:[]});assert.equal(calls[2].method,'POST');assert.deepEqual(calls[2].body.sourceIds,[],'An empty isolated source scope stays empty');
  await intelRuntimeClient.getWorldMemoryGraphV2({objectIds:['one-id'],sourceIds:['one-source']});assert.equal(calls[3].method,'GET');assert.equal(new URL(calls[3].url,'http://fixture.test').searchParams.get('objectIds'),'one-id');
}finally{globalThis.fetch=original;}
console.log('Graph client preserves exact comma-containing roots/source IDs and empty isolation through structured existing POST; ordinary IDs retain GET.');
