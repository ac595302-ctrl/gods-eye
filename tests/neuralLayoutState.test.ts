import assert from 'node:assert/strict';
import {applyNeuralLayout,captureNeuralLayout,neuralLayoutTopology,rememberNeuralLayout,restoreNeuralLayout,clearNeuralLayoutSession} from '../src/features/neural-map/ui/neuralLayoutState';
const nodes=[{id:'a',x:1.25,y:2,z:3},{id:'b',x:-20,y:8,z:9}],links=[{source:'a',target:'b',connection:{id:'edge'}}];
const value=captureNeuralLayout('workspace','query',nodes,links)!;
assert.equal(value.positions.byteLength,24);
assert.equal(neuralLayoutTopology(nodes,links),neuralLayoutTopology(nodes,[{source:{id:'a'},target:{id:'b'},connection:{id:'edge'}}]),'vendor endpoint mutation is not a topology change');
const restored=[{id:'a'},{id:'b'}];assert.equal(applyNeuralLayout(value,'query',restored,links),true);assert.equal((restored[0] as any).x,1.25);
assert.equal(applyNeuralLayout(value,'other',restored,links),false,'wrong query cannot acquire saved coordinates');
for(const spacing of [9,10,11]){const strip={...value,spacing},fresh=[{id:'a'},{id:'b'}];assert.equal(applyNeuralLayout(strip,'query',fresh,links),false,'a layout saved by a strip build is laid out anew');assert.equal((fresh[0] as any).x,undefined,'and does not seed positions');}
const paged=[{id:'a'},{id:'b'},{id:'c'}];assert.equal(applyNeuralLayout(value,'query',paged,links),false,'paging seeds existing nodes but must settle new ones');assert.equal((paged[1] as any).x,-20);assert.equal((paged[2] as any).x,undefined);
assert.equal(captureNeuralLayout('workspace','query',[{id:'invalid'}],[]),null);
await rememberNeuralLayout(value);assert.equal((await restoreNeuralLayout('workspace','query'))?.topology,value.topology);
assert.equal(await restoreNeuralLayout('workspace','other'),null);clearNeuralLayoutSession();assert.equal(await restoreNeuralLayout('workspace','query'),null);
console.log('Compact layout retains coordinates, validates source authority and preserves paging semantics without retaining renderer objects.');

// v2 hashes reuse per-ID work across pages; a layout saved with the original hash still restores exactly.
{
  const { legacyNeuralLayoutTopology, neuralLayoutTopology: topology, applyNeuralLayout: apply, captureNeuralLayout: capture } = await import('../src/features/neural-map/ui/neuralLayoutState');
  const nodes = [{ id: 'p', x: 1, y: 2, z: 3 }, { id: 'q', x: 4, y: 5, z: 6 }], links = [{ source: 'p', target: 'q', label: 'mentions' }];
  const saved = capture('ws-v2', 'key', nodes, links)!;
  assert.ok(saved.topology.startsWith('v2:'));
  assert.equal(apply(saved, 'key', nodes.map(node => ({ id: node.id })), links), true, 'a v2 layout restores exactly');
  const legacy = { ...saved, topology: legacyNeuralLayoutTopology(nodes, links) };
  assert.ok(!legacy.topology.startsWith('v2:'));
  assert.equal(apply(legacy, 'key', nodes.map(node => ({ id: node.id })), links), true, 'a layout saved before v2 still restores exactly');
  assert.notEqual(topology([nodes[1], nodes[0]], links), topology(nodes, links), 'order still matters');
  assert.notEqual(topology(nodes, [{ source: 'q', target: 'p', label: 'mentions' }]), topology(nodes, links), 'direction still matters');
  assert.notEqual(topology([{ id: 'p' }, { id: 'r' }], links), topology(nodes, links), 'a renamed node changes the topology');
  console.log('neural layout topology v2 ok');
}
