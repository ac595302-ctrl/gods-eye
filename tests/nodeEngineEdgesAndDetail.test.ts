import assert from 'node:assert/strict';
import { buildSceneFromSpec, loftRimPoints } from '../src/components/nodeEngine/buildSceneFromSpec';
import { partDetailWeight } from '../src/components/nodeEngine/sampling';

// Open loft ends get evenly spaced dots exactly on the rim (no ragged edge); capped lofts need none.
const oval = (z: number, r: number) => ({ center: [0, 0, z], across: [r, 0, 0], up: [0, r, 0], power: 2 });
const open = { id: 'palm', label: 'Palm', group: 'g', shape: 'loft', size: [1, 1, 1], at: [0, 0, 0], count: 4000, details: [], sections: [oval(0, 10), oval(20, 10), oval(40, 10)] } as any;
const rim = loftRimPoints(open, open.count);
const dots = rim.position.length / 3;
assert.ok(dots >= 40 && dots <= open.count * 0.16, `a modest share of dots go to the rims (${dots})`);
for (let i = 0; i < dots; i++) {
  const [x, y, z] = rim.position.slice(i * 3, i * 3 + 3);
  assert.ok(Math.abs(z) < 1e-6 || Math.abs(z - 40) < 1e-6, 'every rim dot lies on an end section');
  assert.ok(Math.abs(Math.hypot(x, y) - 10) < 1e-6, 'and exactly on its outline');
  const [nx, ny] = rim.normal.slice(i * 3, i * 3 + 2);
  assert.ok(nx * x + ny * y > 0, 'rim normals face outward');
}
assert.equal(loftRimPoints({ ...open, capped: true }, open.count).position.length, 0, 'a capped loft has no open rim');
// The part's dot count is unchanged: rim dots come out of its surface share.
const spec = { version: 1, title: 'Edges', summary: 'x', space: 'object', basis: { kind: 'illustration', note: 'x' }, groups: [{ id: 'g', label: 'G' }], parts: [open], points: [], links: [], arrangements: [{ id: 'a', label: 'A', description: 'x', axes: [{ label: 'mm' }], layout: 'as-built' }] } as any;
assert.equal(buildSceneFromSpec(spec).cloud!.part.length, open.count, 'part count preserved');

// Detail weights: a nail-sized part next to a hand-sized build leans forward; large parts do not.
const positions: number[] = [], partOf: number[] = [];
const block = (part: number, size: number, n: number) => { for (let i = 0; i < n; i++) { positions.push((i % 10) / 9 * size, Math.floor(i / 10) / (n / 10) * size, 0); partOf.push(part); } };
block(0, 100, 400); block(1, 3, 100); block(2, 40, 200);
const weights = partDetailWeight(Float32Array.from(positions), partOf.length, partOf);
assert.ok(weights[0] === 0, 'the hand-sized part gets no bias');
assert.ok(weights[450] > 0.8, `the nail-sized part leans forward (${weights[450].toFixed(2)})`);
assert.ok(weights[600] === 0, 'a part over a quarter of the build gets none');
console.log('nodeEngineEdgesAndDetail ok');
