import type { StoredOAuthToken } from '../oauth/oauthTokenStore';
import { ConnectorError } from './types';
import type { ConnectorId, ProviderConnectionSnapshot } from './types';
import type { ProviderConnectionResolver } from './permissions';
import { XConnectorHost } from './drivers/x/xHost';
import type { XConnectorDriver } from './drivers/x/xConnectorDriver';
import { FetchXReadTransport } from './drivers/x/xTransport';
import type { XReadTransport } from './drivers/x/xTransport';

/** The shared durable X read-cooldown owner is injected; this module stores no cooldown state. */
export interface XReadCooldown {
  assertReady(): void;
  recordRateLimit(retryAfterMs?: number): void;
}

export interface XReadHostDependencies {
  /** These callbacks must use the existing encrypted OAuth store and refresh/CAS owner. */
  currentToken(): StoredOAuthToken | undefined;
  validToken(): Promise<StoredOAuthToken>;
  ensureAccountMetadata(token: StoredOAuthToken): Promise<StoredOAuthToken>;
  /** Reuse the shared cooldown; do not create a connector-local cooldown store. */
  cooldown: XReadCooldown;
  /** Injectable only for tests; production defaults to the fixed-origin GET-only transport. */
  transport?: XReadTransport;
}

/** Registration for the application's existing ConnectorGateway. */
export interface XReadConnectorRegistration {
  readonly connectorId: 'x';
  readonly driver: XConnectorDriver;
  readonly resolveConnection: ProviderConnectionResolver;
  /** Explicit profile bootstrap; registration itself performs no OAuth or provider I/O. */
  ensureConnection(): Promise<ProviderConnectionSnapshot | null>;
}

function assertReadReady(cooldown: XReadCooldown) {
  try {
    cooldown.assertReady();
  } catch (error) {
    if (error instanceof ConnectorError && error.code === 'rate_limited') {
      throw new ConnectorError('rate_limited', 'X reads are cooling down; retry after the host cooldown expires.', error.detail);
    }
    throw new ConnectorError('provider_error', 'The X read cooldown could not be checked safely.');
  }
}

function cooldownAwareTransport(cooldown: XReadCooldown, transport: XReadTransport): XReadTransport {
  return {
    async get(path, params, accessToken, timeoutMs) {
      // Recheck after OAuth/profile resolution, immediately before provider I/O.
      assertReadReady(cooldown);
      const response = await transport.get(path, params, accessToken, timeoutMs);
      if (response.status === 429) {
        try { cooldown.recordRateLimit(response.retryAfterMs); }
        catch { /* Preserve the provider's rate-limit result if cooldown persistence fails. */ }
      }
      return response;
    },
  };
}

/**
 * Composes the existing encrypted X token owner, connection-generation binding,
 * bounded GET driver, and shared durable read cooldown into a mount-ready registration.
 * It creates no token/cooldown store, gateway, or route and has no import-time I/O.
 */
export function registerXReadConnector(dependencies: XReadHostDependencies): XReadConnectorRegistration {
  const transport = cooldownAwareTransport(
    dependencies.cooldown,
    dependencies.transport || new FetchXReadTransport(),
  );
  const host = new XConnectorHost({
    currentToken: dependencies.currentToken,
    validToken: async () => {
      assertReadReady(dependencies.cooldown);
      const token = await dependencies.validToken();
      assertReadReady(dependencies.cooldown);
      return token;
    },
    ensureAccountMetadata: async (token) => {
      assertReadReady(dependencies.cooldown);
      const verified = await dependencies.ensureAccountMetadata(token);
      assertReadReady(dependencies.cooldown);
      return verified;
    },
    transport,
  });

  const resolveConnection: ProviderConnectionResolver = (connectorId: ConnectorId) =>
    connectorId === 'x' ? host.connection() : null;

  return Object.freeze({
    connectorId: 'x' as const,
    driver: host.driver,
    resolveConnection,
    ensureConnection: async () => {
      assertReadReady(dependencies.cooldown);
      const connection = await host.ensureConnection();
      assertReadReady(dependencies.cooldown);
      return connection;
    },
  });
}
