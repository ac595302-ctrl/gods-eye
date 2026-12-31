import { MAP_RESEARCH_MAX_BYTES, MAP_RESEARCH_MAX_POINTS, type MapResearchPoint } from './mapResearch';

/** Full context, last-wins identity parity, O(points + layers) rather than O(points × layers).
 * F-023: a point can appear under several map layers (a news item shows under its category,
 * region and Breaking layers); `memberships` lists them so each layer counts it. */
export function indexMapResearchPoints(points: MapResearchPoint[], memberships?: (point: MapResearchPoint) => string[]) {
  const byId = new Map<string, MapResearchPoint>();
  for (const point of points) byId.set(point.id, point);
  const unique = [...byId.values()];
  const counts = new Map<string, number>();
  for (const point of unique) {
    for (const layerId of new Set([point.layerId, ...(point.layerIds || []), ...(memberships?.(point) || [])])) counts.set(layerId, (counts.get(layerId) || 0) + 1);
  }
  return { points: unique, counts };
}

/** Room left in the byte budget for camera, layers and notices. */
const MAP_RESEARCH_POINT_BYTES = MAP_RESEARCH_MAX_BYTES - 300_000;
const encoder = new TextEncoder();

function cameraDistance(point: MapResearchPoint, camera: { lat: number; lng: number } | null) {
  if (!camera) return 0;
  const dLng = Math.abs(point.lng - camera.lng) % 360;
  const wrapped = Math.min(dLng, 360 - dLng) * Math.cos(((point.lat + camera.lat) / 2) * Math.PI / 180);
  return (point.lat - camera.lat) ** 2 + wrapped ** 2;
}

export type BoundedMapResearchPoints = { points: MapResearchPoint[]; total: number; omittedByLayer: Map<string, number> };

/** F-024: the host rejects a snapshot over its point or byte budget, which made Ask Map
 * unusable on a busy map. Keep a deterministic selection instead: layers contribute in turn,
 * nearest to the camera first, and every omission is counted per layer. */
export function boundMapResearchPoints(points: MapResearchPoint[], camera: { lat: number; lng: number } | null,
  limits: { maxPoints: number; maxBytes: number } = { maxPoints: MAP_RESEARCH_MAX_POINTS, maxBytes: MAP_RESEARCH_POINT_BYTES }): BoundedMapResearchPoints {
  const sizes = points.map((point) => encoder.encode(JSON.stringify(point)).length + 1);
  const totalBytes = sizes.reduce((sum, size) => sum + size, 0);
  if (points.length <= limits.maxPoints && totalBytes <= limits.maxBytes) return { points, total: points.length, omittedByLayer: new Map() };
  const queues = new Map<string, number[]>();
  points.forEach((point, index) => { const queue = queues.get(point.layerId) || []; queue.push(index); queues.set(point.layerId, queue); });
  const ordered = [...queues.entries()].sort(([left], [right]) => left.localeCompare(right))
    .map(([, indexes]) => indexes.sort((left, right) => cameraDistance(points[left], camera) - cameraDistance(points[right], camera) || left - right));
  const kept = new Set<number>();
  let bytes = 0, progressed = true;
  for (let round = 0; progressed && kept.size < limits.maxPoints; round++) {
    progressed = false;
    for (const queue of ordered) {
      if (round >= queue.length || kept.size >= limits.maxPoints) continue;
      const index = queue[round];
      if (bytes + sizes[index] > limits.maxBytes) continue;
      kept.add(index); bytes += sizes[index]; progressed = true;
    }
  }
  const omittedByLayer = new Map<string, number>();
  points.forEach((point, index) => {
    if (kept.has(index)) return;
    for (const id of new Set([point.layerId, ...(point.layerIds || [])])) omittedByLayer.set(id, (omittedByLayer.get(id) || 0) + 1);
  });
  return { points: points.filter((_, index) => kept.has(index)), total: points.length, omittedByLayer };
}

/** The disclosure that travels with a bounded snapshot (null when nothing was omitted). */
export function mapResearchBoundNotice(bounded: BoundedMapResearchPoints, layerName: (id: string) => string = (id) => id) {
  if (!bounded.omittedByLayer.size) return null;
  const omitted = [...bounded.omittedByLayer.entries()].sort((left, right) => right[1] - left[1]).map(([id, count]) => `${layerName(id)} ${count}`).join(', ');
  return `This context includes ${bounded.points.length} of ${bounded.total} available map events (Ask Map budget); each layer contributes in turn, nearest the camera first. Omitted: ${omitted}`.slice(0, 500);
}
