import type {WorldMemoryIdentityCandidate as Candidate} from '../../../../types/worldMemory';

/** A mention and an object rule may suggest the same pair. Keep the first
 * actionable suggestion, including its original ID, direction and evidence.
 * Group other pairs only by a shared canonical anchor, never by a label. */
export function addComparisons(existing: Candidate[], incoming: Candidate[]): Candidate[] {
  const seenIds = new Set<string>(), seenPairs = new Set<string>();
  return [...existing, ...incoming].filter(pair => {
    const key = JSON.stringify([pair.leftObjectId, pair.rightObjectId].sort());
    if (seenIds.has(pair.id) || seenPairs.has(key) || pair.leftObjectId === pair.rightObjectId) return false;
    seenIds.add(pair.id);
    seenPairs.add(key);
    return true;
  });
}

export function groupComparisons(pairs: Candidate[]) {
  const groups = new Map<string, Candidate[]>();
  for (const pair of pairs) {
    const group = groups.get(pair.leftObjectId);
    if (group) group.push(pair);
    else groups.set(pair.leftObjectId, [pair]);
  }
  return [...groups.values()];
}
