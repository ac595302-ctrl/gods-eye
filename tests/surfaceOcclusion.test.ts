import assert from 'node:assert/strict';
import { surfaceOcclusion } from '../src/components/nodeEngine/surfaceOcclusion';

// Smooth quality bakes ambient occlusion per surface sample. An open flat sheet stays lit; samples
// in the crease of two sheets meeting at a right angle are darker; normal-less points are untouched.
const spacing = 0.1, positions: number[] = [], normals: number[] = [];
for (let x = 0; x < 20; x++) for (let z = 0; z < 20; z++) { positions.push(x * spacing, 0, z * spacing); normals.push(0, 1, 0); } // floor, facing up
const floorEnd = positions.length / 3;
for (let y = 1; y < 20; y++) for (let z = 0; z < 20; z++) { positions.push(0, y * spacing, z * spacing); normals.push(1, 0, 0); } // wall at x=0, facing +x
const total = positions.length / 3;
const occ = surfaceOcclusion(positions, normals, 0, total, spacing);
const at = (x: number, z: number) => occ[x * 20 + z];
assert.ok(at(15, 10) > 0.97, `open floor far from the wall stays lit (${at(15, 10)})`);
assert.ok(at(1, 10) < 0.8, `floor in the crease is darker (${at(1, 10)})`);
assert.ok(at(1, 10) < at(6, 10), 'darkening falls off with distance from the crease');
assert.ok(Math.min(...occ) >= 1 - 0.55 - 1e-6, 'never darker than the cap');
// Ranges are honoured and normal-less samples stay at 1.
const part = surfaceOcclusion(positions, normals.map(() => 0), 0, floorEnd, spacing);
assert.ok(part.every(value => value === 1));
assert.equal(surfaceOcclusion(positions, normals, 5, 7, spacing).length, 2, 'tiny ranges return without work');
console.log('surfaceOcclusion ok');

// Shading is smoothed across like-facing neighbours: noisy normals on a flat sheet settle toward
// the sheet's normal, while a 90-degree crease between two sheets keeps both faces distinct.
{
  const { occlusionJob } = await import('../src/components/nodeEngine/surfaceOcclusion');
  const pos: number[] = [], nor: number[] = [];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let x = 0; x < 30; x++) for (let z = 0; z < 30; z++) { // floor, normal +y, jittered
    pos.push(x * 0.1, 0, z * 0.1); const jx = (rnd() - .5) * .5, jz = (rnd() - .5) * .5, l = Math.hypot(jx, 1, jz); nor.push(jx / l, 1 / l, jz / l);
  }
  for (let y = 1; y < 30; y++) for (let z = 0; z < 30; z++) { pos.push(0, y * 0.1, z * 0.1); nor.push(1, 0, 0); } // wall, normal +x
  const positions = Float32Array.from(pos), normals = Float32Array.from(nor), n = positions.length / 3;
  const job = occlusionJob(positions, normals, 0, n, 0.1);
  while (!job.step(Infinity));
  const tilt = (array: ArrayLike<number>, i: number) => Math.acos(Math.min(1, array[i * 3 + 1]));
  const before = Array.from({ length: 900 }, (_, i) => tilt(normals, i)), after = Array.from({ length: 900 }, (_, i) => tilt(job.normals, i));
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  assert.ok(mean(after) < mean(before) * 0.6, `floor normals settle (${mean(before).toFixed(3)} -> ${mean(after).toFixed(3)} rad)`);
  assert.ok(Math.max(...after) < Math.max(...before) * 0.75, `the worst tilt also shrinks (${Math.max(...before).toFixed(3)} -> ${Math.max(...after).toFixed(3)} rad)`);
  const wall = 900 + 15 * 30 + 15;
  assert.ok(job.normals[wall * 3] > 0.99, 'the wall keeps facing +x: the crease is not blurred');
  assert.ok(job.result.every(value => value > 0 && value <= 1), 'occlusion stays a light factor');
  console.log('surface shading smoothing ok');
}

// Curvature is estimated from how neighbouring normals turn: about 1/R on a sphere of radius R,
// about 0 on a flat sheet. The shader uses it to curve each disc's shading.
{
  const { occlusionJob } = await import('../src/components/nodeEngine/surfaceOcclusion');
  const n = 4000, R = 2, p = new Float32Array(n * 3), q = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const y = 1 - (i + .5) / n * 2, r = Math.sqrt(1 - y * y), a = i * 2.399963; q.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3); p.set([q[i * 3] * R, q[i * 3 + 1] * R, q[i * 3 + 2] * R], i * 3); }
  const job = occlusionJob(p, q, 0, n, Math.sqrt(4 * Math.PI * R * R / n));
  while (!job.step(Infinity));
  const sorted = Array.from(job.curvature).sort((a, b) => a - b), median = sorted[n >> 1];
  assert.ok(Math.abs(median - 1 / R) < 0.08, `sphere curvature is about 1/R (${median.toFixed(3)})`);
  const flat = new Float32Array(900 * 3), up = new Float32Array(900 * 3);
  for (let i = 0; i < 900; i++) { flat.set([(i % 30) * .1, 0, Math.floor(i / 30) * .1], i * 3); up.set([0, 1, 0], i * 3); }
  const sheet = occlusionJob(flat, up, 0, 900, .1); while (!sheet.step(Infinity));
  assert.ok(Array.from(sheet.curvature).every(value => Math.abs(value) < 1e-6), 'a flat sheet has no curvature');
  console.log('surface curvature ok');
}

// The shape operator knows direction: a cylinder of radius R (axis y) curves 1/R around its girth
// and not at all along its length, so a tube's shading is not bent along the tube.
{
  const { occlusionJob } = await import('../src/components/nodeEngine/surfaceOcclusion');
  const R = 1, rings = 60, around = 80, n = rings * around, p = new Float32Array(n * 3), q = new Float32Array(n * 3);
  for (let r = 0; r < rings; r++) for (let a = 0; a < around; a++) { const i = r * around + a, t = a / around * Math.PI * 2 + (r % 2) * Math.PI / around; q.set([Math.cos(t), 0, Math.sin(t)], i * 3); p.set([Math.cos(t) * R, r * 0.08, Math.sin(t) * R], i * 3); }
  const job = occlusionJob(p, q, 0, n, 0.08); while (!job.step(Infinity));
  const i = 30 * around + 0; // a middle ring, at angle 0: the girth direction there is z, the axis is y
  const [xx, yy, zz] = [job.shape[i * 6], job.shape[i * 6 + 1], job.shape[i * 6 + 2]];
  assert.ok(Math.abs(yy) < 0.1, `no curvature along the axis (${yy.toFixed(3)})`);
  assert.ok(Math.abs(zz - 1 / R) < 0.15, `1/R around the girth (${zz.toFixed(3)})`);
  assert.ok(Math.abs(xx) < 0.1, `nothing along the normal (${xx.toFixed(3)})`);
  console.log('surface shape operator ok');
}
