import assert from 'node:assert/strict';
import { buildNeuralModeView, deriveNeuralClusters, filterNeuralGraphVisibility } from '../src/features/neural-map/ui/neuralGraphModes';

const nodes = [
  { id: 'supplier', name: 'Supplier', entity: { metadata: { datasetId: 'supply-chain' } } },
  { id: 'port', name: 'Port', entity: { metadata: { datasetId: 'supply-chain' } } },
  { id: 'warehouse', name: 'Warehouse', entity: { metadata: { datasetId: 'supply-chain' } } },
  { id: 'claim', name: 'Claim', entity: { metadata: { sourceApp: 'intel-search' } } },
  { id: 'evidence', name: 'Evidence', entity: { type: 'document', metadata: { sourceApp: 'intel-search', worldMemoryKind: 'evidence' } } },
  { id: 'orphan-document', name: 'Orphan document', entity: { type: 'document', metadata: { worldMemoryKind: 'document_observation' } } },
  { id: 'article', name: 'Evidence-backed article', entity: { type: 'document', metadata: { worldMemoryKind: 'evidence' } } },
  { id: 'topic', name: 'Climate policy', entity: { type: 'topic', metadata: { worldMemoryKind: 'topic' } } },
  { id: 'generic-tag', name: 'Loose tag', entity: { type: 'topic', metadata: { worldMemoryKind: 'topic' } } },
];
const links = [
  { source: 'supplier', target: 'port', label: 'flow to', strength: 0.9, connection: { label: 'supply flow', relationType: 'supplies' } },
  { source: 'port', target: 'warehouse', label: 'located route', strength: 0.8, connection: { label: 'route', relationType: 'moves_to' } },
  { source: 'port', target: 'supplier', label: 'capacity bottleneck', strength: 0.7, connection: { label: 'constraint', relationType: 'depends_on' } },
  { source: 'evidence', target: 'claim', label: 'supports', strength: 0.9, connection: { label: 'supports', confidence: 0.9, relationType: 'supports' } },
  { source: 'supplier', target: 'claim', label: 'causes', strength: 0.8, isInferred: true, connection: { label: 'causes', relationType: 'causes', metadata: { epistemicStatus: 'inferred' } } },
  { source: 'warehouse', target: 'claim', label: 'Affinity · shared terms', strength: 0.2, isVisualAffinity: true, connection: { label: 'visual affinity', relationType: 'visual_affinity' } },
  {
    source: 'article',
    target: 'topic',
    label: 'about',
    strength: 0.8,
    connection: {
      label: 'about',
      confidence: 0.8,
      relationType: 'tagged_with',
      metadata: {
        canonicalTopicRelation: 'about',
        canonicalTopicUri: 'urn:gods-eye:news-topic:climate-policy',
        canonicalTopicEvidenceIds: ['headline:0-14'],
      },
    },
  },
  {
    source: 'orphan-document',
    target: 'generic-tag',
    label: 'tagged with',
    strength: 0.95,
    connection: { label: 'tagged with', confidence: 0.95, relationType: 'tagged_with' },
  },
];

const graph = { nodes, links };
const factualEntityGraph = buildNeuralModeView(graph, 'entity', 'graph');
assert.equal(factualEntityGraph.links.some((link) => link.isVisualAffinity), false);
const exploratoryEntityGraph = buildNeuralModeView(graph, 'entity', 'graph', { includeVisualAffinities: true });
assert.equal(exploratoryEntityGraph.links.some((link) => link.isVisualAffinity), true);
const routes = buildNeuralModeView(graph, 'logistics', 'routes');
assert.deepEqual(routes.links.map((link) => link.label), ['located route']);
assert.deepEqual(new Set(routes.nodes.map((node) => node.id)), new Set(['port', 'warehouse']));

const constraints = buildNeuralModeView(graph, 'logistics', 'constraints');
assert.equal(constraints.links.length, 1);
assert.equal(constraints.links[0]?.label, 'capacity bottleneck');

const confidence = buildNeuralModeView(graph, 'causality', 'confidence');
assert.equal(confidence.links.length, 1);
assert.deepEqual(new Set(confidence.nodes.map((node) => node.id)), new Set(['claim', 'evidence']));

const effects = buildNeuralModeView(graph, 'causality', 'effects');
assert.deepEqual(effects.links.map((link) => link.connection?.relationType), ['causes']);
assert.equal(effects.links[0]?.isInferred, true, 'Typed inferred assertions remain visible with their epistemic status');
assert.equal(effects.links.some((link) => link.isVisualAffinity), false);

const clusters = deriveNeuralClusters(graph);
assert.ok(clusters.some((cluster) => cluster.nodeIds.includes('supplier') && cluster.nodeIds.includes('warehouse')));
assert.ok(clusters.every((cluster) => cluster.nodeIds.length >= 2));

const connected = filterNeuralGraphVisibility(graph, 'connected');
assert.equal(connected.nodes.some((node) => node.id === 'orphan-document'), false, 'default view hides unconnected evidence noise');
assert.equal(connected.nodes.some((node) => node.id === 'article'), true, 'evidence-backed V5 topic relations are semantic graph signal');
assert.equal(connected.nodes.some((node) => node.id === 'topic'), true, 'canonical topics remain connected context');
assert.equal(connected.nodes.some((node) => node.id === 'generic-tag'), false, 'generic tags remain infrastructure noise');
const highSignal = filterNeuralGraphVisibility(graph, 'high-signal');
assert.equal(highSignal.nodes.some((node) => node.id === 'article'), true, 'strong evidence-backed topics contribute to high-signal filtering');
assert.equal(highSignal.nodes.some((node) => node.id === 'generic-tag'), false, 'generic tags never manufacture high-signal nodes');
const evidenceView = filterNeuralGraphVisibility(graph, 'evidence');
assert.equal(evidenceView.nodes.some((node) => node.id === 'evidence'), true);
assert.equal(evidenceView.nodes.some((node) => node.id === 'claim'), true, 'evidence view keeps direct context');
assert.equal(evidenceView.nodes.some((node) => node.id === 'orphan-document'), true, 'evidence records remain available when explicitly requested');

console.log('neural graph mode tests passed');
