import {retainedPublicationIdentity} from './neuralPublicationIdentity';
import type {NeuralCluster,NeuralGraphModeLink,NeuralGraphModeNode} from './neuralGraphTypes';
import {APP_ORIGIN_PREFIX_PATTERN,clusterLinkWeight,endpointId,linkRelationType,nodeIsEvidence,nodeMetadata} from './neuralGraphSemantics';
const eventKeys=['canonicalEventKey','coverageClusterId','storyClusterId','eventKey','eventId'];
/** Identity is opaque: preserve namespace, case and punctuation. Only legacy
 * application-origin decorations are removed, consistently in every grouper. */
export function retainedEventIdentity(node:NeuralGraphModeNode){
 const metadata=nodeMetadata(node);
 for(const field of eventKeys){const raw=metadata[field];if(typeof raw!=='string'||raw.length>512)continue;const value=raw.trim().replace(APP_ORIGIN_PREFIX_PATTERN,'').trim();if(value)return {field,value,key:JSON.stringify([field,value])};}
 return undefined;
}
export function retainedEventKey(node:NeuralGraphModeNode){return retainedEventIdentity(node)?.key||'';}
/** The wire's retained story membership is a coverage grouping, not an event assertion. */
export function retainedNewsStoryIdentity(node:NeuralGraphModeNode){
 const metadata=nodeMetadata(node),{canonicalStoryId:story,canonicalArticleId:article,canonicalRevisionId:revision,upstreamId}=metadata;
 if(!nodeIsEvidence(node)||typeof story!=='string'||!/^news_story_[a-f0-9]{24}$/i.test(story)||typeof article!=='string'||typeof revision!=='string')return;
 if(upstreamId!==`canonical-news-article:${article}`&&upstreamId!==`canonical-news-revision:${revision}`)return;
 return {key:story,value:node.name||'Related coverage'};
}
export function storyGroupingBasis(cluster:NeuralCluster,links:readonly NeuralGraphModeLink[]){
 if(cluster.semanticDimension==='publication')return 'Same publisher document';
 if(cluster.semanticDimension==='story')return 'Retained news story membership';
 if(cluster.semanticDimension==='topic')return 'Recorded topic context';
 if(cluster.relevance==='coverage')return cluster.sharedTerms?.length?'Specific source wording':cluster.cohesion?'Recorded source connection':'Source neighborhood';
 if(cluster.semanticDimension==='event')return 'Shared event field';
 if(cluster.semanticDimension)return 'Shared '+cluster.semanticDimension+' field';
 const ids=new Set(cluster.nodeIds),types=links.filter(link=>ids.has(endpointId(link.source))&&ids.has(endpointId(link.target))&&clusterLinkWeight(link)>0).map(linkRelationType);
 if(types.length&&types.every(type=>['tagged_with','mentions','cites','derived_from'].includes(type)))return types.every(type=>type==='tagged_with')?'Shared topic context':'Topic and mention context';
 return 'Recorded connection group';
}
/** Bounded BFS over actual links. It explains membership, never fabricates a report-to-report relation. */
export function storyMembershipReason(id:string,leadId:string|undefined,cluster:NeuralCluster,nodes:readonly NeuralGraphModeNode[],links:readonly NeuralGraphModeLink[]){
 const indexed=new Map(nodes.map(node=>[node.id,node])),ids=new Set(cluster.nodeIds);
 if(id===leadId)return 'Lead source for this view. Other records are arranged around it; placement does not establish support.';
 const node=indexed.get(id),lead=leadId?indexed.get(leadId):undefined;
 if(!node||!ids.has(id))return 'This record is outside the isolated Story.';
 if(node&&lead&&retainedEventKey(node)&&retainedEventKey(node)===retainedEventKey(lead))return 'Shares the same retained event identifier with the lead. The identifier groups reporting; assess each source independently.';
 if(node&&lead&&retainedNewsStoryIdentity(node)?.key&&retainedNewsStoryIdentity(node)?.key===retainedNewsStoryIdentity(lead)?.key)return 'Shares the retained news story group with the lead. Assess the publishers and evidence separately.';
 if(node&&lead&&retainedPublicationIdentity(node)?.key&&retainedPublicationIdentity(node)?.key===retainedPublicationIdentity(lead)?.key)return 'Language editions of the same retained publisher document. These are related coverage, not independent sources or a newly established event relationship.';
 const adjacency=new Map<string,Array<{id:string;type:string}>>();
 for(const link of links){const source=endpointId(link.source),target=endpointId(link.target);if(!ids.has(source)||!ids.has(target)||clusterLinkWeight(link)<=0)continue;const type=linkRelationType(link);for(const [a,b] of [[source,target],[target,source]]){const peers=adjacency.get(a)||[];peers.push({id:b,type});adjacency.set(a,peers);}}
 const sharedTerms=cluster.sharedTerms?.length?` Shared terms after limited wording normalization: ${cluster.sharedTerms.join(', ')}.`:'';
 const direct=adjacency.get(id)?.find(peer=>peer.id===leadId);
 if(direct)return `Recorded ${direct.type.replace(/_/g,' ')} link ${nodeIsEvidence(node)?'between this source and the lead':'to the lead source'}. Inspect its direction and evidence below.`;
 const leadPeers=new Set((adjacency.get(leadId||'')||[]).map(peer=>peer.id));
 const shared=adjacency.get(id)?.filter(peer=>leadPeers.has(peer.id)).sort((a,b)=>a.id.localeCompare(b.id))[0];
 if(shared){const name=indexed.get(shared.id)?.name||'another record';return `Shares ${name} with the lead through recorded ${shared.type.replace(/_/g,' ')} links.${sharedTerms} Shared classification or mentions do not make the reports one event or independent corroboration.`;}
 if(leadId){const seen=new Set([id]),queue=[{id,depth:0}];while(queue.length){const current=queue.shift()!;for(const peer of adjacency.get(current.id)||[]){if(peer.id===leadId)return `${current.depth+1} recorded links from the lead within this community. Membership is indirect context; inspect the intervening records before treating it as relevant evidence.`;if(!seen.has(peer.id)){seen.add(peer.id);queue.push({id:peer.id,depth:current.depth+1});}}}}
 return cluster.semanticDimension?`Grouped by a retained ${cluster.semanticDimension} field. No recorded path to the lead exists in this loaded view.`:'No recorded path to the lead exists in this loaded view. Community membership alone is not evidence.';
}
