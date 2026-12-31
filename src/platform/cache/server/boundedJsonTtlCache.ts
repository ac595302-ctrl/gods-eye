export type BoundedJsonTtlCachePolicy = {
  maxEntries: number;
  maxBytes: number;
};

type CacheEntry<T> = {
  expiresAt: number;
  /** When the value was stored, so a caller can refuse a read older than it accepts (a forced feed refresh). */
  storedAt: number;
  value: T;
  bytes: number;
};

const encodedBytes = (value: unknown) => {
  try {
    const encoded = JSON.stringify(value, (_key, item) => item instanceof Map ? { map: [...item.entries()] }
      : item instanceof Set ? { set: [...item.values()] }
      : item instanceof ArrayBuffer ? { retainedByteLength: item.byteLength, bytes: new Uint8Array(item) } : item);
    return Buffer.byteLength(encoded === undefined ? String(value ?? '') : encoded, 'utf8');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
};

/**
 * Process-local JSON cache with one owner for expiry, LRU order, count and
 * retained-byte accounting. Values that cannot be measured are deliberately
 * not retained; callers still receive the freshly loaded value.
 */
export class BoundedJsonTtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private retainedBytes = 0;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly policy: BoundedJsonTtlCachePolicy,
    private readonly now: () => number = () => Date.now(),
    private readonly measure: (key: string, value: T) => number = (key, value) => encodedBytes([key, value]),
  ) {
    if (!Number.isSafeInteger(policy.maxEntries) || policy.maxEntries < 1) {
      throw new Error('Bounded JSON cache maxEntries must be a positive integer.');
    }
    if (!Number.isSafeInteger(policy.maxBytes) || policy.maxBytes < 1) {
      throw new Error('Bounded JSON cache maxBytes must be a positive integer.');
    }
  }

  /** `storedAfter` treats an older value as missing (it stays until a newer value replaces it or it expires). */
  get(key: string, options: { storedAfter?: number } = {}): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.delete(key);
      return undefined;
    }
    if (options.storedAfter !== undefined && entry.storedAt < options.storedAfter) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): boolean {
    this.delete(key);
    let bytes: number;
    try { bytes = this.measure(key, value); } catch { return false; }
    if (!Number.isFinite(bytes) || bytes < 0 || bytes > this.policy.maxBytes || !Number.isFinite(ttlMs) || ttlMs <= 0) return false;

    this.pruneExpired();
    const storedAt = this.now();
    this.entries.set(key, { value, bytes, storedAt, expiresAt: storedAt + ttlMs });
    this.retainedBytes += bytes;
    this.enforceLimits();
    this.scheduleExpiry();
    return this.entries.has(key);
  }

  delete(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.retainedBytes = Math.max(0, this.retainedBytes - entry.bytes);
    this.scheduleExpiry();
    return true;
  }

  clear() {
    this.entries.clear();
    this.retainedBytes = 0;
    clearTimeout(this.expiryTimer); this.expiryTimer = undefined;
  }

  stats() {
    this.pruneExpired();
    return { entries: this.entries.size, bytes: this.retainedBytes };
  }

  private pruneExpired() {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.delete(key);
    }
  }

  private enforceLimits() {
    while (this.entries.size > this.policy.maxEntries || this.retainedBytes > this.policy.maxBytes) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      this.delete(oldestKey);
    }
  }

  /** One deadline owner, not a perpetual polling interval. Empty caches rest. */
  private scheduleExpiry() {
    clearTimeout(this.expiryTimer); this.expiryTimer = undefined;
    if (!this.entries.size) return;
    let next = Infinity;
    for (const entry of this.entries.values()) next = Math.min(next, entry.expiresAt);
    this.expiryTimer = setTimeout(() => { this.expiryTimer = undefined; this.pruneExpired(); this.scheduleExpiry(); }, Math.max(1, Math.min(2147483647, next - this.now())));
    this.expiryTimer.unref?.();
  }
}
