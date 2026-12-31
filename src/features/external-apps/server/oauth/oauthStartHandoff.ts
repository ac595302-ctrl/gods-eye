import { randomBytes } from 'node:crypto';

const HANDOFF_TTL_MS = 60_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** A one-use, short-lived proof for the browser's redirect to the callback host.
 * Fetch Metadata often drops Sec-Fetch-User on that second navigation.
 */
export class OAuthStartHandoff {
  private readonly pending = new Map<string, { callbackOrigin: string; targetOrigin: string; expiresAt: number }>();
  constructor(private readonly now = Date.now, private readonly maxEntries = 128) {}

  issue(callbackOrigin: string, targetOrigin: string): string {
    this.sweep();
    if (this.pending.size >= this.maxEntries) throw new Error('Too many pending OAuth handoffs');
    const token = randomBytes(32).toString('base64url');
    this.pending.set(token, { callbackOrigin, targetOrigin, expiresAt: this.now() + HANDOFF_TTL_MS });
    return token;
  }

  consume(token: unknown, callbackOrigin: string, targetOrigin: string): boolean {
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return false;
    const entry = this.pending.get(token);
    if (!entry) return false;
    this.pending.delete(token);
    return entry.expiresAt > this.now() && entry.callbackOrigin === callbackOrigin && entry.targetOrigin === targetOrigin;
  }

  private sweep() {
    for (const [token, entry] of this.pending) if (entry.expiresAt <= this.now()) this.pending.delete(token);
  }
}
