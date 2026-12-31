import type { MapResearchPoint } from '../../../shared/mapResearch';
import type { CapturedMapFrame } from './panCapturedMap';
import { capturedMapWrappedX } from './panCapturedMap';
import { projectCapturedMapPoint } from './capturedMapViewport';
export type CapturedMapGroup = { key: string; position: { x: number; y: number }; members: MapResearchPoint[] };

/** Display grouping on the already-bounded 80-record projection. Group anchors
 * use an actual member coordinate, never a fabricated geographic centroid.
 * Screen proximity does not assert one event, relationship or corroboration. */
export function capturedMapGroups(points: readonly MapResearchPoint[], frame: CapturedMapFrame, pixels: { width: number; height: number }, wrap: boolean): CapturedMapGroup[] {
  const positions = points.map(point => { const position = projectCapturedMapPoint(point); return { point, position: { ...position, x: wrap ? capturedMapWrappedX(position.x, frame.left + frame.width / 2) : position.x } }; });
  const parent = positions.map((_, index) => index);
  const find = (index: number): number => { while (parent[index] !== index) index = parent[index]; return index; };
  // At most 3,160 inert comparisons. No simulation, timers or provider reads.
  for (let a = 0; a < positions.length; a++) for (let b = a + 1; b < positions.length; b++) {
    const dx = (positions[a].position.x - positions[b].position.x) * pixels.width / frame.width;
    const dy = (positions[a].position.y - positions[b].position.y) * pixels.height / frame.height;
    if (Math.hypot(dx, dy) <= 22) parent[find(b)] = find(a);
  }
  const groups = new Map<number, typeof positions>();
  positions.forEach((item, index) => { const key = find(index); if (!groups.has(key)) groups.set(key, []); groups.get(key)!.push(item); });
  return [...groups.values()].map(members => {
    const ordered = [...members].sort((a, b) => a.point.id < b.point.id ? -1 : a.point.id > b.point.id ? 1 : 0);
    return { key: JSON.stringify(ordered.map(item => item.point.id)), position: ordered[0].position, members: ordered.map(item => item.point) };
  });
}
