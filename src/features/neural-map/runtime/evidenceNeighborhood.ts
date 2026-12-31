import type { ResearchView } from '../../../shared/researchView';
type Node = ResearchView['nodes'][number];
type Edge = ResearchView['edges'][number];
/** Bounded, deterministic read projection. Layout never creates a relationship. */
export function evidenceNeighborhood(nodes: readonly Node[], edges: readonly Edge[], requestedId?: string) {
  const ids = new Set(nodes.map(node => node.id));
  const valid = edges.filter(edge => edge.source !== edge.target && ids.has(edge.source) && ids.has(edge.target));
  const degree = new Map<string, Set<string>>();
  for (const edge of valid) {
    if (!degree.has(edge.source)) degree.set(edge.source, new Set());
    if (!degree.has(edge.target)) degree.set(edge.target, new Set());
    degree.get(edge.source)!.add(edge.target); degree.get(edge.target)!.add(edge.source);
  }
  const focus = nodes.find(node => node.id === requestedId) || [...nodes].sort((a,b) => (degree.get(b.id)?.size || 0) - (degree.get(a.id)?.size || 0))[0];
  const neighbors = focus ? nodes.filter(node => degree.get(focus.id)?.has(node.id)) : [];
  const visible = neighbors.slice(0, 8);
  const visibleIds = new Set([focus?.id, ...visible.map(node => node.id)]);
  const links = focus ? valid.filter(edge => (edge.source === focus.id || edge.target === focus.id) && visibleIds.has(edge.source) && visibleIds.has(edge.target)) : [];
  const positions = new Map<string, {x:number;y:number}>();
  if (focus) positions.set(focus.id, {x:50,y:50});
  const left = Math.ceil(visible.length / 2), right = visible.length - left;
  visible.forEach((node,index) => {
    const sideIndex = index < left ? index : index - left;
    const count = index < left ? left : right;
    positions.set(node.id, {x:index < left ? 16 : 84, y:count === 1 ? 50 : 16 + sideIndex * 68 / (count - 1)});
  });
  return {focus, neighbors, visible, links, positions, others:nodes.filter(node => !visibleIds.has(node.id)), valid};
}
export function evidenceStatus(value: string) {
  return value.replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || 'Status not supplied';
}
