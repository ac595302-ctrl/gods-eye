import type {EmbeddingInput} from './embeddingProvider';
// Electron and standalone Node use different V8 serialization versions. JSON
// plus bounded base64 preserves binary media without an O(n) array of JS numbers.
export function encodeEmbeddingInput(input:EmbeddingInput):unknown{
 const encode=(bytes:Uint8Array)=>Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength).toString('base64');
 if(input.modality==='text')return input;
 if(input.modality==='image')return {...input,image:encode(input.image)};
 if(input.modality==='audio')return {modality:'audio',samples:encode(new Uint8Array(input.samples.buffer,input.samples.byteOffset,input.samples.byteLength))};
 return {...input,frames:input.frames.map(encode)};
}
export function decodeEmbeddingInput(input:any):EmbeddingInput{
 const decode=(value:unknown)=>{
  if(typeof value!=='string'||value.length>90*1024*1024||value.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))throw Error('Invalid embedding media wire data.');
  return Uint8Array.from(Buffer.from(value,'base64'));
 };
 if(input.modality==='text')return input;
 if(input.modality==='image')return {...input,image:decode(input.image)};
 if(input.modality==='audio'){
  const bytes=decode(input.samples);if(bytes.byteLength%4)throw Error('Invalid embedding audio wire data.');
  return {modality:'audio',samples:new Float32Array(bytes.buffer)};
 }
 if(input.modality==='video'&&Array.isArray(input.frames)&&input.frames.length<=64)return {...input,frames:input.frames.map(decode)};
 throw Error('Invalid embedding modality.');
}
