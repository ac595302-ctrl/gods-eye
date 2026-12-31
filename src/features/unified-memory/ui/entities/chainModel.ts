/** The recorded chain of events as the inspector and the chain view read it, and how it is ordered on screen. */
export type Review = 'reviewed' | 'reported' | 'inferred' | 'hypothesized' | 'disputed';
export type Direction = 'both' | 'upstream' | 'downstream';
export interface ChainNode { id: string; label: string; kind: string; time: { value?: string; iso?: string; precision?: string; basis: 'occurrence' | 'publication' | 'unknown' }; challenges: Array<{ otherId: string; otherLabel: string }> }
export interface ChainEdge {
  id: string; relationType: string; edgeClass: 'sequence' | 'dependency' | 'causal'; from: string; to: string; review: Review; status?: string; epistemicStatus?: string; mechanism?: string;
  sources: Array<{ sourceId: string; title: string; excerpts: string[] }>; independentSources: number; withdrawnSources: number; namedAlternatives: string[];
}
export interface ChainPath { nodeIds: string[]; edgeIds: string[]; kind: 'direct' | 'indirect'; weakest: Review; hasGap: boolean }
export interface ChainGap { kind: string; edgeId?: string; nodeId?: string; text: string }
export interface Chain {
  subject: { id: string; label: string }; nodes: ChainNode[]; edges: ChainEdge[]; paths: ChainPath[]; explanations: Array<{ effectId: string; edgeIds: string[] }>;
  /** Events that belong together by recorded facts, for the drawing only. */ groups?: Array<{ id: string; label: string; why: 'part-of' | 'place-week'; nodeIds: string[] }>;
  gaps: ChainGap[]; truncated: { nodes: boolean; edges: boolean; paths: boolean }; limits: string[];
}

export const REVIEW_TEXT: Record<Review, string> = { reviewed: 'Reviewed', reported: 'Reported by the source', inferred: 'Inferred', hypothesized: 'Hypothesis', disputed: 'Disputed' };
export const REVIEW_WORD: Record<Review, string> = { reviewed: 'confirmed', reported: 'reported', inferred: 'inferred', hypothesized: 'hypothesis', disputed: 'disputed' };
export const STEP_TEXT: Record<string, string> = {
  precedes: 'came before', depends_on: 'is needed for', delayed_by: 'delayed', disrupted_by: 'disrupted', causes: 'is said to have caused', caused_by: 'is said to have caused',
  contributes_to: 'is said to have contributed to', results_in: 'is said to have resulted in', enables: 'is said to have enabled', prevents: 'is said to have prevented', mitigates: 'is said to have reduced',
};
/** The word on the line itself; how sure it is stands under it. */
export const STEP_WORD: Record<string, string> = {
  precedes: 'before', depends_on: 'needed for', delayed_by: 'delayed', disrupted_by: 'disrupted', causes: 'caused', caused_by: 'caused', contributes_to: 'contributed to', results_in: 'led to',
  enables: 'enabled', prevents: 'prevented', mitigates: 'reduced',
};
/** The same step, read from the later event. */
export const STEP_BACK: Record<string, string> = {
  precedes: 'after', depends_on: 'needed', delayed_by: 'delayed by', disrupted_by: 'disrupted by', causes: 'caused by', caused_by: 'caused by', contributes_to: 'partly caused by', results_in: 'came from',
  enables: 'enabled by', prevents: 'prevented by', mitigates: 'reduced by',
};
/** What a person can state about the open event and another one. `from`: the other event comes first. */
export const STATEMENTS = [
  { value: 'causes', other: 'from', label: 'was caused by' }, { value: 'contributes_to', other: 'from', label: 'was partly caused by' }, { value: 'delayed_by', other: 'from', label: 'was delayed by' },
  { value: 'depends_on', other: 'from', label: 'needed' }, { value: 'precedes', other: 'from', label: 'came after' }, { value: 'causes', other: 'to', label: 'caused' },
  { value: 'contributes_to', other: 'to', label: 'partly caused' }, { value: 'delayed_by', other: 'to', label: 'delayed' }, { value: 'precedes', other: 'to', label: 'came before' },
] as const;
/** These relations are stored from the later event to the earlier one. */
const STORED_BACKWARDS = new Set(['depends_on', 'delayed_by', 'disrupted_by', 'caused_by']);
export function statedRelation(eventId: string, otherId: string, statement: (typeof STATEMENTS)[number]) {
  const [first, then] = statement.other === 'from' ? [otherId, eventId] : [eventId, otherId];
  return STORED_BACKWARDS.has(statement.value) ? { sourceObjectId: then, targetObjectId: first, relationType: statement.value } : { sourceObjectId: first, targetObjectId: then, relationType: statement.value };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** A recorded date in words, at the precision it was recorded with. */
export function dateWords(value = '') {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(value);
  if (!match) return value;
  const month = MONTHS[Number(match[2]) - 1];
  return !month ? match[1] : match[3] ? `${Number(match[3])} ${month} ${match[1]}` : `${month} ${match[1]}`;
}
/** The dates inside a recorded sentence, in words as everywhere else. */
export const plainDates = (text: string) => text.replace(/\((\d{4}-\d{2}(?:-\d{2})?)\)/g, (_, date) => `(${dateWords(date)})`);
export const whenWords = (node?: ChainNode) => !node || node.time.basis === 'unknown' ? 'No date' : `${node.time.basis === 'publication' ? 'Reported ' : ''}${dateWords(node.time.iso || node.time.value)}`;

/**
 * The column of each event, left to right in the order of time: what came first stands left of what it led to. A step
 * whose dates contradict it is placed by its dates, so its line runs backwards on screen. Recorded circles cannot spin:
 * a step that would close one takes no part in the order. An event with nothing before it stands right before its effect.
 */
export function chainColumns(nodes: Array<{ id: string }>, edges: Array<{ id: string; from: string; to: string }>, backwards: ReadonlySet<string>) {
  const after = new Map(nodes.map(node => [node.id, new Set<string>()]));
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean => from === to || [...after.get(from)!].some(next => !seen.has(next) && Boolean(seen.add(next)) && reaches(next, to, seen));
  const place = (first: string, then: string) => { if (first !== then && after.has(first) && after.has(then) && !reaches(then, first)) after.get(first)!.add(then); };
  for (const edge of edges) if (backwards.has(edge.id)) place(edge.to, edge.from);
  for (const edge of edges) if (!backwards.has(edge.id)) place(edge.from, edge.to);
  const before = new Map(nodes.map(node => [node.id, [] as string[]]));
  for (const [first, next] of after) for (const then of next) before.get(then)!.push(first);
  const column = new Map<string, number>();
  const depth = (id: string): number => { const known = column.get(id); if (known !== undefined) return known; const value = Math.max(-1, ...before.get(id)!.map(depth)) + 1; column.set(id, value); return value; };
  for (const node of nodes) depth(node.id);
  for (const node of nodes) if (!before.get(node.id)!.length && after.get(node.id)!.size) column.set(node.id, Math.min(...[...after.get(node.id)!].map(id => column.get(id)!)) - 1);
  const least = Math.min(0, ...column.values());
  return new Map([...column].map(([id, value]) => [id, value - least]));
}

export type Finding = { kind: 'dates' | 'rivals' | 'missing' | 'how' | 'support' | 'undated'; title: string; text: string; edge?: string; node?: string };
/** What does not fit in the chain, the hardest contradiction first; each names the place it is about. */
export function chainFindings(chain: Chain): Finding[] {
  const name = (id?: string) => chain.nodes.find(node => node.id === id)?.label || 'An event';
  const between = (id?: string) => { const edge = chain.edges.find(item => item.id === id); return edge ? `${name(edge.from)} → ${name(edge.to)}` : ''; };
  const of = (kind: string) => chain.gaps.filter(gap => gap.kind === kind);
  return [
    ...of('time-conflict').map(gap => ({ kind: 'dates' as const, title: 'The dates contradict the order', text: plainDates(gap.text), edge: gap.edgeId })),
    ...chain.explanations.map(item => ({ kind: 'rivals' as const, title: `${item.edgeIds.length} explanations for one event`, text: `${name(item.effectId)}: ${item.edgeIds.map(id => name(chain.edges.find(edge => edge.id === id)?.from)).join(' or ')}`, node: item.effectId })),
    ...of('missing-step').map(gap => ({ kind: 'missing' as const, title: 'A step is missing', text: gap.text, edge: gap.edgeId })),
    ...of('unsupported').map(gap => ({ kind: 'support' as const, title: 'No passage supports this step', text: between(gap.edgeId), edge: gap.edgeId })),
    ...of('mechanism-unstated').map(gap => ({ kind: 'how' as const, title: 'No source says how', text: between(gap.edgeId), edge: gap.edgeId })),
    ...of('time-unknown').map(gap => ({ kind: 'undated' as const, title: 'No date for the event', text: name(gap.nodeId), node: gap.nodeId })),
  ];
}

export type Dated = { id: string; label: string; date: string; from: number; to: number };
/** The events on one scale of time, at the precision of their dates: a month is a length, a day a point. */
export function onScale(nodes: ChainNode[]): { items: Dated[]; undated: number } {
  const dated = nodes.flatMap(node => {
    const match = node.time.basis === 'occurrence' ? /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?(T.*)?/.exec(node.time.iso || '') : null; if (!match) return [];
    const [, year, month, day, clock] = match, start = clock ? Date.parse(node.time.iso!) : Date.UTC(Number(year), month ? Number(month) - 1 : 0, day ? Number(day) : 1);
    const end = clock ? start : day ? start + 86_400_000 : month ? Date.UTC(Number(year), Number(month), 1) : Date.UTC(Number(year) + 1, 0, 1);
    return [{ id: node.id, label: node.label, date: dateWords(node.time.iso), start, end }];
  });
  const least = Math.min(...dated.map(item => item.start)), most = Math.max(...dated.map(item => item.end)), span = most - least || 1;
  return { items: dated.sort((a, b) => a.start - b.start || a.end - b.end).map(item => ({ id: item.id, label: item.label, date: item.date, from: (item.start - least) / span, to: (item.end - least) / span })), undated: nodes.length - dated.length };
}
