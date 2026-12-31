/** Specialized constant-parameter 3D forces for the detailed overview worker.
 * The force equations and octree order are based on d3-force-3d 3.0.6.
 *
 * MIT License
 *
 * Copyright (c) 2017 Vasco Asturiano
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { octree, type OctreeNode } from 'd3-octree';
import type { Force, SimulationNode } from 'd3-force-3d';

type DetailNode = Required<SimulationNode>;
type ChargeNode = OctreeNode<DetailNode> & { x: number; y: number; z: number; value: number };
const CHARGE = -45;
const CHARGE_DISTANCE_SQ = 420 ** 2;
const THETA_SQ = .81;
export const DETAIL_COLLISION_RADIUS = 24;
const COLLISION_DISTANCE = 2 * DETAIL_COLLISION_RADIUS;
const COLLISION_DISTANCE_SQ = COLLISION_DISTANCE ** 2;
const COLLISION_STRENGTH = .7;
const jitter = (random: () => number) => (random() - .5) * 1e-6;

function accumulateCharge(treeNode: OctreeNode<DetailNode>) {
  const cell = treeNode as ChargeNode;
  let total = 0;
  if (Array.isArray(treeNode)) {
    let weight = 0, x = 0, y = 0, z = 0;
    for (const child of treeNode) {
      if (!child) continue;
      const charge = child as ChargeNode;
      const magnitude = Math.abs(charge.value);
      if (!magnitude) continue;
      total += charge.value;
      weight += magnitude;
      x += magnitude * (charge.x || 0);
      y += magnitude * (charge.y || 0);
      z += magnitude * (charge.z || 0);
    }
    total *= Math.sqrt(4 / 8);
    cell.x = x / weight;
    cell.y = y / weight;
    cell.z = z / weight;
  } else {
    cell.x = treeNode.data.x;
    cell.y = treeNode.data.y;
    cell.z = treeNode.data.z;
    let leaf: typeof treeNode | undefined = treeNode;
    do total += CHARGE; while ((leaf = leaf.next));
  }
  cell.value = total;
}

/** Same Barnes–Hut approximation as D3. Traverse child indices in ascending
 * order, but without allocating a temporary octant and argument array at
 * each visit for each record. Only the x bounds enter D3's acceptance test. */
export function detailedOverviewCharge(): Force {
  let nodes: DetailNode[] = [], node: DetailNode, alpha = 0;
  let random = Math.random;
  const visit = (treeNode: OctreeNode<DetailNode>, x0: number, x1: number) => {
    const cell = treeNode as ChargeNode;
    if (!cell.value) return;
    let x = cell.x - node.x, y = cell.y - node.y, z = cell.z - node.z;
    let distance = x * x + y * y + z * z;
    const width = x1 - x0;
    if (width * width / THETA_SQ < distance) {
      if (distance < CHARGE_DISTANCE_SQ) {
        if (x === 0) { x = jitter(random); distance += x * x; }
        if (y === 0) { y = jitter(random); distance += y * y; }
        if (z === 0) { z = jitter(random); distance += z * z; }
        if (distance < 1) distance = Math.sqrt(distance);
        node.vx += x * cell.value * alpha / distance;
        node.vy += y * cell.value * alpha / distance;
        node.vz += z * cell.value * alpha / distance;
      }
      return;
    }
    if (Array.isArray(treeNode)) {
      const middle = (x0 + x1) / 2;
      for (let i = 0; i < treeNode.length; i++) {
        const child = treeNode[i];
        if (child) visit(child, i & 1 ? middle : x0, i & 1 ? x1 : middle);
      }
      return;
    }
    if (distance >= CHARGE_DISTANCE_SQ) return;
    if (treeNode.data !== node || treeNode.next) {
      if (x === 0) { x = jitter(random); distance += x * x; }
      if (y === 0) { y = jitter(random); distance += y * y; }
      if (z === 0) { z = jitter(random); distance += z * z; }
      if (distance < 1) distance = Math.sqrt(distance);
    }
    let leaf: typeof treeNode | undefined = treeNode;
    do {
      if (leaf.data !== node) {
        const weight = CHARGE * alpha / distance;
        node.vx += x * weight;
        node.vy += y * weight;
        node.vz += z * weight;
      }
    } while ((leaf = leaf.next));
  };
  const force: Force = value => {
    alpha = value;
    const tree = octree(nodes, item => item.x, item => item.y, item => item.z).visitAfter(accumulateCharge);
    const root = tree.root();
    if (!root) return;
    const [[x0], [x1]] = tree.extent()!;
    for (const item of nodes) { node = item; visit(root, x0, x1); }
  };
  force.initialize = (items, rng) => { nodes = items as DetailNode[]; random = rng || Math.random; };
  return force;
}

/** D3's equal-radius collision pass. Every octant has the same radius, so
 * no additional tree preparation pass is necessary. Keep the visit order
 * and the sequential velocity updates (including coincident points). */
export function detailedOverviewCollision(): Force {
  let nodes: DetailNode[] = [], node: DetailNode;
  let random = Math.random;
  let xi = 0, yi = 0, zi = 0;
  const visit = (treeNode: OctreeNode<DetailNode>, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    if (!Array.isArray(treeNode)) {
      const data = treeNode.data;
      if (data.index > node.index) {
        let x = xi - data.x - data.vx, y = yi - data.y - data.vy, z = zi - data.z - data.vz;
        let distance = x * x + y * y + z * z;
        if (distance < COLLISION_DISTANCE_SQ) {
          if (x === 0) { x = jitter(random); distance += x * x; }
          if (y === 0) { y = jitter(random); distance += y * y; }
          if (z === 0) { z = jitter(random); distance += z * z; }
          const length = Math.sqrt(distance);
          const move = (COLLISION_DISTANCE - length) / length * COLLISION_STRENGTH;
          x *= move; y *= move; z *= move;
          node.vx += x * .5; node.vy += y * .5; node.vz += z * .5;
          data.vx -= x * .5; data.vy -= y * .5; data.vz -= z * .5;
        }
      }
      return;
    }
    if (x0 > xi + COLLISION_DISTANCE || x1 < xi - COLLISION_DISTANCE || y0 > yi + COLLISION_DISTANCE || y1 < yi - COLLISION_DISTANCE || z0 > zi + COLLISION_DISTANCE || z1 < zi - COLLISION_DISTANCE) return;
    const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2, zm = (z0 + z1) / 2;
    for (let i = 0; i < treeNode.length; i++) {
      const child = treeNode[i];
      if (child) visit(child, i & 1 ? xm : x0, i & 2 ? ym : y0, i & 4 ? zm : z0, i & 1 ? x1 : xm, i & 2 ? y1 : ym, i & 4 ? z1 : zm);
    }
  };
  const force: Force = () => {
    const tree = octree(nodes, item => item.x + item.vx, item => item.y + item.vy, item => item.z + item.vz);
    const root = tree.root();
    if (!root) return;
    const [[x0, y0, z0], [x1, y1, z1]] = tree.extent()!;
    for (const item of nodes) {
      node = item;
      xi = node.x + node.vx; yi = node.y + node.vy; zi = node.z + node.vz;
      visit(root, x0, y0, z0, x1, y1, z1);
    }
  };
  force.initialize = (items, rng) => { nodes = items as DetailNode[]; random = rng || Math.random; };
  return force;
}
