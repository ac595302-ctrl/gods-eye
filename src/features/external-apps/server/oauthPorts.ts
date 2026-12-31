import type { Request } from 'express';
import type { OAuthProvider, StoredOAuthToken } from './oauth/oauthTokenStore';
import type { DurableXReadCooldownOwner } from './connectors/xReadCooldown';
import type { XReadTransport } from './connectors/drivers/x/xTransport';
import type { ConnectorStore } from './connectors/connectorStore';

export interface OAuthHostPorts {
  getEnv(...names: string[]): string;
  getAppBaseUrl(req: Request): string;
  getGoogleRedirectUri(req: Request): string;
  getXRedirectUri(req: Request): string;
  getXCrcSecret(): string;
  readOAuthTokens(): Partial<Record<OAuthProvider, StoredOAuthToken>>;
  getValidGoogleToken(): Promise<StoredOAuthToken>;
  getValidXToken(access: DurableXReadCooldownOwner): Promise<StoredOAuthToken>;
  ensureXAccountMetadata(token: StoredOAuthToken, persist: boolean, access: DurableXReadCooldownOwner, transport: XReadTransport): Promise<StoredOAuthToken>;
  gmailAuthStatus(req: Request): Record<string, unknown> & { needsReauth: boolean; scopes: string[]; missingScopes: string[] };
  connectorStore: ConnectorStore;
  xReadAccess: DurableXReadCooldownOwner;
  xReadTransport: XReadTransport;
}
