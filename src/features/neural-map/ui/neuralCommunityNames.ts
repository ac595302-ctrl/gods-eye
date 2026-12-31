/** Names for Neural Map clusters (pass 5, 5 Dec 2026). Kept apart from the lazily loaded halo layer, so the map
 * view can name communities without loading the WebGL code. */
export type NamedNode = {id?: unknown; val?: unknown; type?: unknown; caption: string};

/** The name shown on a community: its most-linked subject (never a source document) and the member count.
 * Pass 5 (5 Dec 2026): unnamed clouds did not say what a group was. The name is a reading aid that points at the
 * group's hub record; it is not a claim about the other members. With no subject, the label is the count alone. */
export function communityName(nodeIds: readonly string[], byId: ReadonlyMap<string, NamedNode>) {
  let lead: NamedNode | undefined;
  for (const id of nodeIds) {
    const node = byId.get(id);
    if (!node || node.type === 'document' || !node.caption.trim()) continue;
    if (!lead || Number(node.val || 0) > Number(lead.val || 0)) lead = node;
  }
  const count = `${nodeIds.length} records`;
  return lead ? `${lead.caption.replace(/\s+/g, ' ').trim()} · ${count}` : count;
}

/** Communities that get a name: at least five members, the ten largest. Smaller groups keep only their cloud. */
export const NAMED_MIN_MEMBERS = 5, NAMED_MAX = 10;
export function namedCommunities<T extends {id: string; members: number}>(halos: readonly T[]) {
  return halos.filter(halo => halo.members >= NAMED_MIN_MEMBERS).sort((a, b) => b.members - a.members || a.id.localeCompare(b.id)).slice(0, NAMED_MAX);
}

/** Where the cluster names of a camera's map are now, in CSS pixels of its canvas, so a record's name is never drawn over
 * one (22 Dec 2026: "Halo event 6" stood on "Halo event 11 · 5 records"). The halo layer gives a function, not boxes: it is
 * asked when names are placed. `set` with no function takes the names away. */
export type ClusterNameBox = {x: number; y: number; width: number; height: number};
const nameBoxes = new WeakMap<object, () => ClusterNameBox[]>(), nameListeners = new Set<(camera: object) => void>();
export const clusterNameBoxes = {
  read: (camera: object): ClusterNameBox[] => nameBoxes.get(camera)?.() ?? [],
  set(camera: object, read?: () => ClusterNameBox[]) { if (read) nameBoxes.set(camera, read); else nameBoxes.delete(camera); for (const listener of nameListeners) listener(camera); },
  subscribe(listener: (camera: object) => void) { nameListeners.add(listener); return () => { nameListeners.delete(listener); }; },
};

/** Words placed on lines no wider than `max`; a word longer than a line stays whole on its own line. */
export function wrapWords(text: string, max: number, measure: (value: string) => number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > max) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}
