/**
 * An open sheet, document or deck between two hosts (F-466, 21 Dec 2026). Moving Report Studio to its own OS window, or
 * back, ends one host and starts the next in the same moment. The new host takes the live session, so it shows the same
 * text with its undo steps, and never an older copy whose write was still on its way.
 * Owner: this page's editors. Bound: SHELF_MS and MAX_SHELVED. Clean-up: a session that nobody takes is released. Recovery:
 * none is needed; the caller writes the session's changes to this device before it puts the session here.
 */
export const SHELF_MS = 10_000;
const MAX_SHELVED = 8;
type Shelved = { session: object; release(): void; timer: ReturnType<typeof setTimeout> };
const shelf = new Map<string, Shelved>();

const drop = (key: string) => {
  const entry = shelf.get(key);
  if (!entry) return;
  shelf.delete(key);
  clearTimeout(entry.timer);
  entry.release();
};

export function shelveSession(key: string, session: object, release: () => void) {
  drop(key);
  shelf.set(key, { session, release, timer: setTimeout(() => drop(key), SHELF_MS) });
  if (shelf.size > MAX_SHELVED) drop(shelf.keys().next().value!);
}

/** The live session under this name, if its last host ended a moment ago. It belongs to the caller again. */
export function takeSession<T extends object>(key: string, kind: new (...args: never[]) => T): T | undefined {
  const entry = shelf.get(key);
  if (!entry || !(entry.session instanceof kind)) return undefined;
  shelf.delete(key);
  clearTimeout(entry.timer);
  return entry.session;
}
