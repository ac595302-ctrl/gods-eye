import { finiteVector3 } from './neuralRendererLifecycle';
import { neuralSearchFrame } from './neuralSearchFrame';

type PositionedNode = { id?: unknown; x: number; y: number; z: number };

function endpointId(value: unknown): string {
  if (value && typeof value === 'object') return 'id' in value ? String(value.id) : '';
  return String(value ?? '');
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

/** Recenter the main recorded component at a readable scale. Exact whole-graph
 * bounds belong to Fit map; this camera choice never removes graph records. */
export function neuralOverviewFrame(nodes: readonly unknown[], links: readonly unknown[], width: number, height: number,labelMargin=0,topInset=0) {
  const points = nodes.filter(finiteVector3) as PositionedNode[];
  if (!points.length) return;
  const byId = new Map(points.map(point => [String(point.id), point]));
  const adjacent = new Map<string, string[]>();
  for (const raw of links) {
    if (!raw || typeof raw !== 'object') continue;
    const link = raw as { source?: unknown; target?: unknown };
    const source = endpointId(link.source), target = endpointId(link.target);
    if (!byId.has(source) || !byId.has(target)) continue;
    if (!adjacent.has(source)) adjacent.set(source, []);
    if (!adjacent.has(target)) adjacent.set(target, []);
    adjacent.get(source)!.push(target);
    adjacent.get(target)!.push(source);
  }
  const visited = new Set<string>();
  let largest: string[] = [];
  for (const id of adjacent.keys()) {
    if (visited.has(id)) continue;
    const queue = [id];
    visited.add(id);
    for (let i = 0; i < queue.length; i++) {
      for (const next of adjacent.get(queue[i]) || []) {
        if (!visited.has(next)) { visited.add(next); queue.push(next); }
      }
    }
    if (queue.length > largest.length) largest = queue;
  }
  const component = largest.length > 1 ? largest.map(id => byId.get(id)!) : points;
  if (component.length < 8) return neuralSearchFrame(component, width, height,labelMargin,topInset);
  const center = {
    x: median(component.map(point => point.x)),
    y: median(component.map(point => point.y)),
    z: median(component.map(point => point.z)),
  };
  // A few distant branches must not flatten the central recorded component.
  const radial = component.map(point => ({ point, radius: Math.hypot(point.x - center.x, point.y - center.y, point.z - center.z) }))
    .sort((a, b) => a.radius - b.radius);
  const core = radial.slice(0, Math.ceil(radial.length * .9)).map(entry => entry.point);
  return neuralSearchFrame(core, width, height,labelMargin,topInset);
}
