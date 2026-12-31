/** Every part of `next` that is alike in `before` becomes the very object it was (22 Dec 2026). One letter in a long
 * document then costs one paragraph: Undo keeps no second copy of the rest, and only that paragraph is drawn again.
 * Works on the plain data of documents and decks; `next` is a fresh copy and is changed in place. Items of a list are
 * found by their `id`, so one that was put in or moved leaves the others as they were. */
export function keepAlike<T>(before: unknown, next: T): T {
  if (Object.is(before, next) || typeof before !== 'object' || typeof next !== 'object' || !before || !next || Array.isArray(before) !== Array.isArray(next)) return next;
  if (Array.isArray(next)) {
    const was = before as Array<{ id?: unknown } | null>, id = (item: unknown) => (item as { id?: unknown } | null | undefined)?.id;
    let same = was.length === next.length, places: Map<unknown, unknown> | null = null;
    for (let at = 0; at < next.length; at++) {
      let old: unknown = was[at];
      if (id(next[at]) !== undefined && id(old) !== id(next[at])) { places ??= new Map(was.map(item => [id(item), item])); old = places.get(id(next[at])); }
      next[at] = keepAlike(old, next[at]);
      if (next[at] !== was[at]) same = false;
    }
    return same ? before as T : next;
  }
  const was = before as Record<string, unknown>, now = next as Record<string, unknown>;
  let same = true;
  for (const key of Object.keys(now)) { now[key] = keepAlike(was[key], now[key]); if (!Object.is(now[key], was[key])) same = false; }
  // A setting that is gone is a change; one that never had a value is not.
  if (same) for (const key of Object.keys(was)) if (was[key] !== undefined && now[key] === undefined) { same = false; break; }
  return same ? before as T : next;
}
