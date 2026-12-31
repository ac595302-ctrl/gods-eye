import assert from 'node:assert/strict';
import { BufferAttribute, BufferGeometry, Points, PointsMaterial, Raycaster, Vector3 } from 'three';
import { createOverviewPointGrid } from '../src/features/neural-map/ui/neuralOverviewPicking';

type Vector = [number, number, number];
type PickCase = { origin: Vector; direction: Vector; threshold: number; near?: number; far?: number; visible?: (index: number) => boolean };
const all = () => true;

function compare(points: Float32Array, cases: readonly PickCase[], label: string) {
  const grid = createOverviewPointGrid(points);
  assert.ok(grid, label);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(points, 3));
  const material = new PointsMaterial();
  const vendor = new Points(geometry, material);
  vendor.updateMatrixWorld(true);
  let vendorMs = 0, gridMs = 0;
  try {
    for (const [number, input] of cases.entries()) {
      const visible = input.visible || all;
      const caster = new Raycaster(new Vector3(...input.origin), new Vector3(...input.direction).normalize(), input.near ?? 0, input.far ?? Infinity);
      caster.params.Points.threshold = input.threshold;
      const before = performance.now();
      const expected = caster.intersectObject(vendor, false).find(hit => hit.index !== undefined && visible(hit.index))?.index;
      vendorMs += performance.now() - before;
      const indexed = performance.now();
      const actual = grid.pick(caster.ray, input.threshold, caster.near, caster.far, visible);
      gridMs += performance.now() - indexed;
      assert.equal(actual, expected, label + ' case ' + number);
    }
  } finally { geometry.dispose(); material.dispose(); }
  return { label, points: points.length / 3, cases: cases.length, vendorMs, gridMs };
}

const ray = { origin: [0, 0, 0] as Vector, direction: [0, 0, 1] as Vector, threshold: 1 };
const degenerate = new Float32Array([0, 0, 5, 0, 0, 5, 0, 0, 8, 1, 0, 3, -1, 0, 2, 0, 0, -.25, 0, 0, -3]);
compare(degenerate, [
  ray, { ...ray, visible: index => index === 1 || index === 2 },
  { ...ray, visible: index => index === 0 || index === 1 },
  { ...ray, near: .1, far: 4.9, visible: index => index === 3 || index === 4 },
  { ...ray, threshold: 0 },
  { ...ray, near: 5, far: 5, visible: index => index !== 0 },
  { ...ray, direction: [0, 0, -1] },
  { ...ray, origin: [1, 0, 0], threshold: .1 },
  { ...ray, origin: [100, 100, 100], direction: [0, 1, 0] },
  { ...ray, visible: () => false },
], 'ties, strict threshold, near/far, visibility, behind ray origin');

const coincident = new Float32Array(1024 * 3);
compare(coincident, [
  { ...ray, origin: [0, 0, -10] },
  { ...ray, origin: [0, 0, -10], visible: index => index === 1023 },
  { ...ray, origin: [0, 0, -10], near: 10.1 },
  { ...ray, origin: [2, 0, -10] },
], 'one occupied cell and zero-span axes');

let seed = 0x53b7d09c;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const measurements = [];
for (const count of [5001, 10_000, 50_000, 100_000]) {
  const points = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    // One very dense cluster and a spread-out long tail, no assumption of even occupancy.
    const scale = index % 7 === 0 ? 900 : 20;
    points[index * 3] = (random() - .5) * scale;
    points[index * 3 + 1] = (random() - .5) * scale;
    points[index * 3 + 2] = (random() - .5) * scale;
  }
  const cases: PickCase[] = [];
  for (let index = 0; index < 40; index++) {
    const chosen = Math.floor(random() * count) * 3;
    const origin: Vector = [600 + random() * 300, -500 + random() * 1000, 300 + random() * 700];
    const direction: Vector = [points[chosen] - origin[0], points[chosen + 1] - origin[1], points[chosen + 2] - origin[2]];
    cases.push({ origin, direction, threshold: index % 3 === 0 ? .3 : 3, near: index % 5 === 0 ? 500 : 0, far: index % 7 === 0 ? 700 : 2000, visible: index % 2 === 0 ? all : point => point % 5 === 0 });
  }
  measurements.push(compare(points, cases, 'generated mixed density ' + count));
}
assert.equal(createOverviewPointGrid(new Float32Array()), null);
assert.equal(createOverviewPointGrid(new Float32Array([0, 1])), null);
assert.equal(createOverviewPointGrid(new Float32Array([0, NaN, 1])), null);
assert.equal(createOverviewPointGrid(new Float32Array(100001 * 3)), null);
console.log('Overview point grid matches Three.Points exact picking.', JSON.stringify(measurements));
