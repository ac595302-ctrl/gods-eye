import fs from 'node:fs/promises';
import path from 'node:path';
import type {EmbeddingSpaceContract} from './embeddingSpace';

export function modelFilesFor(vision=false,audio=false){
 return ['config.json','tokenizer.json','tokenizer_config.json','processor_config.json','preprocessor_config.json','chat_template.jinja','onnx/model_q4.onnx','onnx/model_q4.onnx_data',
  ...(vision?['onnx/vision_encoder_q4.onnx','onnx/vision_encoder_q4.onnx_data']:[]),
  ...(audio?['onnx/audio_encoder_q4.onnx','onnx/audio_encoder_q4.onnx_data']:[])];
}

export interface ModelDownloadProgress {completedFiles:number;totalFiles:number;file?:string;fileBytes?:number;fileTotalBytes?:number}

/** Stage only immutable pinned artifacts, then inference uses an absolute local
 * directory with remote access disabled. Transformers 4.3.1's tokenizer metadata
 * probe drops the revision option for repo IDs; a local directory avoids that
 * unpinned probe and makes a fully cached offline launch work. */
export async function ensurePinnedModelFiles(options:{cacheDir:string;allowDownload:boolean;contract:EmbeddingSpaceContract},vision:boolean,audio:boolean,progress?:(value:ModelDownloadProgress)=>void,signal?:AbortSignal){
 const {model,revision}=options.contract;
 if(options.contract.dtype!=='q4')throw Error('Only the qualified q4 artifact contract is supported.');
 if(model!=='onnx-community/embeddinggemma-2-ONNX'||revision!=='daa72c51243991dfcaf9f9137d2c573d8f7790c0')throw Error('Unsupported model artifact contract.');
 const directory=path.join(options.cacheDir,model,revision);
 const files=modelFilesFor(vision,audio);let completedFiles=0;
 for(const file of files){
  signal?.throwIfAborted();
  const destination=path.join(directory,file);
  try{if((await fs.stat(destination)).size>0){progress?.({completedFiles:++completedFiles,totalFiles:files.length});continue;}}catch{}
  if(!options.allowDownload)throw Error('Pinned model file is not present locally: '+file+'. Download permission is off.');
  await fs.mkdir(path.dirname(destination),{recursive:true});
  progress?.({completedFiles,totalFiles:files.length,file,fileBytes:0});
  const response=await fetch('https://huggingface.co/'+model+'/resolve/'+revision+'/'+file,{signal});
  if(!response.ok||!response.body){await response.body?.cancel();throw Error('Pinned model download failed ('+response.status+'): '+file);}
  const length=Number(response.headers.get('content-length'))||0;
  const disk=await fs.statfs(path.dirname(destination));
  if(disk.bavail*disk.bsize<Math.max(length,200*1024*1024)+256*1024*1024){await response.body.cancel();throw Error('Not enough free disk space for a safe model download.');}
  const temporary=destination+'.partial';
  const output=await fs.open(temporary,'w',0o600);let bytes=0;
  const reader=response.body.getReader();
  try {
   for(;;){const part=await reader.read();if(part.done)break;const chunk=part.value;bytes+=chunk.byteLength;if(bytes>220*1024*1024)throw Error('Model artifact exceeds its download budget.');await output.writeFile(chunk);progress?.({completedFiles,totalFiles:files.length,file,fileBytes:bytes,...(length?{fileTotalBytes:length}:{})});}
   if(!bytes||(length&&bytes!==length))throw Error('Incomplete model artifact download.');
   signal?.throwIfAborted();await output.close();await fs.rename(temporary,destination);
   progress?.({completedFiles:++completedFiles,totalFiles:files.length});
  }catch(error){await reader.cancel().catch(()=>{});await output.close().catch(()=>{});await fs.rm(temporary,{force:true});throw error;}finally{reader.releaseLock();}
 }
 return directory;
}
