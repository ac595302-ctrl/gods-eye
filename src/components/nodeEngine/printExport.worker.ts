import {constructsToPrintSolid,printSolidToStl,printSolidTo3mf,MAX_PRINT_SOLIDS} from './manifoldExport';
import {constructsToObject} from './exportConstruct';
import {STLExporter} from 'three/examples/jsm/exporters/STLExporter.js';
import {nodeSceneSpecSchema} from '../../shared/nodeSceneSpec';
import type {PrintExportInput,PrintExportResult} from './printExportJob';

// One dedicated worker owns one export, including WASM and file encoding. Termination is a hard stop even
// inside a single expensive Boolean operation. No model transport or retained store is available here.
self.onmessage=async(event:MessageEvent<PrintExportInput>)=>{
 try{
  const input=event.data;
  if(!['stl','3mf'].includes(input.kind)||!Array.isArray(input.constructs)||!input.constructs.length||input.constructs.length>64)throw Error('Unsupported print export request.');
  const constructs=input.constructs.map(item=>({...item,spec:nodeSceneSpecSchema.parse(item.spec)}));
  const copies=constructs.reduce((sum,item)=>sum+item.spec.parts.reduce((n,part)=>n+(part.repeat?.times||1)*(part.mirror?2:1),0),0);
  if(copies>MAX_PRINT_SOLIDS)throw Error(`This scene has ${copies} solid copies; print export is limited to ${MAX_PRINT_SOLIDS}. Export fewer constructs or use OpenSCAD.`);
  self.postMessage({progress:'Preparing print solids'});
  let result:PrintExportResult;
  try{
   const solid=await constructsToPrintSolid(constructs,{onProgress:progress=>self.postMessage({progress})});
   self.postMessage({progress:'Encoding print file'});
   result={bytes:input.kind==='stl'?printSolidToStl(solid,input.title):printSolidTo3mf(solid,input.title),watertight:true,volume:solid.volume,skipped:solid.skipped};
  }catch(error){
   if(input.kind!=='stl')throw error;
   self.postMessage({progress:'Encoding separate STL shells'});
   const root=constructsToObject(constructs,input.title,'mm');
   try{
    const view=new STLExporter().parse(root,{binary:true}) as unknown as DataView;
    result={bytes:view.buffer as ArrayBuffer,watertight:false,skipped:[],warning:error instanceof Error?error.message:'The solid could not be joined.'};
   }finally{root.traverse(object=>{const mesh=object as any;mesh.geometry?.dispose();for(const material of Array.isArray(mesh.material)?mesh.material:mesh.material?[mesh.material]:[])material.dispose();});}
  }
  self.postMessage({result},{transfer:[result.bytes]});
 }catch(error){self.postMessage({error:error instanceof Error?error.message:'Print export failed.'});}
};
