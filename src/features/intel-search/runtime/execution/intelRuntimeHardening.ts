export type TimedCacheEntry<T> = { expiresAt: number; payload: T };

function abortError(signal?: AbortSignal) {
  if (signal?.reason instanceof Error) return signal.reason;
  return new DOMException('Operation aborted', 'AbortError');
}

export function throwIfRuntimeAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError(signal);
}

export function getFreshTimedCacheEntry<T>(
  cache: Map<string, TimedCacheEntry<T>>,
  key: string,
  now = Date.now(),
) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= now) {
    cache.delete(key);
    return undefined;
  }
  // Refresh insertion order so the size bound behaves as a small LRU.
  cache.delete(key);
  cache.set(key, entry);
  return entry;
}

export function setBoundedTimedCacheEntry<T>(
  cache: Map<string, TimedCacheEntry<T>>,
  key: string,
  entry: TimedCacheEntry<T>,
  maxEntries: number,
  now = Date.now(),
) {
  for (const [candidateKey, candidate] of cache) {
    if (candidate.expiresAt <= now) cache.delete(candidateKey);
  }
  cache.delete(key);
  cache.set(key, entry);
  const boundedMaximum = Math.max(1, Math.floor(maxEntries));
  while (cache.size > boundedMaximum) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}
