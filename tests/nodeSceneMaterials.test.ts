import assert from 'node:assert/strict';
import { nodeSceneSpecSchema } from '../src/shared/nodeSceneSpec';
import { buildSceneFromSpec } from '../src/components/nodeEngine/buildSceneFromSpec';
import { packNodeScene, readNodeSceneSnapshot } from '../src/shared/nodeSceneSnapshot';

// Groups may name a surface material for Smooth rendering. Specs without one stay identical.
const base = { version: 1, title: 'Lantern ring', summary: 'A ring with a glowing emblem.', space: 'object', basis: { kind: 'illustration', note: 'Illustration only.' },
  groups: [{ id: 'band', label: 'Band', color: '#1f7a3a' }, { id: 'emblem', label: 'Emblem', color: '#66ff88' }],
  parts: [{ id: 'band', label: 'Band', group: 'band', shape: 'torus', size: [2, 2, .5], at: [0, 0, 0], count: 300, details: [] },
          { id: 'emblem', label: 'Emblem', group: 'emblem', shape: 'disc', size: [1, 1, .1], at: [0, 1, 0], count: 100, details: [] }],
  points: [], links: [], arrangements: [{ id: 'built', label: 'Built', description: 'As built.', axes: [{ label: 'Metres' }], layout: 'as-built' }] };
const plain = nodeSceneSpecSchema.parse(base);
assert.equal(plain.groups.some(group => 'material' in group), false, 'no material key appears when none is given');
const spec = nodeSceneSpecSchema.parse({ ...base, groups: [{ ...base.groups[0], material: 'metal' }, { ...base.groups[1], material: 'emissive' }] });
const scene = buildSceneFromSpec(spec);
assert.deepEqual(scene.groups?.map(group => group.material), ['metal', 'emissive']);
assert.equal(buildSceneFromSpec(plain).groups?.some(group => 'material' in group), false);
assert.throws(() => nodeSceneSpecSchema.parse({ ...base, groups: [{ ...base.groups[0], material: 'chrome' }, base.groups[1]] }), 'unknown materials are rejected');
// Saved snapshots keep the material (the snapshot schema is strict).
const snapshot = packNodeScene(scene, { version: 1, translator: 'rna', sequence: 'AUG', name: 'fixture' } as any);
const read = readNodeSceneSnapshot(JSON.parse(JSON.stringify(snapshot)));
assert.ok(read, 'a snapshot with materials validates');
assert.deepEqual(read!.scene ? (read as any).scene.groups?.map((group: any) => group.material) : (read as any).groups?.map((group: any) => group.material), ['metal', 'emissive']);
console.log('nodeSceneMaterials ok');
