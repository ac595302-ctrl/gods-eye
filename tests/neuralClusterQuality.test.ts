import assert from 'node:assert/strict';
import {
  deriveNeuralClusters,
  filterNeuralGraphVisibility,
  type NeuralGraphModeLink,
  type NeuralGraphModeNode,
} from '../src/features/neural-map/ui/neuralGraphModes';

const strongLink = (
  source: string,
  target: string,
  relationType = 'linked_to',
  confidence = 0.9,
): NeuralGraphModeLink => ({
  source,
  target,
  strength: confidence,
  connection: { confidence, relationType },
});

const appHubGraph: { nodes: NeuralGraphModeNode[]; links: NeuralGraphModeLink[] } = {
  nodes: [
    { id: 'global-feed', name: 'Global Feed', entity: { metadata: { sourceApp: 'global-feed' } } },
    { id: 'ship', name: 'Cargo Ship', entity: { metadata: { domain: 'Maritime Logistics' } } },
    { id: 'port', name: 'Lisbon Port', entity: { metadata: { domain: 'Maritime Logistics' } } },
    { id: 'cargo', name: 'Container Cargo', entity: { metadata: { domain: 'Maritime Logistics' } } },
    { id: 'malware', name: 'Malware Campaign', entity: { metadata: { domain: 'Cyber Threats' } } },
    { id: 'server', name: 'Command Server', entity: { metadata: { domain: 'Cyber Threats' } } },
    { id: 'victim', name: 'Target Network', entity: { metadata: { domain: 'Cyber Threats' } } },
  ],
  links: [
    strongLink('ship', 'port', 'moves_to'),
    strongLink('port', 'cargo', 'located_at'),
    strongLink('cargo', 'ship', 'supplies'),
    strongLink('malware', 'server', 'controls'),
    strongLink('server', 'victim', 'acts_on'),
    strongLink('victim', 'malware', 'linked_to'),
    strongLink('global-feed', 'ship', 'from_app'),
    strongLink('global-feed', 'malware', 'from_app'),
  ],
};

const appHubClusters = deriveNeuralClusters(appHubGraph);
assert.equal(appHubClusters.length, 2, 'application provenance must not merge unrelated analytical communities');
assert.ok(
  appHubClusters.some((cluster) => cluster.nodeIds.includes('ship') && cluster.nodeIds.includes('cargo')),
  'the maritime community should remain coherent',
);
assert.ok(
  appHubClusters.some((cluster) => cluster.nodeIds.includes('malware') && cluster.nodeIds.includes('victim')),
  'the cyber community should remain coherent',
);
assert.equal(
  appHubClusters.some((cluster) => cluster.nodeIds.includes('global-feed')),
  false,
  'an application-origin hub is provenance, not a semantic cluster member',
);
assert.equal(
  appHubClusters.some((cluster) => /global feed|flash wire|command center/i.test(cluster.label)),
  false,
  'route and product names must never become cluster labels',
);
assert.ok(appHubClusters.every((cluster) => cluster.method === 'weighted-community'));
assert.ok(appHubClusters.every((cluster) => (cluster.confidence || 0) > 0.5));

const reversedClusters = deriveNeuralClusters({
  nodes: [...appHubGraph.nodes].reverse(),
  links: [...appHubGraph.links].reverse(),
});
assert.deepEqual(
  reversedClusters.map((cluster) => cluster.id).sort(),
  appHubClusters.map((cluster) => cluster.id).sort(),
  'cluster identifiers must not depend on array or fetch order',
);

const sourceOnlyClusters = deriveNeuralClusters({
  nodes: [
    { id: 'wire-a', name: 'Wire observation A', entity: { metadata: { sourceApp: 'Flash Wire', sourceKind: 'feed_item' } } },
    { id: 'wire-b', name: 'Wire observation B', entity: { metadata: { sourceApp: 'Flash Wire', sourceKind: 'feed_item' } } },
  ],
  links: [strongLink('wire-a', 'wire-b', 'from_app')],
});
assert.deepEqual(sourceOnlyClusters, [], 'sourceApp/sourceKind metadata alone must not manufacture a cluster');

const eventFallbackClusters = deriveNeuralClusters({
  nodes: [
    {
      id: 'event-report-a',
      name: 'Port closure report',
      entity: { metadata: { canonicalEventKey: 'global-feed:port-closure-lisbon', sourceApp: 'global-feed' } },
    },
    {
      id: 'event-report-b',
      name: 'Shipping disruption update',
      entity: { metadata: { canonicalEventKey: 'flash-wire:port-closure-lisbon', sourceApp: 'flash-wire' } },
    },
  ],
  links: [],
});
assert.equal(eventFallbackClusters.length, 1, 'application prefixes must not split one canonical event');
assert.equal(eventFallbackClusters[0]?.method, 'semantic-fallback');
assert.equal(eventFallbackClusters[0]?.semanticDimension, 'event');
assert.equal(eventFallbackClusters[0]?.label, 'Port Closure Lisbon');
assert.deepEqual(eventFallbackClusters[0]?.nodeIds, ['event-report-a', 'event-report-b']);

const rawIdentifierCluster = deriveNeuralClusters({
  nodes: [
    { id: 'raw-a', name: 'wmobj_4b1931a75d' },
    { id: 'raw-b', name: 'object_a29bc06ef1' },
  ],
  links: [strongLink('raw-a', 'raw-b')],
});
assert.equal(rawIdentifierCluster.length, 1);
assert.equal(
  /wmobj_|object_|4b1931a75d|a29bc06ef1/i.test(rawIdentifierCluster[0]?.label || ''),
  false,
  'raw internal identifiers and their opaque suffixes must never become cluster labels',
);

const visibility = filterNeuralGraphVisibility(appHubGraph, 'connected');
assert.equal(
  visibility.nodes.some((node) => node.id === 'global-feed'),
  false,
  'infrastructure-only hubs must not qualify as connected analytical nodes',
);
assert.equal(visibility.nodes.some((node) => node.id === 'ship'), true);
assert.equal(visibility.nodes.some((node) => node.id === 'malware'), true);

const hairballNodes: NeuralGraphModeNode[] = Array.from({ length: 120 }, (_, index) => ({
  id: `hairball-${index}`,
  name: `Generic record ${index}`,
}));
const hairballLinks: NeuralGraphModeLink[] = hairballNodes.slice(1).map((node, index) => (
  strongLink('hairball-0', node.id, 'linked_to', 0.72 + (index % 3) * 0.02)
));
const hairballClusters = deriveNeuralClusters({ nodes: hairballNodes, links: hairballLinks });
assert.ok(
  hairballClusters.every((cluster) => cluster.nodeIds.length <= 34),
  'a universal hub must not produce an enormous arbitrary cluster',
);
assert.equal(
  hairballClusters.some((cluster) => cluster.label.startsWith('Generic record 0 ·')),
  false,
  'a generic hub label must not summarize the whole graph',
);

const scaleNodes: NeuralGraphModeNode[] = [];
const scaleLinks: NeuralGraphModeLink[] = [];
for (let community = 0; community < 10; community += 1) {
  for (let index = 0; index < 30; index += 1) {
    const id = `scale-${community}-${index}`;
    scaleNodes.push({
      id,
      name: `Domain ${community} record ${index}`,
      entity: { metadata: { domain: `Domain ${community}` } },
    });
    scaleLinks.push(strongLink(id, `scale-${community}-${(index + 1) % 30}`, 'linked_to', 0.86));
    scaleLinks.push(strongLink(id, `scale-${community}-${(index + 2) % 30}`, 'mentions', 0.78));
  }
}
const scaleStartedAt = performance.now();
const scaleClusters = deriveNeuralClusters({ nodes: scaleNodes, links: scaleLinks }, 16);
const scaleElapsedMs = performance.now() - scaleStartedAt;
assert.equal(scaleClusters.length, 10, 'bounded community detection should preserve the ten synthetic domains');
assert.ok(
  scaleClusters.every((cluster) => cluster.nodeIds.length === 30),
  'large coherent communities must not fragment into pairs',
);
assert.ok(
  scaleElapsedMs < 1_000,
  `300-node community detection exceeded the regression budget: ${scaleElapsedMs.toFixed(1)} ms`,
);

// Parallel relation records retain their counts but cannot inflate connectivity,
// density, confidence or cluster membership.
const chain = {
  nodes: [
    {id: 'one', name: 'Iran over supply routes', kind: 'evidence', entity:{type:'document'}},
    {id: 'two', name: 'Maritime logistics', kind: 'entity'},
    {id: 'three', name: 'Transit delays', kind: 'entity'},
  ],
  links: [strongLink('one', 'two'), strongLink('two', 'three')],
};
const base = deriveNeuralClusters(chain)[0];
const repeated = deriveNeuralClusters({...chain, links: Array.from({length: 25}, () => chain.links).flat()})[0];
assert.ok(base && repeated);
assert.deepEqual(repeated.nodeIds, base.nodeIds);
assert.equal(repeated.density, 2 / 3, 'density counts distinct unordered node pairs');
assert.equal(repeated.edgeCount, 50, 'all recorded relations remain inspectable');
assert.equal(repeated.confidence, base.confidence, 'parallel records cannot manufacture a stronger community score');
const reports = deriveNeuralClusters({
 nodes:[
  {id:'report',name:'Science funding shifts toward regional research centres',entity:{type:'document',metadata:{recordType:'evidence'}}},
  {id:'tag-a',name:'Scienc'}, {id:'tag-b',name:'Science'}
 ],links:[strongLink('report','tag-a','mentions'),strongLink('report','tag-b','mentions')]
});
assert.equal(reports[0]?.label,'Science funding shifts toward regional research centres', 'a retained report title supplies readable context instead of two arbitrary tokens');
assert.equal(chain.nodes[1].name,'Maritime logistics','labels never rewrite canonical identities');
console.log('Neural cluster quality tests passed');
