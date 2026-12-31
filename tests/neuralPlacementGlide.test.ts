import assert from 'node:assert/strict';
import { GLIDE_MS, GLIDE_SPREAD_MS, glideDelays, glideEase, glidePlacement, glidePoint, glideWanted, type GlideAt } from '../src/features/neural-map/ui/neuralPlacementGlide';

// The ease leaves at rest, swings a little past its place, and ends exactly there.
assert.equal(glideEase(0), 0);
assert.equal(glideEase(1), 1);
assert.equal(glideEase(-1), 0);
assert.equal(glideEase(2), 1);
assert.ok(glideEase(0.005) < 0.0025, 'leaves at (near) zero speed: half the average speed or less over its first 0.5 %');
let peak = 0;
for (let i = 0; i <= 1000; i++) peak = Math.max(peak, glideEase(i / 1000));
assert.ok(peak > 1.02 && peak < 1.06, `swings 2-6 % past its place (was ${((peak - 1) * 100).toFixed(1)} %)`);
for (let i = 900; i <= 1000; i++) assert.ok(Math.abs(glideEase(i / 1000) - 1) < 0.01, 'settled over the last tenth');

// Records nearest the middle of the new placement leave first; the farthest waits the whole spread.
const targets: GlideAt[] = [[0, 0, 0], [10, 0, 0], [-20, 0, 0], [20, 0, 0]];
const delays = glideDelays(targets);
const middle = targets.reduce((sum, at) => sum + at[0], 0) / targets.length;  // 2.5
assert.equal(Math.max(...delays), GLIDE_SPREAD_MS);
assert.equal(delays[0], 0, "the nearest record leaves at once");
assert.ok(delays[0] < delays[1] && delays[1] < delays[3] && delays[3] <= delays[2], `ordered by distance from ${middle}: ${delays}`);
assert.deepEqual(glideDelays([[5, 5, 5]]), [0], 'one record leaves at once');
assert.deepEqual(glideDelays([]), []);

// A path bends sideways at its middle and has none at its ends.
const from: GlideAt = [0, 0, 0], to: GlideAt = [100, 0, 0];
assert.deepEqual(glidePoint(from, to, 0, 0), [0, 0, 0]);
assert.deepEqual(glidePoint(from, to, 1, 1), [100, 0, 0]);
const half = glidePoint(from, to, 0.5, 0.5);
assert.equal(half[0], 50);
assert.ok(Math.abs(half[1]) > 3 && Math.abs(half[1]) < 10, `bends 3-10 % of its length (was ${half[1]})`);
assert.deepEqual(glidePoint([1, 1, 1], [1, 1, 1], 0.5, 0.5), [1, 1, 1], 'a record that stays does not move');
const deep = glidePoint([0, 0, 0], [0, 0, 50], 0.5, 0.5);
assert.ok(deep[0] === 0 && deep[1] === 0 && deep[2] > 25, 'a straight-in path bends along its own axis only');

// A glide on a fake clock: every record ends exactly at its place, done runs once, frames run each tick.
type Node = { name: string; at: GlideAt };
function clock() {
  let time = 0, next = 1;
  const queue = new Map<number, (time: number) => void>();
  return {
    now: () => time,
    requestAnimationFrame(run: (time: number) => void) { const id = next++; queue.set(id, run); return id; },
    cancelAnimationFrame(id: number) { queue.delete(id); },
    advance(ms: number) { time += ms; const runs = [...queue.values()]; queue.clear(); for (const run of runs) run(time); },
    get waiting() { return queue.size; },
  };
}
{
  const c = clock();
  const a: Node = { name: 'a', at: [0, 0, 0] }, b: Node = { name: 'b', at: [50, 0, 0] };
  let frames = 0, done = 0;
  const glide = glidePlacement([{ node: a, from: a.at, to: [100, 0, 0] }, { node: b, from: b.at, to: [-100, 0, 0] }], c,
    { place: (node, at) => { node.at = at; }, frame: () => { frames++; }, done: () => { done++; } });
  assert.equal(glide.running, true);
  c.advance(16);
  assert.ok(a.at[0] > 0 && a.at[0] < 100, 'a is on its way after one frame');
  let ticks = 0;
  while (c.waiting && ticks++ < 200) c.advance(16);
  assert.deepEqual(a.at, [100, 0, 0]);
  assert.deepEqual(b.at, [-100, 0, 0]);
  assert.equal(done, 1);
  assert.equal(glide.running, false);
  assert.ok(frames >= Math.floor(GLIDE_MS / 16), `a frame each tick (${frames})`);  // both are 100 from the middle: no wait
}
{
  // Stopped part way: records stay where they are, done never runs, nothing more is scheduled.
  const c = clock();
  const a: Node = { name: 'a', at: [0, 0, 0] };
  let done = 0;
  const glide = glidePlacement([{ node: a, from: a.at, to: [100, 0, 0] }], c, { place: (node, at) => { node.at = at; }, frame: () => {}, done: () => { done++; } });
  c.advance(200);
  const there = a.at;
  glide.stop();
  c.advance(1000);
  assert.deepEqual(a.at, there);
  assert.equal(done, 0);
  assert.equal(c.waiting, 0);
  glide.stop();                                       // a second stop changes nothing
}

// Less motion asked for, or a hidden window: places change in one frame.
assert.equal(glideWanted({ matchMedia: () => ({ matches: false }) }), true);
assert.equal(glideWanted({ matchMedia: () => ({ matches: true }) }), false);
assert.equal(glideWanted({ matchMedia: () => ({ matches: false }), document: { hidden: true } }), false);
assert.equal(glideWanted({}), true);

console.log('neuralPlacementGlide: ok');
