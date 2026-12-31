import { markStorageFull, markStorageOk } from './storageHealth';

type PersistedValueCompactor = (value: unknown) => unknown;

type ReusableProjection = { identity: symbol; release: () => void };

export interface LazySerializedStorage {
  /** The producer must capture an immutable JSON-safe snapshot. */
  setItemLazy: (name: string, serialize: () => string, reuse?: ReusableProjection) => void;
  /** Flush one pending key or every key at an explicit durability boundary. */
  flushPending: (name?: string) => void;
}

function isQuotaError(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: string; code?: number; message?: string };
  return candidate.name === 'QuotaExceededError'
    || candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || candidate.code === 22
    || candidate.code === 1014
    || /quota.*exceed|storage.*full/i.test(String(candidate.message || ''));
}

function tryCompactSerializedValue(value: string, compact?: PersistedValueCompactor) {
  if (!compact) return value;
  try {
    return JSON.stringify(compact(JSON.parse(value)));
  } catch {
    return value;
  }
}

/** `setItem` never throws for a full device; `write` says whether the value is kept. */
type WriteResult = 'written' | 'trimmed' | 'failed';
type QuotaSafeStorage = Storage & {
  write: (name: string, value: string) => boolean;
  writeResult: (name: string, value: string) => WriteResult;
  hasStored: (name: string) => boolean;
};

export function createQuotaSafeStorage(compact?: PersistedValueCompactor): QuotaSafeStorage {
  const memory = new Map<string, string>();
  const fallbackStorage: Storage = {
    get length() {
      return memory.size;
    },
    clear: () => memory.clear(),
    key: (index: number) => Array.from(memory.keys())[index] ?? null,
    getItem: (name: string) => memory.get(name) ?? null,
    removeItem: (name: string) => {
      memory.delete(name);
    },
    setItem: (name: string, value: string) => {
      memory.set(name, value);
    },
  };
  const storage = typeof window !== 'undefined' ? window.localStorage : fallbackStorage;

  return {
    get length() {
      return storage.length;
    },
    clear: () => storage.clear(),
    key: (index: number) => storage.key(index),
    getItem: (name: string) => {
      const value = storage.getItem(name);
      if (!value) return value;
      // Hydration may consume a compacted view, but reads must remain side-effect
      // free. Zustand will persist the compacted state on the next real update.
      return tryCompactSerializedValue(value, compact);
    },
    removeItem: (name: string) => storage.removeItem(name),
    setItem: (name: string, value: string) => { write(name, value); },
    write: (name, value) => write(name, value) !== 'failed',
    writeResult: write,
    hasStored: name => storage.getItem(name) !== null,
  };

  function write(name: string, value: string): WriteResult {
      const compacted = tryCompactSerializedValue(value, compact);

      try {
        storage.setItem(name, compacted);
        markStorageOk(name);
        return 'written';
      } catch (error) {
        if (!isQuotaError(error)) throw error;
      }

      let emergencyCompacted: string | null = null;
      try {
        const parsed = JSON.parse(compacted);
        if (parsed && typeof parsed === 'object' && 'state' in parsed && parsed.state && typeof parsed.state === 'object') {
          // Emergency shed: only blank bulky cache-style fields the store
          // actually has. Never inject fields into stores that lack them and
          // never touch primary data collections.
          const fallbackState: Record<string, unknown> = { ...(parsed.state as Record<string, unknown>) };
          let shedAnything = false;
          for (const cacheField of ['events', 'entries'] as const) {
            if (Array.isArray(fallbackState[cacheField]) && (fallbackState[cacheField] as unknown[]).length > 0) {
              fallbackState[cacheField] = [];
              shedAnything = true;
            }
          }
          if ('lastFetched' in fallbackState && fallbackState.lastFetched != null) {
            fallbackState.lastFetched = null;
            shedAnything = true;
          }
          if (shedAnything) {
            emergencyCompacted = JSON.stringify({ ...parsed, state: fallbackState });
          }
        }
      } catch {
        // The original serialized snapshot remains the only safe candidate.
      }

      if (emergencyCompacted && emergencyCompacted !== compacted) {
        try {
          storage.setItem(name, emergencyCompacted);
          console.warn(`Storage quota exceeded for "${name}"; shed cached events/entries to keep primary data.`);
          markStorageOk(name);
          return 'trimmed';
        } catch (error) {
          if (!isQuotaError(error)) throw error;
        }
      }

      // Never remove the prior value to make room for a larger replacement. A
      // failed write must leave the last known-good durable snapshot intact.
      const retained = storage.getItem(name) != null;
      console.warn(
        retained
          ? `Storage quota exceeded for "${name}"; retained the last persisted snapshot.`
          : `Storage quota exceeded for "${name}"; the new snapshot could not be persisted.`,
      );
      markStorageFull(name);
      return 'failed';
  }
}

export function createDebouncedQuotaSafeStorage(
  compact?: PersistedValueCompactor,
  debounceMs = 750,
): Storage & LazySerializedStorage {
  const base = createQuotaSafeStorage(compact);
  type LazyWrite = { serialize: () => string; reuse?: ReusableProjection };
  const pending = new Map<string, string | LazyWrite>();
  // Opt-in identities are tiny tokens and are removed with their storage key.
  const lastWritten = new Map<string, symbol>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const activeFlushes = new Map<string, { superseded: boolean }>();
  const supersedeFlush = (name: string) => {
    const active = activeFlushes.get(name);
    if (active) active.superseded = true;
  };

  const flushKey = (name: string) => {
    if (activeFlushes.has(name)) return;
    const value = pending.get(name);
    if (value === undefined) return;
    const timer = timers.get(name);
    if (timer) clearTimeout(timer);
    timers.delete(name);
    const active = { superseded: false };
    activeFlushes.set(name, active);
    try {
      const reuse = typeof value === 'string' ? undefined : value.reuse;
      if (reuse && lastWritten.get(name) === reuse.identity) {
        // Check storage at the original debounce boundary, not on each input.
        // A missing or inaccessible key must still take the normal write path.
        let retained = false;
        try { retained = base.hasStored(name); } catch { /* retry the write */ }
        if (retained && !active.superseded) {
          pending.delete(name);
          reuse.release();
          return;
        }
      }
      const serialized = typeof value === 'string' ? value : value.serialize();
      // A serializer can synchronously replace/remove this key. Its newer
      // owner wins, just as it does during a reentrant backing-storage call.
      if (active.superseded) return;
      // Delete before the backing call so a reentrant newer write survives.
      pending.delete(name);
      // A full device keeps the newest value here: the next change, or leaving the page, tries it again.
      const result = base.writeResult(name, serialized);
      if (result === 'written' && reuse && !active.superseded) lastWritten.set(name, reuse.identity);
      else lastWritten.delete(name);
      if (result === 'failed' && !active.superseded && !pending.has(name)) pending.set(name, value);
    } catch (error) {
      if (active.superseded) return;
      lastWritten.delete(name);
      // A deferred serializer/storage failure must not crash a timer handler or
      // discard the latest pending snapshot. Lifecycle/new writes can retry.
      if (!pending.has(name)) pending.set(name, value);
      console.warn(`Unable to persist "${name}"; retained the pending snapshot for retry.`, error instanceof Error ? error.name : 'StorageError');
    } finally {
      activeFlushes.delete(name);
    }
  };

  const flushAll = () => {
    Array.from(pending.keys()).forEach((name) => flushKey(name));
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushAll);
    window.addEventListener('beforeunload', flushAll);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushAll();
    });
  }

  return {
    get length() {
      return base.length;
    },
    clear: () => {
      activeFlushes.forEach(active => { active.superseded = true; });
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      pending.clear();
      lastWritten.clear();
      base.clear();
    },
    key: (index: number) => base.key(index),
    getItem: (name: string) => {
      const value = pending.get(name);
      if (typeof value === 'object' && value.reuse && !activeFlushes.has(name)
          && lastWritten.get(name) === value.reuse.identity) {
        // An already committed projection is not an unsaved local change.
        // A cross-window rehydrate must see the current durable value if
        // there is one, rather than replaying the redundant pending write.
        let stored: string | null = null;
        try { stored = base.getItem(name); } catch { /* keep pending recovery */ }
        if (stored !== null && pending.get(name) === value) {
          const timer = timers.get(name);
          if (timer) clearTimeout(timer);
          timers.delete(name);
          pending.delete(name);
          lastWritten.delete(name);
          value.reuse.release();
          return stored;
        }
      }
      if (value !== undefined) return typeof value === 'string' ? value : value.serialize();
      return base.getItem(name);
    },
    removeItem: (name: string) => {
      supersedeFlush(name);
      const timer = timers.get(name);
      if (timer) clearTimeout(timer);
      timers.delete(name);
      pending.delete(name);
      lastWritten.delete(name);
      base.removeItem(name);
    },
    setItem: (name: string, value: string) => {
      supersedeFlush(name);
      pending.set(name, value);
      const existingTimer = timers.get(name);
      if (existingTimer) clearTimeout(existingTimer);
      timers.set(name, setTimeout(() => flushKey(name), debounceMs));
    },
    setItemLazy: (name, serialize, reuse) => {
      // Unchanged transient updates neither encode again nor postpone the
      // already scheduled durable flush indefinitely during window dragging.
      const existing = pending.get(name);
      if (typeof existing === 'object' && existing.serialize === serialize && timers.has(name)) return;
      supersedeFlush(name);
      pending.set(name, { serialize, reuse });
      const existingTimer = timers.get(name);
      if (existingTimer) clearTimeout(existingTimer);
      timers.set(name, setTimeout(() => flushKey(name), debounceMs));
    },
    flushPending: (name) => {
      if (name) flushKey(name);
      else flushAll();
    },
  };
}
