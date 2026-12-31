import assert from 'node:assert/strict';
import { exportNeuralSetup, readNeuralSetup, retainedBundleSources } from '../src/features/neural-map/ui/neuralWorkspaceSetup';

const inventory = Array.from({ length: 1200 }, (_, i) => ({ id: 'r' + i, nodeKey: 'object:r' + i, hidden: 'NO_PACKET' }));
const workspace = {
  name: 'Test map', scope: 'entity', tabs: { entity: 'graph', hidden: 'NO_PACKET' },
  searchQuery: 'Berlin', loadedGraphQuery: 'Berlin', excludedRecordIds: ['r0'],
  selections: [{ objectId: 'r1', label: 'NO_PACKET', key: 'NO_PACKET' }], provenance: { apps: [], excludes: ['X'] },
  sourceIds: ['src'], rootObjectIds: ['r1'], includeNeighbours: false, metadata: { prompt: 'NO_PACKET' },
  nodeConstruct: { token: 'NO_PACKET' }, cursor: 'NO_PACKET',
};
const input = { workspace, view: { visibility: 'connected', nodeLimit: 500, requestKey: 'NO_PACKET', visualAffinities: true },
  visible: inventory.slice(1).map(row => ({ id: row.nodeKey })), nodes: inventory };
const saved = exportNeuralSetup(input);
assert.doesNotMatch(saved.text, /NO_PACKET/);
const json = JSON.parse(saved.text);
assert.equal(json.graph.nodes.length, 1199);
assert.deepEqual(json.graph.nodes[0], { id: 'r1' });
assert.deepEqual(json.workspace.provenance, workspace.provenance);
const restored = readNeuralSetup(json);
assert.equal(restored.view.visibility, 'connected');
assert.equal(restored.view.nodeLimit, 500);
assert.deepEqual(restored.workspace.sourceIds, ['src']);
assert.deepEqual(restored.workspace.excludedRecordIds, ['r0']);
assert.equal(restored.workspace.includeNeighbours, false);
assert.equal(restored.workspace.selections?.[0].objectId, 'r1');
assert.equal(restored.workspace.isIsolated, true);
assert.equal(readNeuralSetup({ ...json, graph: { nodes: [{ sourceId: 'foreign' }] } }).workspace.sourceIds[0], 'src');
const large = exportNeuralSetup({ ...input, visible: Array(100000).fill({ id: 'x' }) });
assert.equal(large.inventory, false);
assert.equal(JSON.parse(large.text).graph.visibleCount, 100000);
assert.deepEqual(readNeuralSetup(JSON.parse(large.text)), restored);
const old = readNeuralSetup({ kind: 'neural-map-workspace', version: 1, workspace: { name: 'Older' },
  graph: { nodes: [{ sourceId: 's', title: 'NO_PACKET' }], diagnostics: 'NO_PACKET' } });
assert.deepEqual(old.workspace.sourceIds, ['s']);
assert.doesNotMatch(JSON.stringify(old), /NO_PACKET/);
assert.throws(() => readNeuralSetup({ ...json, workspace: { ...workspace, selections: [{ query: 'invalid' }] } }));
assert.throws(() => readNeuralSetup({ ...json, workspace: { ...workspace, rootObjectIds: Array(65).fill('r1') } }));
assert.throws(() => retainedBundleSources([]));
assert.throws(() => retainedBundleSources(Array(801).fill({ id: 'record' })));
assert.deepEqual(retainedBundleSources([{ id: 'source' }]), ['source']);
console.log('Neural map setup and import boundaries passed.');
