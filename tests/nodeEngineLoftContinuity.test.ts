import assert from 'node:assert/strict';
import { loftPoint } from '../src/components/nodeEngine/buildSceneFromSpec';

// A lofted surface is continuous between sections whose roundness differs (native check, 25 Nov 2026: a saved portrait's
// face showed horizontal bands where the profile switched at each midpoint between sections).
const section = (y: number, power: number) => ({ center: [0, y, 0], across: [50, 0, 0], up: [0, 0, 40], power });
const sections = [section(0, 2), section(10, 6), section(20, 2), section(30, 4)] as any;
const step = 1e-4;
let worst = 0;
for (let along = 0.01; along < 0.99; along += 0.002) for (let k = 0; k < 16; k++) {
  const angle = (k / 16) * Math.PI * 2 + 0.2;
  const a = loftPoint(sections, along, angle), b = loftPoint(sections, along + step, angle);
  worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
}
assert.ok(worst < 0.05, `no step anywhere along the loft (largest move over a 1e-4 step: ${worst.toFixed(4)} mm)`);
// At each section the surface is exactly that section's own profile (CAD export samples there).
const at = (index: number, angle: number) => loftPoint(sections, index / (sections.length - 1), angle);
const expected = (power: number, angle: number) => { const c = Math.cos(angle), s = Math.sin(angle); return [50 * Math.sign(c) * Math.pow(Math.abs(c), 2 / power), 40 * Math.sign(s) * Math.pow(Math.abs(s), 2 / power)]; };
for (const [index, power] of [[0, 2], [1, 6], [2, 2], [3, 4]] as const) {
  const point = at(index, 0.7), [x, z] = expected(power, 0.7);
  assert.ok(Math.abs(point[0] - x) < 1e-9 && Math.abs(point[2] - z) < 1e-9, `section ${index} keeps its own profile`);
}
console.log('Loft continuity: profiles blend between sections; each section keeps its own shape.');
