import { createHash } from 'node:crypto';
import {
  arraySchema,
  booleanSchema,
  numberSchema,
  objectSchema,
  optionalSchema,
  SchemaValidationError,
  stringSchema,
  type RuntimeSchema,
} from '../../schema';
import { ConnectorError } from '../../types';
import type {
  AgentProjectionContext,
  ConnectorDriver,
  ConnectorOperation,
  GrantConstraints,
  OperationContext,
  ProviderConnectionSnapshot,
} from '../../types';

const GMAIL_API_ORIGIN = 'https://gmail.googleapis.com';
const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL_MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const GMAIL_FULL_SCOPE = 'https://mail.google.com/';
const GMAIL_LABELS_SCOPE = 'https://www.googleapis.com/auth/gmail.labels';
const GMAIL_READ_SCOPES = [GMAIL_READONLY_SCOPE, GMAIL_MODIFY_SCOPE, GMAIL_FULL_SCOPE] as const;
const GMAIL_LABEL_SCOPES = [...GMAIL_READ_SCOPES, GMAIL_LABELS_SCOPE] as const;
const ALLOWED_LABELS_CONSTRAINT = 'allowedLabelIds';

const MAX_PAGE_SIZE = 25;
const MAX_LABELS_PER_REQUEST = 8;
const MAX_GRANTED_LABELS = 16;
const MAX_LABELS_PER_MESSAGE = 40;
const MAX_THREAD_MESSAGES_READ = 200;
const MAX_THREAD_MESSAGES_OUTPUT = 20;
const MAX_BODY_CHARS = 12_000;
const MAX_HTML_CHARS = 80_000;
const MAX_SNIPPET_CHARS = 2_000;
const MAX_OUTPUT_BYTES = 512 * 1024;
const MAX_OUTPUT_ITEMS = 1_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TIMEOUT_MS = 10_000;

export interface GmailReadAuthorization {
  accessToken: string;
  accountEmail: string;
  generation: string;
  scopes: readonly string[];
}

/** Inject the existing Gmail host's account-bound refresh/profile resolver; this driver owns no token storage. */
export interface GmailReadAuthorizationResolver {
  resolve(context: OperationContext): Promise<GmailReadAuthorization>;
}

export interface GmailReadTransportResponse {
  status: number;
  payload: unknown;
  retryAfterMs?: number;
}

/** Test seam for the Gmail read-only HTTP boundary. Implementations must remain GET-only. */
export interface GmailReadTransport {
  get(path: string, params: URLSearchParams, accessToken: string, signal?: AbortSignal): Promise<GmailReadTransportResponse>;
}

/** Supplied by the existing Gmail host so new reads share its durable read cooldown. */
export interface GmailReadCooldown {
  assertReady(): void;
  recordRateLimit(retryAfterMs?: number): void;
}

export type GmailReadTransportFailure = 'timeout' | 'network' | 'response_too_large' | 'invalid_json' | 'cancelled';

export class GmailReadTransportError extends Error {
  constructor(readonly failure: GmailReadTransportFailure) {
    super(`Gmail read transport failed: ${failure}`);
    this.name = 'GmailReadTransportError';
  }
}

interface GmailReadTransportOptions {
  timeoutMs?: number;
  maxResponseBytes?: number;
}

async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new GmailReadTransportError('response_too_large');
  }
  if (!response.body) return {};

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new GmailReadTransportError('response_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new GmailReadTransportError('invalid_json');
  }
}

function retryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.ceil(seconds * 1000), 60 * 60_000);
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return undefined;
  return Math.min(Math.max(0, date - Date.now()), 60 * 60_000);
}

function allowedReadPath(path: string): boolean {
  if (path === '/gmail/v1/users/me/labels' || path === '/gmail/v1/users/me/messages') return true;
  if (/^\/gmail\/v1\/users\/me\/messages\/[A-Za-z0-9_-]{1,160}\/attachments\/[A-Za-z0-9_-]{1,1024}$/.test(path)) return true;
  return /^\/gmail\/v1\/users\/me\/(?:messages|threads)\/[A-Za-z0-9_-]{1,160}$/.test(path);
}

/** Fixed-origin Gmail GET transport. Redirects, oversized bodies, and malformed JSON are rejected. */
export class FetchGmailReadTransport implements GmailReadTransport {
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    options: GmailReadTransportOptions = {},
  ) {
    this.timeoutMs = Number.isSafeInteger(options.timeoutMs)
      ? Math.max(1, Math.min(options.timeoutMs!, MAX_TIMEOUT_MS)) : MAX_TIMEOUT_MS;
    this.maxResponseBytes = Number.isSafeInteger(options.maxResponseBytes)
      ? Math.max(1, Math.min(options.maxResponseBytes!, 12 * 1024 * 1024)) : MAX_RESPONSE_BYTES;
  }

  async get(path: string, params: URLSearchParams, accessToken: string, signal?: AbortSignal): Promise<GmailReadTransportResponse> {
    if (!allowedReadPath(path) || path.includes('..') || /[?#]/.test(path)
      || !accessToken || accessToken.length > 16_384) {
      throw new GmailReadTransportError('network');
    }
    if (signal?.aborted) throw new GmailReadTransportError('cancelled');
    const url = new URL(path, GMAIL_API_ORIGIN);
    if (url.origin !== GMAIL_API_ORIGIN) throw new GmailReadTransportError('network');
    params.forEach((value, key) => url.searchParams.append(key, value));

    const controller = new AbortController();
    const abortForCaller = () => controller.abort();
    signal?.addEventListener('abort', abortForCaller, { once: true });
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      if (signal?.aborted) throw new GmailReadTransportError('cancelled');
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });
      const payload = await readBoundedJson(response, this.maxResponseBytes);
      const retryAfter = retryAfterMs(response.headers.get('retry-after'));
      return {
        status: response.status,
        payload,
        ...(retryAfter === undefined ? {} : { retryAfterMs: retryAfter }),
      };
    } catch (error) {
      if (error instanceof GmailReadTransportError) throw error;
      if (signal?.aborted) throw new GmailReadTransportError('cancelled');
      if (controller.signal.aborted) throw new GmailReadTransportError('timeout');
      throw new GmailReadTransportError('network');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abortForCaller);
    }
  }
}

interface GmailLabel {
  id: string;
  name: string;
  type: 'system' | 'user';
}

export interface GmailMessage {
  mailboxKey?: string;
  readRevision?: string;
  id: string;
  threadId: string;
  labelIds: string[];
  subject?: string;
  from?: string;
  receivedAt?: string;
  snippet?: string;
  bodyText?: string;
  bodyHtml?: string;
  attachments?: Array<{ filename: string; mimeType: string; size: number; partId?: string; contentId?: string }>;
}

interface GmailListInput {
  limit: number;
  query?: string;
  labelIds?: string[];
  pageToken?: string;
}

interface GmailMessageInput {
  messageId: string;
  labelIds: string[] | undefined;
  includeBody: boolean;
}

interface GmailThreadInput {
  threadId: string;
  labelIds: string[] | undefined;
  includeBody: boolean;
}

interface GmailLabelsOutput { labels: GmailLabel[] }
interface GmailSearchOutput { messages: GmailMessage[]; nextPageToken?: string }
interface GmailMessageOutput { message: GmailMessage | null }
interface GmailThreadOutput { threadId: string; messages: GmailMessage[]; truncated: boolean }

const safeLabelIdSchema = stringSchema({ minLength: 1, maxLength: 128 });
const providerIdSchema = stringSchema({ minLength: 1, maxLength: 160 });
const pageTokenSchema: RuntimeSchema<string> = {
  parse(value, path = '$') {
    if (typeof value !== 'string' || value.length < 1 || value.length > 2_000
      || /[\u0000-\u0020\u007f]/.test(value)) {
      throw new SchemaValidationError(path, 'must be a bounded Gmail pagination token.');
    }
    return value;
  },
};

function uniqueLabelIds(value: string[] | undefined, path: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (value.length < 1 || value.length > MAX_LABELS_PER_REQUEST) {
    throw new SchemaValidationError(path, `must contain between 1 and ${MAX_LABELS_PER_REQUEST} labels.`);
  }
  if (new Set(value).size !== value.length) throw new SchemaValidationError(path, 'must not contain duplicate label IDs.');
  return value;
}

const listInputSchema: RuntimeSchema<GmailListInput> = {
  parse(value, path = '$') {
    const parsed = objectSchema({
      limit: numberSchema({ integer: true, min: 1, max: MAX_PAGE_SIZE }),
      query: optionalSchema(stringSchema({ maxLength: 500 })),
      labelIds: optionalSchema(arraySchema(safeLabelIdSchema, { maxItems: MAX_LABELS_PER_REQUEST })),
      pageToken: optionalSchema(pageTokenSchema),
    }).parse(value, path);
    const query = parsed.query?.trim();
    return {
      limit: parsed.limit,
      ...(query ? { query } : {}),
      ...(uniqueLabelIds(parsed.labelIds, `${path}.labelIds`) ? { labelIds: parsed.labelIds } : {}),
      ...(parsed.pageToken ? { pageToken: parsed.pageToken } : {}),
    };
  },
};

function detailInputSchema<T extends GmailMessageInput | GmailThreadInput>(idField: 'messageId' | 'threadId'): RuntimeSchema<T> {
  return {
    parse(value, path = '$') {
      const parsed = objectSchema({
        [idField]: providerIdSchema,
        labelIds: optionalSchema(arraySchema(safeLabelIdSchema, { maxItems: MAX_LABELS_PER_REQUEST })),
        includeBody: optionalSchema(booleanSchema()),
      }).parse(value, path);
      const labels = uniqueLabelIds(parsed.labelIds, `${path}.labelIds`);
      return {
        [idField]: parsed[idField],
        ...(labels ? { labelIds: labels } : {}),
        includeBody: parsed.includeBody === true,
      } as T;
    },
  };
}

const emptyInputSchema: RuntimeSchema<Record<string, never>> = objectSchema({});

const labelTypeSchema: RuntimeSchema<'system' | 'user'> = {
  parse(value, path = '$') {
    if (value !== 'system' && value !== 'user') throw new SchemaValidationError(path, 'must be system or user.');
    return value;
  },
};
const labelSchema: RuntimeSchema<GmailLabel> = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 128 }),
  name: stringSchema({ minLength: 1, maxLength: 160 }),
  type: labelTypeSchema,
}) as RuntimeSchema<GmailLabel>;

const optionalSafeString = (maxLength: number) => optionalSchema(stringSchema({ maxLength }));
const messageSchema: RuntimeSchema<GmailMessage> = objectSchema({
  mailboxKey: optionalSafeString(64),
  readRevision: optionalSafeString(64),
  id: providerIdSchema,
  threadId: providerIdSchema,
  labelIds: arraySchema(safeLabelIdSchema, { maxItems: MAX_LABELS_PER_MESSAGE }),
  subject: optionalSafeString(500),
  from: optionalSafeString(500),
  receivedAt: optionalSafeString(40),
  snippet: optionalSafeString(320),
  bodyText: optionalSafeString(MAX_BODY_CHARS),
  bodyHtml: optionalSafeString(MAX_HTML_CHARS),
  attachments: optionalSchema(arraySchema(objectSchema({
    filename: stringSchema({ minLength: 1, maxLength: 200 }),
    mimeType: stringSchema({ minLength: 1, maxLength: 100 }),
    size: numberSchema({ integer: true, min: 0, max: Number.MAX_SAFE_INTEGER }),
    partId: optionalSafeString(80), contentId: optionalSafeString(200),
  }), { maxItems: 20 })),
}) as RuntimeSchema<GmailMessage>;

const labelsOutputSchema: RuntimeSchema<GmailLabelsOutput> = objectSchema({
  labels: arraySchema(labelSchema, { maxItems: 100 }),
}) as RuntimeSchema<GmailLabelsOutput>;
const searchOutputSchema: RuntimeSchema<GmailSearchOutput> = objectSchema({
  messages: arraySchema(messageSchema, { maxItems: MAX_PAGE_SIZE }),
  nextPageToken: optionalSchema(pageTokenSchema),
}) as RuntimeSchema<GmailSearchOutput>;
const messageOutputSchema: RuntimeSchema<GmailMessageOutput> = objectSchema({
  message: { parse(value: unknown, path = '$') { return value === null ? null : messageSchema.parse(value, path); } },
}) as RuntimeSchema<GmailMessageOutput>;
const threadOutputSchema: RuntimeSchema<GmailThreadOutput> = objectSchema({
  threadId: providerIdSchema,
  messages: arraySchema(messageSchema, { maxItems: MAX_THREAD_MESSAGES_OUTPUT }),
  truncated: booleanSchema(),
}) as RuntimeSchema<GmailThreadOutput>;

interface GmailAgentMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  subject?: string;
  from?: string;
  receivedAt?: string;
  snippet?: string;
}

interface GmailAgentLabelsOutput { labels: GmailLabel[] }
interface GmailAgentSearchOutput { messages: GmailAgentMessage[]; nextPageToken?: string }
interface GmailAgentMessageOutput { message: GmailAgentMessage | null }
interface GmailAgentThreadOutput { threadId: string; messages: GmailAgentMessage[]; truncated: boolean }

const agentMessageSchema: RuntimeSchema<GmailAgentMessage> = objectSchema({
  id: providerIdSchema,
  threadId: providerIdSchema,
  labelIds: arraySchema(safeLabelIdSchema, { maxItems: 3 }),
  subject: optionalSafeString(180),
  from: optionalSafeString(180),
  receivedAt: optionalSafeString(40),
  snippet: optionalSafeString(180),
}) as RuntimeSchema<GmailAgentMessage>;
const agentLabelsOutputSchema: RuntimeSchema<GmailAgentLabelsOutput> = objectSchema({
  labels: arraySchema(labelSchema, { maxItems: MAX_GRANTED_LABELS }),
}) as RuntimeSchema<GmailAgentLabelsOutput>;
const agentSearchOutputSchema: RuntimeSchema<GmailAgentSearchOutput> = objectSchema({
  messages: arraySchema(agentMessageSchema, { maxItems: 10 }),
  nextPageToken: optionalSchema(pageTokenSchema),
}) as RuntimeSchema<GmailAgentSearchOutput>;
const agentMessageOutputSchema: RuntimeSchema<GmailAgentMessageOutput> = objectSchema({
  message: { parse(value: unknown, path = '$') { return value === null ? null : agentMessageSchema.parse(value, path); } },
}) as RuntimeSchema<GmailAgentMessageOutput>;
const agentThreadOutputSchema: RuntimeSchema<GmailAgentThreadOutput> = objectSchema({
  threadId: providerIdSchema,
  messages: arraySchema(agentMessageSchema, { maxItems: 8 }),
  truncated: booleanSchema(),
}) as RuntimeSchema<GmailAgentThreadOutput>;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    ? value as Record<string, unknown> : undefined;
}

function boundedProviderString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return normalized && normalized.length <= maxLength ? normalized : undefined;
}

function safeIdentifier(value: unknown, maxLength = 160): string | undefined {
  return typeof value === 'string' && value.length <= maxLength && /^[A-Za-z0-9_-]+$/.test(value)
    ? value : undefined;
}

function parseProviderLabel(value: unknown): GmailLabel {
  const label = asRecord(value);
  const id = label && safeIdentifier(label.id, 128);
  const name = label && boundedProviderString(label.name, 160);
  if (!label || !id || !name || (label.type !== 'system' && label.type !== 'user')) {
    throw new ConnectorError('invalid_output', 'Gmail returned a label that failed the read contract.');
  }
  return labelSchema.parse({ id, name, type: label.type });
}

function headerMap(value: unknown): Map<string, string> {
  const payload = asRecord(value);
  const headers = asRecord(payload?.payload)?.headers;
  if (headers === undefined) return new Map();
  if (!Array.isArray(headers) || headers.length > 100) {
    throw new ConnectorError('invalid_output', 'Gmail returned malformed message headers.');
  }
  const result = new Map<string, string>();
  for (const entry of headers) {
    const header = asRecord(entry);
    if (!header || typeof header.name !== 'string' || typeof header.value !== 'string') {
      throw new ConnectorError('invalid_output', 'Gmail returned malformed message headers.');
    }
    const name = header.name.trim().toLowerCase();
    if (!name || name.length > 100) continue;
    if (['from', 'subject', 'date'].includes(name) && !result.has(name)) {
      const clean = boundedProviderString(header.value, 1_000);
      if (clean) result.set(name, clean);
    }
  }
  return result;
}

function parseLabelIds(value: unknown): string[] {
  // Gmail may omit labelIds for an unlabelled message. It remains visible to
  // the operator, but never satisfies an agent's explicit label grant.
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_LABELS_PER_MESSAGE) {
    throw new ConnectorError('invalid_output', 'Gmail returned malformed message label data.');
  }
  const labels = value.map((label) => safeIdentifier(label, 128));
  if (labels.some((label) => !label) || new Set(labels).size !== labels.length) {
    throw new ConnectorError('invalid_output', 'Gmail returned malformed message label data.');
  }
  return labels as string[];
}

function receivedAt(value: Record<string, unknown>, headers: Map<string, string>): string | undefined {
  const internalDate = typeof value.internalDate === 'string' && /^\d{1,16}$/.test(value.internalDate)
    ? Number(value.internalDate) : Number.NaN;
  const parsed = Number.isSafeInteger(internalDate) ? internalDate : Date.parse(headers.get('date') || '');
  return Number.isFinite(parsed) && parsed > 0 ? new Date(parsed).toISOString() : undefined;
}

function decodePlainBody(value: unknown): string {
  const root = asRecord(value);
  const payload = asRecord(root?.payload);
  if (!payload) return '';
  const collected: string[] = [];
  let visited = 0;
  const visit = (partValue: unknown, depth: number) => {
    if (depth > 8 || visited >= 100) throw new ConnectorError('invalid_output', 'Gmail returned an over-nested message body.');
    const part = asRecord(partValue);
    if (!part) throw new ConnectorError('invalid_output', 'Gmail returned malformed message body data.');
    visited += 1;
    // Never fetch or decode MIME attachments, even when their type is text/plain.
    if (typeof part.filename === 'string' && part.filename.trim()) return;
    const body = asRecord(part.body);
    if (body && typeof body.attachmentId === 'string' && body.attachmentId) return;
    if (part.mimeType === 'text/plain' && typeof body?.data === 'string') {
      const encoded = body.data;
      if (encoded.length > Math.ceil(MAX_RESPONSE_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9_-]*={0,2}$/.test(encoded)) {
        throw new ConnectorError('invalid_output', 'Gmail returned malformed plain-text content.');
      }
      const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
      if (decoded.length) collected.push(decoded);
      return;
    }
    if (part.parts !== undefined) {
      if (!Array.isArray(part.parts) || part.parts.length > 100) {
        throw new ConnectorError('invalid_output', 'Gmail returned malformed MIME parts.');
      }
      for (const child of part.parts) visit(child, depth + 1);
    }
  };
  visit(payload, 0);
  const normalized = collected.join('\n\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return normalized.length > MAX_BODY_CHARS ? normalized.slice(0, MAX_BODY_CHARS) : normalized;
}

function decodeHtmlBody(value: unknown): string {
  const payload = asRecord(asRecord(value)?.payload);
  if (!payload) return '';
  let visited = 0;
  let found = '';
  const visit = (partValue: unknown, depth: number) => {
    if (depth > 8 || visited >= 100) throw new ConnectorError('invalid_output', 'Gmail returned an over-nested HTML message.');
    const part = asRecord(partValue);
    if (!part) throw new ConnectorError('invalid_output', 'Gmail returned malformed HTML MIME data.');
    visited += 1;
    if (typeof part.filename === 'string' && part.filename.trim()) return;
    const body = asRecord(part.body);
    if (body && typeof body.attachmentId === 'string' && body.attachmentId) return;
    if (!found && part.mimeType === 'text/html' && typeof body?.data === 'string') {
      const encoded = body.data;
      if (encoded.length > Math.ceil(MAX_RESPONSE_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9_-]*={0,2}$/.test(encoded)) {
        throw new ConnectorError('invalid_output', 'Gmail returned malformed HTML content.');
      }
      found = Buffer.from(encoded, 'base64url').toString('utf8').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, MAX_HTML_CHARS);
    }
    if (part.parts !== undefined) {
      if (!Array.isArray(part.parts) || part.parts.length > 100) throw new ConnectorError('invalid_output', 'Gmail returned malformed MIME parts.');
      for (const child of part.parts) visit(child, depth + 1);
    }
  };
  visit(payload, 0);
  return found;
}

function parseAttachmentMetadata(value: unknown): GmailMessage['attachments'] {
  const payload = asRecord(asRecord(value)?.payload);
  if (!payload) return undefined;
  const attachments: NonNullable<GmailMessage['attachments']> = [];
  let visited = 0;
  const visit = (partValue: unknown, depth: number) => {
    if (depth > 8 || visited >= 100) throw new ConnectorError('invalid_output', 'Gmail returned over-nested MIME metadata.');
    const part = asRecord(partValue);
    if (!part) throw new ConnectorError('invalid_output', 'Gmail returned malformed MIME metadata.');
    visited += 1;
    const headers = Array.isArray(part.headers) ? part.headers : [];
    const cidHeader = headers.map(asRecord).find(header => typeof header?.name === 'string' && header.name.toLowerCase() === 'content-id');
    const contentId = boundedProviderString(cidHeader?.value, 200)?.replace(/^<|>$/g, '');
    const filename = boundedProviderString(part.filename, 200) || (contentId ? 'Inline image' : '');
    if (filename && attachments.length < 20) {
      const mimeType = boundedProviderString(part.mimeType, 100) || 'application/octet-stream';
      const rawSize = asRecord(part.body)?.size;
      const size = typeof rawSize === 'number' && Number.isSafeInteger(rawSize) ? rawSize : 0;
      const partId = typeof part.partId === 'string' && /^[0-9.]{1,80}$/.test(part.partId) ? part.partId : undefined;
      attachments.push({ filename, mimeType, size: Math.max(0, size), ...(partId ? { partId } : {}), ...(contentId ? { contentId } : {}) });
    }
    if (part.parts !== undefined) {
      if (!Array.isArray(part.parts) || part.parts.length > 100) throw new ConnectorError('invalid_output', 'Gmail returned malformed MIME parts.');
      for (const child of part.parts) visit(child, depth + 1);
    }
  };
  visit(payload, 0);
  return attachments.length ? attachments : undefined;
}

function parseProviderMessage(value: unknown, expectedId?: string): GmailMessage {
  const raw = asRecord(value);
  const id = raw && safeIdentifier(raw.id);
  const threadId = raw && safeIdentifier(raw.threadId);
  if (!raw || !id || !threadId || (expectedId && id !== expectedId)) {
    throw new ConnectorError('invalid_output', 'Gmail returned a message that failed the read contract.');
  }
  const labels = parseLabelIds(raw.labelIds);
  const headers = headerMap(raw);
  const snippet = boundedProviderString(raw.snippet, MAX_SNIPPET_CHARS);
  const timestamp = receivedAt(raw, headers);
  const parsed: GmailMessage = {
    id,
    threadId,
    labelIds: labels,
    ...(headers.get('subject') ? { subject: headers.get('subject') } : {}),
    ...(headers.get('from') ? { from: headers.get('from') } : {}),
    ...(timestamp ? { receivedAt: timestamp } : {}),
    ...(snippet ? { snippet: snippet.slice(0, 320) } : {}),
  };
  return messageSchema.parse(parsed);
}

function stampGmailRead(message: GmailMessage, before: string): GmailMessage {
  const { id, threadId, subject, from, receivedAt, bodyText, bodyHtml, attachments } = message;
  const readRevision = createHash('sha256').update(JSON.stringify([
    'gmail-bounded-v1', before, id, threadId, subject, from, receivedAt, bodyText, bodyHtml, attachments,
  ])).digest('hex');
  return { ...message, mailboxKey: before, readRevision };
}

/** Same bounded representation for the legacy reader and the operator gateway. */
export function reviewedGmailMessage(value: unknown, expectedId: string, key: string) {
  const parsed = parseFullProviderMessage(value, expectedId, undefined);
  if (!parsed) throw new ConnectorError('invalid_output', 'Cannot establish the selected message.');
  return stampGmailRead(parsed, key);
}

function parseFullProviderMessage(
  value: unknown,
  expectedId: string,
  expectedThreadId: string | undefined,
  requiredLabels?: string[],
): GmailMessage | null {
  const message = parseProviderMessage(value, expectedId);
  if (expectedThreadId && message.threadId !== expectedThreadId) {
    throw new ConnectorError('invalid_output', 'Gmail returned a message outside the requested thread.');
  }
  // Check the labels carried by this full response before decoding or projecting
  // its body; labels may have changed since the earlier metadata request.
  if (!matchesRequestedLabels(message, requiredLabels)) return null;
  const bodyText = decodePlainBody(value);
  const bodyHtml = decodeHtmlBody(value);
  const attachments = parseAttachmentMetadata(value);
  return messageSchema.parse({ ...message, ...(bodyText ? { bodyText } : {}), ...(bodyHtml ? { bodyHtml } : {}), ...(attachments ? { attachments } : {}) });
}

function providerError(operation: string, response: GmailReadTransportResponse): ConnectorError {
  if (response.status === 429) {
    return new ConnectorError('rate_limited', `Gmail rate-limited the ${operation} read.`,
      response.retryAfterMs === undefined ? {} : { retryAfterMs: response.retryAfterMs });
  }
  if (response.status === 404 && (operation === 'message' || operation === 'thread')) {
    return new ConnectorError('not_found', `The Gmail ${operation} was not found or is not accessible.`);
  }
  if (response.status === 401 || response.status === 403) {
    return new ConnectorError('provider_error', 'Gmail rejected the connected authorization or its read scope. Reconnect Gmail or review its granted scopes.');
  }
  if (response.status === 400) return new ConnectorError('invalid_input', `Gmail rejected the validated ${operation} request.`);
  return new ConnectorError('provider_error', `Gmail ${operation} read failed with HTTP ${response.status}.`);
}

function transportError(error: GmailReadTransportError): ConnectorError {
  if (error.failure === 'cancelled') return new ConnectorError('provider_error', 'The Gmail read was cancelled.');
  if (error.failure === 'timeout') return new ConnectorError('provider_error', 'Gmail did not respond within the connector time limit.');
  if (error.failure === 'response_too_large') return new ConnectorError('provider_error', 'Gmail returned a response larger than the connector limit; it was rejected.');
  if (error.failure === 'invalid_json') return new ConnectorError('provider_error', 'Gmail returned malformed JSON; the response was rejected.');
  return new ConnectorError('provider_error', 'Gmail could not be reached for this read.');
}

function assertConnection(context: OperationContext) {
  try { context.assertCurrentConnection(); }
  catch { throw new ConnectorError('connection_changed', 'The Gmail account changed during this read.'); }
}

function isEmail(value: string): boolean {
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
}

function checkAuthorization(authorization: GmailReadAuthorization, connection: Pick<ProviderConnectionSnapshot, 'accountId' | 'generation'>) {
  if (!authorization || typeof authorization.accessToken !== 'string' || !authorization.accessToken
    || authorization.accessToken.length > 16_384
    || typeof authorization.accountEmail !== 'string' || authorization.accountEmail.trim().toLowerCase() !== connection.accountId.toLowerCase()
    || !isEmail(authorization.accountEmail.trim())
    || authorization.generation !== connection.generation
    || !Array.isArray(authorization.scopes) || authorization.scopes.some((scope) => typeof scope !== 'string')) {
    throw new ConnectorError('connection_changed', 'The Gmail authorization does not match the active account connection.');
  }
}

function assertScopes(authorization: GmailReadAuthorization, options: readonly string[]) {
  const available = new Set(authorization.scopes);
  if (!options.some((scope) => available.has(scope))) {
    throw new ConnectorError('scope_missing', 'The Gmail connection is missing a scope required for this read.', { missingScopes: [...options] });
  }
}

function allowedLabelIdsFromConstraints(constraints: GrantConstraints): string[] {
  const keys = Object.keys(constraints);
  if (keys.length !== 1 || keys[0] !== ALLOWED_LABELS_CONSTRAINT) {
    throw new ConnectorError('unsupported_constraint', 'Gmail agent reads require exactly one approved-label constraint.');
  }
  const value = constraints[ALLOWED_LABELS_CONSTRAINT];
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_GRANTED_LABELS
    || value.some((item) => typeof item !== 'string' || !/^Label_[A-Za-z0-9_-]{1,123}$/.test(item))
    || new Set(value).size !== value.length) {
    throw new ConnectorError('unsupported_constraint', 'Gmail agent label grants must contain approved user-label IDs only.');
  }
  return [...value] as string[];
}

function assertRequestedLabelsWithinGrant(requested: string[] | undefined, allowed: string[], required: boolean) {
  if (required && !requested?.length) {
    throw new ConnectorError('unsupported_constraint', 'Gmail search agents must select at least one approved label.');
  }
  if (requested?.some((labelId) => !allowed.includes(labelId))) {
    throw new ConnectorError('unsupported_constraint', 'The requested Gmail label is outside this agent grant.');
  }
}

function matchesRequestedLabels(message: GmailMessage, requested: string[] | undefined, mode: 'any' | 'all' = 'any') {
  if (!requested?.length) return true;
  return mode === 'all'
    ? requested.every((labelId) => message.labelIds.includes(labelId))
    : requested.some((labelId) => message.labelIds.includes(labelId));
}

function constrainSearch(input: GmailListInput, constraints: GrantConstraints): GmailListInput {
  const allowed = allowedLabelIdsFromConstraints(constraints);
  assertRequestedLabelsWithinGrant(input.labelIds, allowed, true);
  // The agent projection has a stricter result cap than operator reads.
  return { ...input, limit: Math.min(input.limit, 10) };
}

function constrainDetail<T extends GmailMessageInput | GmailThreadInput>(input: T, constraints: GrantConstraints): T {
  const allowed = allowedLabelIdsFromConstraints(constraints);
  assertRequestedLabelsWithinGrant(input.labelIds, allowed, false);
  if (input.includeBody) {
    throw new ConnectorError('unsupported_constraint', 'Gmail agent reads are limited to bounded message metadata.');
  }
  return { ...input, labelIds: input.labelIds?.length ? input.labelIds : allowed } as T;
}

function validateLabelConstraint(input: Record<string, never>, constraints: GrantConstraints): Record<string, never> {
  allowedLabelIdsFromConstraints(constraints);
  return input;
}

function plainAgentMessage(message: GmailMessage, allowed: readonly string[], maxText = 180): GmailAgentMessage {
  const labelIds = message.labelIds.filter((labelId) => allowed.includes(labelId)).slice(0, 3);
  return {
    id: message.id,
    threadId: message.threadId,
    labelIds,
    ...(message.subject ? { subject: message.subject.slice(0, 180) } : {}),
    ...(message.from ? { from: message.from.slice(0, 180) } : {}),
    ...(message.receivedAt ? { receivedAt: message.receivedAt } : {}),
    ...(message.snippet ? { snippet: message.snippet.slice(0, maxText) } : {}),
  };
}

function projectAgentLabels(output: GmailLabelsOutput, context: AgentProjectionContext<Record<string, never>>): GmailAgentLabelsOutput {
  const allowed = allowedLabelIdsFromConstraints(context.constraints);
  return { labels: output.labels.filter((label) => label.type === 'user' && allowed.includes(label.id)) };
}

function projectAgentSearch(output: GmailSearchOutput, context: AgentProjectionContext<GmailListInput>): GmailAgentSearchOutput {
  const allowed = allowedLabelIdsFromConstraints(context.constraints);
  const requested = context.input.labelIds;
  assertRequestedLabelsWithinGrant(requested, allowed, true);
  const messages = output.messages
    .filter((message) => matchesRequestedLabels(message, requested, 'all') && matchesRequestedLabels(message, allowed))
    .map((message) => plainAgentMessage(message, allowed));
  return { messages, ...(output.nextPageToken ? { nextPageToken: output.nextPageToken } : {}) };
}

function projectAgentMessage(output: GmailMessageOutput, context: AgentProjectionContext<GmailMessageInput>): GmailAgentMessageOutput {
  const allowed = allowedLabelIdsFromConstraints(context.constraints);
  const message = output.message;
  if (!message || !matchesRequestedLabels(message, allowed)) return { message: null };
  if (context.input.labelIds?.length && !matchesRequestedLabels(message, context.input.labelIds)) return { message: null };
  return { message: plainAgentMessage(message, allowed) };
}

function projectAgentThread(output: GmailThreadOutput, context: AgentProjectionContext<GmailThreadInput>): GmailAgentThreadOutput {
  const allowed = allowedLabelIdsFromConstraints(context.constraints);
  const authorized = output.messages.filter((message) => matchesRequestedLabels(message, allowed)
    && matchesRequestedLabels(message, context.input.labelIds));
  const messages = authorized.slice(-8).map((message) => plainAgentMessage(message, allowed));
  const omittedAuthorized = authorized.length > messages.length;
  return { threadId: output.threadId, messages, truncated: output.truncated || omittedAuthorized };
}

function assertOutputBounds(value: unknown) {
  let items = 0;
  const visit = (entry: unknown, depth: number) => {
    if (depth > 16) throw new ConnectorError('invalid_output', 'Gmail connector output exceeded the nesting limit.');
    items += 1;
    if (items > MAX_OUTPUT_ITEMS) throw new ConnectorError('invalid_output', 'Gmail connector output exceeded the item limit.');
    if (Array.isArray(entry)) for (const child of entry) visit(child, depth + 1);
    else if (entry && typeof entry === 'object') for (const child of Object.values(entry as Record<string, unknown>)) visit(child, depth + 1);
  };
  visit(value, 0);
  const encoded = JSON.stringify(value);
  if (Buffer.byteLength(encoded, 'utf8') > MAX_OUTPUT_BYTES) {
    throw new ConnectorError('invalid_output', 'Gmail connector output exceeded the response byte limit.');
  }
  return value;
}

function recordFromPayload(value: unknown, description: string): Record<string, unknown> {
  const record = asRecord(value);
  if (!record) throw new ConnectorError('invalid_output', `Gmail returned malformed ${description}.`);
  return record;
}

/** Read-only Gmail REST driver. It is intentionally unmounted and never returns provider objects directly. */
export class GmailReadConnectorDriver implements ConnectorDriver {
  readonly id = 'gmail';
  readonly capabilities = [
    { id: 'gmail.read', connectorId: 'gmail', requiredScopes: [], requiredScopeAnyOf: GMAIL_READ_SCOPES },
    { id: 'gmail.labels', connectorId: 'gmail', requiredScopes: [], requiredScopeAnyOf: GMAIL_LABEL_SCOPES },
  ] as const;
  readonly operations: readonly ConnectorOperation<any, any>[];

  constructor(
    private readonly authorization: GmailReadAuthorizationResolver,
    private readonly cooldown: GmailReadCooldown,
    private readonly transport: GmailReadTransport = new FetchGmailReadTransport(),
    mailboxKey?: () => string | undefined,
  ) {
    // Never sign metadata, agent snippets, label state or the time of the read.
    const reviewed = (message: GmailMessage, before: string | undefined): GmailMessage => {
      if (!before) return message;
      if (mailboxKey?.() !== before) throw new ConnectorError('connection_changed', 'Gmail access changed during the read.');
      return stampGmailRead(message, before);
    };
    const assertReadReady = () => {
      try { this.cooldown.assertReady(); }
      catch {
        throw new ConnectorError('rate_limited', 'Gmail reads are cooling down; retry after the host cooldown expires.');
      }
    };
    const authorize = async (context: OperationContext, scopes: readonly string[]): Promise<GmailReadAuthorization> => {
      assertConnection(context);
      assertReadReady();
      let auth: GmailReadAuthorization;
      try { auth = await this.authorization.resolve(context); }
      catch (error) {
        if (error instanceof ConnectorError) throw error;
        throw new ConnectorError('provider_error', 'Gmail authorization could not be refreshed safely. Reconnect or retry the read.');
      }
      assertConnection(context);
      checkAuthorization(auth, context.connection);
      assertScopes(auth, scopes);
      return auth;
    };

    const request = async (
      path: string,
      params: URLSearchParams,
      context: OperationContext,
      auth: GmailReadAuthorization,
      kind: string,
    ): Promise<unknown> => {
      assertConnection(context);
      assertReadReady();
      let response: GmailReadTransportResponse;
      try { response = await this.transport.get(path, params, auth.accessToken, context.signal); }
      catch (error) {
        if (error instanceof GmailReadTransportError) throw transportError(error);
        throw new ConnectorError('provider_error', 'Gmail read failed before the provider response could be validated.');
      }
      assertConnection(context);
      if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) {
        throw new ConnectorError('invalid_output', 'The Gmail transport returned an invalid HTTP status.');
      }
      if (response.status === 429) {
        try { this.cooldown.recordRateLimit(response.retryAfterMs); }
        catch { /* The provider rejection remains authoritative even if cooldown persistence fails. */ }
      }
      if (response.status < 200 || response.status >= 300) throw providerError(kind, response);
      return response.payload;
    };

    const labelsOperation: ConnectorOperation<Record<string, never>, GmailLabelsOutput> = {
      id: 'gmail.labels.list',
      connectorId: this.id,
      capabilityId: 'gmail.labels',
      kind: 'read',
      approval: 'none',
      title: 'List Gmail labels',
      input: emptyInputSchema,
      output: labelsOutputSchema,
      constraintKeys: [ALLOWED_LABELS_CONSTRAINT],
      requiredAgentConstraintKeys: [ALLOWED_LABELS_CONSTRAINT],
      constrain: validateLabelConstraint,
      agentOutput: agentLabelsOutputSchema,
      projectAgentOutput: projectAgentLabels,
      run: async (_input, context) => {
        const auth = await authorize(context, GMAIL_LABEL_SCOPES);
        const payload = recordFromPayload(await request('/gmail/v1/users/me/labels', new URLSearchParams(), context, auth, 'labels'), 'labels response');
        if (payload.labels === undefined) return { labels: [] };
        if (!Array.isArray(payload.labels) || payload.labels.length > 100) {
          throw new ConnectorError('invalid_output', 'Gmail returned malformed label results.');
        }
        return assertOutputBounds({ labels: payload.labels.map(parseProviderLabel) }) as GmailLabelsOutput;
      },
    };

    const searchOperation: ConnectorOperation<GmailListInput, GmailSearchOutput> = {
      id: 'gmail.search',
      connectorId: this.id,
      capabilityId: 'gmail.read',
      kind: 'read',
      approval: 'none',
      title: 'Search Gmail messages',
      input: listInputSchema,
      output: searchOutputSchema,
      constraintKeys: [ALLOWED_LABELS_CONSTRAINT],
      requiredAgentConstraintKeys: [ALLOWED_LABELS_CONSTRAINT],
      constrain: constrainSearch,
      agentOutput: agentSearchOutputSchema,
      projectAgentOutput: projectAgentSearch,
      run: async (input, context) => {
        const auth = await authorize(context, GMAIL_READ_SCOPES);
        const params = new URLSearchParams({ maxResults: String(input.limit) });
        if (input.query) params.set('q', input.query);
        if (input.pageToken) params.set('pageToken', input.pageToken);
        for (const labelId of input.labelIds || []) params.append('labelIds', labelId);
        const payload = recordFromPayload(await request('/gmail/v1/users/me/messages', params, context, auth, 'message list'), 'message list response');
        const references = payload.messages === undefined ? [] : payload.messages;
        if (!Array.isArray(references) || references.length > input.limit) {
          throw new ConnectorError('invalid_output', 'Gmail returned malformed or oversized message results.');
        }
        const page = references.map((entry) => {
          const ref = asRecord(entry);
          const id = ref && safeIdentifier(ref.id);
          const threadId = ref && safeIdentifier(ref.threadId);
          if (!ref || !id || !threadId) throw new ConnectorError('invalid_output', 'Gmail returned a malformed message reference.');
          return { id, threadId };
        });
        const nextPageToken = payload.nextPageToken === undefined ? undefined : pageTokenSchema.parse(payload.nextPageToken, '$.nextPageToken');

        const details = await boundedMap(page, 3, async ({ id, threadId }) => {
          const detailParams = new URLSearchParams({ format: 'metadata' });
          for (const header of ['From', 'Subject', 'Date']) detailParams.append('metadataHeaders', header);
          const raw = await request(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}`, detailParams, context, auth, 'message');
          const message = parseProviderMessage(raw, id);
          if (message.threadId !== threadId) throw new ConnectorError('invalid_output', 'Gmail returned a mismatched message thread.');
          // Gmail labelIds on messages.list are an AND filter. Re-check every returned record rather than trusting the list page.
          return matchesRequestedLabels(message, input.labelIds, 'all') ? message : null;
        });
        const messages = details.filter((message): message is GmailMessage => Boolean(message));
        return assertOutputBounds({ messages, ...(nextPageToken ? { nextPageToken } : {}) }) as GmailSearchOutput;
      },
    };

    const messageOperation: ConnectorOperation<GmailMessageInput, GmailMessageOutput> = {
      id: 'gmail.message.get',
      connectorId: this.id,
      capabilityId: 'gmail.read',
      kind: 'read',
      approval: 'none',
      title: 'Read a Gmail message',
      input: detailInputSchema<GmailMessageInput>('messageId'),
      output: messageOutputSchema,
      constraintKeys: [ALLOWED_LABELS_CONSTRAINT],
      requiredAgentConstraintKeys: [ALLOWED_LABELS_CONSTRAINT],
      constrain: constrainDetail,
      agentOutput: agentMessageOutputSchema,
      projectAgentOutput: projectAgentMessage,
      run: async (input, context) => {
        const key = input.includeBody ? mailboxKey?.() : undefined;
        const auth = await authorize(context, GMAIL_READ_SCOPES);
        const metadataParams = new URLSearchParams({ format: 'metadata' });
        for (const header of ['From', 'Subject', 'Date']) metadataParams.append('metadataHeaders', header);
        const metadata = parseProviderMessage(await request(
          `/gmail/v1/users/me/messages/${encodeURIComponent(input.messageId)}`,
          metadataParams, context, auth, 'message',
        ), input.messageId);
        if (!matchesRequestedLabels(metadata, input.labelIds)) return { message: null };
        if (!input.includeBody) return assertOutputBounds({ message: metadata }) as GmailMessageOutput;

        const full = parseFullProviderMessage(await request(
          `/gmail/v1/users/me/messages/${encodeURIComponent(input.messageId)}`,
          new URLSearchParams({ format: 'full' }), context, auth, 'message',
        ), input.messageId, metadata.threadId, input.labelIds);
        if (!full) return { message: null };
        return assertOutputBounds({ message: reviewed(full, key) }) as GmailMessageOutput;
      },
    };

    const threadOperation: ConnectorOperation<GmailThreadInput, GmailThreadOutput> = {
      id: 'gmail.thread.get',
      connectorId: this.id,
      capabilityId: 'gmail.read',
      kind: 'read',
      approval: 'none',
      title: 'Read a Gmail thread',
      input: detailInputSchema<GmailThreadInput>('threadId'),
      output: threadOutputSchema,
      constraintKeys: [ALLOWED_LABELS_CONSTRAINT],
      requiredAgentConstraintKeys: [ALLOWED_LABELS_CONSTRAINT],
      constrain: constrainDetail,
      agentOutput: agentThreadOutputSchema,
      projectAgentOutput: projectAgentThread,
      run: async (input, context) => {
        const key = input.includeBody ? mailboxKey?.() : undefined;
        const auth = await authorize(context, GMAIL_READ_SCOPES);
        const metadataParams = new URLSearchParams({ format: 'metadata' });
        for (const header of ['From', 'Subject', 'Date']) metadataParams.append('metadataHeaders', header);
        const rawThread = recordFromPayload(await request(
          `/gmail/v1/users/me/threads/${encodeURIComponent(input.threadId)}`,
          metadataParams, context, auth, 'thread',
        ), 'thread response');
        if (rawThread.id !== input.threadId || !Array.isArray(rawThread.messages)
          || rawThread.messages.length > MAX_THREAD_MESSAGES_READ) {
          throw new ConnectorError('invalid_output', 'Gmail returned malformed or oversized thread results.');
        }

        const references = rawThread.messages.map((entry) => {
          const message = parseProviderMessage(entry);
          if (message.threadId !== input.threadId) throw new ConnectorError('invalid_output', 'Gmail returned a message outside the requested thread.');
          return message;
        });
        // A thread-level match is never authorization for every message. Check labels for every message before fetching or projecting content.
        const authorized = references.filter((message) => matchesRequestedLabels(message, input.labelIds));
        const selected = authorized.slice(-MAX_THREAD_MESSAGES_OUTPUT);
        const messages = input.includeBody
          ? await boundedMap(selected, 3, async (metadata) => {
            const raw = await request(
              `/gmail/v1/users/me/messages/${encodeURIComponent(metadata.id)}`,
              new URLSearchParams({ format: 'full' }), context, auth, 'message',
            );
            return parseFullProviderMessage(raw, metadata.id, input.threadId, input.labelIds);
          })
          : selected;
        const visible = messages.filter((message): message is GmailMessage => Boolean(message));
        return assertOutputBounds({
          threadId: input.threadId,
          messages: visible.map(message => reviewed(message, key)),
          truncated: authorized.length > MAX_THREAD_MESSAGES_OUTPUT || visible.length < selected.length,
        }) as GmailThreadOutput;
      },
    };

    this.operations = [labelsOperation, searchOperation, messageOperation, threadOperation];
  }
}

async function boundedMap<T, R>(items: readonly T[], concurrency: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}
