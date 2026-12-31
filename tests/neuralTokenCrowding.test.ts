import assert from 'node:assert/strict';
import { crowdedSmallestPx } from '../src/features/neural-map/ui/neuralNodeTokens';

// A direct pairwise calculation is independent of the renderer's spatial grid.
function reference(points: ArrayLike<number>, count: number, smallest: number, floor: number) {
  const stride = Math.max(1, Math.ceil(count / 6000));
  const visible: number[] = [];
  for (let i = 0; i < count; i += stride) {
    if (Number.isFinite(points[i * 2]) && Number.isFinite(points[i * 2 + 1])) visible.push(i);
  }
  if (visible.length < 2) return smallest;
  const nearest = visible.map(index => {
    let distance = smallest * 2.6;
    for (const other of visible) {
      if (other !== index) distance = Math.min(distance,
        Math.hypot(points[other * 2] - points[index * 2], points[other * 2 + 1] - points[index * 2 + 1]));
    }
    return distance;
  }).sort((a, b) => a - b);
  return Math.max(Math.min(floor, smallest), Math.min(smallest, nearest[Math.floor(nearest.length / 4)] / 2.6 / Math.sqrt(stride)));
}

const cases = [
  { points: [0, 0, 1, 0, 100, 0, 113, 0, 200, 0, 300, 0, 400, 0, 500, 0], expected: 5 },
  { points: [0, 0, 1, 0, 100, 0, 101, 0, 200, 0, 300, 0, 400, 0, 500, 0], expected: 3 },
  { points: [20, 20, 21, 21, NaN, NaN, Infinity, 0], expected: 3 },
  { points: [0, 0, NaN, 0, 100, Infinity], expected: 8 },
  { points: [-40, 0, 40, 0, 120, 0, 200, 0], expected: 8 },
];
for (const { points, expected } of cases) {
  assert.equal(crowdedSmallestPx(points, points.length / 2, 8, 3), expected);
  assert.equal(crowdedSmallestPx(points, points.length / 2, 8, 3), reference(points, points.length / 2, 8, 3));
}

function fixture(count: number, mode: 'dense' | 'fit' | 'sparse') {
  const points = new Float32Array(count * 2);
  let seed = 98251;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    if (mode === 'dense') { points[i * 2] = 640 + random() * 100; points[i * 2 + 1] = 360 + random() * 80; }
    else if (mode === 'fit') { points[i * 2] = random() * 1280; points[i * 2 + 1] = random() * 720; }
    else { points[i * 2] = (i % 50) * 32; points[i * 2 + 1] = Math.floor(i / 50) * 32; }
  }
  return points;
}

for (const mode of ['dense', 'fit', 'sparse'] as const) {
  const points = fixture(300, mode);
  for (const [smallest, floor] of [[16, 9], [8, 3]]) {
    assert.equal(crowdedSmallestPx(points, 300, smallest, floor), reference(points, 300, smallest, floor), mode);
  }
}
// This has a stride of two, hidden points, and near points that straddle grid cell boundaries.
const strided = new Float32Array(6001 * 2).fill(NaN);
for (let i = 0; i < 120; i++) {
  strided[i * 4] = (i % 12) * 16;
  strided[i * 4 + 1] = Math.floor(i / 12) * 16;
  strided[i * 4 + 2] = strided[i * 4] + 1;
  strided[i * 4 + 3] = strided[i * 4 + 1] + 1;
}
assert.equal(crowdedSmallestPx(strided, 6001, 8, 3), reference(strided, 6001, 8, 3));
assert.ok(crowdedSmallestPx(strided, 6001, 8, 3) > 3, 'sampling correction still uses the original unclamped distance');

// Optional local CPU measurement. It has no timing assertion and performs no I/O.
if (process.env.GODS_EYE_NEURAL_CROWD_BENCH === '1') {
  for (const [count, mode] of [[1200, 'dense'], [5000, 'dense'], [5000, 'fit'], [1000, 'sparse']] as const) {
    const points = fixture(count, mode), first = performance.now();
    const radius = crowdedSmallestPx(points, count, 8, 3), cold = performance.now() - first;
    const samples: number[] = [];
    for (let i = 0; i < 12; i++) {
      const start = performance.now();
      crowdedSmallestPx(points, count, 8, 3);
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    console.log({ count, mode, radius, cold, median: samples[6], p90: samples[10], max: samples[11] });
  }
}
console.log('Neural token crowding matches pairwise reference and clamp boundaries.');
