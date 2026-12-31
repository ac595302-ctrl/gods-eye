import {z} from 'zod';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import {graphHandoffRequestSchema,type GraphHandoffRequest} from '../../../shared/graphHandoff';
import {GraphRefusal,requireGraphInput} from './graphSelectionProof';
import {resolveSnapshot} from './graphHandoff';
import {GRAPH_EXPORT_SCHEMA,parseGraphExportPacket} from '../../export/graph/graphExportPacket';
import {graphFigureSupported,graphPdfDiagram} from '../../export/graph/graphExportFigure';

export const graphTarget=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('operator'),consumer:z.enum(['report','sheet','intel-search'])}).strict(),
  z.object({kind:z.literal('display'),destination:z.enum(['neural-map','world-map'])}).strict(),
  z.object({kind:z.literal('export'),format:z.enum(['json','csv','graphml','xlsx','png','svg','html','pdf'])}).strict(),
]);
export type GraphTarget=z.infer<typeof graphTarget>;
export type GraphTransferRead={selection:GraphHandoffRequest;target:GraphTarget};

// Internal operation only. The wire never nominates an approved packet,
// catalogue, permissions or title. A format changes the proof domain.
export function resolveGraphTransferRead(store:IntelRuntimeStore,query:GraphTransferRead){
  try{
    const input=graphHandoffRequestSchema.parse(query.selection);
    const target=graphTarget.parse(query.target);
    requireGraphInput(target.kind==='operator'?input.consumer===target.consumer:
      input.destination===(target.kind==='display'?target.destination:input.origin));
    const {selection,relationKeys,sources,sensitivity}=store.withWorldMemoryReadSnapshot(()=>
      resolveSnapshot(store,input,Date.now(),target.kind==='export'?target.format:undefined,target.kind==='operator'));
    requireGraphInput(!selection.expiresAt||Date.parse(selection.expiresAt)>Date.now());
    if(target.kind!=='export')return {ok:true as const,selection,packet:null,figure:null};
    const packet=parseGraphExportPacket({
      schema:GRAPH_EXPORT_SCHEMA,purpose:'local-export',title:'Selected graph',
      scope:{origin:input.origin,profile:input.scope,selection:'exact-selection',
        label:'Exact records and connections',omissions:{nodes:0,relations:0,sources:0}},
      receipt:{proofDigest:selection.proofDigest,graphRevision:selection.graphRevision,
        policyFingerprint:selection.policyFingerprint,authorizedAt:selection.resolvedAt,
        expiresAt:selection.expiresAt,exportPolicy:'allowed',sensitivity},
      nodes:selection.items,relations:selection.relations.map((r,i)=>({...r,relationKey:relationKeys[i]})),sources,
    });
    const figure=target.format==='pdf'?!!graphPdfDiagram(packet):
      ['svg','png','html'].includes(target.format)?graphFigureSupported(packet):null;
    if(target.format==='png'||target.format==='svg')requireGraphInput(figure,422);
    return {ok:true as const,selection,packet,figure};
  }catch(error){
    const failure=error instanceof GraphRefusal?error:new GraphRefusal();
    return {ok:false as const,status:failure.status,error:failure.message};
  }
}
export type GraphTransferResult=ReturnType<typeof resolveGraphTransferRead>;
