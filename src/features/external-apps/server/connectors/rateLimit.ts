import type { OperationKind } from './types';

export interface ConnectorRateLimitPolicy {
  limit: number;
  windowMs: number;
}

export interface ConnectorRateLimiterOptions {
  maxBuckets?: number;
  read?: ConnectorRateLimitPolicy;
  write?: ConnectorRateLimitPolicy;
}

type Bucket = { windowStartMs: number; windowMs: number; count: number };

const DEFAULT_READ_POLICY = { limit: 60, windowMs: 60_000 };
const DEFAULT_WRITE_POLICY = { limit: 10, windowMs: 60_000 };

/** Bounded, process-local fixed-window limiter; consumption is synchronous before driver calls. */
export class ConnectorRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly maxBuckets: number;
  private readonly policies: Record<OperationKind, ConnectorRateLimitPolicy>;

  constructor(options: ConnectorRateLimiterOptions = {}) {
    const maxBuckets = options.maxBuckets ?? 512;
    if (!Number.isSafeInteger(maxBuckets) || maxBuckets < 1) throw new Error('Connector rate-limit bucket capacity must be a positive integer.');
    this.maxBuckets = maxBuckets;
    this.policies = {
      read: this.validatePolicy(options.read ?? DEFAULT_READ_POLICY),
      write: this.validatePolicy(options.write ?? DEFAULT_WRITE_POLICY),
    };
  }

  consume(key: string, kind: OperationKind, nowMs: number): { allowed: true } | { allowed: false; retryAfterMs: number } {
    const policy = this.policies[kind];
    for (const [bucketKey, bucketValue] of this.buckets) {
      if (nowMs >= bucketValue.windowStartMs + bucketValue.windowMs) this.buckets.delete(bucketKey);
    }
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= this.maxBuckets) {
        const firstExpiry = Math.min(...[...this.buckets.values()].map((value) => value.windowStartMs + value.windowMs));
        return { allowed: false, retryAfterMs: Math.max(1, firstExpiry - nowMs) };
      }
      bucket = { windowStartMs: nowMs, windowMs: policy.windowMs, count: 0 };
      this.buckets.set(key, bucket);
    } else if (nowMs >= bucket.windowStartMs + bucket.windowMs) {
      bucket.windowStartMs = nowMs;
      bucket.windowMs = policy.windowMs;
      bucket.count = 0;
    }
    if (bucket.count >= policy.limit) {
      return { allowed: false, retryAfterMs: Math.max(1, bucket.windowStartMs + bucket.windowMs - nowMs) };
    }
    bucket.count += 1;
    return { allowed: true };
  }

  get trackedBucketCount() {
    return this.buckets.size;
  }

  private validatePolicy(policy: ConnectorRateLimitPolicy): ConnectorRateLimitPolicy {
    if (!Number.isSafeInteger(policy.limit) || policy.limit < 1 || !Number.isSafeInteger(policy.windowMs) || policy.windowMs < 1) {
      throw new Error('Connector rate-limit policies require positive integer limits and windows.');
    }
    return policy;
  }

}
