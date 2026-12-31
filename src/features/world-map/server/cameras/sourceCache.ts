import { BoundedRetentionCache } from '../../../../platform/cache/server/boundedRetentionCache';
import { SharedNewsRequests } from '../../../global-feed/server/ingestion/cache/sharedNewsRequests';

/** Public inventory only. Key by upstream identity, not the selected borough. */
export class TrafficCameraSourceCache {
  private readonly retained: BoundedRetentionCache<{ expiresAt: number; payload: unknown }>;
  private readonly requests = new SharedNewsRequests();
  private generation = 0;
  constructor(private readonly now = Date.now) {
    this.retained = new BoundedRetentionCache({ maxEntries: 32, maxBytes: 4 * 1024 * 1024 }, value => value.expiresAt, now);
  }

  async read<T>(key: string, load: (signal: AbortSignal) => Promise<T>, ttlMs = 5 * 60_000): Promise<T> {
    const cached = this.retained.get(key);
    if (cached) return cached.payload as T;
    const generation = this.generation;
    return this.requests.run(`${generation}:${key}`, async signal => {
      const payload = await load(signal);
      signal.throwIfAborted();
      if (generation === this.generation) this.retained.set(key, { expiresAt: this.now() + ttlMs, payload });
      // Oversized payloads are returned intact; retention is not a result cap.
      return payload;
    });
  }

  clear() { this.generation += 1; this.retained.clear(); }
  stats() { return this.retained.stats(); }
}
