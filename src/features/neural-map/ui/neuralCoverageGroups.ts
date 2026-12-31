import {coverageLexemeMap,coverageActionTerms} from './neuralCoverageLexemes';
import {retainedPublicationIdentity} from './neuralPublicationIdentity';
import type {NeuralGraphModeNode,NeuralGraphModeLink} from './neuralGraphTypes';
import {CLUSTER_STOP_WORDS,clusterLinkWeight,endpointId,linkRelationType,nodeIsEvidence} from './neuralGraphSemantics';
import {retainedEventKey} from './neuralStoryRelevance';
import {coverageIdentityAnchors,conflictingCoverageAnchors} from './neuralCoverageAnchors';
const broad=new Set(['sports','soccer','baseball','basketball','football','hockey','mlb','nba','nfl','nhl','government','politics','economy','technology','science','health','business','finance','conflict','energy','defense','roundup','roundups','morning','evening','weekly','daily','monday','tuesday','wednesday','thursday','friday','saturday','sunday','headlines','latest','update','updates','live','report','reports']);
function terms(value:string){return new Set((value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]).filter(word=>!CLUSTER_STOP_WORDS.has(word)&&!broad.has(word)&&!/^\d+$/.test(word)).slice(0,80));}
const actorTerms=(value:string)=>new Set([...terms(value),...(value.match(/\b[A-Z][A-Z0-9]{1,7}\b/g)||[]).map(word=>word.toLowerCase())]);
const publication=(node:NeuralGraphModeNode)=>{const metadata=node.entity?.metadata||{},raw=metadata.publishedAt||(metadata.article as {pubDate?:string}|undefined)?.pubDate;return typeof raw==='string'&&Number.isFinite(Date.parse(raw))?Date.parse(raw):null;};
export type CoverageAffinity={tokens:Map<string,Set<string>>;frequency:Map<string,number>;entityTerms:Set<string>;documents:number;actorLabels:Map<string,Set<string>>;actorCanonical:Map<string,string>;actorWords:Set<string>;rawTokens:Map<string,Set<string>>;actorIndex:Map<string,string[]>;actors:Map<string,Set<string>>;anchors:Map<string,ReturnType<typeof coverageIdentityAnchors>>};
export function coverageAffinity(nodes:readonly NeuralGraphModeNode[]):CoverageAffinity{
 const actorLabels=new Map<string,Set<string>>(),actorCanonical=new Map<string,string>(),actorWords=new Set<string>(),rawTokens=new Map<string,Set<string>>();
 for(const node of nodes){if(nodeIsEvidence(node)||!['person','organization','company'].includes(String(node.entity?.metadata?.objectType||node.entity?.type||'').toLowerCase()))continue;const aliases=node.entity?.aliases||node.entity?.metadata?.aliases;const names=[node.name||'',...(Array.isArray(aliases)?aliases.filter(value=>typeof value==='string'&&value.length<=200).slice(0,16):[])];const main=[...actorTerms(node.name||'')].sort().join(' ');for(const name of names){const words=actorTerms(name),key=[...words].sort().join(' ');if(!key)continue;if(actorCanonical.has(key)&&actorCanonical.get(key)!==main){actorLabels.delete(key);actorCanonical.set(key,'');continue;}if(actorCanonical.get(key)==='')continue;actorLabels.set(key,words);actorCanonical.set(key,main);for(const word of words)actorWords.add(word);}}
 const tokens=new Map<string,Set<string>>(),frequency=new Map<string,number>(),entityTerms=new Set<string>();let documents=0;
 for(const node of nodes){const words=terms(node.name||'');for(const acronym of (node.name||'').match(/\b[A-Z][A-Z0-9]{1,7}\b/g)||[])if(actorWords.has(acronym.toLowerCase()))words.add(acronym.toLowerCase());if(nodeIsEvidence(node)){rawTokens.set(node.id,words);const folded=new Set([...words].map(word=>actorWords.has(word)?word:coverageLexemeMap.get(word)||word));tokens.set(node.id,folded);documents++;for(const word of folded)frequency.set(word,(frequency.get(word)||0)+1);}else {for(const word of words)entityTerms.add(word);}}
 const actorIndex=new Map<string,string[]>(),ambiguous=new Set<string>();for(const [id,words]of actorLabels){const anchor=[...words].sort((a,b)=>(frequency.get(a)||0)-(frequency.get(b)||0)||a.localeCompare(b))[0];if(ambiguous.has(anchor))continue;const candidates=actorIndex.get(anchor)||[];if(candidates.length>=128){actorIndex.delete(anchor);ambiguous.add(anchor);}else actorIndex.set(anchor,[...candidates,id]);}
 return {tokens,rawTokens,actorWords,actorCanonical,frequency,entityTerms,documents,actorLabels,actorIndex,actors:new Map(),anchors:new Map()};
}
function coverageActors(id:string,words:Set<string>,context:CoverageAffinity){
 let result=context.actors.get(id);if(!result){result=new Set<string>();for(const word of words)for(const actor of context.actorIndex.get(word)||[])if([...context.actorLabels.get(actor)!].every(term=>words.has(term)))result.add(context.actorCanonical.get(actor)||actor);context.actors.set(id,result);}return result;
}
/** Reciprocal hub ranking can put translated sources in separate communities.
 * Add bounded candidate neighborhoods only for dated sources sharing a retained
 * actor, an unmapped subject and multiple supported action words. The normal
 * complete-link scorer still decides membership; no graph connection is added. */
export function coverageNeighborhoodCandidates(nodes:readonly NeuralGraphModeNode[],links:readonly NeuralGraphModeLink[],context:CoverageAffinity,excluded:ReadonlySet<string>){
 if(!context.actorLabels.size)return [];
 const buckets=new Map<string,string[]>(),crowded=new Set<string>(),indexed=new Map(nodes.map(node=>[node.id,node]));
 for(const node of nodes){
  if(excluded.has(node.id)||!nodeIsEvidence(node)||publication(node)===null)continue;
  const raw=context.rawTokens.get(node.id);if(!raw)continue;
  let actions=0;for(const term of context.tokens.get(node.id)||[])if(coverageActionTerms.has(term)&&++actions>=2)break;if(actions<2)continue;
  const actors=coverageActors(node.id,raw,context);if(!actors.size)continue;
  const subjects=[...raw].filter(term=>!context.entityTerms.has(term)&&!context.actorWords.has(term)&&!coverageActionTerms.has(coverageLexemeMap.get(term)||term)).sort((a,b)=>(context.frequency.get(a)||0)-(context.frequency.get(b)||0)||a.localeCompare(b)).slice(0,2);
  for(const actor of [...actors].sort().slice(0,2))for(const subject of subjects){const key=JSON.stringify([actor,subject]);if(crowded.has(key))continue;const ids=buckets.get(key)||[];if(ids.length>=32){buckets.delete(key);crowded.add(key);}else buckets.set(key,[...ids,node.id]);}
 }
 if(![...buckets.values()].some(ids=>ids.length>=2))return [];
 const wanted=new Set([...buckets.values()].filter(ids=>ids.length>=2).flat()),neighbors=new Map<string,Set<string>>();for(const link of links){if(clusterLinkWeight(link)<=0)continue;const a=endpointId(link.source),b=endpointId(link.target);for(const [source,target]of [[a,b],[b,a]])if(wanted.has(source)&&indexed.has(target)&&!nodeIsEvidence(indexed.get(target)!)){const peers=neighbors.get(source)||new Set();peers.add(target);neighbors.set(source,peers);}}
 const unique=new Map<string,string[]>();
 for(const ids of buckets.values())if(ids.length>=2){
  const byContext=new Map<string,string[]>();for(const id of ids.sort())for(const peer of neighbors.get(id)||[])if(!excluded.has(peer)){const sources=byContext.get(peer)||[];byContext.set(peer,[...sources,id]);}
  for(const [peer,sources]of [...byContext].sort((a,b)=>a[0].localeCompare(b[0])))if(sources.length>=2){const key=JSON.stringify(sources),existing=unique.get(key);if(existing){if(existing.length<sources.length+16&&!existing.includes(peer))existing.push(peer);}else unique.set(key,[...sources,peer]);}
 }
 return [...unique.values()];
}
/** A ranking heuristic, never a calibrated probability or permission to write a connection. */
export function coveragePairAffinity(a:NeuralGraphModeNode,b:NeuralGraphModeNode,context:CoverageAffinity,recordedRelation=false):{score:number;shared:string[];basis:'event'|'publication'|'relation'|'source'|'none'}{
 const eventA=retainedEventKey(a),eventB=retainedEventKey(b);if(eventA&&eventB)return {score:eventA===eventB?1:0,shared:[],basis:eventA===eventB?'event':'none'};
 const publicationA=retainedPublicationIdentity(a),publicationB=retainedPublicationIdentity(b);if(publicationA&&publicationA.key===publicationB?.key)return {score:.99,shared:[],basis:'publication'};
 if(publicationA&&publicationB&&publicationA.key!==publicationB.key&&(a.name||'').normalize('NFKC').trim().toLowerCase()===(b.name||'').normalize('NFKC').trim().toLowerCase())return {score:0,shared:[],basis:'none'};
 if(recordedRelation)return {score:.95,shared:[],basis:'relation'};
 const timeA=publication(a),timeB=publication(b);if(timeA!==null&&timeB!==null&&Math.abs(timeA-timeB)>7*86400000)return {score:0,shared:[],basis:'none'};
 const anchors=(node:NeuralGraphModeNode)=>{let result=context.anchors.get(node.id);if(!result){result=coverageIdentityAnchors(node.name||'');context.anchors.set(node.id,result);}return result;};
 if(conflictingCoverageAnchors(anchors(a),anchors(b)))return {score:0,shared:[],basis:'none'};
 const rawLeft=context.rawTokens.get(a.id)||terms(a.name||''),rawRight=context.rawTokens.get(b.id)||terms(b.name||'');
 // Repeated headline templates about different known companies/people are
 // not the same story. Retained event IDs and explicit source relations above
 // remain the stronger grouping signal. This conservative gate may separate
 // paraphrased multi-party reporting until an event/connection is retained.
 const actorsA=coverageActors(a.id,rawLeft,context),actorsB=coverageActors(b.id,rawRight,context);if(actorsA.size&&actorsB.size&&![...actorsA].some(id=>actorsB.has(id)))return {score:0,shared:[],basis:'none'};
 const sharedActor=[...actorsA].some(id=>actorsB.has(id)),useFolded=sharedActor&&[...rawLeft].some(term=>rawRight.has(term)&&!context.actorWords.has(term)&&!coverageActionTerms.has(coverageLexemeMap.get(term)||term));
 const left=useFolded?context.tokens.get(a.id)||rawLeft:rawLeft,right=useFolded?context.tokens.get(b.id)||rawRight:rawRight;
 const shared=[...left].filter(term=>right.has(term)),specific=shared.filter(term=>!context.entityTerms.has(term));
 // Require shared detail beyond known actors/places and excluded category words.
 // Corpus frequency changes ranking, but a focused collection must not suppress its own subject.
 if(shared.length<3||!specific.length)return {score:0,shared:[],basis:'none'};
 const weight=(term:string)=>Math.log(1+(context.documents+1)/((context.frequency.get(term)||0)+1))*(context.entityTerms.has(term)?.35:1);
 const sum=(words:Iterable<string>)=>[...words].reduce((total,word)=>total+weight(word),0),common=sum(shared),containment=common/Math.max(.01,Math.min(sum(left),sum(right))),union=common/Math.max(.01,sum(new Set([...left,...right])));
 const score=containment*.65+union*.35;
 return {score:score>=.4?score:0,shared:specific.sort((x,y)=>weight(y)-weight(x)||x.localeCompare(y)).slice(0,5),basis:score>=.4?'source':'none'};
}
export type CoverageGroup={nodeIds:string[];relevance:'coverage'|'context';cohesion?:number;sharedTerms?:string[]};
/** Complete-link affinity prevents a roundup from joining unrelated branches. */
export function refineCoverageGroups(ids:string[],indexed:ReadonlyMap<string,NeuralGraphModeNode>,links:readonly NeuralGraphModeLink[],affinity=coverageAffinity([...indexed.values()])):CoverageGroup[]{
 const members=new Set(ids),sources=ids.map(id=>indexed.get(id)!).filter(node=>node&&nodeIsEvidence(node));
 if(sources.length<2)return [{nodeIds:ids.slice().sort(),relevance:sources.length===1?'coverage':'context'}];
 const adjacency=new Map<string,Set<string>>(),direct=new Set<string>();
 for(const link of links){const a=endpointId(link.source),b=endpointId(link.target);if(!members.has(a)||!members.has(b)||clusterLinkWeight(link)<=0)continue;for(const [x,y] of [[a,b],[b,a]]){const neighbors=adjacency.get(x)||new Set();neighbors.add(y);adjacency.set(x,neighbors);}if(['same_event_as','supports','supported_by','contradicts','causes','caused_by','contributes_to','results_in','enables','prevents','mitigates'].includes(linkRelationType(link)))direct.add([a,b].sort().join('|'));}
 const pairCache=new Map<string,ReturnType<typeof coveragePairAffinity>>();
 const pair=(a:NeuralGraphModeNode,b:NeuralGraphModeNode)=>{const key=[a.id,b.id].sort().join('|');let result=pairCache.get(key);if(!result){result=coveragePairAffinity(a,b,affinity,direct.has(key));pairCache.set(key,result);}return result;};
 const bins:NeuralGraphModeNode[][]=[];
 // Best complete-link fit, stable for permutations of the input graph.
 for(const source of sources.slice().sort((a,b)=>a.id.localeCompare(b.id))){const best=bins.map(group=>({group,score:Math.min(...group.map(member=>pair(source,member).score))})).filter(item=>item.score>0).sort((a,b)=>b.score-a.score||a.group[0].id.localeCompare(b.group[0].id))[0];if(best)best.group.push(source);else bins.push([source]);}
 const coherent=bins.filter(group=>group.length>=2),used=new Set(coherent.flat().map(node=>node.id));
 const result:CoverageGroup[]=coherent.map(group=>{
  const sourceIds=new Set(group.map(node=>node.id)),nodeIds=new Set(sourceIds),pairs=group.flatMap((node,i)=>group.slice(i+1).map(other=>pair(node,other)));
  for(const id of sourceIds)for(const neighbor of adjacency.get(id)||[])if(!nodeIsEvidence(indexed.get(neighbor)!))nodeIds.add(neighbor);
  const counts=new Map<string,number>();for(const comparison of pairs)for(const term of comparison.shared)counts.set(term,(counts.get(term)||0)+1);
  return {nodeIds:[...nodeIds].sort(),relevance:'coverage',cohesion:Math.min(...pairs.map(item=>item.score)),sharedTerms:[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,5).map(([term])=>term)};
 });
 const leftovers=ids.filter(id=>!used.has(id)).sort();if(sources.some(source=>!used.has(source.id))&&leftovers.length>=2)result.push({nodeIds:leftovers,relevance:'context'});
 return result.length?result:[{nodeIds:ids.slice().sort(),relevance:'context'}];
}
