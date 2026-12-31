import {consumerDestination,graphHandoffRequestSchema,graphSelectionLimits,type GraphHandoffRequest} from '../../../../shared/graphHandoff';
import {mapLayerRelationCandidates} from '../mapLayerRelationCandidates';
import type {GraphTransferInput} from './graphTransferModel';

type Selected=Parameters<typeof mapLayerRelationCandidates>;

// Supply an already bounded, explicitly selected set. Resolve a branch with
// the hierarchy owner first. Never enumerate the overview or expand roots here.
export function exactNeuralSelection(input:GraphTransferInput,nodes:Selected[0],links:Selected[1]):GraphHandoffRequest|undefined{
  if(nodes.length!==input.candidate.records||nodes.length>graphSelectionLimits.records||
    links.length!==input.candidate.relationships+input.candidate.visualizationHints||
    input.candidate.relationships>graphSelectionLimits.relations)return;
  const records=[];
  for(const node of nodes){
    const m=node.entity?.metadata,id=m?.worldMemoryNodeId;
    if(node.isDecorative||typeof id!=='string'||node.id!=='object:'+id||m?.canonicalObjectId!==id)return;
    records.push({objectId:id,expectedRevision:m.graphRevision});
  }
  const direct=links.filter(link=>!link.isInferred&&!link.isVisualAffinity&&link.connection?.metadata?.textMatch!==true);
  if(direct.length!==input.candidate.relationships)return;
  const {candidates,excluded}=mapLayerRelationCandidates(nodes,direct);
  if(excluded||candidates.length!==direct.length)return;
  const relations=[];
  for(const [index,item] of candidates.entries()){
    const connection=direct[index].connection,m=connection?.metadata;
    if(connection?.id!==item.relationId||m?.direction!==item.direction||m.status!==item.status)return;
    relations.push({...item,expectedRevision:m.relationRevision});
  }
  const requested=input.target.kind==='display'?input.target.destination:'neural-map';
  const consumer=requested==='world-map'||requested==='neural-map'?undefined:requested;
  const result=graphHandoffRequestSchema.safeParse({version:2,purpose:'display',stage:'prepare',
    origin:'neural-map',...(consumer?{consumer,destination:consumerDestination(consumer)}:{destination:requested}),
    scope:input.policy,records,relations});
  return result.success?result.data:undefined;
}
