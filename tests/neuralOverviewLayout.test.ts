import assert from "node:assert/strict";
import { layoutNeuralOverview, settleDetailedOverview } from "../src/features/neural-map/ui/neuralOverviewLayout";
const seed = new Float32Array([0, 0, 0, 100, 0, 0, 0, 100, 0]);
const edges = new Uint32Array([0, 1]);
const result = layoutNeuralOverview(seed, edges);
assert.deepEqual(
  seed,
  new Float32Array([0, 0, 0, 100, 0, 0, 0, 100, 0]),
  "input seed is not mutated",
);
assert.deepEqual(result, layoutNeuralOverview(seed, edges), "deterministic");
assert.deepEqual(
  Array.from(result.positions.slice(6)),
  [0, 100, 0],
  "isolated nodes stay positioned",
);
assert.deepEqual(result.lines.slice(0, 3), result.positions.slice(0, 3));
assert.deepEqual(result.lines.slice(3, 6), result.positions.slice(3, 6));
const settledDistance = Math.hypot(...result.lines.slice(0, 3).map((n, i) => n - result.lines[i + 3]));
assert.ok(Math.abs(settledDistance - 65) < 5, "the real solver relaxes the 100-unit seed toward the 65-unit link");
assert.throws(() => layoutNeuralOverview(seed, new Uint32Array([0, 4])));
assert.throws(() =>
  layoutNeuralOverview(new Float32Array([NaN, 0, 0]), new Uint32Array()),
);
assert.throws(() =>
  layoutNeuralOverview(new Float32Array(300003), new Uint32Array()),
);
const count = 100000,
  large = new Float32Array(count * 3),
  links = new Uint32Array((count - 1) * 2);
for (let i = 0; i < count; i++) {
  large.set([i % 1000, Math.floor(i / 1000), i % 37], i * 3);
  if (i) {
    links.set([i - 1, i], (i - 1) * 2);
  }
}
const start = performance.now();
const overview = layoutNeuralOverview(large, links);
assert.equal(overview.positions.length, count * 3);
assert.equal(overview.lines.length, (count - 1) * 6);
assert.ok(overview.positions.every(Number.isFinite));
console.log(
  `100k overview CPU layout: ${Math.round(performance.now() - start)}ms; transferred geometry ${(overview.positions.byteLength + overview.lines.byteLength) / 1048576} MiB (not total process RAM)`,
);

// A busy hub can keep moving long after the majority has settled. One
// quiet tick must not be enough to declare the whole layout ready.
function simulateDetail(move: (step: number) => number) {
  const nodes = [{ x: 4, y: 5, z: 6 }, { x: 0, y: 0, z: 0 }];
  const positions = new Float32Array(6);
  let ticks = 0;
  settleDetailedOverview(nodes, positions, () => {
    const delta = move(++ticks);
    nodes[1].x += delta;
    nodes[1].y -= delta;
    nodes[1].z += delta;
  });
  assert.deepEqual(positions, new Float32Array([4, 5, 6, nodes[1].x, nodes[1].y, nodes[1].z]));
  return ticks;
}
const quiet = simulateDetail(() => 0);
assert.ok(quiet >= 50 && quiet < 110, "allow warm-up, then skip redundant settled ticks");
assert.equal(simulateDetail(() => .06), 110, "combined displacement matters across all three axes");
assert.equal(simulateDetail(step => step % 3 === 0 ? 1 : 0), 110, "a late mover resets the quiet streak");
assert.equal(simulateDetail(step => step <= 80 ? 1 : .01), 83, "stop after three consecutive quiet ticks");
