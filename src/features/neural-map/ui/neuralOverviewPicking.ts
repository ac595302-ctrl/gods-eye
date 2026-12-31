import { Box3, Ray, Vector3 } from 'three';
import { OVERVIEW_NODE_LIMIT } from './neuralOverviewLayout';

const CELLS_PER_AXIS = 16;
const CELL_COUNT = CELLS_PER_AXIS ** 3;

/** Bounded broad-phase for an identity-transformed, unindexed Points object.
 * The narrow-phase deliberately uses the same ray distance, near/far, strict
 * hit threshold, and nearest-distance ordering as Three.Points.raycast. */
export function createOverviewPointGrid(positions: Float32Array) {
  const count = positions.length / 3;
  if (!Number.isInteger(count) || count < 1 || count > OVERVIEW_NODE_LIMIT) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index++) {
    const coordinate = positions[index], axis = index % 3;
    if (!Number.isFinite(coordinate)) return null;
    lo[axis] = Math.min(lo[axis], coordinate);
    hi[axis] = Math.max(hi[axis], coordinate);
  }
  const scales = lo.map((value, axis) => hi[axis] > value ? CELLS_PER_AXIS / (hi[axis] - value) : 0);
  const bucket = new Uint16Array(count), sizes = new Uint32Array(CELL_COUNT);
  const bounds = new Float64Array(CELL_COUNT * 6);
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    bounds.fill(Infinity, cell * 6, cell * 6 + 3);
    bounds.fill(-Infinity, cell * 6 + 3, cell * 6 + 6);
  }
  const cellOf = (value: number, axis: number) => Math.max(0, Math.min(CELLS_PER_AXIS - 1, Math.floor((value - lo[axis]) * scales[axis])));
  for (let index = 0; index < count; index++) {
    const offset = index * 3;
    const cell = cellOf(positions[offset], 0) + CELLS_PER_AXIS * (cellOf(positions[offset + 1], 1) + CELLS_PER_AXIS * cellOf(positions[offset + 2], 2));
    bucket[index] = cell;
    sizes[cell]++;
    // Use observed bounds, avoiding a floating-point discrepancy at a grid boundary.
    for (let axis = 0; axis < 3; axis++) {
      const at = cell * 6 + axis, value = positions[offset + axis];
      bounds[at] = Math.min(bounds[at], value);
      bounds[at + 3] = Math.max(bounds[at + 3], value);
    }
  }
  const offsets = new Uint32Array(CELL_COUNT + 1), occupied: number[] = [];
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    offsets[cell + 1] = offsets[cell] + sizes[cell];
    if (sizes[cell]) occupied.push(cell);
  }
  const indices = new Uint32Array(count), next = offsets.slice(0, CELL_COUNT);
  for (let index = 0; index < count; index++) indices[next[bucket[index]]++] = index;
  const box = new Box3(), point = new Vector3(), closest = new Vector3();

  return {
    pick(ray: Ray, threshold: number, near: number, far: number, visible: (index: number) => boolean): number | undefined {
      const thresholdSq = threshold * threshold;
      let best: number | undefined, bestDistance = Infinity;
      for (const cell of occupied) {
        const at = cell * 6;
        box.min.set(bounds[at] - threshold, bounds[at + 1] - threshold, bounds[at + 2] - threshold);
        box.max.set(bounds[at + 3] + threshold, bounds[at + 4] + threshold, bounds[at + 5] + threshold);
        if (!ray.intersectsBox(box)) continue;
        for (let offset = offsets[cell]; offset < offsets[cell + 1]; offset++) {
          const index = indices[offset];
          if (!visible(index)) continue;
          point.fromArray(positions, index * 3);
          if (ray.distanceSqToPoint(point) >= thresholdSq) continue;
          ray.closestPointToPoint(point, closest);
          const distance = ray.origin.distanceTo(closest);
          if (distance < near || distance > far) continue;
          // Stable tie ordering matches Raycaster's sort of original index-order hits.
          if (distance < bestDistance || (distance === bestDistance && (best === undefined || index < best))) {
            bestDistance = distance;
            best = index;
          }
        }
      }
      return best;
    },
  };
}
