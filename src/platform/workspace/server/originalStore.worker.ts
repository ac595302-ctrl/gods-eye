import {parentPort} from 'node:worker_threads';
import {OriginalStore} from './originalStore';
import {getWorkspaceDb} from './workspaceStore';
import type {OriginalJobInput} from './originalWorker';
import type {RetainedOriginal} from '../shared/originals';
import {databaseLoaded} from '../../process/server/databaseWorker';
databaseLoaded();
parentPort!.once('message',async(input:OriginalJobInput)=>{
 try{const store=new OriginalStore();let result:unknown;
  switch(input.operation){
   case 'retain':{
    const bytes=Buffer.from(input.bytes.buffer,input.bytes.byteOffset,input.bytes.byteLength);
    if(input.buildingView!==undefined){
      const {checkBuildingImport}=await import('./buildingImport');
      checkBuildingImport(input.buildingView,bytes,input.name,Boolean(input.role || input.mapParent));
    }
    result=store.retain(bytes,input.name,input.mimeType,input.role,input.mapParent,input.buildingView);
    break;
   }
   case 'building-plan':result=await store.buildingPlan(input.id,input.sha256,input.host);break;
   case 'content':{const value=store.content(input.id,input.mapParent),bytes=Uint8Array.from(value.bytes);parentPort!.postMessage({result:{original:value.original,bytes}},[bytes.buffer]);return;}
   case 'get':result=store.get(input.id);break;
   case 'preview':{
    const original=store.get(input.id) as RetainedOriginal&{storage?:{tier?:string}};
    // A large file is streamed by its own owner: the route reads its start (originalRoutes.ts).
    result=original.storage?.tier==='large'?{large:original}:{original,preview:await (await import('./originalPreview')).previewOriginalBytes(original,store.content(input.id,input.mapParent).bytes)};
    break;
   }
   case 'list':result=store.list();break;
   case 'trash':case 'restore':result=store.trash(input.id,input.operation==='restore',input.expectedTrashAt);break;
   case 'remove':result=store.remove(input.id,input.hash,input.expectedTrashAt);break;
  }
  parentPort!.postMessage({result});
 }catch(error){parentPort!.postMessage({error:error instanceof Error?error.message:'Original storage failed.',statusCode:Number((error as {statusCode?:number}).statusCode)||400});}
 finally{getWorkspaceDb().close();}
});
