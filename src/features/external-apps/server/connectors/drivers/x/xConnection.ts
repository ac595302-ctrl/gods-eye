import type { StoredOAuthToken } from '../../../oauth/oauthTokenStore';
import type { ProviderConnectionSnapshot } from '../../types';

/** X's existing connection generation is OAuth connectedAt; token refresh does not change it. */
export function xConnectionSnapshot(token: StoredOAuthToken | undefined): ProviderConnectionSnapshot | null {
  const accountId = String(token?.accountId || '').trim();
  if (!token?.accessToken || !Number.isSafeInteger(token.connectedAt) || token.connectedAt <= 0
    || !/^\d{1,30}$/.test(accountId)) return null;
  return {
    accountId,
    generation: String(token.connectedAt),
    scopes: Array.from(new Set(String(token.scope || '').split(/\s+/).filter(Boolean))),
  };
}
