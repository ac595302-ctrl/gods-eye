import type { StoredOAuthToken } from '../../../oauth/oauthTokenStore';
import type { ProviderConnectionSnapshot } from '../../types';

export function redditScopes(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return Array.from(new Set(raw.split(/[\s,]+/).map((scope) => scope.trim()).filter(Boolean)));
}

/** Reddit's opaque account id and OAuth connectedAt bind gateway grants to one connection. */
export function redditConnectionSnapshot(token: StoredOAuthToken | undefined): ProviderConnectionSnapshot | null {
  const accountId = String(token?.accountId || '').trim();
  if (!token?.accessToken || !Number.isSafeInteger(token.connectedAt) || token.connectedAt <= 0
    || !accountId || accountId.length > 64) return null;
  return {
    accountId,
    generation: String(token.connectedAt),
    scopes: redditScopes(token.scope),
  };
}
