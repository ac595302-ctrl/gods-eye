import {createHash} from 'node:crypto';

/** Every modality EmbeddingGemma 2 maps into its single shared vector space. */
export type EmbeddingModality='text'|'image'|'audio'|'video';
export type EmbeddingRole='query'|'document';

/** The complete identity of a vector space. Vectors from different contracts are
 * never compared: a changed model, revision, dtype, dimension, encoder set or
 * prompt scheme is a new space, not a silently padded or truncated vector. */
export interface EmbeddingSpaceContract{
 provider:'embeddinggemma-2'|'test-fixture';
 model:string;
 revision:string;
 runtime:string;
 dtype:'q4'|'q8'|'fp32'|'bf16'|'fixture';
 dimensions:768|512|256;
 modalities:EmbeddingModality[];
 promptScheme:'embeddinggemma-2/search-v1';
}

export const EMBEDDINGGEMMA_2_CONTRACT:EmbeddingSpaceContract={
 provider:'embeddinggemma-2',
 model:'onnx-community/embeddinggemma-2-ONNX',
 revision:'daa72c51243991dfcaf9f9137d2c573d8f7790c0',
 runtime:'@huggingface/transformers@4.3.1',
 dtype:'q4',
 dimensions:768,
 modalities:['text','image','audio','video'],
 promptScheme:'embeddinggemma-2/search-v1',
};

/** Model-card input limits (EmbeddingGemma 2, 8,192-token shared context). */
export const EMBEDDING_LIMITS={
 textChunkChars:6_000,
 textChunkOverlapChars:400,
 /** Bounded work per source per indexing run. A longer source resumes on the next
  * run from its checkpoint; the remainder is never dropped from the index. */
 unitsPerSourceRun:{text:64,audio:4,video:8},
 audioSampleRate:16_000,
 audioWindowSeconds:300,
 audioOverlapSeconds:15,
 videoFramesPerSecond:1,
 videoWindowFrames:58,
 maxMediaBytes:32*1024*1024,
};

export function embeddingSpaceId(contract:EmbeddingSpaceContract){
 const canonical=JSON.stringify({...contract,modalities:[...contract.modalities].sort()});
 return 'emb_'+createHash('sha256').update(canonical).digest('hex').slice(0,24);
}

/** Text prompts follow the model card; media inputs take no prefix. */
export function formatTextInput(role:EmbeddingRole,text:string,title?:string){
 const body=text.replace(/\s+/g,' ').trim();
 if(role==='query')return 'task: search result | query: '+body;
 const heading=(title||'').replace(/\s+/g,' ').trim()||'none';
 return 'title: '+heading+' | text: '+body;
}

/** Strict vector admission: exact dimension, finite values, unit length.
 * Throws instead of padding, truncating or zero-filling. */
export function validateEmbedding(values:ArrayLike<number>,dimensions:number){
 if(!values||values.length!==dimensions)throw Error('Embedding has '+(values?.length??0)+' dimensions; this space requires '+dimensions+'.');
 const vector=new Float32Array(dimensions);
 let norm=0;
 for(let index=0;index<dimensions;index++){
  const value=Number(values[index]);
  if(!Number.isFinite(value))throw Error('Embedding contains a non-finite value at '+index+'.');
  vector[index]=value;norm+=value*value;
 }
 norm=Math.sqrt(norm);
 if(!(norm>1e-6))throw Error('Embedding is a zero vector.');
 for(let index=0;index<dimensions;index++)vector[index]/=norm;
 return vector;
}

export function cosine(left:Float32Array,right:Float32Array){
 let dot=0;
 for(let index=0;index<left.length;index++)dot+=left[index]*right[index];
 return dot;
}

const TEXT_TYPES=/^(text\/|application\/(json|xml|x-ndjson|javascript|typescript|x-yaml|yaml|csv|x-sh|sql)|message\/rfc822)/;
const TEXT_EXTENSIONS=/\.(txt|md|markdown|html?|json|ndjson|csv|tsv|xml|ya?ml|ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|php|sql|sh|css|scss|eml|log|ini|toml)$/i;
const IMAGE_EXTENSIONS=/\.(jpe?g|png|webp|gif|bmp|tiff?|avif|heic|heif)$/i;
const AUDIO_EXTENSIONS=/\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|weba)$/i;
const VIDEO_EXTENSIONS=/\.(mp4|m4v|mov|webm|mkv|avi)$/i;

/** File format → pipeline. PDFs index through extracted text; page renders are a later phase. */
export type EmbeddingPipeline='text'|'pdf'|'image'|'audio'|'video'|'unsupported';
export function embeddingPipelineFor(mimeType:string,name=''):EmbeddingPipeline{
 const type=mimeType.toLowerCase().split(';')[0].trim();
 if(type==='application/pdf'||/\.pdf$/i.test(name))return 'pdf';
 if(type.startsWith('image/')||IMAGE_EXTENSIONS.test(name))return type==='image/svg+xml'?'text':'image';
 if(type.startsWith('audio/')||AUDIO_EXTENSIONS.test(name))return 'audio';
 if(type.startsWith('video/')||VIDEO_EXTENSIONS.test(name))return type==='video/webm'&&/\.weba$/i.test(name)?'audio':'video';
 if(TEXT_TYPES.test(type)||TEXT_EXTENSIONS.test(name))return 'text';
 return 'unsupported';
}

/** Overlapping character windows sized well inside the 8,192-token context. */
export function chunkText(text:string,limits=EMBEDDING_LIMITS){
 const clean=text.replace(/\r\n?/g,'\n').trim();
 if(!clean)return [] as Array<{index:number;start:number;end:number;text:string}>;
 const chunks:Array<{index:number;start:number;end:number;text:string}>=[];
 let start=0;
 while(start<clean.length){
  let end=Math.min(clean.length,start+limits.textChunkChars);
  if(end<clean.length){const breakAt=clean.lastIndexOf('\n',end);if(breakAt>start+limits.textChunkChars/2)end=breakAt;}
  chunks.push({index:chunks.length,start,end,text:clean.slice(start,end)});
  if(end>=clean.length)break;
  start=Math.max(end-limits.textChunkOverlapChars,start+1);
 }
 return chunks;
}

export function sha256(value:string|Uint8Array){return createHash('sha256').update(value).digest('hex');}

/** Text recipe shared by record-lead writes and current-content validation. */
export function leadText(description:string){return description.replace(/\s+/g,' ').trim().slice(0,1200);}
export function leadContentHash(label:string,description:string){return sha256(label+'\n'+leadText(description));}
