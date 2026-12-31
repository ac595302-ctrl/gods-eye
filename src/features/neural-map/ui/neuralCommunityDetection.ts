import {retainedPublicationIdentity} from './neuralPublicationIdentity';
import {coverageAffinity,refineCoverageGroups,coverageNeighborhoodCandidates} from './neuralCoverageGroups';
import {retainedEventIdentity,retainedNewsStoryIdentity} from './neuralStoryRelevance';
import type { NeuralCluster, NeuralGraphModeData, NeuralGraphModeLink, NeuralGraphModeNode } from './neuralGraphTypes';
import { CLUSTER_STOP_WORDS, RAW_IDENTIFIER_PATTERN, URL_PATTERN, clusterLinkWeight, endpointId, linkRelationType, isAppOriginValue, nodeIsAnalysis, nodeIsEvidence, nodeKind, nodeMetadata, normalizedKey, normalizedValue, stripAppOriginPrefix } from './neuralGraphSemantics';

type WeightedGraph<Link extends NeuralGraphModeLink> = {
  adjacency: Map<string, Map<string, number>>;
  weightedDegree: Map<string, number>;
  eligibleLinks: Link[];
  incidentEdgeIds: Map<string, number[]>;
};

type ClusterTermContext = {
  tokensByNodeId: Map<string, Set<string>>;
  documentFrequency: Map<string, number>;
  totalDocuments: number;
};

function stableClusterHash(parts: string[]) {
  let hash = 2166136261;
  const value = parts.join('|');
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function stableClusterId(basis: NeuralCluster['basis'], nodeIds: string[], semanticDimension?: NeuralCluster['semanticDimension']) {
  return `${basis}:${semanticDimension || 'community'}:${stableClusterHash(nodeIds.slice().sort())}`;
}

function buildWeightedGraph<Node extends NeuralGraphModeNode, Link extends NeuralGraphModeLink>(
  graph: NeuralGraphModeData<Node, Link>,
): WeightedGraph<Link> {
  const nodeIds = new Set(graph.nodes.map((node) => String(node.id)));
  const rawEdges: Array<{ source: string; target: string; weight: number; link: Link }> = [];
  graph.links.forEach((link) => {
    const source = endpointId(link.source);
    const target = endpointId(link.target);
    const weight = clusterLinkWeight(link);
    if (!source || !target || source === target || !nodeIds.has(source) || !nodeIds.has(target) || weight < 0.28) return;
    rawEdges.push({ source, target, weight, link });
  });
  const {adjacency, weightedDegree} = weightedAdjacency(graph.nodes.map(node => String(node.id)), rawEdges);
  const incidentEdgeIds = new Map<string, number[]>();
  rawEdges.forEach(({ source, target }, index) => {
    for (const id of [source, target]) {
      const edges = incidentEdgeIds.get(id);
      if (edges) edges.push(index); else incidentEdgeIds.set(id, [index]);
    }
  });
  return { adjacency, weightedDegree, eligibleLinks: rawEdges.map((edge) => edge.link), incidentEdgeIds };
}

/** Distinct-neighbour adjacency with the hub penalty. Shared by the full graph path and the
 * compact edge list the halo worker receives, so both detect the same communities. */
function weightedAdjacency(nodeIds: readonly string[], edges: Iterable<{source: string; target: string; weight: number}>) {
  const rawDegree = new Map<string, number>();
  const adjacency = new Map<string, Map<string, number>>();
  nodeIds.forEach(id=>adjacency.set(id,new Map()));
  for (const {source, target, weight} of edges) {
    const a=adjacency.get(source)!,b=adjacency.get(target)!;
    a.set(target,Math.max(a.get(target)||0,weight));b.set(source,Math.max(b.get(source)||0,weight));
  }
  const hubCutoff = Math.max(10, Math.ceil(Math.sqrt(nodeIds.length) * 1.45));
  const weightedDegree = new Map<string, number>();
  // Degree means distinct neighbors. Repeated relation records must not turn
  // a pair into a universal hub or change community membership.
  adjacency.forEach((neighbors,id)=>rawDegree.set(id,neighbors.size));
  adjacency.forEach((neighbors,source)=>neighbors.forEach((weight,target)=>{
    const penalty=Math.sqrt(Math.max(1,(rawDegree.get(source)||0)/hubCutoff))*Math.sqrt(Math.max(1,(rawDegree.get(target)||0)/hubCutoff));
    neighbors.set(target,weight/penalty);
  }));
  adjacency.forEach((neighbors, nodeId) => {
    weightedDegree.set(nodeId, Array.from(neighbors.values()).reduce((sum, value) => sum + value, 0));
  });
  return {adjacency, weightedDegree};
}

/**
 * Builds deterministic components from reciprocal high-affinity neighbors.
 * A universal hub cannot bind a graph because a leaf selecting the hub is not
 * sufficient: the hub must also rank that leaf among its own strongest peers.
 */
function detectWeightedCommunities(weighted: Pick<WeightedGraph<NeuralGraphModeLink>, 'adjacency'>) {
  const preferred = new Map<string, Set<string>>();
  weighted.adjacency.forEach((neighbors, nodeId) => {
    const ranked = Array.from(neighbors)
      .filter(([, weight]) => weight >= 0.34)
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
    if (!ranked.length) {
      preferred.set(nodeId, new Set());
      return;
    }
    const strongest = ranked[0][1];
    const keep = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(ranked.length))));
    preferred.set(nodeId, new Set(
      ranked
        .filter(([, weight]) => weight >= Math.max(0.34, strongest * 0.56))
        .slice(0, keep)
        .map(([neighborId]) => neighborId),
    ));
  });

  const parent = new Map<string, string>();
  const rank = new Map<string, number>();
  const find = (value: string): string => {
    const current = parent.get(value) || value;
    if (current === value) return value;
    const root = find(current);
    parent.set(value, root);
    return root;
  };
  const union = (left: string, right: string) => {
    let leftRoot = find(left);
    let rightRoot = find(right);
    if (leftRoot === rightRoot) return;
    const leftRank = rank.get(leftRoot) || 0;
    const rightRank = rank.get(rightRoot) || 0;
    if (leftRank < rightRank || (leftRank === rightRank && leftRoot.localeCompare(rightRoot) > 0)) {
      [leftRoot, rightRoot] = [rightRoot, leftRoot];
    }
    parent.set(rightRoot, leftRoot);
    if (leftRank === rightRank) rank.set(leftRoot, leftRank + 1);
  };

  weighted.adjacency.forEach((_neighbors, nodeId) => {
    parent.set(nodeId, nodeId);
    rank.set(nodeId, 0);
  });
  weighted.adjacency.forEach((neighbors, source) => {
    neighbors.forEach((weight, target) => {
      if (source.localeCompare(target) >= 0) return;
      const reciprocal = preferred.get(source)?.has(target) && preferred.get(target)?.has(source);
      const exceptional = weight >= 1.05;
      if (reciprocal || exceptional) union(source, target);
    });
  });

  const groups = new Map<string, string[]>();
  parent.forEach((_value, nodeId) => {
    if (!(preferred.get(nodeId)?.size)) return;
    const root = find(nodeId);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(nodeId);
  });
  return Array.from(groups.values()).map((nodeIds) => nodeIds.sort());
}

function usefulFacetValue(value: unknown) {
  const original = normalizedValue(value);
  if (isAppOriginValue(original)) return '';
  const raw = stripAppOriginPrefix(original);
  if (!raw || raw.length < 3 || raw.length > 160 || URL_PATTERN.test(raw) || RAW_IDENTIFIER_PATTERN.test(raw)) return '';
  if (/^(?:unknown|null|none|n\/a|general|global|default)$/i.test(raw)) return '';
  return raw;
}

function metadataFacet(node: NeuralGraphModeNode, keys: string[]) {
  const metadata = nodeMetadata(node);
  for (const key of keys) {
    const value = metadata[key];
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 6)) {
        const useful = usefulFacetValue(item);
        if (useful) return useful;
      }
      continue;
    }
    const useful = usefulFacetValue(value);
    if (useful) return useful;
  }
  return '';
}

function humanizeFacet(value: string) {
  const words = stripAppOriginPrefix(value)
    .replace(/[_:/|]+/g, ' ')
    .replace(/[-]+/g, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word && !RAW_IDENTIFIER_PATTERN.test(word))
    .slice(0, 8);
  const title = words.map((word) => (
    /^[A-Z0-9]{2,6}$/.test(word)
      ? word
      : `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`
  )).join(' ');
  return title.slice(0, 72);
}

function nodeClusterTerms(node: NeuralGraphModeNode) {
  const metadata = nodeMetadata(node);
  const values = [
    node.name,
    metadata.topic,
    metadata.category,
    metadata.theme,
    metadata.domain,
    metadata.jurisdiction,
    metadata.location,
    metadata.country,
    metadata.region,
  ];
  return new Set(values
    .flatMap((value) => {
      const raw = normalizedValue(value);
      if (!raw || RAW_IDENTIFIER_PATTERN.test(raw) || URL_PATTERN.test(raw) || isAppOriginValue(raw)) return [];
      return normalizedKey(stripAppOriginPrefix(raw)).split(/\s+/);
    })
    .filter((term) => term.length >= 3 && /[a-z]/.test(term) && !CLUSTER_STOP_WORDS.has(term) && !RAW_IDENTIFIER_PATTERN.test(term)));
}

function buildClusterTermContext(nodes: NeuralGraphModeNode[]): ClusterTermContext {
  const tokensByNodeId = new Map<string, Set<string>>();
  const documentFrequency = new Map<string, number>();
  nodes.forEach((node) => {
    const tokens = nodeClusterTerms(node);
    tokensByNodeId.set(node.id, tokens);
    tokens.forEach((term) => documentFrequency.set(term, (documentFrequency.get(term) || 0) + 1));
  });
  return { tokensByNodeId, documentFrequency, totalDocuments: Math.max(1, nodes.length) };
}

function clusterTermScores<Node extends NeuralGraphModeNode>(nodes: Node[], context: ClusterTermContext) {
  const scores = new Map<string, number>();
  nodes.forEach((node) => context.tokensByNodeId.get(node.id)?.forEach((term) => {
    const rarity = Math.log((context.totalDocuments + 1) / ((context.documentFrequency.get(term) || 0) + 1)) + 1;
    scores.set(term, (scores.get(term) || 0) + rarity);
  }));
  return Array.from(scores)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([term]) => term)
    .slice(0, 4);
}

function compactNodeName(value: unknown) {
  const original = normalizedValue(value);
  if (isAppOriginValue(original)) return '';
  const raw = stripAppOriginPrefix(original)
    .replace(/^(?:breaking|latest|live|update)\s*[:—-]\s*/i, '')
    .replace(/\s+/g, ' ');
  if (!raw || RAW_IDENTIFIER_PATTERN.test(raw)) return '';
  if (raw.length <= 42) return raw;
  const meaningful = raw.split(/\s+/).filter((word) => !CLUSTER_STOP_WORDS.has(word.toLowerCase())).slice(0, 6).join(' ');
  return (meaningful || raw.slice(0, 42)).slice(0, 42);
}

function representativeNodes<Node extends NeuralGraphModeNode>(nodes: Node[], weighted: WeightedGraph<NeuralGraphModeLink>) {
  return nodes.slice().sort((left, right) => {
    const kindBoost = (node: Node) => {
      const kind = nodeKind(node);
      if (kind === 'event') return 1.3;
      if (kind === 'entity' || kind === 'location') return 1.15;
      if (nodeIsEvidence(node)) return 0.72;
      return 1;
    };
    const leftScore = (weighted.weightedDegree.get(left.id) || 0) * kindBoost(left);
    const rightScore = (weighted.weightedDegree.get(right.id) || 0) * kindBoost(right);
    return rightScore - leftScore || String(left.name || '').localeCompare(String(right.name || '')) || left.id.localeCompare(right.id);
  }).slice(0, 3);
}

function clusterLabel<Node extends NeuralGraphModeNode>(
  nodes: Node[],
  representatives: Node[],
  termContext: ClusterTermContext,
  semanticLabel = '',
) {
  if (semanticLabel) return humanizeFacet(semanticLabel) || 'Semantic community';
  const terms = clusterTermScores(nodes, termContext);
  const named=representatives.filter(node=>!nodeIsEvidence(node)).map(node=>compactNodeName(node.name)).filter(name=>name&&!CLUSTER_STOP_WORDS.has(name.toLowerCase()));
  const phrases=[...new Set(named)].filter(name=>name.split(/\s+/).length>1&&name.length<=38);
  if(phrases.length)return phrases.slice(0,2).join(' · ').slice(0,72);
  const report=representatives.find(node=>nodeIsEvidence(node)&&normalizedValue(node.name).length>=20);
  if(report){const title=normalizedValue(report.name).replace(/^(?:breaking|latest|live|update)\s*[:—-]\s*/i,'');return title;}
  if (terms.length >= 2) return terms.slice(0, 2).map((term) => `${term.charAt(0).toUpperCase()}${term.slice(1)}`).join(' · ');
  const names = representatives.map((node) => compactNodeName(node.name)).filter(Boolean);
  if (names.length >= 2) return names.slice(0, 2).join(' · ').slice(0, 72);
  if (terms.length) return `${terms[0].charAt(0).toUpperCase()}${terms[0].slice(1)} network`;
  return names[0] || 'Network community';
}

function internalLinkMetrics<Link extends NeuralGraphModeLink>(weighted: WeightedGraph<Link>, nodeIds: Set<string>) {
  // Inspect only incident edges, not every edge for every candidate community.
  // Edge IDs preserve parallel-edge counts without allocating filtered copies.
  const seen = new Set<number>();
  let count = 0, pairCount = 0;
  for (const nodeId of nodeIds) {
    for (const neighbor of weighted.adjacency.get(nodeId)?.keys() || []) {
      if (nodeId < neighbor && nodeIds.has(neighbor)) pairCount++;
    }
    for (const index of weighted.incidentEdgeIds.get(nodeId) || []) {
      if (seen.has(index)) continue;
      seen.add(index);
      const link = weighted.eligibleLinks[index];
      if (nodeIds.has(endpointId(link.source)) && nodeIds.has(endpointId(link.target))) count++;
    }
  }
  return {edgeCount:count,pairCount};
}

function clusterConfidence(nodeCount: number, edgeCount: number, density: number, semanticSupport = 0) {
  const meanDegreeSignal = Math.min(1, (edgeCount * 2) / Math.max(1, nodeCount * 2.5));
  const densitySignal = Math.min(1, density * 8);
  return Math.max(0, Math.min(1, 0.35 + meanDegreeSignal * 0.35 + densitySignal * 0.2 + semanticSupport * 0.1));
}

function semanticFallbackClusters<Node extends NeuralGraphModeNode, Link extends NeuralGraphModeLink>(
  graph: NeuralGraphModeData<Node, Link>,
  weighted: WeightedGraph<Link>,
  termContext: ClusterTermContext,
  alreadyUsed: Set<string>,
  maxClusterSize: number,
  onlyEvent = false,
) {
  const dimensions: Array<{
    dimension: NonNullable<NeuralCluster['semanticDimension']>;
    basis: NeuralCluster['basis'];
    keys: string[];
  }> = [
    { dimension: 'publication',basis:'domain',keys:[] },
    { dimension: 'story', basis: 'domain', keys: [] },
    { dimension: 'event', basis: 'domain', keys: ['canonicalEventKey', 'coverageClusterId', 'storyClusterId', 'eventKey', 'eventId'] },
    { dimension: 'topic', basis: 'domain', keys: ['topic', 'category', 'theme', 'subject'] },
    { dimension: 'domain', basis: 'domain', keys: ['domain', 'jurisdiction', 'location', 'country', 'region'] },
    { dimension: 'dataset', basis: 'dataset', keys: ['datasetId'] },
  ];
  const candidates: NeuralCluster[] = [];
  const nodeById = new Map(graph.nodes.map((node, index) => [node.id, { node, index }]));

  for (const { dimension, basis, keys } of dimensions) {
    if (onlyEvent && !['event','publication','story'].includes(dimension) || !onlyEvent && ['event','publication','story'].includes(dimension)) continue;
    const buckets = new Map<string, { label: string; nodeIds: string[] }>();
    graph.nodes.forEach((node) => {
      if (alreadyUsed.has(node.id)) return;
      const identity = dimension==='event' ? retainedEventIdentity(node) : dimension==='story' ? retainedNewsStoryIdentity(node) : dimension==='publication'&&nodeIsEvidence(node)?retainedPublicationIdentity(node):undefined;
      const label = dimension==='event'||dimension==='story' ? (identity&&'value'in identity?identity.value:'') : dimension==='publication'?(identity&&'label'in identity?identity.label:''):metadataFacet(node, keys);
      if (!label) return;
      const key = identity?.key || normalizedKey(label);
      if (!key) return;
      if (!buckets.has(key)) buckets.set(key, { label, nodeIds: [] });
      buckets.get(key)!.nodeIds.push(node.id);
    });

    buckets.forEach(({ label, nodeIds }) => {
      const uniqueIds = Array.from(new Set(nodeIds)).sort();
      if (uniqueIds.length < 2 || uniqueIds.length > maxClusterSize) return;
      if((dimension==='publication'||dimension==='story')&&new Set(uniqueIds.map(id=>retainedEventIdentity(nodeById.get(id)!.node)?.key).filter(Boolean)).size>1)return;
      if(dimension==='story'&&new Set(uniqueIds.map(id=>nodeMetadata(nodeById.get(id)!.node).canonicalArticleId)).size<2)return;
      const nodeSet = new Set(uniqueIds);
      const {edgeCount,pairCount} = internalLinkMetrics(weighted, nodeSet);
      const minimumEdges = ['event','publication','story'].includes(dimension) ? 0 : Math.max(1, Math.floor(uniqueIds.length / 5));
      if (pairCount < minimumEdges) return;
      const possible = Math.max(1, (uniqueIds.length * (uniqueIds.length - 1)) / 2);
      const density = Math.min(1, pairCount / possible);
      const clusterNodes = uniqueIds.map(id => nodeById.get(id)!).sort((left, right) => left.index - right.index).map(entry => entry.node);
      const representatives = representativeNodes(clusterNodes, weighted as WeightedGraph<NeuralGraphModeLink>);
      const terms = clusterTermScores(clusterNodes, termContext);
      candidates.push({
        id: stableClusterId(basis, uniqueIds, dimension),
        label: dimension==='publication'?(clusterNodes.slice().sort((a,b)=>a.id.localeCompare(b.id))[0].name||'Publisher document')+' · language editions':clusterLabel(clusterNodes, representatives, termContext, usefulFacetValue(label)),
        nodeIds: uniqueIds,
        edgeCount,
        density,
        basis,
        method: 'semantic-fallback',
        semanticDimension: dimension,
        relevance: dimension==='event'?'event':dimension==='publication'||dimension==='story'?'coverage':'context',
        representativeNodeIds: representatives.map((node) => node.id),
        distinguishingTerms: terms,
        confidence: clusterConfidence(uniqueIds.length, pairCount, density, 1),
      });
    });
  }

  return candidates
    .sort((left, right) => (
      Number(right.semanticDimension==='event')-Number(left.semanticDimension==='event')
      || Number(right.relevance==='coverage')-Number(left.relevance==='coverage')
      || Number(right.semanticDimension==='story')-Number(left.semanticDimension==='story')
      || (right.cohesion||0)-(left.cohesion||0)
      || (right.confidence || 0) - (left.confidence || 0)
      || right.nodeIds.length - left.nodeIds.length
      || left.id.localeCompare(right.id)
    ))
    .filter((cluster) => {
      const unused = cluster.nodeIds.filter((nodeId) => !alreadyUsed.has(nodeId));
      if (unused.length / cluster.nodeIds.length < 0.7) return false;
      cluster.nodeIds.forEach((nodeId) => alreadyUsed.add(nodeId));
      return true;
    });
}

/**
 * Derives deterministic analytical communities. UI/application provenance is
 * deliberately excluded from clustering, infrastructure relations cannot bind
 * unrelated records, parallel edges are capped, and universal hubs are
 * down-weighted. Oversized incoherent communities are omitted rather than
 * mislabeled with a random headline; meaningful event/topic/domain fallbacks
 * are then applied to the remaining records.
 */
export function deriveNeuralClusters<Node extends NeuralGraphModeNode, Link extends NeuralGraphModeLink>(
  fullGraph: NeuralGraphModeData<Node, Link>,
  limit = 16,
): NeuralCluster[] {
  // An analysis links to every record it cites. Counting it would make model
  // output a hub that binds and headlines a story, so it stays on the map only.
  const analysisIds = new Set(fullGraph.nodes.filter(nodeIsAnalysis).map(node => String(node.id)));
  const graph = analysisIds.size ? {
    ...fullGraph,
    nodes: fullGraph.nodes.filter(node => !analysisIds.has(String(node.id))),
    links: fullGraph.links.filter(link => !analysisIds.has(endpointId(link.source)) && !analysisIds.has(endpointId(link.target))),
  } : fullGraph;
  if (graph.nodes.length < 2) return [];
  const weighted = buildWeightedGraph(graph);
  const termContext = buildClusterTermContext(graph.nodes);
  const sourceAffinity=coverageAffinity(graph.nodes);
  const maxClusterSize = Math.max(24, Math.min(80, Math.ceil(graph.nodes.length * 0.28)));
  const minimumStructuralSize = graph.nodes.length <= 12 ? 2 : 3;
  const nodeById = new Map(graph.nodes.map((node) => [String(node.id), node]));

  // Explicit retained event groups take precedence over broad topology hubs.
  const eventGroups=semanticFallbackClusters(graph,weighted,termContext,new Set(),maxClusterSize,true);
  const eventUsed=new Set(eventGroups.flatMap(cluster=>cluster.nodeIds));
  const structuralCandidates = [...coverageNeighborhoodCandidates(graph.nodes,weighted.eligibleLinks,sourceAffinity,eventUsed),...detectWeightedCommunities(weighted)]
    .map(ids=>ids.filter(id=>!eventUsed.has(id)))
    .filter((nodeIds) => nodeIds.length >= minimumStructuralSize && nodeIds.length <= maxClusterSize)
    .flatMap(ids=>refineCoverageGroups(ids,nodeById,[...new Set(ids.flatMap(id=>weighted.incidentEdgeIds.get(id)||[]))].map(index=>weighted.eligibleLinks[index]),sourceAffinity))
    .map(({nodeIds,relevance,cohesion,sharedTerms}) => {
      const nodeSet = new Set(nodeIds);
      const {edgeCount,pairCount} = internalLinkMetrics(weighted, nodeSet);
      const possible = Math.max(1, (nodeIds.length * (nodeIds.length - 1)) / 2);
      const density = Math.min(1, pairCount / possible);
      return { nodeIds, relevance, cohesion, sharedTerms, edgeCount, density, confidence: clusterConfidence(nodeIds.length, pairCount, density) };
    })
    .filter((candidate) => candidate.edgeCount > 0)
    .sort((left, right) => (
      Number(right.relevance==='coverage')-Number(left.relevance==='coverage')
      || (right.cohesion||0)-(left.cohesion||0)
      || right.confidence - left.confidence
      || right.nodeIds.length - left.nodeIds.length
      || right.density - left.density
      || left.nodeIds[0].localeCompare(right.nodeIds[0])
    ))
    .slice(0, Math.max(limit * 2, 24));

  const structural: NeuralCluster[] = structuralCandidates.map((candidate) => {
    const nodes = candidate.nodeIds.map((nodeId) => nodeById.get(nodeId)).filter((node): node is Node => Boolean(node));
    const representatives = representativeNodes(nodes, weighted as WeightedGraph<NeuralGraphModeLink>);
    return {
      id: stableClusterId('structural', candidate.nodeIds),
      label: clusterLabel(nodes, representatives, termContext),
      nodeIds: candidate.nodeIds,
      edgeCount: candidate.edgeCount,
      density: candidate.density,
      basis: 'structural',
      relevance:candidate.relevance,
      cohesion:candidate.cohesion,
      sharedTerms:candidate.sharedTerms,
      method: 'weighted-community',
      representativeNodeIds: representatives.map((node) => node.id),
      distinguishingTerms: clusterTermScores(nodes, termContext),
      confidence: candidate.confidence,
    };
  });

  const used = new Set([...eventUsed,...structural.flatMap((cluster) => cluster.nodeIds)]);
  const semantic = semanticFallbackClusters(graph, weighted, termContext, used, maxClusterSize);
  // Broad canonical topics are available independently of Stories. Use only the
  // retained classifier's topic node and real source-to-topic relations.
  const topicMembers = new Map<string, Set<string>>();
  for (const link of weighted.eligibleLinks) {
    if (linkRelationType(link) !== 'tagged_with') continue;
    const a=endpointId(link.source),b=endpointId(link.target);
    for(const [topicId,sourceId] of [[a,b],[b,a]]) {
      const topic=nodeById.get(topicId),source=nodeById.get(sourceId);
      if(!topic||!source||!nodeIsEvidence(source)||nodeMetadata(topic).canonicalTopicFacet!=='subject'||typeof nodeMetadata(topic).canonicalTopicSlug!=='string')continue;
      const members=topicMembers.get(topicId)||new Set<string>();members.add(sourceId);topicMembers.set(topicId,members);
    }
  }
  const topics: NeuralCluster[]=[];
  for(const [topicId,members] of topicMembers){
    if(members.size<2)continue;
    const topic=nodeById.get(topicId)!;
    const ordered=[...members].map(id=>({id,at:Date.parse(String(nodeMetadata(nodeById.get(id)!).publishedAt||''))||0})).sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id)).map(member=>member.id);
    const nodeIds=[topicId,...ordered.slice(0,maxClusterSize-1)],{edgeCount,pairCount}=internalLinkMetrics(weighted,new Set(nodeIds));
    const density=pairCount/Math.max(1,nodeIds.length*(nodeIds.length-1)/2);
    topics.push({id:stableClusterId('domain',nodeIds,'topic'),label:topic.name||'Topic',nodeIds,edgeCount,density,basis:'domain',method:'semantic-fallback',semanticDimension:'topic',relevance:'context',representativeNodeIds:[topicId],loadedMemberCount:members.size+1});
  }
  // A separate context quota prevents a wire with many stories from hiding
  // all of its broad topical coverage in the chooser.
  const orderedClusters=[...eventGroups, ...structural, ...semantic]
    .sort((left, right) => (
      Number(right.semanticDimension==='event')-Number(left.semanticDimension==='event')
      || Number(right.relevance==='coverage')-Number(left.relevance==='coverage')
      || Number(right.semanticDimension==='story')-Number(left.semanticDimension==='story')
      || (right.cohesion||0)-(left.cohesion||0)
      || (right.confidence || 0) - (left.confidence || 0)
      || right.nodeIds.length - left.nodeIds.length
      || right.density - left.density
      || left.id.localeCompare(right.id)
    ))
    .slice(0, Math.max(1, limit));
  const primaryLimit=Math.max(1,limit);
  const explicitTopics=topics.sort((a,b)=>(b.loadedMemberCount||0)-(a.loadedMemberCount||0)||a.label.localeCompare(b.label))
    .filter(topic=>!orderedClusters.some(cluster=>cluster.id===topic.id||cluster.semanticDimension==='topic'&&cluster.label===topic.label))
    .slice(0,orderedClusters.length?Math.min(8,Math.floor(primaryLimit/3)):primaryLimit);
  return [...orderedClusters.slice(0,primaryLimit-explicitTopics.length),...explicitTopics];
}

/** Communities for the optional halo layer: the same evidence-weighted links and community
 * detection as Stories (inferred, provisional and rejected links weigh nothing), without Story
 * relevance filters or the Story count limit. density = recorded internal pairs / possible pairs. */
/** The compact input the halo worker needs: record IDs and the eligible weighted edges between
 * them (link weight is decided here, with the same rules as Stories). Analysis artefacts are left
 * out. Built on the main thread in one pass; the detection itself can then run in a worker. */
export type HaloEdgeInput = {ids: string[]; source: Uint32Array; target: Uint32Array; weight: Float32Array};
export function haloEdgeInput<Node extends NeuralGraphModeNode, Link extends NeuralGraphModeLink>(fullGraph: NeuralGraphModeData<Node, Link>): HaloEdgeInput {
  const job = haloEdgeInputJob(fullGraph);
  while (!job.step(Infinity));
  return job.result();
}

/** The same extraction in resumable steps, so a large graph never blocks input for long. */
export function haloEdgeInputJob<Node extends NeuralGraphModeNode, Link extends NeuralGraphModeLink>(fullGraph: NeuralGraphModeData<Node, Link>) {
  const ids: string[] = [], index = new Map<string, number>();
  for (const node of fullGraph.nodes) {
    if (nodeIsAnalysis(node)) continue;
    const id = String(node.id);
    if (!index.has(id)) { index.set(id, ids.length); ids.push(id); }
  }
  const source: number[] = [], target: number[] = [], weight: number[] = [];
  let next = 0;
  return {
    /** Processes links until the budget (ms) is spent; true once every link has been read. */
    step(budgetMs: number) {
      const deadline = performance.now() + budgetMs;
      while (next < fullGraph.links.length) {
        const link = fullGraph.links[next++];
        const a = index.get(endpointId(link.source)), b = index.get(endpointId(link.target));
        if (a !== undefined && b !== undefined && a !== b) {
          const value = clusterLinkWeight(link);
          if (value >= 0.28) { source.push(a); target.push(b); weight.push(value); }
        }
        if ((next & 255) === 0 && performance.now() > deadline) break;
      }
      return next >= fullGraph.links.length;
    },
    result: (): HaloEdgeInput => ({ids, source: Uint32Array.from(source), target: Uint32Array.from(target), weight: Float32Array.from(weight)}),
  };
}

export function haloCommunitiesFromEdges(input: HaloEdgeInput, limit = 40): Array<{id: string; nodeIds: string[]; density: number}> {
  if (input.ids.length < 3) return [];
  const edges = function* () { for (let i = 0; i < input.source.length; i++) yield {source: input.ids[input.source[i]], target: input.ids[input.target[i]], weight: input.weight[i]}; };
  const {adjacency} = weightedAdjacency(input.ids, edges());
  return detectWeightedCommunities({adjacency}).filter(ids => ids.length >= 3).map(ids => {
    const members = new Set(ids);
    let pairCount = 0;
    for (const id of ids) for (const neighbor of adjacency.get(id)?.keys() || []) if (id < neighbor && members.has(neighbor)) pairCount++;
    const possible = Math.max(1, ids.length * (ids.length - 1) / 2);
    return {id: 'halo-' + [...ids].sort()[0], nodeIds: ids, density: Math.min(1, pairCount / possible)};
  }).filter(community => community.density > 0).sort((a, b) => b.nodeIds.length - a.nodeIds.length).slice(0, limit);
}

export function deriveHaloCommunities<Node extends NeuralGraphModeNode, Link extends NeuralGraphModeLink>(
  fullGraph: NeuralGraphModeData<Node, Link>, limit = 40,
): Array<{id: string; nodeIds: string[]; density: number}> {
  return haloCommunitiesFromEdges(haloEdgeInput(fullGraph), limit);
}
