import { layoutComponents } from './neuralComponentLayout';
import { forceSimulation, forceLink, forceCenter } from 'd3-force-3d';
import { DETAIL_COLLISION_RADIUS, detailedOverviewCharge, detailedOverviewCollision } from './neuralDetailedForces';
export const OVERVIEW_NODE_LIMIT = 100_000;
export const OVERVIEW_EDGE_LIMIT = 200_000;
export const DETAILED_BATCH_NODE_LIMIT = 5_000;

/** Keep the 110-tick budget for congested layouts. Once the force has cooled
 * (alpha < .016 after 50 ticks), stop when every record has moved less than
 * 1/600 of a collision diameter per tick for three consecutive ticks. Use
 * actual 3D movement, including centering, and reuse the worker output buffer. */
export function settleDetailedOverview(
  nodes: readonly { x: number; y: number; z: number }[],
  positions: Float32Array,
  tick: () => void,
) {
  const tolerance = 2 * DETAIL_COLLISION_RADIUS / 600;
  let quietTicks = 0;
  for (let step = 1; step <= 110; step++) {
    tick();
    if (step < 50) continue;
    let quiet = step > 50;
    for (let i = 0; i < nodes.length; i++) {
      const { x, y, z } = nodes[i];
      const offset = 3 * i;
      if (quiet) {
        const dx = x - positions[offset], dy = y - positions[offset + 1], dz = z - positions[offset + 2];
        quiet = dx * dx + dy * dy + dz * dz < tolerance * tolerance;
      }
      positions[offset] = x;
      positions[offset + 1] = y;
      positions[offset + 2] = z;
    }
    quietTicks = quiet ? quietTicks + 1 : 0;
    if (quietTicks === 3) break;
  }
}

/** Detailed graphs use worker physics. Larger overviews use linear passes. */
export function layoutNeuralOverview(seed: Float32Array, edges: Uint32Array, includeLines=true, structure=false) {
  const count = seed.length / 3;
  if (
    !Number.isInteger(count) ||
    count > OVERVIEW_NODE_LIMIT ||
    edges.length % 2 ||
    edges.length / 2 > OVERVIEW_EDGE_LIMIT
  )
    throw new Error("Overview capacity exceeded.");
  for (const coordinate of seed)
    if (!Number.isFinite(coordinate))
      throw new Error("Non-finite overview coordinate.");
  for (const endpoint of edges)
    if (endpoint >= count) throw new Error("Invalid overview endpoint.");
  if (structure) {
    const classified = layoutComponents(count, edges);
    if (classified) return {...classified, lines: includeLines ? overviewLines(classified.positions, edges) : new Float32Array()};
  }
  const positions = seed.slice();
  // The same force primitives as the small-map renderer, owned by a worker.
  // No physics on the UI thread and no quadratic pair-wise repulsion. Larger
  // corpus overviews retain the linear layout; they are not certified detail maps.
  if (count <= DETAILED_BATCH_NODE_LIMIT && edges.length) {
    const nodes = Array.from({length: count}, (_, i) => ({x: seed[i*3], y: seed[i*3+1], z: seed[i*3+2]}));
    const links = Array.from({length: edges.length/2}, (_, i) => ({source: edges[i*2], target: edges[i*2+1]}));
    const simulation = forceSimulation(nodes, 3).stop().alphaDecay(.08).velocityDecay(.42)
      .force('link', forceLink(links).distance(65)).force('charge', detailedOverviewCharge()).force('center', forceCenter())
      .force('collide', detailedOverviewCollision());
    try { settleDetailedOverview(nodes, positions, () => simulation.tick()); }
    finally { simulation.stop(); }
    // Keep disconnected records stable; there is no invented connecting link.
    const connected = new Set(edges);
    for (let i=0;i<count;i++) if (!connected.has(i)) positions.set(seed.subarray(i*3,i*3+3),i*3);
    return {positions, lines: includeLines?overviewLines(positions, edges):new Float32Array()};
  }
  const sums = new Float32Array(seed.length),
    degree = new Uint32Array(count);
  // Small attraction only: avoid collapse and retain useful group separation.
  for (let pass = 0; pass < 6; pass++) {
    sums.fill(0);
    degree.fill(0);
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i],
        b = edges[i + 1];
      degree[a]++;
      degree[b]++;
      for (let axis = 0; axis < 3; axis++) {
        sums[a * 3 + axis] += positions[b * 3 + axis];
        sums[b * 3 + axis] += positions[a * 3 + axis];
      }
    }
    for (let i = 0; i < count; i++)
      for (let axis = 0; axis < 3; axis++) {
        const p = i * 3 + axis;
        positions[p] = degree[i]
          ? seed[p] * 0.72 + (sums[p] / degree[i]) * 0.28
          : seed[p];
      }
  }
  return { positions, lines: includeLines?overviewLines(positions, edges):new Float32Array() };
}
export function overviewLines(positions: Float32Array, edges: Uint32Array) {
  const lines = new Float32Array(edges.length * 3);
  for (let i = 0; i < edges.length; i++)
    lines.set(positions.subarray(edges[i] * 3, edges[i] * 3 + 3), i * 3);
  return lines;
}
