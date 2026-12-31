import { chainColumns, dateWords, type Chain, type ChainEdge, type ChainNode } from './chainModel';

/** Events that stand as one card. A group changes the drawing only; every event stays its own record. */
export type ChainGroup = { id: string; label: string; why: 'part-of' | 'place-week' | 'own'; nodeIds: string[] };
export type ChainUnit = { id: string; nodes: ChainNode[]; group?: ChainGroup };
/** One line of the drawing: one recorded step, or all steps between the same two cards. */
export type ChainLine = { id: string; from: string; to: string; edges: ChainEdge[]; back: boolean };
export type GroupChoices = { made: Array<{ id: string; label: string; nodeIds: string[] }>; gone: string[]; out: Record<string, string[]> };

const KEY = 'gods-eye:chain-groups:v1', MOST = 80, NONE: GroupChoices = { made: [], gone: [], out: {} };
const words = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
/** What a person grouped or took apart, kept on this device: it is how they look at the chain, not a finding. */
export function readGroupChoices(): GroupChoices { 
  try {
    const read = JSON.parse(localStorage.getItem(KEY) || 'null') || {};
    return { made: (Array.isArray(read.made) ? read.made : []).filter((item: any) => typeof item?.id === 'string' && typeof item.label === 'string' && words(item.nodeIds)), gone: words(read.gone) ? read.gone : [], out: Object.fromEntries(Object.entries(read.out || {}).filter(([, ids]) => words(ids))) as Record<string, string[]> };
  } catch { return NONE; }
}
export function keepGroupChoices(value: GroupChoices) {
  const kept = { made: value.made.slice(-MOST), gone: value.gone.slice(-MOST), out: Object.fromEntries(Object.entries(value.out).slice(-MOST)) };
  try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* The groups hold until the view closes. */ }
  return kept;
}

const at = (node: ChainNode) => node.time.basis === 'occurrence' && node.time.iso ? node.time.iso : '~';
export const inTime = (a: ChainNode, b: ChainNode) => at(a).localeCompare(at(b)) || a.label.localeCompare(b.label);

/** The groups that hold for this chain: a person's own first, then what the app found and the person left. */
export function groupsOf(chain: Chain, choices: GroupChoices): ChainGroup[] {
  const free = new Set(chain.nodes.map(node => node.id)); free.delete(chain.subject.id);
  const take = (group: ChainGroup) => { const nodeIds = group.nodeIds.filter(id => free.has(id) && !choices.out[group.id]?.includes(id)); if (nodeIds.length < 2) return []; nodeIds.forEach(id => free.delete(id)); return [{ ...group, nodeIds }]; };
  const own = choices.made.flatMap(group => take({ ...group, why: 'own' })), found = (chain.groups || []).filter(group => !choices.gone.includes(group.id)).flatMap(group => {
    const kept = take(group); if (!kept.length || !closesCircle(chain, [...own, ...kept], group.id)) return kept;
    kept[0].nodeIds.forEach(id => free.add(id)); return [];
  });
  return [...own, ...found];
}
/** Whether a group stands both before and after another card; the app never proposes one that does. */
function closesCircle(chain: Chain, groups: ChainGroup[], id: string) {
  const unit = unitOf(groups), next = new Map<string, Set<string>>();
  for (const edge of chain.edges) { const from = unit(edge.from), to = unit(edge.to); if (from !== to) next.set(from, (next.get(from) || new Set()).add(to)); }
  const seen = new Set<string>(), walk = (at: string): boolean => [...next.get(at) || []].some(to => to === id || !seen.has(to) && Boolean(seen.add(to)) && walk(to));
  return walk(id);
}
const unitOf = (groups: ChainGroup[]) => { const of = new Map(groups.flatMap(group => group.nodeIds.map(id => [id, group.id] as const))); return (id: string) => of.get(id) || id; };

/** The cards in their columns and the lines between them. */
export function chainPicture(chain: Chain, groups: ChainGroup[]) {
  const unit = unitOf(groups), nodes = new Map(chain.nodes.map(node => [node.id, node])), late = new Set(chain.gaps.filter(gap => gap.kind === 'time-conflict' && gap.edgeId).map(gap => gap.edgeId!));
  const units: ChainUnit[] = [...groups.map(group => ({ id: group.id, group, nodes: group.nodeIds.map(id => nodes.get(id)!).sort(inTime) })), ...chain.nodes.filter(node => unit(node.id) === node.id).map(node => ({ id: node.id, nodes: [node] }))];
  const lines = new Map<string, ChainLine>(), inside = new Map<string, ChainEdge[]>();
  for (const edge of chain.edges) {
    const from = unit(edge.from), to = unit(edge.to), back = late.has(edge.id);
    if (from === to) { inside.set(from, [...inside.get(from) || [], edge]); continue; }
    const id = `${from} ${to}${back ? ' back' : ''}`, line = lines.get(id); if (line) line.edges.push(edge); else lines.set(id, { id, from, to, edges: [edge], back });
  }
  const all = [...lines.values()], column = chainColumns(units, all, new Set(all.filter(line => line.back).map(line => line.id))), columns: ChainUnit[][] = [];
  for (const item of units) (columns[column.get(item.id)!] ||= []).push(item);
  return { unit, units: [...units].sort((a, b) => inTime(a.nodes[0], b.nodes[0])), columns: columns.filter(Boolean).map(list => list.sort((a, b) => inTime(a.nodes[0], b.nodes[0]))), lines: all, inside };
}
export type ChainPicture = ReturnType<typeof chainPicture>;

/** From the first to the last recorded day of a group, in words. */
export function spanWords(nodes: ChainNode[]) {
  const days = nodes.filter(node => node.time.basis === 'occurrence' && node.time.iso).map(node => node.time.iso!).sort(); if (!days.length) return 'No date';
  const first = dateWords(days[0]), last = dateWords(days.at(-1)); if (first === last) return first;
  const a = first.split(' '), b = last.split(' '); while (a.length > 1 && a.length === b.length && a.at(-1) === b.at(-1)) { a.pop(); b.pop(); }
  return `${a.join(' ')} to ${last}`;
}
