import type {Entity,Connection} from '../../../store/useEntityStore';
/** Research previews are bounded before allocating copies. Full legacy-report
 * input is retained only when the operator explicitly opens that mode. */
export function analysisSourceProjection(nodes:readonly {entity?:Entity}[],links:readonly {connection:Connection}[],full=false){
  if(full)return {entities:nodes.map(node=>node.entity).filter((node):node is Entity=>!!node),connections:links.map(link=>link.connection)};
  const entities:Entity[]=[];
  for(const node of nodes){const entity=node.entity;if(entity)entities.push(entity);if(entities.length===40)break;}
  const ids=new Set(entities.map(node=>node.id)),connections:Connection[]=[];
  for(const link of links){const edge=link.connection;if(ids.has(edge.source)&&ids.has(edge.target))connections.push(edge);if(connections.length===80)break;}
  return {entities,connections};
}
