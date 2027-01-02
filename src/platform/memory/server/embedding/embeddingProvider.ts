import {createHash} from 'node:crypto';
import {EMBEDDINGGEMMA_2_CONTRACT,validateEmbedding,type EmbeddingModality,type EmbeddingRole,type EmbeddingSpaceContract} from './embeddingSpace';
import {createEmbeddingModelWorker} from './embeddingModelWorker';

/** Decoded media handed to the model; decoding lives in mediaDecode.ts. */
export type EmbeddingInput=
 |{modality:'text';role:EmbeddingRole;text:string;title?:string}
 |{modality:'image';image:Uint8Array;mimeType:string}
 |{modality:'audio';samples:Float32Array}
 |{modality:'video';frames:Uint8Array[];durationSeconds:number};

export interface EmbeddingProvider{
 readonly contract:EmbeddingSpaceContract;
 /** Whether the runtime and weights can load; never throws. */
 availability():Promise<{available:boolean;reason?:string;processActive?:boolean;downloadRequired?:boolean;setupRequired?:boolean}>;
 /** priority 'interactive' (searches) runs ahead of background indexing. */
 embed(inputs:EmbeddingInput[],signal?:AbortSignal,options?:{priority?:'interactive'|'background'}):Promise<Float32Array[]>;
 dispose?():Promise<void>;
}

/** EmbeddingGemma 2 through Transformers.js on the local CPU. The runtime is an
 * pinned dependency loaded on first use; nothing loads when the index is off.
 * CPU q4 weights use fp32 activations in this qualified contract. */
export function createEmbeddingGemma2Provider(options:{cacheDir:string;allowDownload:boolean;foreground?:()=>boolean;contract?:EmbeddingSpaceContract}):EmbeddingProvider{
 return createEmbeddingModelWorker({...options,contract:options.contract||EMBEDDINGGEMMA_2_CONTRACT});
}

/** Deterministic, dependency-free provider for isolated qualification. Inputs that
 * share words (text) or bytes (media) land near each other; it is not a semantic model. */
export function createFixtureEmbeddingProvider(dimensions:768|512|256=256):EmbeddingProvider{
 const contract:EmbeddingSpaceContract={provider:'test-fixture',model:'fixture',revision:'1',runtime:'none',dtype:'fixture',dimensions,modalities:['text','image','audio','video'],promptScheme:'embeddinggemma-2/search-v1'};
 const project=(tokens:string[],modality:EmbeddingModality)=>{
  const vector=new Float32Array(dimensions);
  vector[0]=0.05;
  for(const token of tokens){
   const digest=createHash('sha256').update(modality==='text'?token:token).digest();
   vector[digest.readUInt16BE(0)%dimensions]+=digest[2]&1?1:-1;
  }
  return validateEmbedding(vector,dimensions);
 };
 const bytesTokens=(bytes:Uint8Array)=>{const tokens:string[]=[];for(let index=0;index+4<=bytes.length&&tokens.length<256;index+=Math.max(4,Math.floor(bytes.length/256)))tokens.push(Buffer.from(bytes.subarray(index,index+4)).toString('hex'));return tokens;};
 return {
  contract,
  async availability(){return {available:true};},
  async embed(inputs){
   return inputs.map(input=>{
    if(input.modality==='text')return project(((input.text.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]) as string[]).filter(word=>word.length>2),'text');
    if(input.modality==='image')return project(bytesTokens(input.image),'image');
    if(input.modality==='audio')return project(bytesTokens(new Uint8Array(input.samples.buffer)),'audio');
    return project(input.frames.flatMap(bytesTokens),'video');
   });
  },
 };
}
