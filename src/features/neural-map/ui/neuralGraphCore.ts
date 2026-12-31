import { worldMemoryRelationMatchesLens } from '../../unified-memory/runtime/worldMemoryRelationOntology';
import type { NeuralGraphModeData, NeuralGraphModeLink, NeuralGraphModeNode, NeuralGraphModeScope, NeuralGraphVisibilityMode } from './neuralGraphTypes';
import { endpointId, linkConfidence, linkIsSignalBearing, linkRelationType, nodeIsEvidence } from './neuralGraphSemantics';

/**
 * Reduces visual noise without deleting evidence. The default connected view
 * counts semantic links, not UI-origin or visual-affinity edges. Source
 * documents remain available in the evidence view and search still runs
 * against the unfiltered graph.
 */
export function filterNeuralGraphVisibility<
  Node extends NeuralGraphModeNode,
  Link extends NeuralGraphModeLink,
>(
  graph: NeuralGraphModeData<Node, Link>,
  mode: NeuralGraphVisibilityMode,
  limit = 600,
): NeuralGraphModeData<Node, Link> {
  if (mode === 'all') {
    if (graph.nodes.length <= limit) return graph;
    const nodes = graph.nodes.slice(0, Math.max(1, limit));
    const ids = new Set(nodes.map((node) => node.id));
    return { nodes, links: graph.links.filter((link) => ids.has(endpointId(link.source)) && ids.has(endpointId(link.target))) };
  }
  const degree = new Map<string, number>();
  const strongIds = new Set<string>();
  graph.links.forEach((link) => {
    const source = endpointId(link.source);
    const target = endpointId(link.target);
    if (!source || !target || source === target || !linkIsSignalBearing(link)) return;
    const epistemicMultiplier = link.isInferred ? 0.35 : 1;
    const contribution = Math.max(0.1, linkConfidence(link)) * epistemicMultiplier;
    degree.set(source, (degree.get(source) || 0) + contribution);
    degree.set(target, (degree.get(target) || 0) + contribution);
    if (!link.isInferred && linkConfidence(link) >= 0.7) {
      strongIds.add(source);
      strongIds.add(target);
    }
  });
  const evidenceIds = new Set(graph.nodes.filter(nodeIsEvidence).map((node) => node.id));
  if (mode === 'evidence') {
    graph.links.forEach((link) => {
      if (link.isVisualAffinity) return;
      const source = endpointId(link.source);
      const target = endpointId(link.target);
      if (evidenceIds.has(source)) evidenceIds.add(target);
      if (evidenceIds.has(target)) evidenceIds.add(source);
    });
  }
  const allowed = graph.nodes
    .filter((node) => {
      const nodeDegree = degree.get(node.id) || 0;
      if (mode === 'connected') return nodeDegree > 0;
      if (mode === 'high-signal') return nodeDegree >= 1.45 || strongIds.has(node.id);
      if (mode === 'entities-events') return !nodeIsEvidence(node);
      return evidenceIds.has(node.id);
    })
    .sort((left, right) => (degree.get(right.id) || 0) - (degree.get(left.id) || 0) || String(left.name || '').localeCompare(String(right.name || '')))
    .slice(0, Math.max(1, limit));
  const allowedIds = new Set(allowed.map((node) => node.id));
  return {
    nodes: allowed,
    links: graph.links.filter((link) => allowedIds.has(endpointId(link.source)) && allowedIds.has(endpointId(link.target))),
  };
}

/**
 * Produces the actual graph represented by a Neural Map scope/tab. Tabs are
 * analytical queries, not cosmetic labels: each one has a distinct relation
 * vocabulary and only returns endpoints backed by matching links.
 */
export function buildNeuralModeView<
  Node extends NeuralGraphModeNode,
  Link extends NeuralGraphModeLink,
>(
  graph: NeuralGraphModeData<Node, Link>,
  scope: NeuralGraphModeScope,
  tabId: string,
  options: { includeVisualAffinities?: boolean } = {},
): NeuralGraphModeData<Node, Link> {
  if (scope === 'entity' || scope === 'appdata') {
    if (options.includeVisualAffinities) return graph;
    return { ...graph, links: graph.links.filter((link) => !link.isVisualAffinity) };
  }
  const links = graph.links.filter((link) => {
    if (link.isVisualAffinity) return false;
    return worldMemoryRelationMatchesLens(linkRelationType(link), scope, tabId);
  });
  const nodeIds = new Set(links.flatMap((link) => [endpointId(link.source), endpointId(link.target)]).filter(Boolean));
  return {
    nodes: graph.nodes.filter((node) => nodeIds.has(String(node.id))),
    links,
  };
}
