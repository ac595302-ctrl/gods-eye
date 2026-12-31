import assert from 'node:assert/strict';
import { nodeSceneSpecSchema } from '../src/shared/nodeSceneSpec';
import { buildSceneFromSpec, fillSoftLayer } from '../src/components/nodeEngine/buildSceneFromSpec';
import { packNodeScene, readNodeSceneSnapshot } from '../src/shared/nodeSceneSnapshot';
import { depthRowChanged, sortSplatsBackToFront } from '../src/components/nodeEngine/softSplatOrder';
import { softCanopyTreeSpec } from '../src/components/nodeEngine/translators/goldenObjects';

// Back-to-front order: with an identity camera looking down -Z, a smaller z is farther away.
{
  const zs = [-5, -1, -9, -3, -7, -2];
  const positions = new Float32Array(zs.flatMap(z => [0, 0, z]));
  const members = Uint32Array.from([0, 1, 2, 3, 4, 5]), out = new Uint32Array(6);
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  assert.equal(sortSplatsBackToFront(positions, members, 6, identity, out), true);
  assert.deepEqual([...out].map(index => zs[index]), [-9, -7, -5, -3, -2, -1], 'farthest first');
  // A subset sorts only its members; nothing outside it appears.
  const subset = Uint32Array.from([1, 4, 2]), part = new Uint32Array(3);
  sortSplatsBackToFront(positions, subset, 3, identity, part);
  assert.deepEqual([...part], [2, 4, 1]);
  // Turning the camera half a turn (view z = -world z) reverses the order.
  const turned = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, -20, 1];
  sortSplatsBackToFront(positions, members, 6, turned, out);
  assert.deepEqual([...out].map(index => zs[index]), [-1, -2, -3, -5, -7, -9]);
  assert.equal(sortSplatsBackToFront(positions, members, 0, identity, out), false);
  // Re-sorting is skipped while the depth row is unchanged.
  const last = new Float32Array(4);
  assert.equal(depthRowChanged(last, identity), true);
  assert.equal(depthRowChanged(last, identity), false);
  assert.equal(depthRowChanged(last, turned), true);
}

// Soft parts fill a shallow layer under their surface: every sample moves inward along its normal, by at
// most 28% of the part's smallest extent, never outward.
{
  const position = [1, 0, 0, -1, 0, 0, 0, 2, 0, 0, -2, 0], normal = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0];
  const before = [...position];let seed = 0;
  fillSoftLayer(position, normal, () => (seed = (seed + .37) % 1));
  for (let index = 0; index < position.length; index += 3) {
    const moved = (before[index] - position[index]) * normal[index] + (before[index + 1] - position[index + 1]) * normal[index + 1];
    assert.ok(moved >= 0 && moved <= 2 * .28 + 1e-9, `inward by ${moved}`);
  }
}

// The schema, builder and saved snapshot all carry the soft material; the example tree uses it for its canopy only.
{
  const spec = nodeSceneSpecSchema.parse(softCanopyTreeSpec());
  const scene = buildSceneFromSpec(spec);
  assert.deepEqual(scene.groups?.map(group => group.material), ['matte', 'soft', 'soft']);
  assert.equal(scene.groups?.[1].softAspect, undefined, 'older soft groups remain round');
  assert.equal(scene.groups?.[2].softAspect, .55);
  assert.equal(nodeSceneSpecSchema.safeParse({...spec, groups: [{...spec.groups[0], softAspect: .5}, ...spec.groups.slice(1)]}).success, false);
  const soft = new Set(['leaves', 'light-leaves']);
  const softNodes = scene.cloud!.part.reduce((sum, part) => sum + (soft.has(scene.cloud!.parts[part].group!) ? 1 : 0), 0);
  assert.equal(softNodes, 9900);
  const read = readNodeSceneSnapshot(JSON.parse(JSON.stringify(packNodeScene(scene, { version: 1, translator: 'rna', sequence: 'AUG', name: 'fixture' } as any))));
  assert.ok(read, 'a soft scene saves and reads back');
  const groups = (read as any).scene ? (read as any).scene.groups : (read as any).groups;
  assert.deepEqual(groups?.map((group: any) => group.material), ['matte', 'soft', 'soft']);
  assert.equal(groups?.[2].softAspect, .55, 'the flattened canopy keeps its aspect after restore');
  assert.deepEqual(read.scene.cloud?.parts[0].roundEdges, scene.cloud?.parts[0].roundEdges, 'the trunk keeps its renderer bounds after restore');
}
console.log('nodeGaussianSplats ok');
