import { parseRedditStatus, type RedditStatus } from './redditClient';

export type ManagedConnectionProvider = 'gmail' | 'x' | 'reddit';

export interface ManagedProviderStatus {
  connected: boolean;
  ready: boolean;
  clientConfigured: boolean;
  secretConfigured: boolean;
  bearerConfigured?: boolean;
  refreshAvailable: boolean;
  needsReauth: boolean;
  readEnabled: boolean;
  accountEmail?: string;
  username?: string;
  redirectUri?: string;
  startUrl: string;
  issues: string[];
}

export interface ConnectionsHealth {
  google: ManagedProviderStatus;
  x: ManagedProviderStatus;
}

export interface ConnectionsClient {
  status(signal?: AbortSignal): Promise<ConnectionsHealth>;
  /** Reddit status is intentionally separate so a missing Reddit route cannot break legacy health. */
  redditStatus?(signal?: AbortSignal): Promise<RedditStatus>;
  disconnect(provider: ManagedConnectionProvider, signal?: AbortSignal): Promise<void>;
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class ConnectionsClientError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
    this.name = 'ConnectionsClientError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredBoolean(record: Record<string, unknown>, key: string): boolean {
  if (typeof record[key] !== 'boolean') throw new ConnectionsClientError('The connection status response was invalid.');
  return record[key] as boolean;
}

function optionalText(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 1_000) : undefined;
}

function issueList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string')
    .slice(0, 8)
    .map((item) => item.slice(0, 240));
}

function parseProvider(value: unknown, provider: ManagedConnectionProvider): ManagedProviderStatus {
  if (!isRecord(value)) throw new ConnectionsClientError('The connection status response was invalid.');
  const expectedPath = provider === 'gmail' ? '/auth/google/start' : '/auth/x/start';
  const startUrl = optionalText(value, 'startUrl');
  if (!startUrl || !startUrl.startsWith(`${expectedPath}?`)) {
    throw new ConnectionsClientError('The connection status response was invalid.');
  }

  return {
    connected: requiredBoolean(value, 'connected'),
    ready: requiredBoolean(value, 'ready'),
    clientConfigured: requiredBoolean(value, 'clientConfigured'),
    secretConfigured: requiredBoolean(value, 'secretConfigured'),
    bearerConfigured: value.bearerConfigured === true,
    refreshAvailable: requiredBoolean(value, 'refreshAvailable'),
    needsReauth: value.needsReauth === true,
    readEnabled: value.readEnabled === true,
    accountEmail: optionalText(value, 'accountEmail'),
    username: optionalText(value, 'username'),
    redirectUri: optionalText(value, 'redirectUri'),
    startUrl,
    issues: issueList(value.issues),
  };
}

export function parseConnectionsHealth(value: unknown): ConnectionsHealth {
  if (!isRecord(value)) throw new ConnectionsClientError('The connection status response was invalid.');
  return {
    google: parseProvider(value.google, 'gmail'),
    x: parseProvider(value.x, 'x'),
  };
}

function safeHttpError(status: number): string {
  if (status === 401) return 'Connection status requires an authorized app session.';
  if (status === 403) return 'Connection controls are unavailable for this request.';
  if (status === 404) return 'The connection status route is not available on this server.';
  return `The connection request failed (HTTP ${status}).`;
}

async function readJson(fetcher: Fetcher, path: string, init: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const parentSignal = init.signal;
  const abortFromParent = () => controller.abort(parentSignal?.reason ?? new DOMException('Request aborted', 'AbortError'));
  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener('abort', abortFromParent, { once: true });
  const timeout = setTimeout(() => controller.abort(new Error('Connection service request timed out.')), 8_000);
  try {
    let response: Response;
    try {
      response = await fetcher(path, {
        ...init,
        signal: controller.signal,
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { ...(init.headers || {}) },
      });
    } catch {
      if (controller.signal.aborted) throw controller.signal.reason ?? new DOMException('Request aborted', 'AbortError');
      throw new ConnectionsClientError('The connection service could not be reached.');
    }
    if (!response.ok) throw new ConnectionsClientError(safeHttpError(response.status), response.status);
    try {
      return await response.json() as unknown;
    } catch {
      if (controller.signal.aborted) throw controller.signal.reason ?? new DOMException('Request aborted', 'AbortError');
      throw new ConnectionsClientError('The connection service returned an invalid response.', response.status);
    }
  } finally {
    clearTimeout(timeout);
    parentSignal?.removeEventListener('abort', abortFromParent);
  }
}

export function oauthStartUrl(
  health: ConnectionsHealth,
  provider: ManagedConnectionProvider,
  appOrigin: string,
): string {
  const expectedPath = provider === 'gmail' ? '/auth/google/start' : '/auth/x/start';
  let origin: string;
  let url: URL;
  try {
    origin = new URL(appOrigin).origin;
    url = new URL(health[provider === 'gmail' ? 'google' : 'x'].startUrl, origin);
  } catch {
    throw new ConnectionsClientError('The OAuth start address was invalid.');
  }
  if (url.origin !== origin || url.pathname !== expectedPath || url.username || url.password || url.hash) {
    throw new ConnectionsClientError('The OAuth start address was invalid.');
  }
  return url.href;
}

export function redditOAuthStartUrl(status: RedditStatus, appOrigin: string): string {
  let origin: string;
  let url: URL;
  try {
    origin = new URL(appOrigin).origin;
    url = new URL(status.startUrl, origin);
  } catch {
    throw new ConnectionsClientError('The Reddit OAuth start address was invalid.');
  }
  if (url.origin !== origin || url.pathname !== '/auth/reddit/start' || url.username || url.password || url.hash) {
    throw new ConnectionsClientError('The Reddit OAuth start address was invalid.');
  }
  return url.href;
}

const DISCONNECT_ROUTES: Record<ManagedConnectionProvider, string> = {
  gmail: '/api/integrations/gmail/disconnect',
  x: '/api/integrations/x/disconnect',
  reddit: '/api/integrations/reddit/disconnect',
};

export function createConnectionsClient(fetcher: Fetcher = globalThis.fetch.bind(globalThis)): ConnectionsClient {
  return {
    async status(signal) {
      const value = await readJson(fetcher, '/api/integrations/oauth-health', {
        method: 'GET',
        ...(signal ? { signal } : {}),
      });
      return parseConnectionsHealth(value);
    },
    async redditStatus(signal) {
      return parseRedditStatus(await readJson(fetcher, '/api/integrations/reddit/status', {
        method: 'GET',
        ...(signal ? { signal } : {}),
      }));
    },
    async disconnect(provider, signal) {
      const value = await readJson(fetcher, DISCONNECT_ROUTES[provider], {
        method: 'POST',
        ...(signal ? { signal } : {}),
      });
      if (!isRecord(value) || value.ok !== true) {
        throw new ConnectionsClientError('The server did not confirm the disconnect.');
      }
    },
  };
}

export const connectionsClient = createConnectionsClient();
