import assert from 'node:assert/strict';
import {serializeWorldMemoryCapture} from '../src/features/unified-memory/runtime/worldMemoryStructuredCapture';

const source={
  records:Array.from({length:1200},(_,id)=>({id,coordinates:{lat:id/100,lng:-80},provider:{measures:{quality:{raw:{value:id,unit:'m'}}}}})),
  attributes:Object.fromEntries(Array.from({length:325},(_,id)=>['field-'+id,'value-'+id])),
  text:'Complete source paragraph.\n'.repeat(11000),
};
const text=serializeWorldMemoryCapture(source);
assert.ok(source.text.length>250000);
assert.deepEqual(JSON.parse(text),source,'array tails, deep values, all fields and long source text survive serialization');
assert.doesNotMatch(text,/truncated-client-preview|truncated-depth/);
assert.deepEqual(JSON.parse(serializeWorldMemoryCapture({cookie:'private',nested:{authorization:'bearer',api_key:'private',password:'private',records:[{id:1,value:4}]}})),{
  cookie:'[redacted]',nested:{authorization:'[redacted]',api_key:'[redacted]',password:'[redacted]',records:[{id:1,value:4}]},
},'the existing credential-field exclusion is preserved');
const circular:any={name:'source'};circular.self=circular;
assert.throws(()=>serializeWorldMemoryCapture(circular),/circular/i,'cycles must fail explicitly, never become a saved placeholder');
assert.throws(()=>serializeWorldMemoryCapture({value:1n}),/BigInt/i);
assert.throws(()=>serializeWorldMemoryCapture(undefined),/not JSON-serializable/);
assert.equal(serializeWorldMemoryCapture('unmodified source\n\n\n\nbody'),'unmodified source\n\n\n\nbody');
console.log('Structured capture preserves complete JSON and explicit failure; credential exclusions unchanged.');
