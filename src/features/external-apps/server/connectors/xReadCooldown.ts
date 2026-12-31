import { ConnectorStore } from './connectorStore';
import { ConnectorError } from './types';
import type { XReadCooldown } from './xReadHost';

const DEFAULT_COOLDOWN_MS = 5 * 60_000;
const MAX_COOLDOWN_MS = 60 * 60_000;
const MIN_COOLDOWN_MS = 1_000;

export type XReadCapability = 'x.read' | 'x.following';

/**
 * One SQLite-backed X read policy/cooldown owner shared by the old HTTP routes
 * and the new ConnectorGateway host. Provider 429s survive server restarts.
 */
export class DurableXReadCooldownOwner implements XReadCooldown {
  constructor(
    private readonly store: ConnectorStore,
    private readonly now: () => number = Date.now,
  ) {}

  assertEnabled(capability: XReadCapability = 'x.read') {
    if (!this.store.isCapabilityEnabled('x', capability)) {
      throw new ConnectorError('capability_disabled', 'X reads are disabled by the operator. Enable X reads in connector settings.');
    }
  }

  assertReady() {
    const remainingMs = this.store.getXReadCooldownUntil() - this.now();
    if (remainingMs > 0) {
      throw new ConnectorError('rate_limited', 'X reads are cooling down after a provider rate limit.', {
        retryAfterMs: Math.min(remainingMs, MAX_COOLDOWN_MS),
      });
    }
  }

  recordRateLimit(retryAfterMs?: number) {
    const requestedMs = Number.isFinite(retryAfterMs) && Number(retryAfterMs) > 0
      ? Math.ceil(Number(retryAfterMs))
      : DEFAULT_COOLDOWN_MS;
    const delayMs = Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, requestedMs));
    const deadline = this.now() + delayMs;
    if (!Number.isSafeInteger(deadline)) throw new Error('X read cooldown deadline is outside the safe integer range.');
    this.store.extendXReadCooldownUntil(deadline, new Date(this.now()).toISOString());
  }
}
