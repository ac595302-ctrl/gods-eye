import type { SharedNewsRequests } from './sharedNewsRequests';

type RetainingCache = {
  get(key: string, options?: { storedAfter?: number }): unknown;
  set(key: string, value: unknown, ttlMs: number): boolean;
};
type RefreshBehindEntry<T> = { refreshBehindValue: T; freshUntil: number };
const isEntry = <T>(value: unknown): value is RefreshBehindEntry<T> =>
  Boolean(value && typeof value === 'object' && 'refreshBehindValue' in value && typeof (value as RefreshBehindEntry<T>).freshUntil === 'number');

/** The refreshes that run only behind a page, per owner of in-flight reads. */
const behind = new WeakMap<SharedNewsRequests, Map<string, AbortController>>();

/** One publisher read with refresh-behind (26 Nov 2026). A read younger than `freshMs` is reused. An older one, up to
 * `staleMs` more, still answers at once while one shared refresh replaces it, so the first World Map or Feed page after
 * an idle spell does not wait for every publisher again (each can take up to 4.5 s). `storedAfter` (an explicit
 * refresh) never accepts an older read: it waits for the publisher. A failed refresh keeps the previous read until it
 * ages out. No page's signal reaches the refresh, so a cancelled page cannot cancel it; the loader owns its time limit.
 * An explicit refresh does stop one that only runs behind: it may be stalled on a dead socket after sleep, and joining it
 * made the operator's refresh wait for it (29 Nov 2026). A read another page waits for is joined as before. */
export async function readRefreshBehind<T>(
  cache: RetainingCache,
  inFlight: SharedNewsRequests,
  key: string,
  timing: { freshMs: number; staleMs: number; now?: () => number },
  loader: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
  storedAfter?: number,
): Promise<T> {
  signal?.throwIfAborted();
  const now = timing.now ?? Date.now;
  const load = async (owned: AbortSignal) => {
    const value = await loader(owned);
    owned.throwIfAborted();
    cache.set(key, { refreshBehindValue: value, freshUntil: now() + timing.freshMs } satisfies RefreshBehindEntry<T>, timing.freshMs + timing.staleMs);
    return value;
  };
  const hit = cache.get(key, { storedAfter });
  if (isEntry<T>(hit)) {
    if (hit.freshUntil <= now()) {
      const running = behind.get(inFlight) ?? new Map<string, AbortController>();
      behind.set(inFlight, running);
      if (!running.has(key)) {
        const owner = new AbortController();
        running.set(key, owner);
        void inFlight.run(key, load, owner.signal).catch(() => { /* the retained read stays until it ages out */ }).finally(() => { if (running.get(key) === owner) running.delete(key); });
      }
    }
    return hit.refreshBehindValue;
  }
  if (storedAfter !== undefined) {
    const running = behind.get(inFlight), owner = running?.get(key);
    if (owner) { running!.delete(key); owner.abort(); }
  }
  return inFlight.run(key, load, signal);
}
