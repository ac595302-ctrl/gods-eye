import { createHash } from 'node:crypto';
import type { StoredOAuthToken } from '../../../oauth/oauthTokenStore';
import type { ProviderConnectionSnapshot } from '../../types';

/** A write cannot be proposed until the Gmail account has a verified profile address. */
export function gmailConnectionSnapshot(token: StoredOAuthToken | undefined): ProviderConnectionSnapshot | null {
  const accountId = String(token?.accountEmail || '').trim().toLowerCase();
  if (!token?.accessToken || !Number.isSafeInteger(token.connectedAt) || token.connectedAt <= 0
    || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(accountId)) return null;
  return {
    accountId,
    generation: String(token.connectedAt),
    scopes: Array.from(new Set(String(token.scope || '').split(/\s+/).filter(Boolean))),
  };
}

// Composing new mail is independent of the inbox switches and read scopes.
export function gmailWriteOwner(connection: ProviderConnectionSnapshot | null) {
  if (!connection) return undefined;
  return createHash('sha256').update(JSON.stringify(['gmail-write-v1', connection.accountId, connection.generation])).digest('hex');
}

/** Stable through token refresh. A reconnect or a change to either read grant retires old selections. */
export function gmailMailboxKey(connection: ProviderConnectionSnapshot | null, revision: string | null) {
  if (!connection || !revision || !connection.scopes.some(scope =>
    ['https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/gmail.modify','https://mail.google.com/'].includes(scope))) return undefined;
  return createHash('sha256').update(JSON.stringify(['gmail-read-v1', connection.accountId,
    connection.generation, [...connection.scopes].sort(), revision])).digest('hex');
}
