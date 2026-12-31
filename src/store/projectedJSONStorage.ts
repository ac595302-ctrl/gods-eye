import { createJSONStorage, type PersistStorage, type StateStorage, type StorageValue } from 'zustand/middleware';
import type { LazySerializedStorage } from './safeStorage';

export const MAX_PROJECTED_JSON_CACHE_CHARS = 512 * 1024;

/** Deferred serialization when supported, otherwise bounded one-entry reuse.
 * Writes reach the backing adapter: failed writes can retry, and lifecycle
 * flushing/compaction remain its authority. Opted-in immutable projections
 * can reuse an exact previous commit when the key is still retained.
 * `project` bounds the snapshot when it is encoded, not on each update: a store that changes forty times before the
 * deferred write is compacted once (19 Dec 2026).
 */
export function createProjectedJSONStorage<S>(
  getStorage: () => StateStorage,
  project: (value: StorageValue<S>) => unknown = value => value,
  options: { reuseRetainedProjection?: boolean } = {},
): PersistStorage<S> | undefined {
  let backing: StateStorage | undefined;
  const delegate = createJSONStorage<S>(() => {
    backing = getStorage();
    return backing;
  });
  if (!delegate || !backing) return undefined;
  const storage = backing;
  const lazy = 'setItemLazy' in storage && typeof storage.setItemLazy === 'function'
    ? storage as StateStorage & LazySerializedStorage
    : undefined;
  let cached: { name: string; state: S; version: number | undefined; serialized: string } | undefined;
  let pendingProjection: { name: string; state: S; version: number | undefined; serialize: () => string; release: () => void } | undefined;
  // The token is stable only for the current immutable projection. A weak
  // reference avoids extending the lifetime of even an oversized snapshot.
  let previous: { name: string; state: WeakRef<object>; version: number | undefined; identity: symbol } | undefined;
  return {
    getItem: (name) => {
      cached = undefined;
      previous = undefined;
      pendingProjection = undefined;
      return delegate.getItem(name);
    },
    removeItem: (name) => {
      if (cached?.name === name) cached = undefined;
      if (previous?.name === name) previous = undefined;
      if (pendingProjection?.name === name) pendingProjection = undefined;
      return delegate.removeItem(name);
    },
    setItem: (name, value: StorageValue<S>) => {
      if (lazy) {
        let identity: symbol | undefined;
        if (options.reuseRetainedProjection && typeof WeakRef === 'function' && value.state && typeof value.state === 'object') {
          if (previous?.name !== name || previous.state.deref() !== value.state || previous.version !== value.version) {
            previous = { name, state: new WeakRef(value.state), version: value.version, identity: Symbol() };
          }
          identity = previous.identity;
        }
        if (!pendingProjection || pendingProjection.name !== name || pendingProjection.state !== value.state || pendingProjection.version !== value.version) {
          // Retain only the current durable projection, never the transient
          // whole-store root or an additional large serialized representation.
          const snapshot = { state: value.state, version: value.version };
          const release = () => {
            if (pendingProjection?.serialize === serialize) pendingProjection = undefined;
          };
          const serialize = () => {
            try {
              return JSON.stringify(project(snapshot));
            } finally {
              // The backing queue owns any failed-write retry. This adapter
              // must not pin a canceled snapshot when serialization throws.
              // Preserve a newer projection created reentrantly by toJSON.
              release();
            }
          };
          pendingProjection = { name, state: value.state, version: value.version, serialize, release };
        }
        return lazy.setItemLazy(name, pendingProjection.serialize, identity ? { identity, release: pendingProjection.release } : undefined);
      }
      if (!cached || cached.name !== name || cached.state !== value.state || cached.version !== value.version) {
        const serialized = JSON.stringify(project(value));
        if (serialized.length > MAX_PROJECTED_JSON_CACHE_CHARS) {
          cached = undefined;
          return storage.setItem(name, serialized);
        }
        cached = { name, state: value.state, version: value.version, serialized };
      }
      return storage.setItem(name, cached.serialized);
    },
  };
}
