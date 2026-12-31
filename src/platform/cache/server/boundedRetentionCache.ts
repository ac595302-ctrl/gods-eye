import { BoundedJsonTtlCache } from './boundedJsonTtlCache';

/** Map-compatible cache facade. Fresh values remain exact objects, including Map members. */
export class BoundedRetentionCache<T> {
  private readonly cache: BoundedJsonTtlCache<T>;
  constructor(
    policy: { maxEntries: number; maxBytes: number },
    private readonly expiresAt: (value: T) => number,
    private readonly now: () => number = Date.now,
  ) {
    this.cache = new BoundedJsonTtlCache<T>(policy, now, (key, value) => {
      // Accounting only: never replace/serialize the value exposed to callers.
      return Buffer.byteLength(JSON.stringify([key, value], (_key, item) =>
        item instanceof Map ? [...item.entries()] : item instanceof Set ? [...item.values()] : item), 'utf8');
    });
  }
  get(key: string) { return this.cache.get(key); }
  set(key: string, value: T) {
    this.cache.set(key, value, this.expiresAt(value) - this.now());
    return this;
  }
  delete(key: string) { return this.cache.delete(key); }
  clear() { this.cache.clear(); }
  get size() { return this.cache.stats().entries; }
  stats() { return this.cache.stats(); }
}
