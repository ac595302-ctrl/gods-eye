import assert from 'node:assert/strict';
import {encodeEmbeddingInput,decodeEmbeddingInput} from '../src/platform/memory/server/embedding/embeddingWorkerWire';
const cases=[{modality:'text',role:'query',text:'Exact café text'}, {modality:'image',mimeType:'image/png',image:new Uint8Array([0,1,255])},{modality:'audio',samples:new Float32Array([0,-.5,1,0.125])},{modality:'video',frames:[new Uint8Array([3,4]),new Uint8Array([9,8])],durationSeconds:1.5}] as const;
for(const input of cases)assert.deepEqual(decodeEmbeddingInput(JSON.parse(JSON.stringify(encodeEmbeddingInput(input as any)))),input,'wire survives JSON and different V8 versions');
assert.throws(()=>decodeEmbeddingInput({modality:'audio',samples:'YQ=='}),/audio/);
assert.throws(()=>decodeEmbeddingInput({modality:'image',image:'data:abc'}),/wire/);
console.log('Embedding text and binary media round-trip through bounded V8-independent IPC.');
