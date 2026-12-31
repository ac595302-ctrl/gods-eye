import crypto from 'node:crypto';
import type { OAuthProvider, StoredOAuthToken } from './oauthTokenStore';

/** Share one refresh for one exact token generation without blocking a later reconnect. */
export class OAuthRefreshFlights {
  private readonly active = new Map<string, Promise<StoredOAuthToken>>();

  run(provider: OAuthProvider, token: StoredOAuthToken, refresh: (token: StoredOAuthToken) => Promise<StoredOAuthToken>) {
    const key = crypto.createHash('sha256')
      .update(JSON.stringify([provider, token.connectedAt, token.accessToken, token.refreshToken ?? '']))
      .digest('hex');
    const current = this.active.get(key);
    if (current) return current;
    const pending = Promise.resolve().then(() => refresh(token));
    this.active.set(key, pending);
    // Observe both outcomes. A failed refresh must not poison later requests.
    void pending.then(
      () => { if (this.active.get(key) === pending) this.active.delete(key); },
      () => { if (this.active.get(key) === pending) this.active.delete(key); },
    );
    return pending;
  }
}
