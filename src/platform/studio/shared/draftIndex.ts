/**
 * Bounds the local draft index of Report Studio documents and decks (F-407 C2/C3). Past the newest `keep` entries, a
 * draft that is exactly its last confirmed Memory checkpoint leaves the index and its stored body is removed (Memory
 * still has it); a draft with work not yet in Memory always stays, so pruning never loses unsaved work.
 */
export type DraftIndexEntry = { id: string; draftSha256: string; committedSha256?: string };

export function boundDraftIndex<T extends DraftIndexEntry>(list: readonly T[], removeBody: (id: string) => void, keep = 60): T[] {
  const kept: T[] = [];
  list.forEach((entry, index) => {
    if (index < keep || entry.committedSha256 !== entry.draftSha256) kept.push(entry);
    else removeBody(entry.id);
  });
  return kept;
}
