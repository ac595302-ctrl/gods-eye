import assert from 'node:assert/strict';
import { partSpacingScale, surfaceSpacing } from '../src/components/nodeEngine/sampling';

// A build mixes a large sparse hull with small dense details. Sizing every dot from one overall
// spacing leaves holes in the hull and overlapping blobs on the details; each part follows its own.
function sphere(count: number, radius: number, at: number, out: number[]) {
  for (let i = 0; i < count; i++) {
    const y = 1 - (i + 0.5) / count * 2, r = Math.sqrt(1 - y * y), angle = i * 2.399963;
    out.push(at + Math.cos(angle) * r * radius, y * radius, Math.sin(angle) * r * radius);
  }
}
const points: number[] = [];
sphere(400, 10, 0, points);   // hull: large and sparse
sphere(400, 1, 30, points);   // detail: small and dense
sphere(10, 1, -30, points);   // too few dots to judge
const positions = Float32Array.from(points), count = positions.length / 3;
const partOf = Uint32Array.from({ length: count }, (_, i) => i < 400 ? 0 : i < 800 ? 1 : 2);
const factors = partSpacingScale(positions, count, partOf);
const hull = factors[0], detail = factors[400], tiny = factors[805];
assert.ok(hull > 1 && detail < 1, `the sparse hull grows and the dense detail shrinks (${hull.toFixed(2)}, ${detail.toFixed(2)})`);
assert.ok(Math.abs(hull/detail-10)<.05, 'identical sampling on a ten-times-larger sphere needs ten-times-larger spacing');
assert.equal(tiny, 1, 'a part with too few dots keeps the overall size');
assert.ok(factors.slice(0, 400).every(value => value === hull), 'one factor per part');
console.log('partSpacingScale ok');
