import type { AccountProvider } from '../../../../platform/studio/originals/shared/accountContract';
import { createDriveTokenOwner } from '../drive/driveToken';
import { DriveError } from '../drive/driveUpload';
import { DRIVE_BACKUP_SCOPE } from '../drive/driveApi';
import { OAuthRefreshFlights } from '../oauth/oauthRefreshFlights';
import { oauthTokenStore, type OAuthTokenStore, type StoredOAuthToken } from '../oauth/oauthTokenStore';
import { AccountError, type AccountToken } from './accountCalls';

/** The sign-ins to the two accounts that hold files (22 Dec 2026). The tokens are kept where the app keeps its other
 * connection keys (sealed, oauth-tokens.json), never in Memory, a log, a backup or an answer to the window. */
export const GOOGLE_FILES_SCOPE = DRIVE_BACKUP_SCOPE;
/** Microsoft has no right for single files that a person can give to an app like this one (the “selected files” rights
 * need an administrator), so this is the narrowest that can save a file back. */
export const MICROSOFT_FILES_SCOPE = 'Files.ReadWrite offline_access';
export const MICROSOFT_SIGN_IN = 'https://login.microsoftonline.com/common/oauth2/v2.0';

type Answer = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; token_type?: string; error?: string; error_description?: string };
export type AccountTokens = {
  configured(): boolean; current(): StoredOAuthToken | undefined; token: AccountToken;
  /** Swaps the word the browser brought back for the sign-in, and keeps it. */
  exchange(code: string, redirectUri: string, verifier: string): Promise<StoredOAuthToken>;
  update(token: StoredOAuthToken, patch: Partial<StoredOAuthToken>): StoredOAuthToken | null;
  clear(): void;
};
type Input = { getEnv(...names: string[]): string | undefined; store?: OAuthTokenStore; fetcher?: typeof fetch; now?: () => number };

const offline = (name: string) => new AccountError('offline', `There is no connection to ${name} now. Your work is kept in this app. Save again when you are online.`);
const signIn = (name: string) => new AccountError('sign_in', `Sign in to ${name} again, then save. Your work is kept in this app.`);
/** The app's own ID was refused: no new sign-in puts that right. */
const refusedId = (error: string | undefined, maker: string) => { if (error === 'invalid_client' || error === 'unauthorized_client') throw new AccountError('not_set_up', `${maker} does not accept this app’s client ID. Check it in Settings, Connection keys.`); };
/** One question to a sign-in server. `error` in the answer is for the caller; no answer means there is no connection. */
async function ask(fetcher: typeof fetch, url: string, form: Record<string, string>, name: string): Promise<Answer> {
  let response: Response;
  try { response = await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(30_000) }); } catch { throw offline(name); }
  const answer = await response.json().catch(() => ({})) as Answer;
  if (response.status >= 500 || response.status === 429) throw offline(name);
  return response.ok ? answer : { error: answer.error || String(response.status), error_description: answer.error_description };
}
const kept = (answer: Answer, now: number): StoredOAuthToken => ({ accessToken: answer.access_token!, refreshToken: answer.refresh_token, expiresAt: now + Math.max(60, Number(answer.expires_in) || 3600) * 1000, scope: answer.scope, tokenType: answer.token_type, connectedAt: now });

export function googleFileTokens(input: Input): AccountTokens {
  const owner = createDriveTokenOwner({ ...input, provider: 'google-files' }), now = input.now ?? Date.now, name = 'Google Drive';
  const ids = () => ({ id: input.getEnv('VITE_GOOGLE_CLIENT_ID') || '', secret: input.getEnv('GOOGLE_CLIENT_SECRET') || '' });
  return {
    configured: () => { const { id, secret } = ids(); return Boolean(id && secret); },
    current: owner.current, update: owner.update, clear: owner.clear,
    async token({ fresh }) {
      try { return (await owner.valid(fresh ? Infinity : 5 * 60_000)).accessToken; }
      catch (error) {
        if (error instanceof DriveError && (error.reason === 'unauthorized' || error.reason === 'not_connected')) throw signIn(name);
        if (error instanceof DriveError && error.reason === 'not_configured') throw new AccountError('not_set_up', error.message);
        if (error instanceof DriveError && error.status >= 400 && error.status < 500) throw signIn(name);
        throw offline(name);
      }
    },
    async exchange(code, redirectUri, verifier) {
      const { id, secret } = ids(), answer = await ask(input.fetcher ?? fetch, 'https://oauth2.googleapis.com/token', { client_id: id, client_secret: secret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri }, name);
      refusedId(answer.error, 'Google');
      if (answer.error || !answer.access_token) throw new AccountError('sign_in', 'Google did not accept the sign-in. Try again.');
      if (!String(answer.scope || '').split(/\s+/).includes(GOOGLE_FILES_SCOPE)) throw new AccountError('sign_in', 'Google gave no right to the file. Try again, and leave the box for the chosen files ticked.');
      return owner.save(kept(answer, now()));
    },
  };
}

export function microsoftFileTokens(input: Input): AccountTokens {
  const store = input.store ?? oauthTokenStore, flights = new OAuthRefreshFlights(), now = input.now ?? Date.now, name = 'OneDrive', provider = 'microsoft-files' as const;
  const clientId = () => input.getEnv('MICROSOFT_CLIENT_ID') || '', current = () => store.read()[provider];
  const refresh = async (token: StoredOAuthToken) => {
    if (!token.refreshToken) throw signIn(name);
    if (!clientId()) throw new AccountError('not_set_up', 'The Microsoft client ID is missing in Settings, Connection keys.');
    // A public client: this app has no secret of its own, and says so.
    const answer = await ask(input.fetcher ?? fetch, `${MICROSOFT_SIGN_IN}/token`, { client_id: clientId(), grant_type: 'refresh_token', refresh_token: token.refreshToken, scope: MICROSOFT_FILES_SCOPE }, name);
    refusedId(answer.error, 'Microsoft');
    if (answer.error || !answer.access_token) throw signIn(name);
    const { accessToken, refreshToken, expiresAt, scope } = kept(answer, now());
    // Microsoft gives a new renewal key with every renewal; the old one stops later.
    const next = store.updateIfCurrent(provider, token, { accessToken, expiresAt, scope: scope || token.scope, ...(refreshToken ? { refreshToken } : {}) });
    if (!next) throw new AccountError('failed', 'The OneDrive sign-in changed at the same moment. Save again.');
    return next;
  };
  return {
    configured: () => Boolean(clientId()), current,
    update: (token, patch) => store.updateIfCurrent(provider, token, patch), clear: () => store.clear(provider),
    async token({ fresh }) {
      const token = current();
      if (!token?.accessToken) throw signIn(name);
      return (fresh || !token.expiresAt || token.expiresAt - now() < 5 * 60_000 ? await flights.run(provider, token, refresh) : token).accessToken;
    },
    async exchange(code, redirectUri, verifier) {
      const answer = await ask(input.fetcher ?? fetch, `${MICROSOFT_SIGN_IN}/token`, { client_id: clientId(), code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri, scope: MICROSOFT_FILES_SCOPE }, name);
      refusedId(answer.error, 'Microsoft');
      if (answer.error || !answer.access_token) throw new AccountError('sign_in', 'Microsoft did not accept the sign-in. Try again.');
      if (!/Files\.ReadWrite/i.test(String(answer.scope || ''))) throw new AccountError('sign_in', 'Microsoft gave no right to the files. Try again, and allow it on Microsoft’s page.');
      return store.saveNewConnection(provider, kept(answer, now()));
    },
  };
}
export const tokensFor: Record<AccountProvider, (input: Input) => AccountTokens> = { google: googleFileTokens, microsoft: microsoftFileTokens };
