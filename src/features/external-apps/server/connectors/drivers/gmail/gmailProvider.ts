import { ConnectorError, ConnectorNoEffectError } from '../../types';
import type { OperationContext } from '../../types';
import type { PreparedGmailAction } from './gmailAction';
import type { GmailExecutionResult, GmailExecutor } from './gmailDriver';
import { buildGmailMime } from './gmailMime';

export interface GmailProviderAuth {
  accessToken: string;
  accountEmail: string;
  generation: string;
}

export interface GmailProviderDependencies {
  /** Resolve/refresh a token; never return one from another account or connection generation. */
  resolveAuth(context: OperationContext): Promise<GmailProviderAuth>;
  assertWriteReady(): void;
  /** Preserve the application's existing Gmail cooldown on provider quota errors. */
  recordProviderError(message: string, retryAfter: string | null): void;
  fetchImpl?: typeof fetch;
}

function providerMessage(value: unknown): string {
  if (!value || typeof value !== 'object') return 'Gmail request failed';
  const payload = value as { error?: { message?: unknown } };
  return typeof payload.error?.message === 'string' ? payload.error.message : 'Gmail request failed';
}

/** A returned 4xx rejection proves no mail effect; a lost response or 5xx does not. */
function confirmedNoEffectStatus(status: number) {
  return [400, 401, 403, 404, 429].includes(status);
}

function assertBoundConnection(context: OperationContext) {
  try { context.assertCurrentConnection(); }
  catch { throw new ConnectorNoEffectError('connection_changed'); }
}

export class GmailProviderExecutor implements GmailExecutor {
  constructor(private readonly deps: GmailProviderDependencies) {}

  async execute(action: PreparedGmailAction, context: OperationContext): Promise<GmailExecutionResult> {
    // All operations before fetch are local preparation/auth checks, not Gmail mail writes.
    assertBoundConnection(context);
    let auth: GmailProviderAuth;
    try {
      auth = await this.deps.resolveAuth(context);
      assertBoundConnection(context);
      if (!auth.accessToken || !auth.accountEmail || auth.accountEmail.toLowerCase() !== context.connection.accountId.toLowerCase()
        || auth.generation !== context.connection.generation) {
        throw new Error('Gmail account binding changed.');
      }
      this.deps.assertWriteReady();
    } catch (error) {
      if (error instanceof ConnectorNoEffectError) throw error;
      const status = (error as { status?: unknown } | null)?.status;
      const code = error instanceof ConnectorError ? error.code : status === 429 ? 'rate_limited' : 'provider_error';
      throw new ConnectorNoEffectError(code);
    }

    const mime = buildGmailMime({
      to: action.to.length ? action.to : ['undisclosed-recipients:;'],
      cc: action.cc,
      bcc: action.bcc,
      from: auth.accountEmail,
      replyTo: auth.accountEmail,
      subject: action.subject,
      html: action.html,
      text: action.text,
      inReplyTo: action.inReplyTo,
      references: action.references,
      attachments: action.attachments,
      headers: action.headers,
    });
    const raw = Buffer.from(mime, 'utf8').toString('base64url');
    const url = action.kind === 'send'
      ? 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
      : action.draftId
        ? `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(action.draftId)}`
        : 'https://gmail.googleapis.com/gmail/v1/users/me/drafts';
    const body = action.kind === 'send'
      ? { raw, ...(action.threadId ? { threadId: action.threadId } : {}) }
      : { message: { raw, ...(action.threadId ? { threadId: action.threadId } : {}) } };

    // A reconnect during auth preparation must never redirect this approved action to a new account.
    assertBoundConnection(context);
    const response = await (this.deps.fetchImpl || fetch)(url, {
      method: action.kind === 'draft' && action.draftId ? 'PUT' : 'POST',
      headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      // A timeout after dispatch is an unknown outcome, never permission to resend.
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      try { this.deps.recordProviderError(providerMessage(payload), response.headers.get('retry-after')); }
      catch { /* A cooldown-recording failure cannot justify retrying an uncertain provider write. */ }
      if (confirmedNoEffectStatus(response.status)) {
        throw new ConnectorNoEffectError(response.status === 429 ? 'rate_limited' : 'provider_error');
      }
      throw new Error('Gmail returned an ambiguous write failure.');
    }
    if (!payload || typeof payload !== 'object') throw new Error('Gmail write response did not contain a receipt.');
    const result = payload as { id?: unknown; threadId?: unknown; message?: { id?: unknown; threadId?: unknown } };
    if (typeof result.id !== 'string' || !result.id.trim()) throw new Error('Gmail write response did not contain a receipt.');
    if (action.kind === 'send') {
      const threadId = typeof result.threadId === 'string' && result.threadId ? result.threadId : action.threadId;
      return { messageId: result.id, ...(threadId ? { threadId } : {}) };
    }
    const threadId = typeof result.message?.threadId === 'string' && result.message.threadId
      ? result.message.threadId : action.threadId;
    return {
      draftId: result.id,
      ...(typeof result.message?.id === 'string' ? { messageId: result.message.id } : {}),
      ...(threadId ? { threadId } : {}),
    };
  }
}
