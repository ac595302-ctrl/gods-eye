import assert from 'node:assert/strict';
import {inferEmbeddingVector,meanVector,splitText} from '../src/platform/memory/server/embedding/embeddingModelRuntime';

const tensor=(data=new Float32Array(768),fail=false)=>({
  data,releases:0,
  dispose(){this.releases++;this.data.fill(0);if(fail)throw Error('release failed');},
});
const input=tensor();const result=tensor();result.data[0]=3;result.data[1]=4;
const auxiliary=tensor();
const vector=await inferEmbeddingVector({input,alias:input},async()=>({sentence_embedding:result,auxiliary,alias:input}),768);
assert.ok(Math.abs(vector[0]-.6)<1e-6);assert.ok(Math.abs(vector[1]-.8)<1e-6);
assert.equal(input.releases,1,'aliases are released once');
assert.equal(result.releases,1);assert.equal(auxiliary.releases,1);
assert.equal(vector[0]!==0,true,'returned vector owns its data after native buffers are released');

for(const values of [new Float32Array(3),new Float32Array(768),new Float32Array(768).fill(NaN)]){
  const feature=tensor();const output=tensor(values);
  await assert.rejects(inferEmbeddingVector({feature},async()=>({sentence_embedding:output}),768));
  assert.equal(feature.releases,1);assert.equal(output.releases,1,'invalid outputs are released too');
}
const broken=tensor(undefined,true);const other=tensor();const inferenceError=Error('model failed');
await assert.rejects(inferEmbeddingVector({broken,other},async()=>{throw inferenceError;},768),error=>error===inferenceError);
assert.equal(broken.releases,1);assert.equal(other.releases,1,'one failed release does not skip the rest');
const goodOutput=tensor();goodOutput.data[0]=1;
await assert.rejects(inferEmbeddingVector({broken:tensor(undefined,true)},async()=>({sentence_embedding:goodOutput}),768),/cleanup failed/);
assert.equal(goodOutput.releases,1);
// A text that is too long for one pass is read in parts; nothing of it is lost (20 Dec 2026).
const long='berth 14 '.repeat(500)+'\u{20000}'.repeat(300);
const parts=splitText(long,4);
assert.equal(parts.join(''),long);
assert.ok(parts.length>=4&&parts.length<=5);
assert.ok(parts.every(part=>!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(part)),'no character is cut in two');
const mean=meanVector([new Float32Array([1,0]),new Float32Array([0,1])],[300,400]);
assert.ok(Math.abs(mean[0]-.6)<1e-6&&Math.abs(mean[1]-.8)<1e-6,'a longer part counts more, and the length is one');
console.log('Embedding tensor lifecycle: success, inference/validation errors, aliases and failed cleanup passed.');
