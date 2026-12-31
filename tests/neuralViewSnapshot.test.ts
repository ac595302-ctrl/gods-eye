import assert from 'node:assert/strict';
import { neuralViewSnapshot } from '../src/features/neural-map/runtime/neuralViewSnapshot';
import { neuralResearchScopeSchema } from '../src/shared/neuralResearch';
import type { NeuralCluster } from '../src/features/neural-map/ui/neuralGraphTypes';

const nodes = Array.from({ length: 100_000 }, (_, index) => ({
  id: `display-${index}`,
  entity: { metadata: { canonicalObjectId: `canonical-${index}` } },
  x: index, y: index * 2, name: 'Private record content is read through policy, not embedded',
}));
const clusters: NeuralCluster[] = [{
  id: 'end-page', label: 'Client label', basis: 'structural',
  nodeIds: ['display-99233', 'display-99555'], representativeNodeIds: ['display-99233', 'display-99555'],
  edgeCount: 1, density: 1,
}];
const snapshot = neuralViewSnapshot(nodes, 120_000, clusters, 321, true);
assert.equal(snapshot.nodeCount, 100_000);
assert.equal(snapshot.linkCount, 120_000);
assert.equal(snapshot.graphRevision, 321);
assert.equal(snapshot.hasMore, true);
assert.equal(snapshot.nodeIds.length, 80);
assert.equal(new Set(snapshot.nodeIds).size, 80);
assert.ok(snapshot.nodeIds.includes('canonical-99233'));
assert.ok(snapshot.nodeIds.includes('canonical-99555'));
assert.ok(snapshot.nodeIds.includes('canonical-0'));
assert.ok(snapshot.nodeIds.includes('canonical-99999'), 'later loaded pages must reach current-view research');
assert.ok(snapshot.nodeIds.filter(id => Number(id.split('-')[1]) > 50_000).length > 25, 'sample is spread through the current view rather than its first page');
assert.doesNotMatch(JSON.stringify(snapshot), /Private|"x"|"y"|Client label|display-/);
assert.ok(JSON.stringify(snapshot).length < 4_000, '100k display metrics retain a fixed-size ID payload');
assert.ok(neuralResearchScopeSchema.safeParse({ viewSnapshot: snapshot }).success);
assert.equal(neuralResearchScopeSchema.safeParse({ viewSnapshot: { ...snapshot, geometry: nodes } }).success, false);
assert.deepEqual(neuralViewSnapshot([], 0, [], 0, false).nodeIds, []);
assert.deepEqual(neuralViewSnapshot([{ id: 'local' }], 0, [], 1, false).nodeIds, ['local']);
console.log('Neural current-view sampling: canonical representatives, later pages, fixed-size policy-readable IDs and strict schema passed.');
