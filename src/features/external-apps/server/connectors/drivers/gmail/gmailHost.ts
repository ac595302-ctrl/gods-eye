import type { StoredOAuthToken } from '../../../oauth/oauthTokenStore';
import { ConnectorError, ConnectorNoEffectError } from '../../types';
import type { OperationContext, ProviderConnectionSnapshot } from '../../types';
import { GmailConnectorDriver } from './gmailDriver';
import { gmailConnectionSnapshot, gmailMailboxKey } from './gmailConnection';
import { GmailProviderExecutor } from './gmailProvider';
import { FetchGmailReadTransport, GmailReadConnectorDriver } from './gmailReadDriver';
import type { GmailReadAuthorization, GmailReadTransport } from './gmailReadDriver';
import { gmailReplyTargetFromMessage, type GmailReplyTarget } from './gmailReplyTarget';

export interface GmailHostDependencies {
  readRevision?(): string | null;
  currentToken(): StoredOAuthToken | undefined;
  validToken(): Promise<StoredOAuthToken>;
  resolveAccountEmail(token: StoredOAuthToken): Promise<string>;
  assertWriteReady(): void;
  assertReadReady(): void;
  recordReadRateLimit(retryAfterMs?: number): void;
  recordProviderError(message: string, retryAfter: string | null): void;
  fetchImpl?: typeof fetch;
  readTransport?: GmailReadTransport;
}

function assertBound(context: OperationContext) {
  try { context.assertCurrentConnection(); }
  catch { throw new ConnectorError('connection_changed', 'The Gmail connection changed during authorization.'); }
}

async function resolveBoundAuthorization(deps: GmailHostDependencies, context: OperationContext): Promise<GmailReadAuthorization> {
  assertBound(context);
  const token = await deps.validToken();
  assertBound(context);
  const accountEmail = await deps.resolveAccountEmail(token);
  assertBound(context);
  const current = deps.currentToken();
  const snapshot = gmailConnectionSnapshot(current);
  if (!current || !snapshot || current.accessToken !== token.accessToken
    || snapshot.accountId !== context.connection.accountId
    || snapshot.generation !== context.connection.generation
    || accountEmail.trim().toLowerCase() !== snapshot.accountId) {
    throw new ConnectorError('connection_changed', 'The Gmail account or connection generation changed during authorization.');
  }
  return { accessToken: token.accessToken, accountEmail: snapshot.accountId,
    generation: snapshot.generation, scopes: snapshot.scopes };
}

/** One adapter from the existing encrypted OAuth owner into the gateway's Gmail driver. */
export class GmailConnectorHost {
  readonly driver: GmailConnectorDriver;
  private readonly readTransport: GmailReadTransport;

  constructor(private readonly deps: GmailHostDependencies) {
    this.readTransport = deps.readTransport || new FetchGmailReadTransport(deps.fetchImpl);
    const readDriver = new GmailReadConnectorDriver(
      { resolve: (context) => resolveBoundAuthorization(this.deps, context) },
      { assertReady: deps.assertReadReady, recordRateLimit: deps.recordReadRateLimit },
      this.readTransport,
      () => this.mailboxKey(),
    );
    this.driver = new GmailConnectorDriver(new GmailProviderExecutor({
      resolveAuth: async (context) => {
        try {
          const auth = await resolveBoundAuthorization(this.deps, context);
          return { accessToken: auth.accessToken, accountEmail: auth.accountEmail, generation: auth.generation };
        } catch (error) {
          if (error instanceof ConnectorError && error.code === 'connection_changed') {
            throw new ConnectorNoEffectError('connection_changed');
          }
          throw error;
        }
      },
      assertWriteReady: deps.assertWriteReady,
      recordProviderError: deps.recordProviderError,
      fetchImpl: deps.fetchImpl,
    }), readDriver);
  }

  connection(): ProviderConnectionSnapshot | null {
    return gmailConnectionSnapshot(this.deps.currentToken());
  }

  mailboxKey() {
    return gmailMailboxKey(this.connection(), this.deps.readRevision?.() ?? null);
  }

  /** Operator-only media route supplies a MIME part, never an arbitrary remote URL. */
  async attachment(messageId: string, partId: string, signal?: AbortSignal, expectedKey?: string) {
    const assertRead = () => {
      signal?.throwIfAborted();
      if ((expectedKey || this.deps.readRevision) && (!expectedKey || expectedKey !== this.mailboxKey())) {
        throw new ConnectorError('connection_changed', 'Reopen this message under the current Gmail account.');
      }
    };
    assertRead();
    if (!/^[A-Za-z0-9_-]{8,160}$/.test(messageId) || !/^[0-9.]{1,80}$/.test(partId)) throw new ConnectorError('invalid_input', 'Invalid Gmail MIME part.');
    const snapshot = await this.ensureConnection();
    assertRead();
    if (!snapshot) throw new ConnectorError('not_connected', 'Connect Gmail first.');
    if (!snapshot.scopes.some(scope => ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.modify', 'https://mail.google.com/'].includes(scope))) throw new ConnectorError('scope_missing', 'Google message-read permission is required.');
    const context: OperationContext = { connection: snapshot, signal, assertCurrentConnection: () => { assertRead(); const current = this.connection(); if (!current || current.accountId !== snapshot.accountId || current.generation !== snapshot.generation) throw new ConnectorError('connection_changed', 'Gmail account changed.'); } };
    this.deps.assertReadReady();
    const auth = await resolveBoundAuthorization(this.deps, context);
    const transport = this.deps.readTransport || new FetchGmailReadTransport(this.deps.fetchImpl, { maxResponseBytes: 12 * 1024 * 1024 });
    const get = async (endpoint: string, params: URLSearchParams) => { this.deps.assertReadReady(); context.assertCurrentConnection(); const response = await transport.get(endpoint, params, auth.accessToken, signal); context.assertCurrentConnection(); if (response.status === 429) this.deps.recordReadRateLimit(response.retryAfterMs); if (response.status !== 200) throw new ConnectorError('provider_error', 'Gmail attachment could not be loaded.'); return response.payload as Record<string, unknown>; };
    const message = await get(`/gmail/v1/users/me/messages/${messageId}`, new URLSearchParams({ format: 'full' }));
    if (message.id !== messageId) throw new ConnectorError('invalid_output', 'Unexpected Gmail message.');
    let found: Record<string, unknown> | undefined, visited = 0;
    const visit = (value: unknown, depth: number) => { if (depth > 8 || ++visited > 100) throw new ConnectorError('invalid_output', 'MIME metadata is too large.'); if (!value || typeof value !== 'object') return; const part = value as Record<string, unknown>; if (part.partId === partId) { if (found) throw new ConnectorError('invalid_output', 'Duplicate Gmail MIME part.'); found = part; } if (Array.isArray(part.parts)) for (const child of part.parts) visit(child, depth + 1); };
    visit(message.payload, 0);
    if (!found) throw new ConnectorError('not_found', 'Attachment is not part of this email.');
    const body = found.body as { size?: unknown; attachmentId?: unknown; data?: unknown } | undefined;
    if (!body || typeof body.size !== 'number' || body.size < 0 || body.size > 8 * 1024 * 1024) throw new ConnectorError('invalid_output', 'Attachments are limited to 8 MB.');
    let encoded = body.data;
    if (body.attachmentId !== undefined) { if (typeof body.attachmentId !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(body.attachmentId)) throw new ConnectorError('invalid_output', 'Invalid attachment identifier.'); encoded = (await get(`/gmail/v1/users/me/messages/${messageId}/attachments/${body.attachmentId}`, new URLSearchParams())).data; }
    if (typeof encoded !== 'string' || encoded.length > Math.ceil(8 * 1024 * 1024 * 4 / 3) + 4 || !/^[A-Za-z0-9_-]*={0,2}$/.test(encoded)) throw new ConnectorError('invalid_output', 'Invalid attachment data.');
    const bytes = Buffer.from(encoded, 'base64url'); if (bytes.length !== body.size) throw new ConnectorError('invalid_output', 'Attachment size did not match its MIME metadata.');
    context.assertCurrentConnection();
    return { bytes, filename: typeof found.filename === 'string' && found.filename ? found.filename.slice(0, 200) : 'inline-image', mimeType: typeof found.mimeType === 'string' ? found.mimeType : 'application/octet-stream' };
  }

  /** Explicit bootstrap before a proposal; no provider mail write occurs here. */
  async ensureConnection(): Promise<ProviderConnectionSnapshot | null> {
    const token = await this.deps.validToken();
    const accountEmail = await this.deps.resolveAccountEmail(token);
    const current = this.deps.currentToken();
    if (!current || current.accessToken !== token.accessToken || current.connectedAt !== token.connectedAt) return null;
    const snapshot = gmailConnectionSnapshot(current);
    return snapshot && accountEmail.trim().toLowerCase() === snapshot.accountId ? snapshot : null;
  }

  /** Bounded, account-bound read of immutable reply headers before a proposal is created. */
  async replyTarget(messageId: string, assertSelection?: () => void): Promise<GmailReplyTarget> {
    if (!/^[A-Za-z0-9_-]{8,160}$/.test(messageId)) {
      throw new ConnectorError('invalid_input', 'Valid Gmail messageId is required.');
    }
    assertSelection?.();
    const snapshot = await this.ensureConnection();
    assertSelection?.();
    if (!snapshot) throw new ConnectorError('not_connected', 'Gmail account verification is required.');
    const context: OperationContext = {
      connection: { accountId: snapshot.accountId, generation: snapshot.generation },
      assertCurrentConnection: () => {
        assertSelection?.();
        const current = this.connection();
        if (!current || current.accountId !== snapshot.accountId || current.generation !== snapshot.generation) {
          throw new ConnectorError('connection_changed', 'The Gmail connection changed during reply preparation.');
        }
      },
    };
    if (!snapshot.scopes.some((scope) => [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.modify',
      'https://mail.google.com/',
    ].includes(scope))) {
      throw new ConnectorError('scope_missing', 'Gmail reply preparation requires message-read access.');
    }
    this.deps.assertReadReady();
    const auth = await resolveBoundAuthorization(this.deps, context);
    this.deps.assertReadReady();
    context.assertCurrentConnection();
    const query = new URLSearchParams({ format: 'metadata' });
    for (const header of ['From', 'Subject', 'Message-ID', 'References']) query.append('metadataHeaders', header);
    const response = await this.readTransport.get(`/gmail/v1/users/me/messages/${messageId}`, query, auth.accessToken);
    context.assertCurrentConnection();
    if (response.status === 429) this.deps.recordReadRateLimit(response.retryAfterMs);
    if (response.status < 200 || response.status >= 300) {
      throw new ConnectorError(response.status === 429 ? 'rate_limited' : 'provider_error', 'Gmail reply source could not be read.');
    }
    const target = gmailReplyTargetFromMessage(response.payload);
    if (!target.threadId) throw new ConnectorError('invalid_output', 'Gmail reply source has no verified thread ID.');
    return target;
  }
}
