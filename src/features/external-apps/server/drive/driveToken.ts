import { OAuthRefreshFlights } from '../oauth/oauthRefreshFlights';
import { oauthTokenStore, type OAuthTokenStore, type StoredOAuthToken } from '../oauth/oauthTokenStore';
import { DRIVE_BACKUP_SCOPE } from './driveApi';
import { DriveError } from './driveUpload';

/** The Google Drive backup connection: its own token generation, refresh and disconnect. `provider` names another one with
 * the same narrow scope: the files a person opens in Report Studio (account-files/), which may be in another account. */
export function createDriveTokenOwner(input: { provider?: 'google-drive' | 'google-files'; getEnv(...names: string[]): string | undefined; store?: OAuthTokenStore; fetcher?: typeof fetch; now?: () => number }) {
  const provider = input.provider ?? 'google-drive', store = input.store || oauthTokenStore;
  const fetcher = input.fetcher || fetch;
  const flights = new OAuthRefreshFlights();
  const now = input.now ?? Date.now;
  const current = () => store.read()[provider];

  async function refresh(token: StoredOAuthToken) {
    if (!token.refreshToken) throw new DriveError('Google Drive did not grant offline access. Reconnect Google Drive.', 401, 'unauthorized');
    const clientId = input.getEnv('VITE_GOOGLE_CLIENT_ID'), clientSecret = input.getEnv('GOOGLE_CLIENT_SECRET');
    if (!clientId || !clientSecret) throw new DriveError('Google sign-in is not set up in this app (missing Google client ID or secret).', 0, 'not_configured');
    const response = await fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: token.refreshToken, grant_type: 'refresh_token' }),
    });
    const data = await response.json().catch(() => ({})) as Record<string, any>;
    if (!response.ok) {
      if (data.error === 'invalid_grant') throw new DriveError('Google Drive access was removed or expired. Reconnect Google Drive.', 401, 'unauthorized');
      throw new DriveError(`Google sign-in refresh failed: ${data.error_description || data.error || response.status}`, response.status);
    }
    const next = store.updateIfCurrent(provider, token, {
      accessToken: data.access_token,
      expiresAt: now() + Math.max(60, Number(data.expires_in) || 3600) * 1000,
      scope: data.scope || token.scope,
      tokenType: data.token_type || token.tokenType,
    });
    if (!next) throw new DriveError('The Google Drive connection changed during refresh. Retry.');
    return next;
  }

  return {
    current,
    /** A token valid for at least `minimumMs` more (an upload must not expire mid-way). */
    async valid(minimumMs = 10 * 60_000) {
      const token = current();
      if (!token?.accessToken) throw new DriveError('Google Drive is not connected.', 401, 'not_connected');
      if (!token.expiresAt || token.expiresAt - now() < minimumMs) return flights.run(provider, token, refresh);
      return token;
    },
    hasBackupScope(token = current()) { return Boolean(token?.scope?.split(/\s+/).includes(DRIVE_BACKUP_SCOPE)); },
    save(token: StoredOAuthToken) { return store.saveNewConnection(provider, token); },
    update(token: StoredOAuthToken, patch: Partial<StoredOAuthToken>) { return store.updateIfCurrent(provider, token, patch); },
    clear() { store.clear(provider); },
  };
}
export type DriveTokenOwner = ReturnType<typeof createDriveTokenOwner>;
