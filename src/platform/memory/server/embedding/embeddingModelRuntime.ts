import {createRequire} from 'node:module';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ensurePinnedModelFiles} from './embeddingModelFiles';
import {formatTextInput,validateEmbedding,type EmbeddingSpaceContract} from './embeddingSpace';
import type {EmbeddingInput} from './embeddingProvider';

/** Inference owns the processor/output tensors, including failed calls. Copy the
 * admitted vector before releasing them; never retain native tensor views. */
export async function inferEmbeddingVector(features:Record<string,any>,model:(features:any)=>Promise<any>,dimensions:number){
  let output:any;
  let failed=false;
  try {
    output=await model(features);
    const values=output.sentence_embedding.data as Float32Array;
    if(values.length!==768)throw Error('The pinned model must return its native 768-dimensional space.');
    return validateEmbedding(values.slice(0,dimensions),dimensions);
  } catch(error){failed=true;throw error;}
  finally {
    const tensors=new Set([...Object.values(features),...Object.values(output||{})]);
    const errors:unknown[]=[];
    for(const tensor of tensors){
      if(tensor&&typeof tensor.dispose==='function'){
        try {await tensor.dispose();} catch(error){errors.push(error);}
      }
    }
    // Attempt every release; a cleanup error must not hide the inference error.
    if(errors.length&&!failed)throw new AggregateError(errors,'Embedding tensor cleanup failed.');
  }
}

/** Batched text inference: one padded forward pass for several texts. The model pools with the attention
 * mask, so each row matches its single-text vector (checked by scripts/benchmarkMemoryEmbeddingLatency.ts). */
export async function inferEmbeddingBatch(features:Record<string,any>,model:(features:any)=>Promise<any>,dimensions:number,count:number){
  let output:any;
  let failed=false;
  try {
    output=await model(features);
    const values=output.sentence_embedding.data as Float32Array;
    if(values.length!==count*768)throw Error('The pinned model must return one native 768-dimensional vector per text.');
    return Array.from({length:count},(_,row)=>validateEmbedding(values.slice(row*768,row*768+dimensions),dimensions));
  } catch(error){failed=true;throw error;}
  finally {
    const tensors=new Set([...Object.values(features),...Object.values(output||{})]);
    const errors:unknown[]=[];
    for(const tensor of tensors){
      if(tensor&&typeof tensor.dispose==='function'){
        try {await tensor.dispose();} catch(error){errors.push(error);}
      }
    }
    if(errors.length&&!failed)throw new AggregateError(errors,'Embedding tensor cleanup failed.');
  }
}

/** The longest text the model reads at once. Its memory and time grow with the square of the length: one 6,000-character
 * passage of numbers or Chinese is about 5,000 tokens and took 12 s and 5.9 GB, and the process kept that memory for as
 * long as it ran (owner's Mac, 20 Dec 2026: 4.9 GB held while News was indexed). Ordinary prose of that size is about
 * 1,400 tokens and is still read whole. */
export const TEXT_TOKENS=1_536;
/** Splits a text into `parts` pieces of about equal length, at a space when one is near. */
export function splitText(text:string,parts:number):string[]{
  const step=Math.ceil(text.length/Math.max(1,parts)),out:string[]=[];
  for(let from=0;from<text.length;){
    let to=Math.min(text.length,from+step);
    if(to<text.length){
      const space=text.lastIndexOf(' ',to);
      if(space>from+step*.8)to=space;
      else if(/[\uD800-\uDBFF]/.test(text[to-1]))to+=1;
    }
    out.push(text.slice(from,to));from=to;
  }
  return out;
}
/** The direction of several parts together, each with the weight of its length. */
export function meanVector(vectors:Float32Array[],weights:number[]):Float32Array{
  const sum=new Float32Array(vectors[0].length);
  vectors.forEach((vector,part)=>{for(let at=0;at<sum.length;at++)sum[at]+=vector[at]*weights[part];});
  const length=Math.hypot(...sum)||1;
  return sum.map(value=>value/length);
}

export function embeddingRuntimeModulePath() {
  const root=process.env.GODS_EYE_NODE_MODULES_DIR;
  return createRequire(path.join(root?path.dirname(root):process.cwd(),'package.json')).resolve('@huggingface/transformers');
}

/** Used only inside the owned model worker. Canonical data/index writes remain
 * in their existing owner; this process contains rebuildable inference state. */
export function createEmbeddingModelRuntime(options:{cacheDir:string;allowDownload:boolean;contract:EmbeddingSpaceContract;tuning?:'search'|'indexing'}) {
  let loaded:{model:any;processor:any;library:any;vision:boolean;audio:boolean}|null=null;

  async function load(input:EmbeddingInput) {
    const vision=Boolean(loaded?.vision)||input.modality==='image'||input.modality==='video';
    const audio=Boolean(loaded?.audio)||input.modality==='audio';
    if(loaded&&loaded.vision===vision&&loaded.audio===audio)return loaded;
    if(loaded){await loaded.model.dispose();loaded=null;}
    const directory=await ensurePinnedModelFiles(options,vision,audio);
    const library=await import(pathToFileURL(embeddingRuntimeModulePath()).href);
    library.env.cacheDir=options.cacheDir;
    library.env.allowLocalModels=true;
    library.env.allowRemoteModels=false;
    const pinned={revision:options.contract.revision,cache_dir:options.cacheDir,local_files_only:true};
    const config=await library.AutoConfig.from_pretrained(directory,pinned);
    // The official model supports selective encoders in the same learned space.
    // Text-only work does not allocate the vision/audio model sessions.
    if(!vision)config.vision_config=null;
    if(!audio)config.audio_config=null;
    const processor=await library.AutoProcessor.from_pretrained(directory,pinned);
    const model=await library.AutoModel.from_pretrained(directory,{
      ...pinned,config,device:'cpu',dtype:options.contract.dtype,
      // Measured 29 Nov 2026 (this model, q4, two threads): without prepacked weights a passage or a batch takes 0.45-0.5 s
      // instead of 1.7 s and the load is smaller, with the same vectors (largest difference 2e-7); only a short query is
      // slower (0.11 s instead of 0.03 s). So indexing runs without them and searches with them.
      session_options:{intraOpNumThreads:options.tuning==='indexing'?1:2,interOpNumThreads:1,...(options.tuning==='indexing'?{extra:{session:{disable_prepacking:'1'}}}:{})},
    });
    loaded={model,processor,library,vision,audio};
    return loaded;
  }

  const tokens=(features:any)=>Number(features?.input_ids?.dims?.at(-1))||0;
  const release=async(features:Record<string,any>)=>{for(const tensor of new Set(Object.values(features||{})))if(typeof tensor?.dispose==='function')await tensor.dispose();};
  /** One text of any length: in one pass, or in parts of at most TEXT_TOKENS with one vector for all of them. */
  async function embedText(input:Extract<EmbeddingInput,{modality:'text'}>):Promise<Float32Array>{
    const {model,processor}=await load(input),whole=await processor(formatTextInput(input.role,input.text,input.title)),count=tokens(whole);
    if(count<=TEXT_TOKENS)return inferEmbeddingVector(whole,model,options.contract.dimensions);
    await release(whole);
    const pending=splitText(input.text,Math.ceil(count/(TEXT_TOKENS*.9))),vectors:Float32Array[]=[],weights:number[]=[];
    while(pending.length){
      const part=pending.shift()!,features=await processor(formatTextInput(input.role,part,input.title));
      // One half can be denser than the other: it is split again.
      if(tokens(features)>TEXT_TOKENS&&part.length>200){await release(features);pending.unshift(...splitText(part,2));continue;}
      vectors.push(await inferEmbeddingVector(features,model,options.contract.dimensions));weights.push(part.length);
    }
    return meanVector(vectors,weights);
  }

  return {
    async embed(inputs:EmbeddingInput[]) {
      // Several texts go through the model in one padded pass (higher indexing throughput).
      if(inputs.length>1&&inputs.every(input=>input.modality==='text')){
        const {model,processor}=await load(inputs[0]);
        const texts=inputs.map(input=>input.modality==='text'?formatTextInput(input.role,input.text,input.title):'');
        const features=await processor(texts);
        // Every text of a batch takes the room of its longest one.
        if(tokens(features)*texts.length<=TEXT_TOKENS*2)return inferEmbeddingBatch(features,model,options.contract.dimensions,texts.length);
        await release(features);
      }
      const vectors:Float32Array[]=[];
      for(const input of inputs){
        if(input.modality==='text'){vectors.push(await embedText(input));continue;}
        const {model,processor,library}=await load(input);
        let features:any;
        if(input.modality==='image')features=await processor(null,await library.RawImage.fromBlob(new Blob([input.image],{type:input.mimeType})));
        else if(input.modality==='audio')features=await processor(null,null,input.samples);
        else {
          const frames=await Promise.all(input.frames.map(frame=>library.RawImage.fromBlob(new Blob([frame],{type:'image/png'}))));
          features=await processor(null,null,null,new library.RawVideo(frames,input.durationSeconds));
        }
        vectors.push(await inferEmbeddingVector(features,model,options.contract.dimensions));
      }
      return vectors;
    },
  };
}
