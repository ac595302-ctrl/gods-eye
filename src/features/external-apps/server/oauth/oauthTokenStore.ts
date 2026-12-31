import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { decryptLocalSecret, encryptLocalSecret } from '../../../../platform/workspace/server/workspaceStore';

/** google-drive is a separate Google connection (drive.file only) so Drive backup and Gmail connect and disconnect independently.
 * google-files and microsoft-files open and save Report Studio's files (account-files/); each has its own account too. */
export type OAuthProvider = 'gmail' | 'x' | 'reddit' | 'google-drive' | 'google-files' | 'microsoft-files';

export type StoredOAuthToken = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  tokenType?: string;
  connectedAt: number;
  accountEmail?: string;
  accountId?: string;
  username?: string;
  name?: string;
};

export type StoredOAuthTokens = Partial<Record<OAuthProvider, StoredOAuthToken>>;

const OAUTH_TOKEN_SCHEMA = 'gods-eye.oauth-token-store.v2' as const;

type OAuthTokenEnvelope = {
  schema: typeof OAUTH_TOKEN_SCHEMA;
  algorithm: 'aes-256-gcm';
  ciphertext: string;
  iv: string;
  tag: string;
};

function tokenRecord(value: unknown): StoredOAuthToken | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const input = value as Record<string, unknown>;
  if (typeof input.accessToken !== 'string' || !input.accessToken || !Number.isFinite(input.connectedAt)) return undefined;
  const token: StoredOAuthToken = {
    accessToken: input.accessToken,
    connectedAt: Number(input.connectedAt),
  };
  for (const key of ['refreshToken', 'scope', 'tokenType', 'accountEmail', 'accountId', 'username', 'name'] as const) {
    if (typeof input[key] === 'string') token[key] = input[key] as never;
  }
  if (Number.isFinite(input.expiresAt)) token.expiresAt = Number(input.expiresAt);
  return token;
}

function normalizeTokens(value: unknown): StoredOAuthTokens {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('OAuth token store payload is invalid.');
  const input = value as Record<string, unknown>;
  const tokens: StoredOAuthTokens = {};
  for (const provider of ['gmail', 'x', 'reddit', 'google-drive', 'google-files', 'microsoft-files'] as const) {
    if (input[provider] == null) continue;
    const token = tokenRecord(input[provider]);
    if (!token) throw new Error(`OAuth token store contains an invalid ${provider} record.`);
    tokens[provider] = token;
  }
  return tokens;
}

function tokenPayload(value: unknown): Record<string, unknown> {
  normalizeTokens(value);
  // Preserve providers that this binary does not know. A later binary may have
  // written one into the same encrypted schema; saving Gmail/X must not erase it.
  return Object.assign(Object.create(null) as Record<string, unknown>, value);
}

function isEnvelope(value: unknown): value is OAuthTokenEnvelope {
  if (!value || typeof value !== 'object') return false;
  const envelope = value as Record<string, unknown>;
  return envelope.schema === OAUTH_TOKEN_SCHEMA
    && envelope.algorithm === 'aes-256-gcm'
    && ['ciphertext', 'iv', 'tag'].every((key) => typeof envelope[key] === 'string' && envelope[key]);
}

export class OAuthTokenStore {
  private readonly connectionListeners = new Set<(provider: OAuthProvider) => void>();
  constructor(readonly filePath = godsEyeDataPath('oauth-tokens.json')) {}

  /** Runs after a provider's connection ends or a new generation begins (disconnect, reconnect, account change). */
  onConnectionChanged(listener: (provider: OAuthProvider) => void) {
    this.connectionListeners.add(listener);
    return () => { this.connectionListeners.delete(listener); };
  }

  private connectionChanged(provider: OAuthProvider) {
    for (const listener of this.connectionListeners) {
      try { listener(provider); } catch (error) { console.warn('OAuth connection listener failed', provider, error instanceof Error ? error.message : error); }
    }
  }

  read(): StoredOAuthTokens {
    return normalizeTokens(this.readPayload());
  }

  private readPayload(): Record<string, unknown> {
    if (!fs.existsSync(this.filePath)) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    } catch (error) {
      throw new Error('OAuth token store is unreadable.', { cause: error });
    }

    if (isEnvelope(parsed)) {
      try {
        return tokenPayload(JSON.parse(decryptLocalSecret(parsed, OAUTH_TOKEN_SCHEMA)));
      } catch (error) {
        throw new Error('OAuth token store authentication failed; refusing to overwrite it.', { cause: error });
      }
    }

    // An incomplete v2 envelope or a newer encrypted schema is not legacy
    // plaintext. Do not reinterpret it as an empty token map and overwrite it.
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      && ['schema', 'algorithm', 'ciphertext', 'iv', 'tag'].some((key) => key in parsed)) {
      throw new Error('OAuth token store envelope is unsupported or malformed; refusing to overwrite it.');
    }

    const legacyTokens = tokenPayload(parsed);
    this.write(legacyTokens);
    return legacyTokens;
  }

  save(provider: OAuthProvider, token: StoredOAuthToken) {
    const normalized = tokenRecord(token);
    if (!normalized) throw new Error(`Invalid ${provider} OAuth token record.`);
    const payload = this.readPayload();
    payload[provider] = normalized;
    this.write(payload);
  }

  /** A reconnect must receive a distinct generation even within the same millisecond. */
  saveNewConnection(provider: OAuthProvider, token: StoredOAuthToken): StoredOAuthToken {
    if (!Number.isSafeInteger(token.connectedAt) || token.connectedAt <= 0) {
      throw new Error(`Invalid ${provider} OAuth connection generation.`);
    }
    const payload = this.readPayload();
    const previous = normalizeTokens(payload)[provider];
    const connectedAt = Math.max(token.connectedAt, (previous?.connectedAt || 0) + 1);
    if (!Number.isSafeInteger(connectedAt)) throw new Error(`${provider} OAuth connection generation is exhausted.`);
    const next = tokenRecord({ ...token, connectedAt });
    if (!next) throw new Error(`Invalid ${provider} OAuth token record.`);
    payload[provider] = next;
    this.write(payload);
    this.connectionChanged(provider);
    return next;
  }

  /** Apply an async refresh/metadata result only to the exact token connection that started it. */
  updateIfCurrent(provider: OAuthProvider, expected: StoredOAuthToken, patch: Partial<StoredOAuthToken>): StoredOAuthToken | null {
    if (patch.connectedAt !== undefined) throw new Error('A token update cannot change its connection generation.');
    const payload = this.readPayload();
    const current = normalizeTokens(payload)[provider];
    if (!current || current.connectedAt !== expected.connectedAt
      || current.accessToken !== expected.accessToken
      || current.refreshToken !== expected.refreshToken) return null;
    const next = tokenRecord({ ...current, ...patch });
    if (!next) throw new Error(`Invalid ${provider} OAuth token update.`);
    payload[provider] = next;
    this.write(payload);
    // A new connection's account becomes known after the first read; that completes the connection change.
    if (next.accountEmail !== current.accountEmail || next.accountId !== current.accountId) this.connectionChanged(provider);
    return next;
  }

  clear(provider: OAuthProvider) {
    const payload = this.readPayload();
    delete payload[provider];
    this.write(payload);
    this.connectionChanged(provider);
  }

  private write(payload: Record<string, unknown>) {
    normalizeTokens(payload);
    const encrypted = encryptLocalSecret(JSON.stringify(payload), OAUTH_TOKEN_SCHEMA);
    const envelope: OAuthTokenEnvelope = {
      schema: OAUTH_TOKEN_SCHEMA,
      algorithm: 'aes-256-gcm',
      ...encrypted,
    };
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporaryPath = path.join(directory, `.${path.basename(this.filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
    let descriptor: number | null = null;
    try {
      descriptor = fs.openSync(temporaryPath, 'wx', 0o600);
      fs.writeFileSync(descriptor, `${JSON.stringify(envelope, null, 2)}\n`, 'utf8');
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = null;
      fs.renameSync(temporaryPath, this.filePath);
      fs.chmodSync(this.filePath, 0o600);
    } catch (error) {
      if (descriptor != null) fs.closeSync(descriptor);
      try { fs.unlinkSync(temporaryPath); } catch { /* Nothing to clean up. */ }
      throw error;
    }
  }
}

export const oauthTokenStore = new OAuthTokenStore();
