import { memoryAdapterFeatureForSource } from './memoryAdapterContracts';
import { memoryOriginLabel } from './memoryOriginLabel';

/** One choice in an origin filter: a feature and the origin ids that belong to it (F-175). Older ids of the same
 * feature (for example an earlier store name) and its subsections are grouped under the feature instead of showing
 * as separate rows with the same name. Provenance only: the selection is still the exact origin ids. */
export type MemoryOriginPart = { label: string; ids: string[]; count?: number };
export type MemoryOriginGroup = { label: string; ids: string[]; parts: MemoryOriginPart[]; count?: number };

const add = (total: number | undefined, value: number | undefined) => value === undefined ? total : (total ?? 0) + value;

export function groupMemoryOrigins(ids: readonly string[], counts: Readonly<Record<string, number>> = {}): MemoryOriginGroup[] {
  const groups = new Map<string, MemoryOriginGroup>();
  for (const id of [...new Set(ids)]) {
    const base = id.split(':')[0];
    const label = memoryAdapterFeatureForSource(base)?.label || memoryOriginLabel(base);
    const group = groups.get(label) || { label, ids: [], parts: [] };
    groups.set(label, group);
    group.ids.push(id);
    group.count = add(group.count, counts[id]);
    const partLabel = memoryOriginLabel(id);
    let part = group.parts.find((item) => item.label === partLabel);
    if (!part) { part = { label: partLabel, ids: [] }; group.parts.push(part); }
    part.ids.push(id);
    part.count = add(part.count, counts[id]);
  }
  for (const group of groups.values()) group.parts.sort((left, right) => left.label.localeCompare(right.label));
  return [...groups.values()].sort((left, right) => left.label.localeCompare(right.label));
}
