import {decodeEmbeddingInput} from './embeddingWorkerWire';
import {createEmbeddingModelRuntime} from './embeddingModelRuntime';
let runtime:ReturnType<typeof createEmbeddingModelRuntime>|undefined;
process.on('disconnect',()=>process.exit(0));
process.on('message',async(message:any)=>{
  try {
    runtime??=createEmbeddingModelRuntime(message.options);
    const vectors=await runtime.embed(message.inputs.map(decodeEmbeddingInput));
    process.send?.({id:message.id,vectors:vectors.map(vector=>Array.from(vector)),rss:process.memoryUsage.rss()});
  }catch(error){
    process.send?.({id:message.id,error:error instanceof Error?error.message:String(error)});
  }
});
