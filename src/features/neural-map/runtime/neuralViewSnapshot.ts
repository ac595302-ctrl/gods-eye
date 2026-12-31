import type {NeuralResearchScope} from '../../../shared/neuralResearch';
import type {NeuralCluster} from '../ui/neuralGraphTypes';
type Node={id:string;entity?:{metadata?:Record<string,unknown>}};
/** Fixed-size spread across loaded pages, seeded with community representatives.
 * No graph geometry, names or full record corpus is serialized into a question. */
export function neuralViewSnapshot(nodes:readonly Node[],linkCount:number,clusters:readonly NeuralCluster[],graphRevision:number,hasMore:boolean):NonNullable<NeuralResearchScope['viewSnapshot']>{
 const ids=new Set<string>(),wanted=new Set(clusters.slice(0,16).flatMap(cluster=>cluster.representativeNodeIds?.slice(0,2)||[]));
 const canonical=(node:Node)=>typeof node.entity?.metadata?.canonicalObjectId==='string'?node.entity.metadata.canonicalObjectId:node.id;
 // Representatives are already bounded. Resolve them without a second node map.
 for(const node of nodes){if(wanted.has(node.id)){ids.add(canonical(node));wanted.delete(node.id);}if(!wanted.size)break;}
 const slots=80-ids.size;
 for(let i=0;i<slots&&nodes.length;i++)ids.add(canonical(nodes[Math.min(nodes.length-1,Math.floor(i*(nodes.length-1)/Math.max(1,slots-1)))]));
 for(let i=0;i<nodes.length&&ids.size<80;i++)ids.add(canonical(nodes[i]));
 return {nodeCount:nodes.length,linkCount,graphRevision,hasMore,nodeIds:[...ids],sampleStrategy:'representatives-and-spread'};
}
