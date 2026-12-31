/**
 * Two sessions (app windows or browser tabs) share this device's storage, and a saved store keeps its whole state in one
 * entry. A window that holds an older copy would overwrite what another window saved. So when another window saves a
 * store, this window reads it again, and its next save starts from the newest copy (owner, 6 Dec 2026: sessions must be
 * "not destructive and cooperative").
 *
 * - A window keeps its own view (`keep`: the note or report it shows), so two sessions do not follow each other's screens.
 * - Reading again starts no follow-up work: the store's start-up step (onRehydrateStorage) runs only at start-up.
 * - Caches are not followed: a window may overwrite a cache, and reading one again would only cost time.
 * - Two windows that change the same store within the same moment end with the later save.
 */
interface PersistApi<S> {
  getOptions(): { name?: string; merge?: (persisted: unknown, current: S) => S; onRehydrateStorage?: (state: S) => unknown };
  setOptions(options: object): void;
  rehydrate(): Promise<void> | void;
}
interface FollowedStore<S> { persist: PersistApi<S> }

const followed = new Map<string, () => void>();
const reading = new Map<string, number>();
let listening = false;

function onStorage(event: StorageEvent) {
  if (!event.key) return;
  try { if (event.storageArea !== globalThis.localStorage) return; } catch { return; }
  followed.get(event.key)?.();
}

export function followOtherWindows<S extends object>(store: FollowedStore<S>, keep: readonly (keyof S & string)[] = []) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  const options = store.persist.getOptions(), name = options.name;
  if (!name || followed.has(name)) return;
  const merge = options.merge || ((persisted: unknown, current: S) => ({ ...current, ...(persisted as object) }) as S);
  const startUp = options.onRehydrateStorage;
  store.persist.setOptions({
    merge: (persisted: unknown, current: S) => {
      const merged = merge(persisted, current);
      if (!reading.get(name) || !keep.length) return merged;
      return { ...merged, ...Object.fromEntries(keep.map(key => [key, current[key]])) } as S;
    },
    onRehydrateStorage: (state: S) => (reading.get(name) ? undefined : startUp?.(state)),
  });
  followed.set(name, () => {
    reading.set(name, (reading.get(name) || 0) + 1);
    const done = () => { const left = (reading.get(name) || 1) - 1; if (left) reading.set(name, left); else reading.delete(name); };
    try { void Promise.resolve(store.persist.rehydrate()).catch(() => undefined).finally(done); } catch { done(); }
  });
  if (!listening) { listening = true; window.addEventListener('storage', onStorage); }
}

/** For tests: the stores followed, by storage name. */
export const followedStoreNames = () => [...followed.keys()];
