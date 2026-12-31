import type { StoredOAuthToken } from '../../../oauth/oauthTokenStore';
import type { ProviderConnectionSnapshot } from '../../types';
import { XConnectorDriver, type XAuthorizationResolver } from './xConnectorDriver';
import { xConnectionSnapshot } from './xConnection';
import type { XReadTransport } from './xTransport';

export interface XConnectorHostDependencies {
  /** Read the existing encrypted OAuth token owner; do not cache a second connection copy. */
  currentToken(): StoredOAuthToken | undefined;
  /** Bind to existing getValidXToken/refresh-flight/token-store compare-and-set logic. */
  validToken(): Promise<StoredOAuthToken>;
  /** Bind to existing ensureXAccountMetadata, which persists metadata with updateIfCurrent. */
  ensureAccountMetadata(token: StoredOAuthToken): Promise<StoredOAuthToken>;
  transport?: XReadTransport;
}

/** Adapter contract for later route integration. Constructing it performs no I/O and mounts no routes. */
export class XConnectorHost {
  readonly driver: XConnectorDriver;

  constructor(private readonly deps: XConnectorHostDependencies) {
    const auth: XAuthorizationResolver = {
      resolve: async (context) => {
        context.assertCurrentConnection();
        const valid = await deps.validToken();
        context.assertCurrentConnection();
        const withAccount = await deps.ensureAccountMetadata(valid);
        context.assertCurrentConnection();

        const current = deps.currentToken();
        const snapshot = xConnectionSnapshot(current);
        if (!current || !snapshot || current.accessToken !== withAccount.accessToken
          || current.connectedAt !== valid.connectedAt
          || snapshot.accountId !== context.connection.accountId
          || snapshot.generation !== context.connection.generation) {
          throw new Error('X OAuth connection changed while resolving its account.');
        }
        return {
          accessToken: current.accessToken,
          accountId: snapshot.accountId,
          generation: snapshot.generation,
          scopes: snapshot.scopes,
        };
      },
    };
    this.driver = new XConnectorDriver(auth, deps.transport);
  }

  connection(): ProviderConnectionSnapshot | null {
    return xConnectionSnapshot(this.deps.currentToken());
  }

  /** Resolve profile metadata explicitly before enabling gateway reads; not called by the driver. */
  async ensureConnection(): Promise<ProviderConnectionSnapshot | null> {
    const valid = await this.deps.validToken();
    const withAccount = await this.deps.ensureAccountMetadata(valid);
    const current = this.deps.currentToken();
    if (!current || current.accessToken !== withAccount.accessToken || current.connectedAt !== valid.connectedAt) return null;
    return xConnectionSnapshot(current);
  }
}
