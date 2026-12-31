import type { WorldMemoryObject, WorldMemoryRelation } from '../../../../types/worldMemory';
import type { WorldMemoryReadPolicyProfile } from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import type { EventChain } from './eventChain';

/** Events of a chain that belong together by recorded facts. A group is a way to draw the chain: no record changes. */
export interface EventChainGroup { id: string; label: string; why: 'part-of' | 'place-week'; nodeIds: string[] }
export interface EventChainGroupOwner {
  getWorldMemoryObject(id: string): WorldMemoryObject | null;
  readWorldMemoryHierarchyLinks(id: string, input: { direction: 'parents'; limit: number }): { links: Array<{ parentId: string; parentLabel: string }> };
  listWorldMemoryRelations(input: { objectIds: string[]; limit: number; includeTotal: false; policyProfile: WorldMemoryReadPolicyProfile }): { relations: WorldMemoryRelation[] };
}
const PLACE_LINKS = new Set(['located_at', 'located_in', 'occurred_in', 'occurred_at', 'occurs_at', 'takes_place_in']);
/** A place as large as a country does not say that two events belong together. */
const LARGE_PLACES = new Set(['country', 'continent', 'region', 'ocean']);
const LEAST = 3, WEEK = 7 * 86_400_000;

/** Three or more events of one larger event, or of one place in one week. The chain's own event always stands alone. */
export function eventChainGroups(owner: EventChainGroupOwner, chain: Pick<EventChain, 'subject' | 'nodes' | 'policyProfile'>): EventChainGroup[] {
  const nodes = chain.nodes.filter(node => node.id !== chain.subject.id), shown = new Set(chain.nodes.map(node => node.id)), taken = new Set<string>(), groups: EventChainGroup[] = [];
  if (nodes.length < LEAST) return groups;
  const keep = (id: string, label: string, why: EventChainGroup['why'], ids: string[]) => { const free = ids.filter(item => !taken.has(item)); if (free.length < LEAST) return; free.forEach(item => taken.add(item)); groups.push({ id, label, why, nodeIds: free }); };

  const parents = new Map<string, { label: string; ids: string[] }>();
  for (const node of nodes) for (const link of owner.readWorldMemoryHierarchyLinks(node.id, { direction: 'parents', limit: 6 }).links) {
    if (shown.has(link.parentId)) continue;
    const parent = parents.get(link.parentId) || { label: link.parentLabel, ids: [] }; if (!parent.ids.includes(node.id)) parent.ids.push(node.id); parents.set(link.parentId, parent);
  }
  for (const [id, parent] of [...parents].sort((a, b) => b[1].ids.length - a[1].ids.length)) if (parent.ids.length >= LEAST && owner.getWorldMemoryObject(id)?.kind === 'event') keep(`part-of:${id}`, parent.label, 'part-of', parent.ids);

  const day = new Map(nodes.flatMap(node => node.time.basis === 'occurrence' && ['day', 'time'].includes(node.time.precision || '') && node.time.iso ? [[node.id, Date.parse(node.time.iso.slice(0, 10))] as const] : []));
  const left = nodes.filter(node => day.has(node.id) && !taken.has(node.id)); if (left.length < LEAST) return groups;
  const places = new Map<string, string[]>(), ids = new Set(left.map(node => node.id));
  for (const relation of owner.listWorldMemoryRelations({ objectIds: [...ids], limit: 1_000, includeTotal: false, policyProfile: chain.policyProfile }).relations) {
    if (relation.status === 'rejected' || !PLACE_LINKS.has(relation.relationType) || !ids.has(relation.sourceObjectId)) continue;
    const list = places.get(relation.targetObjectId) || []; if (!list.includes(relation.sourceObjectId)) list.push(relation.sourceObjectId); places.set(relation.targetObjectId, list);
  }
  for (const [id, events] of [...places].sort((a, b) => b[1].length - a[1].length)) {
    if (events.length < LEAST) continue;
    const place = owner.getWorldMemoryObject(id); if (!place || LARGE_PLACES.has(place.subtype || '')) continue;
    const ordered = [...events].sort((a, b) => day.get(a)! - day.get(b)!); let from = 0, best: string[] = [];
    for (let to = 0; to < ordered.length; to++) { while (day.get(ordered[to])! - day.get(ordered[from])! >= WEEK) from++; if (to - from + 1 > best.length) best = ordered.slice(from, to + 1); }
    keep(`place-week:${id}:${best[0]}`, place.displayLabel, 'place-week', best);
  }
  return groups;
}
