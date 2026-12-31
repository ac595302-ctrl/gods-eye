import assert from 'node:assert/strict';
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation } from 'd3-force-3d';
import { detailedOverviewCharge, detailedOverviewCollision } from '../src/features/neural-map/ui/neuralDetailedForces';
import { layoutNeuralOverview, settleDetailedOverview } from '../src/features/neural-map/ui/neuralOverviewLayout';

// The dependency's original forces are the oracle for the worker's specialized
// constant-parameter path. Exercise coincident points, disconnected nodes, a
// congested hub and both near and far interactions through complete settling.
for (const kind of ['chain', 'hub', 'sparse', 'coincident'] as const) {
  const count = 192;
  const seed = new Float32Array(count * 3);
  const edgePairs: number[] = [];
  for (let i = 0; i < count; i++) {
    const radius = 20 + (i % 17) * 38;
    if (kind !== 'coincident' || i % 5 !== 0) seed.set([Math.cos(i * 2.4) * radius, Math.sin(i * 2.4) * radius, i % 13 * 16 - 80], i * 3);
    if (i && (kind !== 'sparse' || (i - 1) % 3 === 0)) edgePairs.push(kind === 'hub' ? 0 : i - 1, i);
  }
  const makeNodes = () => Array.from({length: count}, (_, i) => ({ x: seed[i*3], y: seed[i*3+1], z: seed[i*3+2] }));
  const makeLinks = () => Array.from({length: edgePairs.length / 2}, (_, i) => ({ source: edgePairs[i*2], target: edgePairs[i*2+1] }));
  const referenceNodes = makeNodes(), optimizedNodes = makeNodes();
  const baseline = forceSimulation(referenceNodes, 3).stop().alphaDecay(.08).velocityDecay(.42)
    .force('link', forceLink(makeLinks()).distance(65)).force('charge', forceManyBody().strength(-45).distanceMax(420))
    .force('center', forceCenter()).force('collide', forceCollide(24).strength(.7));
  const optimized = forceSimulation(optimizedNodes, 3).stop().alphaDecay(.08).velocityDecay(.42)
    .force('link', forceLink(makeLinks()).distance(65)).force('charge', detailedOverviewCharge())
    .force('center', forceCenter()).force('collide', detailedOverviewCollision());
  const expected = seed.slice();
  try {
    settleDetailedOverview(referenceNodes, expected, () => {
      baseline.tick(); optimized.tick();
      assert.deepEqual(optimizedNodes, referenceNodes, `${kind}: force state and exact velocity match every tick`);
    });
  } finally { baseline.stop(); optimized.stop(); }
  const connected = new Set(edgePairs);
  for (let i = 0; i < count; i++) if (!connected.has(i)) expected.set(seed.subarray(i*3, i*3+3), i*3);
  const actual = layoutNeuralOverview(seed, new Uint32Array(edgePairs));
  assert.deepEqual(actual.positions, expected, `${kind}: complete worker output remains exact`);
  for (const [index, endpoint] of edgePairs.entries()) {
    assert.deepEqual(actual.lines.subarray(index*3,index*3+3), expected.subarray(endpoint*3, endpoint*3+3));
  }
}
