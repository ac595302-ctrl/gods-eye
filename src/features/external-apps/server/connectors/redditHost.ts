import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Express, Request, RequestHandler, Response as ExpressResponse } from 'express';
import { ConnectorError, type ConnectorId, type OperationContext, type ProviderConnectionSnapshot } from './types';
import type { ProviderConnectionResolver } from './permissions';
import { RedditConnectorDriver } from './drivers/reddit/redditConnectorDriver';
import { redditConnectionSnapshot, redditScopes } from './drivers/reddit/redditConnection';
import { RedditProvider, type RedditAuthorizedConnection } from './redditProvider';
import { OAuthRefreshFlights } from '../oauth/oauthRefreshFlights';
import { OAuthTokenStore, type StoredOAuthToken } from '../oauth/oauthTokenStore';
import { oauthResultPage } from '../oauth/oauthSecurity';

const REDDIT_AUTHORIZE_URL = 'https://www.reddit.com/api/v1/authorize';
const REDDIT_TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
const REDDIT_REVOKE_URL = 'https://www.reddit.com/api/v1/revoke_token';
const FLOW_TTL_MS = 10 * 60_000;
const MAX_FLOWS_PER_PEER = 8;
const MAX_FLOW_ENTRIES = 128;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const REDDIT_SCOPES = ['identity', 'read', 'mysubreddits', 'history'] as const;
const OAUTH_TIMEOUT_MS = 8_000;
const MAX_OAUTH_RESPONSE_BYTES = 64 * 1024;
const MAX_TOKEN_LENGTH = 16_384;

export interface RedditOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  userAgent: string;
}

export interface RedditHostDependencies {
  /** The same encrypted multi-provider OAuth store used by Gmail and X. */
  store: OAuthTokenStore;
  getConfig(): RedditOAuthConfig;
  read: RequestHandler;
  mutate: RequestHandler;
  /** Trusted app base URL, never copied from an untrusted OAuth callback parameter. */
  getAppOrigin(req: Request): string;
  nonce(req: Request, res: ExpressResponse): string;
  /** Current base Reddit read switch. Missing injection keeps reads disabled. */
  readEnabled?: () => boolean;
  /** Called after a successful connection-generation change and after disconnect. */
  onConnectionChanged?: () => void;
  /** Test seam. Production uses the platform fetch implementation. */
  fetchImpl?: typeof fetch;
}

export interface RedditHostRegistration {
  readonly connectorId: 'reddit';
  readonly driver: RedditConnectorDriver;
  readonly resolveConnection: ProviderConnectionResolver;
}

type RedditOAuthProof = { targetOrigin: string; redirectUri: string; clientId: string };
type RedditFlow = RedditOAuthProof & { bindingHash: Buffer; expiresAt: number; peer: string };

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

function callbackCookieName(state: string, redirectUri: string) {
  const secure = new URL(redirectUri).protocol === 'https:';
  return `${secure ? '__Host-' : ''}gods-eye-reddit-oauth-${state}`;
}

function callbackCookieOptions(redirectUri: string) {
  const callback = new URL(redirectUri);
  const secure = callback.protocol === 'https:';
  return { httpOnly: true, sameSite: 'lax' as const, secure, path: secure ? '/' : callback.pathname };
}

function readBinding(header: string | undefined, name: string) {
  const matches = (header || '').split(';').map((value) => value.trim()).filter((value) => value.startsWith(`${name}=`));
  if (matches.length !== 1) return '';
  const value = matches[0].slice(name.length + 1);
  return TOKEN_PATTERN.test(value) ? value : '';
}

function validCredential(value: unknown, maxLength: number) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
    && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : '';
}

function validUserAgent(value: unknown) {
  return validCredential(value, 256);
}

function validRedirectUri(value: unknown) {
  if (typeof value !== 'string' || value.length > 2_048) return '';
  const raw = value.trim();
  try {
    const url = new URL(raw);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.startsWith('127.');
    if (!['http:', 'https:'].includes(url.protocol) || (url.protocol === 'http:' && !loopback)
      || url.username || url.password || url.search || url.hash || url.pathname !== '/auth/reddit/callback') return '';
    return raw;
  } catch { return ''; }
}

function safeOrigin(value: unknown) {
  if (typeof value !== 'string' || value.length > 2_048) return '';
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) return '';
    return url.origin;
  } catch { return ''; }
}

function requestOrigin(req: Request) {
  const host = req.get('host');
  if (!host || (req.protocol !== 'http' && req.protocol !== 'https')) return '';
  return safeOrigin(`${req.protocol}://${host}`);
}

/** Short-lived one-shot state with a per-flow HttpOnly browser proof cookie. */
export class RedditOAuthFlowStore {
  private readonly flows = new Map<string, RedditFlow>();

  constructor(private readonly now = Date.now, private readonly maxEntries = MAX_FLOW_ENTRIES) {}

  private sweep() {
    for (const [state, flow] of this.flows) if (flow.expiresAt <= this.now()) this.flows.delete(state);
  }

  begin(req: Request, res: ExpressResponse, input: Omit<RedditOAuthProof, 'targetOrigin'> & { targetOrigin: string }) {
    this.sweep();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (req.get('sec-fetch-site') === 'cross-site' && !(req.get('sec-fetch-mode') === 'navigate'
      && req.get('sec-fetch-dest') === 'document' && req.get('sec-fetch-user') === '?1')) {
      res.status(403).send('Start the Reddit connection from the application.');
      return;
    }

    const callback = new URL(input.redirectUri);
    const targetOrigin = safeOrigin(input.targetOrigin);
    const currentOrigin = requestOrigin(req);
    if (!targetOrigin || !currentOrigin) {
      res.status(400).send('Reddit OAuth origin configuration is invalid.');
      return;
    }

    if (currentOrigin !== callback.origin && req.query.callback_origin !== '1') {
      const start = new URL('/auth/reddit/start', callback.origin);
      start.searchParams.set('callback_origin', '1');
      res.redirect(start.toString());
      return;
    }

    const peer = req.socket.remoteAddress || 'unknown';
    const peerFlows = [...this.flows.values()].filter((flow) => flow.peer === peer);
    if (peerFlows.length >= MAX_FLOWS_PER_PEER) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((Math.min(...peerFlows.map((flow) => flow.expiresAt)!) - this.now()) / 1000))));
      res.status(429).send('Too many pending Reddit connections from this connection. Finish one or retry later.');
      return;
    }
    if (this.flows.size >= this.maxEntries) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(FLOW_TTL_MS / 1000))));
      res.status(503).send('Too many pending Reddit connections. Finish one or retry later.');
      return;
    }

    const state = randomBytes(32).toString('base64url');
    const binding = randomBytes(32).toString('base64url');
    this.flows.set(state, {
      targetOrigin,
      redirectUri: input.redirectUri,
      clientId: input.clientId,
      bindingHash: digest(binding),
      expiresAt: this.now() + FLOW_TTL_MS,
      peer,
    });
    res.cookie(callbackCookieName(state, input.redirectUri), binding, {
      ...callbackCookieOptions(input.redirectUri),
      maxAge: FLOW_TTL_MS,
    });

    const authorize = new URL(REDDIT_AUTHORIZE_URL);
    authorize.search = new URLSearchParams({
      client_id: input.clientId,
      response_type: 'code',
      state,
      redirect_uri: input.redirectUri,
      duration: 'permanent',
      scope: REDDIT_SCOPES.join(' '),
    }).toString();
    res.redirect(authorize.toString());
  }

  consume(req: Request, res: ExpressResponse, clientId: string): RedditOAuthProof | null {
    this.sweep();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const state = req.query.state;
    if (typeof state !== 'string' || !TOKEN_PATTERN.test(state)) return null;
    const flow = this.flows.get(state);
    if (!flow) return null;
    const binding = readBinding(req.headers.cookie, callbackCookieName(state, flow.redirectUri));
    if (!binding || !timingSafeEqual(digest(binding), flow.bindingHash)) return null;

    // Only the browser that owns this flow can consume it. Consume before denial,
    // malformed-code handling, or any token-provider request.
    this.flows.delete(state);
    res.clearCookie(callbackCookieName(state, flow.redirectUri), callbackCookieOptions(flow.redirectUri));
    if (clientId !== flow.clientId) return null;
    return { targetOrigin: flow.targetOrigin, redirectUri: flow.redirectUri, clientId: flow.clientId };
  }

  pendingCount() { this.sweep(); return this.flows.size; }
}

class RedditOAuthRequestFailure extends Error {
  constructor(readonly reason: 'network' | 'timeout' | 'http' | 'response_too_large' | 'invalid_json') {
    super(`Reddit OAuth request failed: ${reason}`);
    this.name = 'RedditOAuthRequestFailure';
  }
}

async function boundedBody(response: globalThis.Response): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_OAUTH_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new RedditOAuthRequestFailure('response_too_large');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_OAUTH_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new RedditOAuthRequestFailure('response_too_large');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(result);
}

function basicAuthorization(clientId: string, clientSecret: string) {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

async function postOAuthJson(
  url: typeof REDDIT_TOKEN_URL | typeof REDDIT_REVOKE_URL,
  form: URLSearchParams,
  config: Pick<RedditOAuthConfig, 'clientId' | 'clientSecret' | 'userAgent'>,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: basicAuthorization(config.clientId, config.clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': config.userAgent,
      },
      body: form,
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!Number.isInteger(response.status) || response.status < 200 || response.status >= 300) {
      await response.body?.cancel().catch(() => undefined);
      throw new RedditOAuthRequestFailure('http');
    }
    const text = await boundedBody(response);
    try { return JSON.parse(text) as unknown; }
    catch { throw new RedditOAuthRequestFailure('invalid_json'); }
  } catch (error) {
    if (error instanceof RedditOAuthRequestFailure) throw error;
    if (controller.signal.aborted) throw new RedditOAuthRequestFailure('timeout');
    throw new RedditOAuthRequestFailure('network');
  } finally { clearTimeout(timer); }
}

async function postOAuthRevoke(
  form: URLSearchParams,
  config: Pick<RedditOAuthConfig, 'clientId' | 'clientSecret' | 'userAgent'>,
  fetchImpl: typeof fetch,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(REDDIT_REVOKE_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: basicAuthorization(config.clientId, config.clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': config.userAgent,
      },
      body: form,
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    });
    await response.body?.cancel().catch(() => undefined);
    return response.status >= 200 && response.status < 300;
  } catch { return false; }
  finally { clearTimeout(timer); }
}

type ParsedTokenResponse = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  tokenType?: string;
};

function parsedTokenResponse(value: unknown, now: number): ParsedTokenResponse | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.access_token !== 'string' || !raw.access_token.trim() || raw.access_token.length > MAX_TOKEN_LENGTH) return null;
  const parsed: ParsedTokenResponse = { accessToken: raw.access_token };
  if (typeof raw.refresh_token === 'string' && raw.refresh_token.length > 0 && raw.refresh_token.length <= MAX_TOKEN_LENGTH) {
    parsed.refreshToken = raw.refresh_token;
  }
  if (raw.expires_in !== undefined) {
    if (typeof raw.expires_in !== 'number' || !Number.isSafeInteger(raw.expires_in) || raw.expires_in < 1 || raw.expires_in > 31_536_000) return null;
    parsed.expiresAt = now + raw.expires_in * 1_000;
    if (!Number.isSafeInteger(parsed.expiresAt)) return null;
  }
  if (typeof raw.scope === 'string' && raw.scope.length <= 2_048 && !/[\u0000-\u001f\u007f]/.test(raw.scope)) parsed.scope = raw.scope;
  if (typeof raw.token_type === 'string' && raw.token_type.length <= 40 && !/[\u0000-\u001f\u007f]/.test(raw.token_type)) parsed.tokenType = raw.token_type;
  return parsed;
}

function rawConfig(dependencies: RedditHostDependencies): RedditOAuthConfig | null {
  try { return dependencies.getConfig(); }
  catch { return null; }
}

function oauthCredentials(config: RedditOAuthConfig | null) {
  if (!config) return null;
  const clientId = validCredential(config.clientId, 256);
  const clientSecret = validCredential(config.clientSecret, 1_024);
  const userAgent = validUserAgent(config.userAgent);
  return clientId && clientSecret && userAgent ? { clientId, clientSecret, userAgent } : null;
}

function fullOAuthConfig(config: RedditOAuthConfig | null) {
  const credentials = oauthCredentials(config);
  const redirectUri = config ? validRedirectUri(config.redirectUri) : '';
  return credentials && redirectUri ? { ...credentials, redirectUri } : null;
}

function currentUserAgent(dependencies: RedditHostDependencies) {
  const userAgent = validUserAgent(rawConfig(dependencies)?.userAgent);
  if (!userAgent) throw new ConnectorError('provider_error', 'Reddit API access requires a configured User-Agent.');
  return userAgent;
}

function scriptNonce(dependencies: RedditHostDependencies, req: Request, res: ExpressResponse) {
  let raw = '';
  try { raw = dependencies.nonce(req, res); } catch { /* Fail closed to an empty CSP nonce. */ }
  return typeof raw === 'string' && /^[A-Za-z0-9+/_=-]{1,256}$/.test(raw) ? raw : '';
}

function sendResultPage(
  dependencies: RedditHostDependencies,
  req: Request,
  res: ExpressResponse,
  input: { status: number; title: string; message: string; targetOrigin: string; eventType: 'REDDIT_AUTH_SUCCESS' | 'REDDIT_AUTH_ERROR'; errorCode?: 'missing_reddit_oauth_credentials' | 'reddit_oauth_denied' | 'reddit_oauth_missing_code' | 'reddit_oauth_expired' | 'reddit_oauth_failed'; payload?: Record<string, unknown> },
) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  return res.status(input.status).type('html').send(oauthResultPage({
    nonce: scriptNonce(dependencies, req, res),
    title: input.title,
    message: input.message,
    targetOrigin: input.targetOrigin,
    eventType: input.eventType,
    ...(input.errorCode ? { errorCode: input.errorCode } : {}),
    ...(input.payload ? { payload: input.payload } : {}),
  }));
}

function currentStoredToken(dependencies: RedditHostDependencies) {
  try { return dependencies.store.read().reddit; }
  catch { throw new ConnectorError('provider_error', 'Reddit OAuth token storage is unavailable.'); }
}

export function registerRedditHost(app: Express, dependencies: RedditHostDependencies): RedditHostRegistration {
  const fetchImpl = dependencies.fetchImpl || fetch;
  const refreshFlights = new OAuthRefreshFlights();

  async function refresh(token: StoredOAuthToken): Promise<StoredOAuthToken> {
    if (!token.refreshToken) throw new ConnectorError('not_connected', 'The Reddit connection has expired; reconnect it.');
    const config = oauthCredentials(rawConfig(dependencies));
    if (!config) throw new ConnectorError('provider_error', 'Reddit token refresh is not configured.');
    let parsed: ParsedTokenResponse | null;
    try {
      const value = await postOAuthJson(REDDIT_TOKEN_URL, new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: token.refreshToken,
      }), config, fetchImpl);
      parsed = parsedTokenResponse(value, Date.now());
    } catch {
      throw new ConnectorError('provider_error', 'Reddit authorization could not be refreshed safely. Reconnect or retry.');
    }
    if (!parsed) throw new ConnectorError('provider_error', 'Reddit returned an invalid token refresh response.');

    const updated = dependencies.store.updateIfCurrent('reddit', token, {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken || token.refreshToken,
      ...(parsed.expiresAt === undefined ? {} : { expiresAt: parsed.expiresAt }),
      ...(parsed.scope === undefined ? {} : { scope: parsed.scope }),
      ...(parsed.tokenType === undefined ? {} : { tokenType: parsed.tokenType }),
    });
    if (updated) return updated;

    const latest = currentStoredToken(dependencies);
    if (latest && latest.connectedAt === token.connectedAt && latest.accessToken !== token.accessToken
      && (!latest.expiresAt || latest.expiresAt > Date.now())) return latest;
    throw new ConnectorError('connection_changed', 'The Reddit connection changed during token refresh. Retry the read.');
  }

  async function validToken() {
    const token = currentStoredToken(dependencies);
    if (!token?.accessToken) throw new ConnectorError('not_connected', 'Reddit is not connected.');
    if (token.expiresAt && token.expiresAt - Date.now() <= 90_000) {
      if (!token.refreshToken) throw new ConnectorError('not_connected', 'The Reddit connection has expired; reconnect it.');
      return refreshFlights.run('reddit', token, refresh);
    }
    return token;
  }

  const authorization = {
    async resolve(context: OperationContext): Promise<RedditAuthorizedConnection> {
      try { context.assertCurrentConnection(); }
      catch { throw new ConnectorError('connection_changed', 'The Reddit account connection changed during authorization.'); }
      const token = await validToken();
      try { context.assertCurrentConnection(); }
      catch { throw new ConnectorError('connection_changed', 'The Reddit account connection changed during authorization.'); }
      const current = currentStoredToken(dependencies);
      const snapshot = redditConnectionSnapshot(current);
      if (!current || !snapshot || current.accessToken !== token.accessToken
        || snapshot.accountId !== context.connection.accountId
        || snapshot.generation !== context.connection.generation) {
        throw new ConnectorError('connection_changed', 'The Reddit account or connection generation changed during authorization.');
      }
      return {
        accessToken: current.accessToken,
        accountId: snapshot.accountId,
        generation: snapshot.generation,
        scopes: snapshot.scopes,
      };
    },
  };

  const provider = () => new RedditProvider({
    authorization,
    userAgent: currentUserAgent(dependencies),
    fetchImpl,
  });
  const driver = new RedditConnectorDriver(provider);
  const resolveConnection: ProviderConnectionResolver = (connectorId: ConnectorId): ProviderConnectionSnapshot | null => {
    if (connectorId !== 'reddit') return null;
    try { return redditConnectionSnapshot(dependencies.store.read().reddit); }
    catch { return null; }
  };

  const flowStore = new RedditOAuthFlowStore();

  app.get('/auth/reddit/start', (req, res) => {
    const targetOrigin = safeOrigin(safeAppOrigin(dependencies, req));
    if (!targetOrigin) return res.status(503).send('Reddit OAuth is not available.');
    const config = fullOAuthConfig(rawConfig(dependencies));
    if (!config) {
      return sendResultPage(dependencies, req, res, {
        status: 503,
        title: 'Reddit OAuth Needs Setup',
        message: 'Reddit OAuth needs a client ID, client secret, registered callback URI, and descriptive User-Agent configured on the server.',
        targetOrigin,
        eventType: 'REDDIT_AUTH_ERROR',
        errorCode: 'missing_reddit_oauth_credentials',
      });
    }
    try {
      flowStore.begin(req, res, { ...config, targetOrigin });
    } catch {
      res.status(503).send('Reddit OAuth could not be started. Check the server configuration.');
    }
  });

  app.get('/auth/reddit/callback', async (req, res) => {
    const configured = rawConfig(dependencies);
    const clientId = validCredential(configured?.clientId, 256);
    const proof = flowStore.consume(req, res, clientId);
    let fallbackTarget = '';
    try { fallbackTarget = safeOrigin(dependencies.getAppOrigin(req)); } catch { /* Use a plain fallback response below. */ }
    const targetOrigin = proof?.targetOrigin || fallbackTarget;
    if (!targetOrigin) return res.status(400).send('Reddit authorization could not be verified. Start again from the application.');
    if (!proof) {
      return sendResultPage(dependencies, req, res, {
        status: 400,
        title: 'Reddit OAuth Failed',
        message: 'The Reddit authorization session expired or could not be verified in this browser. Start the connection again.',
        targetOrigin,
        eventType: 'REDDIT_AUTH_ERROR',
        errorCode: 'reddit_oauth_expired',
      });
    }
    if (req.query.error) {
      return sendResultPage(dependencies, req, res, {
        status: 400,
        title: 'Reddit OAuth Not Completed',
        message: 'Reddit did not complete authorization. Reconnect and review the requested read permissions.',
        targetOrigin,
        eventType: 'REDDIT_AUTH_ERROR',
        errorCode: 'reddit_oauth_denied',
      });
    }
    const code = typeof req.query.code === 'string' && req.query.code.length <= 4_096
      && !/[\u0000-\u001f\u007f]/.test(req.query.code) ? req.query.code : '';
    if (!code) {
      return sendResultPage(dependencies, req, res, {
        status: 400,
        title: 'Reddit OAuth Failed',
        message: 'Reddit did not return a usable authorization code. Start the connection again.',
        targetOrigin,
        eventType: 'REDDIT_AUTH_ERROR',
        errorCode: 'reddit_oauth_missing_code',
      });
    }

    const config = oauthCredentials(configured);
    if (!config) {
      return sendResultPage(dependencies, req, res, {
        status: 503,
        title: 'Reddit OAuth Needs Setup',
        message: 'Reddit authorization could not be completed because the server OAuth configuration is incomplete.',
        targetOrigin,
        eventType: 'REDDIT_AUTH_ERROR',
        errorCode: 'missing_reddit_oauth_credentials',
      });
    }

    try {
      const response = await postOAuthJson(REDDIT_TOKEN_URL, new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: proof.redirectUri,
      }), config, fetchImpl);
      const tokenData = parsedTokenResponse(response, Date.now());
      if (!tokenData) throw new RedditOAuthRequestFailure('invalid_json');
      const scopes = redditScopes(tokenData.scope);
      const connectedAt = Math.max(1, Date.now());
      const pending: StoredOAuthToken = {
        accessToken: tokenData.accessToken,
        ...(tokenData.refreshToken ? { refreshToken: tokenData.refreshToken } : {}),
        ...(tokenData.expiresAt === undefined ? {} : { expiresAt: tokenData.expiresAt }),
        ...(tokenData.scope === undefined ? {} : { scope: tokenData.scope }),
        ...(tokenData.tokenType === undefined ? {} : { tokenType: tokenData.tokenType }),
        connectedAt,
      };

      // This is the sole automatic Reddit data read: bind the connection to the
      // verified account returned by /api/v1/me before persisting its generation.
      const profileContext: OperationContext = {
        connection: { accountId: 'reddit-oauth-callback', generation: String(connectedAt) },
        assertCurrentConnection() {},
      };
      const callbackProvider = new RedditProvider({
        authorization: { async resolve() {
          return {
            accessToken: pending.accessToken,
            accountId: profileContext.connection.accountId,
            generation: profileContext.connection.generation,
            scopes,
          };
        } },
        userAgent: config.userAgent,
        fetchImpl,
      });
      const profile = await callbackProvider.profile(profileContext);
      const saved = dependencies.store.saveNewConnection('reddit', {
        ...pending,
        accountId: profile.id,
        username: profile.username,
        name: profile.username,
      });
      try {
        dependencies.onConnectionChanged?.();
      } catch {
        // A reconnect must not inherit the previous account's capability switches.
        // If the host cannot reset them atomically, fail closed by dropping this token.
        try { dependencies.store.clear('reddit'); } catch { /* Preserve the original safe failure. */ }
        throw new Error('Reddit connection settings could not be reset.');
      }
      return sendResultPage(dependencies, req, res, {
        status: 200,
        title: 'Reddit Connected',
        message: 'Reddit is connected. Provider reads remain disabled until their capabilities are explicitly enabled.',
        targetOrigin,
        eventType: 'REDDIT_AUTH_SUCCESS',
        payload: {
          token: 'server-managed',
          accountId: profile.id,
          username: profile.username,
          expiresAt: saved.expiresAt || null,
          refreshAvailable: Boolean(saved.refreshToken),
          scopes: redditScopes(saved.scope),
        },
      });
    } catch (error) {
      console.warn(JSON.stringify({
        event: 'oauth_callback_failed', provider: 'reddit', code: 'reddit_oauth_failed',
        errorType: error instanceof Error ? error.name : 'unknown',
      }));
      return sendResultPage(dependencies, req, res, {
        status: 400,
        title: 'Reddit OAuth Failed',
        message: 'Reddit authorization could not be completed. Verify the OAuth configuration and registered callback URI, then try again.',
        targetOrigin,
        eventType: 'REDDIT_AUTH_ERROR',
        errorCode: 'reddit_oauth_failed',
      });
    }
  });

  app.get('/api/integrations/reddit/status', dependencies.read, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const config = rawConfig(dependencies);
      const token = dependencies.store.read().reddit;
      const clientConfigured = Boolean(validCredential(config?.clientId, 256));
      const secretConfigured = Boolean(validCredential(config?.clientSecret, 1_024));
      const userAgentConfigured = Boolean(validUserAgent(config?.userAgent));
      const redirectUri = config ? validRedirectUri(config.redirectUri) : '';
      const connected = Boolean(token?.accessToken);
      const scopes = redditScopes(token?.scope);
      const scopeSet = new Set(scopes);
      const missingIdentity = connected && !scopeSet.has('identity');
      const missingRead = connected && !scopeSet.has('read');
      const expiredWithoutRefresh = Boolean(token?.expiresAt && token.expiresAt <= Date.now() && !token.refreshToken);
      const needsReauth = connected && (missingIdentity || missingRead || expiredWithoutRefresh);
      const ready = clientConfigured && secretConfigured && userAgentConfigured && Boolean(redirectUri)
        && (!connected || !needsReauth);
      const issues: string[] = [];
      if (!clientConfigured) issues.push('Reddit OAuth client ID is not configured.');
      if (!secretConfigured) issues.push('Reddit OAuth client secret is not configured.');
      if (!userAgentConfigured) issues.push('A descriptive Reddit User-Agent is not configured.');
      if (!redirectUri) issues.push('The Reddit OAuth callback URI is missing or invalid.');
      if (missingIdentity) issues.push('Reconnect Reddit to grant the identity scope.');
      if (missingRead) issues.push('Reconnect Reddit to grant the read scope.');
      if (connected && !scopeSet.has('mysubreddits')) issues.push('The connected account did not grant the optional communities scope.');
      if (connected && !scopeSet.has('history')) issues.push('The connected account did not grant the optional saved-items scope.');
      if (expiredWithoutRefresh) issues.push('The Reddit access token expired and cannot be refreshed; reconnect the account.');
      let readEnabled = false;
      try { readEnabled = dependencies.readEnabled?.() === true; } catch { /* Fail closed. */ }
      return res.json({
        connected,
        ready,
        clientConfigured,
        secretConfigured,
        userAgentConfigured,
        needsReauth,
        readEnabled,
        ...(typeof token?.username === 'string' && token.username ? { username: token.username } : {}),
        issues: issues.slice(0, 8),
        startUrl: '/auth/reddit/start',
        ...(redirectUri ? { redirectUri } : {}),
      });
    } catch {
      return res.status(503).json({ error: 'reddit_status_unavailable' });
    }
  });

  app.post('/api/integrations/reddit/disconnect', dependencies.mutate, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let token: StoredOAuthToken | undefined;
    let remoteRevoked = false;
    try { token = dependencies.store.read().reddit; } catch { return res.status(503).json({ error: 'reddit_disconnect_unavailable' }); }
    const credentials = oauthCredentials(rawConfig(dependencies));
    if (token && credentials) {
      const revokeToken = token.refreshToken || token.accessToken;
      const tokenType = token.refreshToken ? 'refresh_token' : 'access_token';
      remoteRevoked = await postOAuthRevoke(new URLSearchParams({ token: revokeToken, token_type_hint: tokenType }), credentials, fetchImpl);
    }
    try { dependencies.store.clear('reddit'); }
    catch { return res.status(503).json({ error: 'reddit_disconnect_unavailable' }); }
    try { dependencies.onConnectionChanged?.(); }
    catch { return res.status(503).json({ error: 'reddit_disconnect_unavailable' }); }
    return res.json({ ok: true, remoteRevoked });
  });

  return Object.freeze({ connectorId: 'reddit' as const, driver, resolveConnection });
}

function safeAppOrigin(dependencies: RedditHostDependencies, req: Request) {
  try { return dependencies.getAppOrigin(req); }
  catch { return ''; }
}
