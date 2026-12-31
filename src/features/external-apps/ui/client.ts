export type ExternalAppsProvider = 'gmail' | 'x';

export type ExternalAppsErrorCode =
  | 'connection_changed'
  | 'capability_disabled'
  | 'not_connected'
  | 'scope_missing'
  | 'rate_limited'
  | 'tier_denied'
  | 'operation_unavailable'
  | 'route_unavailable'
  | 'not_authorized'
  | 'permission_denied'
  | 'invalid_response'
  | 'provider_error'
  | 'newsletter_opt_in_required'
  | 'request_cancelled'
  | 'request_failed';

export class ExternalAppsClientError extends Error {
  constructor(
    message: string,
    readonly code: ExternalAppsErrorCode,
    readonly status: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ExternalAppsClientError';
  }
}

export interface GmailStatus {
  mailboxKey?: string;
  writeOwner?: string;
  connected: boolean;
  accountEmail?: string | null;
  connectionGeneration?: string | null;
  evidenceSaveEnabled?: boolean;
  scopes: string[];
  missingScopes: string[];
  readEnabled: boolean;
  sendEnabled: boolean;
  composeEnabled: boolean;
}

export interface GmailReadSettings {
  mailboxKey?: string;
  readEnabled: boolean;
  labelsEnabled: boolean;
}

export interface GmailNewsletterSettings {
  enabled: boolean;
  accountEmail?: string | null;
  connectionGeneration?: string | null;
  senders: string[];
  labelIds: string[];
}

export interface GmailNewsletterSettingsInput {
  enabled: boolean;
  senders: string[];
  labelIds: string[];
}

export interface GmailNewsletterItem {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  receivedAt: string;
}

export interface GmailNewslettersResult {
  items: GmailNewsletterItem[];
}

export interface GmailWriteSettings {
  sendEnabled: boolean;
  draftEnabled: boolean;
}

export interface XStatus {
  readRevision?: string;
  connected: boolean;
  username?: string | null;
  accountId?: string | null;
  scope?: string | null;
}

export interface XReadSettings {
  readRevision?: string;
  readEnabled: boolean;
  followingEnabled: boolean;
}

export interface GmailLabel {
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

export interface GmailSearchResult {
  messages: GmailMessage[];
  nextPageToken?: string;
}

export interface GmailMessageResult {
  message: GmailMessage | null;
}

export interface ConnectorEvidencePreview {
  schemaVersion: 1;
  connectorId: 'gmail' | 'x';
  accountId: string;
  remoteId: string;
  contentRevision: string;
  sourceRevisionNumber: number;
  observedAt: string;
  title: string;
  selectedText: string;
  attachments: Array<Record<string, unknown>>;
  policy: {
    retention: 'session' | '30_days' | '1_year';
    exportPolicy: 'prohibited';
    modelProcessing: 'allowed' | 'local_only' | 'prohibited';
    automaticModelProcessing: false;
    projectionPolicy: 'observations_only';
    materializeCanonical: false;
    automaticNeuralMapPromotion: false;
    readerIntelProjection: 'disabled';
    automaticReaderIntelProjection: false;
  };
  previewDigest: string;
}

export interface ConnectorEvidenceReceipt {
  state: 'created' | 'reused' | 'pending_review' | 'rejected' | 'superseded' | 'revoked';
  sourceId: string;
  contentRevision: string;
  sourceRevisionNumber: number;
  generation: number;
  automaticReaderIntelProjection: false;
  canonicalObjectsCreated: 0;
  canonicalRelationsCreated: 0;
}

const EVIDENCE_STATE: Record<ConnectorEvidenceReceipt['state'], string> = {
  created: 'Saved as evidence.', reused: 'This was already saved as evidence.', pending_review: 'It is on its way and is not saved yet.',
  rejected: 'It was not saved.', superseded: 'It was not saved: a newer version of it is already saved.', revoked: 'It was not saved: this evidence was withdrawn before.',
};
/** What happened to a message or post that a person sent to evidence. */
export const evidenceStateText = (state: ConnectorEvidenceReceipt['state']) => EVIDENCE_STATE[state];

export interface GmailThreadResult {
  threadId: string;
  messages: GmailMessage[];
  truncated: boolean;
}

export interface XPost {
  id: string;
  text: string;
  textTruncated: boolean;
  url: string;
  author: { username?: string; name?: string; verified?: boolean };
  createdAt?: string;
  language?: string;
  hashtags: string[];
  links: string[];
  media: Array<{ type: 'photo' | 'video' | 'animated_gif' | 'unknown'; url?: string; previewImageUrl?: string; altText?: string; videoUrl?: string; durationMs?: number; viewCount?: number }>;
  references: Array<{ type: 'retweeted' | 'quoted' | 'replied_to' | 'unknown'; id: string; authorUsername?: string; text?: string }>;
  publicMetrics?: { likeCount?: number; replyCount?: number; repostCount?: number; quoteCount?: number };
}

export interface XPostsResult {
  posts: XPost[];
  pagination: { nextCursor?: string; resultCount?: number };
  warnings: Array<'partial_results'>;
}

export interface XPostResult {
  post: XPost | null;
  warnings: Array<'partial_results'>;
}

export interface AgentKeySummary {
  id: string;
  grantScope: string;
  label: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface CreatedAgentKey {
  credential: string;
  key: AgentKeySummary;
}

export interface ConnectorAgentGrant {
  grantScope: string;
  connectorId: string;
  capabilityId: string;
  constraints: Record<string, unknown>;
}

export interface ConnectorAgentGrantInput {
  grantScope: string;
  connectorId: string;
  capabilityId: string;
  constraints: Record<string, unknown>;
}

export type ConnectorAgentGrantDeleteInput = Pick<ConnectorAgentGrantInput, 'grantScope' | 'connectorId' | 'capabilityId'>;

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireRecord(value: unknown): RecordValue {
  if (!isRecord(value)) throw invalidResponse();
  return value;
}

function requireString(value: unknown, maxLength = 4096): string {
  if (typeof value !== 'string' || value.length > maxLength) throw invalidResponse();
  return value;
}

function optionalString(record: RecordValue, field: string, maxLength = 4096): string | undefined {
  const value = record[field];
  if (value === undefined) return undefined;
  return requireString(value, maxLength);
}

function requireBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw invalidResponse();
  return value;
}

function stringArray(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value) || value.length > maxItems) throw invalidResponse();
  return value.map((item) => requireString(item, maxLength));
}

function assertAgentGrantScope(grantScope: string) {
  if (!/^agent:[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(grantScope)) {
    throw new ExternalAppsClientError('Use an agent scope such as agent:research.', 'request_failed', 0);
  }
}

function parseAgentKeySummary(value: unknown): AgentKeySummary {
  const record = requireRecord(value);
  if (record.revokedAt !== null && typeof record.revokedAt !== 'string') throw invalidResponse();
  return {
    id: requireString(record.id, 128),
    grantScope: requireString(record.grantScope, 134),
    label: requireString(record.label, 80),
    createdAt: requireString(record.createdAt, 64),
    revokedAt: record.revokedAt as string | null,
  };
}

function parseAgentKeyCreated(value: unknown): CreatedAgentKey {
  const record = requireRecord(value);
  const credential = requireString(record.credential, 128);
  if (!/^gek_v1\.[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/.test(credential)) throw invalidResponse();
  return { credential, key: parseAgentKeySummary(record.key) };
}

function parseGrantConstraints(value: unknown): Record<string, unknown> {
  const constraints = requireRecord(value);
  let serialized: string | undefined;
  try { serialized = JSON.stringify(constraints); }
  catch { throw invalidResponse(); }
  if (serialized === undefined || new TextEncoder().encode(serialized).byteLength > 16 * 1024) throw invalidResponse();
  return constraints;
}

function parseAgentGrants(value: unknown, grantScope: string): ConnectorAgentGrant[] {
  const record = requireRecord(value);
  if (record.grantScope !== undefined && record.grantScope !== grantScope) throw invalidResponse();
  if (!Array.isArray(record.grants) || record.grants.length > 256) throw invalidResponse();
  return record.grants.map((grant) => {
    const item = requireRecord(grant);
    if (item.grantScope !== undefined && item.grantScope !== grantScope) throw invalidResponse();
    return {
      grantScope,
      connectorId: requireString(item.connectorId, 128),
      capabilityId: requireString(item.capabilityId, 128),
      constraints: parseGrantConstraints(item.constraints ?? {}),
    };
  });
}

function invalidResponse(): ExternalAppsClientError {
  return new ExternalAppsClientError(
    'The connector returned a response that does not match the External Apps read contract.',
    'invalid_response',
    0,
  );
}

function parseRetryAfter(response: Response, detail: unknown): number | undefined {
  if (isRecord(detail) && Number.isFinite(detail.retryAfterMs)) {
    return Math.max(0, Math.min(Number(detail.retryAfterMs), 60 * 60_000));
  }
  const header = response.headers.get('Retry-After');
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60 * 60_000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, Math.min(date - Date.now(), 60 * 60_000)) : undefined;
}

function mapErrorCode(provider: ExternalAppsProvider | undefined, status: number, code: unknown, message: string): ExternalAppsErrorCode {
  if (code === 'connection_changed') return 'connection_changed';
  if (code === 'capability_disabled') return 'capability_disabled';
  if (code === 'not_connected') return 'not_connected';
  if (code === 'scope_missing') return 'scope_missing';
  if (code === 'rate_limited' || status === 429) return 'rate_limited';
  if (code === 'not_authorized' || status === 401) return 'not_authorized';
  if (code === 'not_granted' || code === 'permission_changed' || code === 'unsupported_constraint') return 'permission_denied';
  if (code === 'newsletter_opt_in_required') return 'newsletter_opt_in_required';
  if (provider === 'x' && code === 'provider_error'
    && (status === 402 || status === 403 || status === 404 || /api tier|endpoint|account permission/i.test(message))) {
    return 'tier_denied';
  }
  if (status === 404) return 'route_unavailable';
  if (code === 'invalid_input' && /unknown connector operation/i.test(message)) return 'operation_unavailable';
  if (code === 'provider_error') return 'provider_error';
  return 'request_failed';
}

function userFacingError(code: ExternalAppsErrorCode, fallback: string): string {
  switch (code) {
    case 'connection_changed': return 'The account or its permissions changed. Refresh status and select the item again.';
    case 'capability_disabled': return 'This is turned off. Turn it on in the settings of this page, then try again.';
    case 'not_connected': return 'This account is not connected any more. Connect it again on the Connections page.';
    case 'scope_missing': return 'The account did not allow this. Connect it again on the Connections page and allow reading.';
    case 'rate_limited': return 'The service asks this app to wait. Try again in a few minutes.';
    case 'tier_denied': return 'X does not allow this for your account or its API tier.';
    case 'operation_unavailable': return 'This version of the app cannot read this part.';
    case 'route_unavailable': return 'This version of the app does not have this setting.';
    case 'not_authorized': return 'The service refused the sign-in. Connect the account again on the Connections page.';
    case 'permission_denied': return 'Your settings do not allow this.';
    case 'newsletter_opt_in_required': return 'Enable Gmail newsletter sharing for this account before loading the feed.';
    case 'request_cancelled': return 'It was stopped.';
    case 'invalid_response': return 'The service sent an answer that this app cannot read. Try again.';
    default: return fallback || 'It did not work. Try again.';
  }
}

async function requestJson(
  fetcher: Fetcher,
  path: string,
  init: RequestInit = {},
  provider?: ExternalAppsProvider,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(path, {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {}),
      },
    });
  } catch {
    if (init.signal?.aborted) {
      throw new ExternalAppsClientError('It was stopped.', 'request_cancelled', 0);
    }
    throw new ExternalAppsClientError('The connector service could not be reached.', 'request_failed', 0);
  }

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const body = isRecord(payload) ? payload : {};
    const rawMessage = typeof body.error === 'string' ? body.error.slice(0, 240) : '';
    const code = mapErrorCode(provider, response.status, body.code, rawMessage);
    throw new ExternalAppsClientError(
      userFacingError(code, rawMessage),
      code,
      response.status,
      parseRetryAfter(response, body),
    );
  }
  return payload;
}

function revisionField<K extends string>(record: Record<string, unknown>, key: K): Partial<Record<K, string>> {
  const value = record[key];
  if (value === undefined) return {};
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw invalidResponse();
  return { [key]: value } as Record<K, string>;
}

function parseGmailStatus(value: unknown): GmailStatus {
  const record = requireRecord(value);
  return {
    ...revisionField(record, 'mailboxKey'),
    ...revisionField(record, 'writeOwner'),
    connected: requireBoolean(record.connected),
    ...(record.accountEmail === null || record.accountEmail === undefined
      ? { accountEmail: record.accountEmail as null | undefined }
      : { accountEmail: requireString(record.accountEmail, 320) }),
    ...(record.connectionGeneration === null || record.connectionGeneration === undefined
      ? { connectionGeneration: record.connectionGeneration as null | undefined }
      : { connectionGeneration: requireString(record.connectionGeneration, 160) }),
    evidenceSaveEnabled: record.evidenceSaveEnabled === true,
    scopes: stringArray(record.scopes ?? [], 64, 240),
    missingScopes: stringArray(record.missingScopes ?? [], 32, 240),
    readEnabled: record.readEnabled === undefined ? false : requireBoolean(record.readEnabled),
    sendEnabled: record.sendEnabled === undefined ? false : requireBoolean(record.sendEnabled),
    composeEnabled: record.composeEnabled === undefined ? false : requireBoolean(record.composeEnabled),
  };
}

function parseGmailReadSettings(value: unknown): GmailReadSettings {
  const record = requireRecord(value);
  return { ...revisionField(record, 'mailboxKey'), readEnabled: requireBoolean(record.readEnabled), labelsEnabled: requireBoolean(record.labelsEnabled) };
}

function parseGmailNewsletterSettings(value: unknown): GmailNewsletterSettings {
  const record = requireRecord(value);
  if (Object.keys(record).some((key) => !['enabled', 'accountEmail', 'connectionGeneration', 'senders', 'labelIds'].includes(key))) {
    throw invalidResponse();
  }
  const accountEmail = record.accountEmail === undefined || record.accountEmail === null
    ? record.accountEmail as null | undefined : requireString(record.accountEmail, 320);
  const connectionGeneration = record.connectionGeneration === undefined || record.connectionGeneration === null
    ? record.connectionGeneration as null | undefined : requireString(record.connectionGeneration, 160);
  return {
    enabled: requireBoolean(record.enabled),
    ...(accountEmail === undefined ? {} : { accountEmail }),
    ...(connectionGeneration === undefined ? {} : { connectionGeneration }),
    senders: stringArray(record.senders, 8, 254),
    labelIds: stringArray(record.labelIds, 8, 128),
  };
}

function parseGmailNewsletterItem(value: unknown): GmailNewsletterItem {
  const record = requireRecord(value);
  if (Object.keys(record).some((key) => !['id', 'threadId', 'subject', 'from', 'receivedAt'].includes(key))) {
    throw invalidResponse();
  }
  const from = requireString(record.from, 254);
  if (!/^[a-z0-9_%+-]+(?:\.[a-z0-9_%+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(from)) {
    throw invalidResponse();
  }
  const receivedAt = requireString(record.receivedAt, 40);
  if (!Number.isFinite(Date.parse(receivedAt))) throw invalidResponse();
  return {
    id: requireString(record.id, 160),
    threadId: requireString(record.threadId, 160),
    subject: requireString(record.subject, 500),
    from,
    receivedAt,
  };
}

function parseGmailNewsletters(value: unknown): GmailNewslettersResult {
  const record = requireRecord(value);
  if (Object.keys(record).some((key) => key !== 'items') || !Array.isArray(record.items) || record.items.length > 20) {
    throw invalidResponse();
  }
  return { items: record.items.map(parseGmailNewsletterItem) };
}

function parseGmailWriteSettings(value: unknown): GmailWriteSettings {
  const record = requireRecord(value);
  return { sendEnabled: requireBoolean(record.sendEnabled), draftEnabled: requireBoolean(record.draftEnabled) };
}

function parseXStatus(value: unknown): XStatus {
  const record = requireRecord(value);
  return {
    ...revisionField(record, 'readRevision'),
    connected: requireBoolean(record.connected),
    ...(record.username === null || record.username === undefined ? { username: record.username as null | undefined } : { username: requireString(record.username, 64) }),
    ...(record.accountId === null || record.accountId === undefined ? { accountId: record.accountId as null | undefined } : { accountId: requireString(record.accountId, 64) }),
    ...(record.scope === null || record.scope === undefined ? { scope: record.scope as null | undefined } : { scope: requireString(record.scope, 2048) }),
  };
}

function parseXReadSettings(value: unknown): XReadSettings {
  const record = requireRecord(value);
  return {
    ...revisionField(record, 'readRevision'),
    readEnabled: requireBoolean(record.readEnabled),
    followingEnabled: requireBoolean(record.followingEnabled),
  };
}

function parseGmailLabel(value: unknown): GmailLabel {
  const record = requireRecord(value);
  if (record.type !== 'system' && record.type !== 'user') throw invalidResponse();
  return { id: requireString(record.id, 128), name: requireString(record.name, 160), type: record.type };
}

function parseGmailMessage(value: unknown): GmailMessage {
  const record = requireRecord(value);
  const labelIds = stringArray(record.labelIds, 40, 128);
  const attachments = Array.isArray(record.attachments) ? record.attachments.slice(0, 20).map((item) => {
    const part = requireRecord(item);
    return { filename: requireString(part.filename, 200), mimeType: requireString(part.mimeType, 100), size: typeof part.size === 'number' && Number.isSafeInteger(part.size) && part.size >= 0 ? part.size : 0, ...(optionalString(part, 'partId', 80) ? { partId: optionalString(part, 'partId', 80) } : {}), ...(optionalString(part, 'contentId', 200) ? { contentId: optionalString(part, 'contentId', 200) } : {}) };
  }) : undefined;
  return {
    id: requireString(record.id, 160),
    threadId: requireString(record.threadId, 160),
    labelIds,
    ...(record.mailboxKey && record.readRevision ? {
      mailboxKey: requireString(record.mailboxKey, 64), readRevision: requireString(record.readRevision, 64),
    } : {}),
    ...(optionalString(record, 'subject', 500) !== undefined ? { subject: optionalString(record, 'subject', 500) } : {}),
    ...(optionalString(record, 'from', 500) !== undefined ? { from: optionalString(record, 'from', 500) } : {}),
    ...(optionalString(record, 'receivedAt', 40) !== undefined ? { receivedAt: optionalString(record, 'receivedAt', 40) } : {}),
    ...(optionalString(record, 'snippet', 320) !== undefined ? { snippet: optionalString(record, 'snippet', 320) } : {}),
    ...(optionalString(record, 'bodyText', 12_000) !== undefined ? { bodyText: optionalString(record, 'bodyText', 12_000) } : {}),
    ...(optionalString(record, 'bodyHtml', 80_000) !== undefined ? { bodyHtml: optionalString(record, 'bodyHtml', 80_000) } : {}),
    ...(attachments ? { attachments } : {}),
  };
}

function parseGmailSearchResult(value: unknown): GmailSearchResult {
  const record = requireRecord(value);
  if (!Array.isArray(record.messages) || record.messages.length > 25) throw invalidResponse();
  return {
    messages: record.messages.map(parseGmailMessage),
    ...(optionalString(record, 'nextPageToken', 2000) ? { nextPageToken: optionalString(record, 'nextPageToken', 2000) } : {}),
  };
}

function parseGmailMessageResult(value: unknown): GmailMessageResult {
  const record = requireRecord(value);
  return { message: record.message === null ? null : parseGmailMessage(record.message) };
}

function parseGmailThreadResult(value: unknown): GmailThreadResult {
  const record = requireRecord(value);
  if (!Array.isArray(record.messages) || record.messages.length > 20) throw invalidResponse();
  return {
    threadId: requireString(record.threadId, 160),
    messages: record.messages.map(parseGmailMessage),
    truncated: requireBoolean(record.truncated),
  };
}

function parseXPost(value: unknown): XPost {
  const record = requireRecord(value);
  const author = requireRecord(record.author);
  if (typeof record.textTruncated !== 'boolean') throw invalidResponse();
  const media = Array.isArray(record.media) ? record.media : null;
  const references = Array.isArray(record.references) ? record.references : null;
  if (!media || media.length > 4 || !references || references.length > 4) throw invalidResponse();
  const metrics = record.publicMetrics === undefined ? undefined : requireRecord(record.publicMetrics);
  const optionalCount = (source: RecordValue, key: string) => {
    if (source[key] === undefined) return undefined;
    if (!Number.isSafeInteger(source[key]) || Number(source[key]) < 0) throw invalidResponse();
    return Number(source[key]);
  };
  const parsedMedia = media.map((item) => {
    const mediaRecord = requireRecord(item);
    if (!['photo', 'video', 'animated_gif', 'unknown'].includes(String(mediaRecord.type))) throw invalidResponse();
    return {
      type: mediaRecord.type as XPost['media'][number]['type'],
      ...(optionalString(mediaRecord, 'url', 2048) !== undefined ? { url: optionalString(mediaRecord, 'url', 2048) } : {}),
      ...(optionalString(mediaRecord, 'previewImageUrl', 2048) !== undefined ? { previewImageUrl: optionalString(mediaRecord, 'previewImageUrl', 2048) } : {}),
      ...(optionalString(mediaRecord, 'altText', 1200) !== undefined ? { altText: optionalString(mediaRecord, 'altText', 1200) } : {}),
      ...(optionalString(mediaRecord, 'videoUrl', 2048)?.startsWith('https://video.twimg.com/') ? { videoUrl: optionalString(mediaRecord, 'videoUrl', 2048) } : {}),
      ...(Number.isSafeInteger(mediaRecord.durationMs) && (mediaRecord.durationMs as number) >= 0 ? { durationMs: mediaRecord.durationMs as number } : {}),
      ...(Number.isSafeInteger(mediaRecord.viewCount) && (mediaRecord.viewCount as number) >= 0 ? { viewCount: mediaRecord.viewCount as number } : {}),
    };
  });
  const parsedReferences = references.map((item) => {
    const reference = requireRecord(item);
    if (!['retweeted', 'quoted', 'replied_to', 'unknown'].includes(String(reference.type))) throw invalidResponse();
    return {
      type: reference.type as XPost['references'][number]['type'],
      id: requireString(reference.id, 30),
      ...(optionalString(reference, 'authorUsername', 64) !== undefined ? { authorUsername: optionalString(reference, 'authorUsername', 64) } : {}),
      ...(optionalString(reference, 'text', 600) !== undefined ? { text: optionalString(reference, 'text', 600) } : {}),
    };
  });
  return {
    id: requireString(record.id, 30),
    text: requireString(record.text, 2800),
    textTruncated: record.textTruncated,
    url: requireString(record.url, 256),
    author: {
      ...(optionalString(author, 'username', 64) !== undefined ? { username: optionalString(author, 'username', 64) } : {}),
      ...(optionalString(author, 'name', 100) !== undefined ? { name: optionalString(author, 'name', 100) } : {}),
      ...(author.verified === undefined ? {} : { verified: requireBoolean(author.verified) }),
    },
    ...(optionalString(record, 'createdAt', 40) !== undefined ? { createdAt: optionalString(record, 'createdAt', 40) } : {}),
    ...(optionalString(record, 'language', 32) !== undefined ? { language: optionalString(record, 'language', 32) } : {}),
    hashtags: stringArray(record.hashtags, 8, 100),
    links: stringArray(record.links, 8, 2048),
    media: parsedMedia,
    references: parsedReferences,
    ...(metrics ? { publicMetrics: {
      ...(optionalCount(metrics, 'likeCount') !== undefined ? { likeCount: optionalCount(metrics, 'likeCount') } : {}),
      ...(optionalCount(metrics, 'replyCount') !== undefined ? { replyCount: optionalCount(metrics, 'replyCount') } : {}),
      ...(optionalCount(metrics, 'repostCount') !== undefined ? { repostCount: optionalCount(metrics, 'repostCount') } : {}),
      ...(optionalCount(metrics, 'quoteCount') !== undefined ? { quoteCount: optionalCount(metrics, 'quoteCount') } : {}),
    } } : {}),
  };
}

function parseXPostsResult(value: unknown): XPostsResult {
  const record = requireRecord(value);
  if (!Array.isArray(record.posts) || record.posts.length > 10 || !Array.isArray(record.warnings) || record.warnings.some((warning) => warning !== 'partial_results')) {
    throw invalidResponse();
  }
  const pagination = requireRecord(record.pagination);
  const resultCount = pagination.resultCount;
  if (resultCount !== undefined && (!Number.isSafeInteger(resultCount) || Number(resultCount) < 0)) throw invalidResponse();
  return {
    posts: record.posts.map(parseXPost),
    pagination: {
      ...(optionalString(pagination, 'nextCursor', 512) ? { nextCursor: optionalString(pagination, 'nextCursor', 512) } : {}),
      ...(resultCount === undefined ? {} : { resultCount: Number(resultCount) }),
    },
    warnings: record.warnings as Array<'partial_results'>,
  };
}

function parseXPostResult(value: unknown): XPostResult {
  const record = requireRecord(value);
  if (!Array.isArray(record.warnings) || record.warnings.some((warning) => warning !== 'partial_results')) throw invalidResponse();
  return {
    post: record.post === null ? null : parseXPost(record.post),
    warnings: record.warnings as Array<'partial_results'>,
  };
}

function parseInvocation<T>(value: unknown, operationId: string, parseResult: (result: unknown) => T): T {
  const record = requireRecord(value);
  if (record.status !== 'completed' || record.operationId !== operationId || !Object.hasOwn(record, 'result')) throw invalidResponse();
  return parseResult(record.result);
}

export function createExternalAppsClient(fetcher: Fetcher = fetch) {
  const invoke = async <T>(provider: ExternalAppsProvider, operationId: string, input: unknown, parse: (value: unknown) => T, signal?: AbortSignal, ownerKey?: string) => {
    const value = await requestJson(fetcher, '/api/connectors/invoke', {
      method: 'POST',
      ...(ownerKey ? { headers: { [provider === 'x' ? 'X-GE-X-Read-Revision' : 'X-GE-Mailbox']: ownerKey } } : {}),
      body: JSON.stringify({ operationId, input }),
      ...(signal ? { signal } : {}),
    }, provider);
    return parseInvocation(value, operationId, parse);
  };

  const previewAttestedEvidence = async (connectorId: 'gmail' | 'x', remoteId: string, signal?: AbortSignal, ownerKey?: string) => {
    const value = await requestJson(fetcher, `/api/connectors/evidence/${connectorId}/preview`, {
      ...(ownerKey ? { headers: { [connectorId === 'x' ? 'X-GE-X-Read-Revision' : 'X-GE-Mailbox']: ownerKey } } : {}),
      method: 'POST', body: JSON.stringify({ [connectorId === 'gmail' ? 'messageId' : 'postId']: remoteId, retention: '30_days' }),
      ...(signal ? { signal } : {}),
    }, connectorId);
    const record = requireRecord(value);
    const preview = requireRecord(record.preview);
    if (typeof record.previewToken !== 'string' || !/^[A-Za-z0-9_-]{40,48000}$/.test(record.previewToken)
      || preview.connectorId !== connectorId || preview.remoteId !== remoteId
      || typeof preview.previewDigest !== 'string' || !/^[a-f0-9]{64}$/i.test(preview.previewDigest)
      || typeof preview.selectedText !== 'string' || !isRecord(preview.policy)
      || preview.policy.materializeCanonical !== false || preview.policy.automaticNeuralMapPromotion !== false
      || preview.policy.readerIntelProjection !== 'disabled'
      || preview.policy.automaticReaderIntelProjection !== false) throw invalidResponse();
    return { preview: preview as unknown as ConnectorEvidencePreview, previewToken: record.previewToken };
  };

  const saveAttestedEvidence = async (connectorId: 'gmail' | 'x', previewToken: string, previewDigest: string, signal?: AbortSignal, ownerKey?: string) => {
    const value = await requestJson(fetcher, `/api/connectors/evidence/${connectorId}/save`, {
      ...(ownerKey ? { headers: { [connectorId === 'x' ? 'X-GE-X-Read-Revision' : 'X-GE-Mailbox']: ownerKey } } : {}),
      method: 'POST', body: JSON.stringify({ previewToken, previewDigest, confirmed: true }), ...(signal ? { signal } : {}),
    }, connectorId);
    const record = requireRecord(value);
    if (typeof record.sourceId !== 'string' || typeof record.state !== 'string'
      || record.automaticReaderIntelProjection !== false
      || record.canonicalObjectsCreated !== 0 || record.canonicalRelationsCreated !== 0) throw invalidResponse();
    return record as unknown as ConnectorEvidenceReceipt;
  };

  return {
    async listAgentKeys(signal?: AbortSignal) {
      const value = await requestJson(fetcher, '/api/connectors/agent-keys', signal ? { signal } : {});
      const record = requireRecord(value);
      if (!Array.isArray(record.keys) || record.keys.length > 100) throw invalidResponse();
      return record.keys.map(parseAgentKeySummary);
    },
    async createAgentKey(input: { grantScope: string; label: string }, signal?: AbortSignal) {
      assertAgentGrantScope(input.grantScope);
      const value = await requestJson(fetcher, '/api/connectors/agent-keys', {
        method: 'POST', body: JSON.stringify({ grantScope: input.grantScope, label: input.label }),
        ...(signal ? { signal } : {}),
      });
      return parseAgentKeyCreated(value);
    },
    async revokeAgentKey(keyId: string, signal?: AbortSignal) {
      if (!/^[a-f0-9]{32}$/.test(keyId)) throw new ExternalAppsClientError('The agent key ID is invalid.', 'request_failed', 0);
      const value = await requestJson(fetcher, `/api/connectors/agent-keys/${encodeURIComponent(keyId)}/revoke`, {
        method: 'POST', body: JSON.stringify({}), ...(signal ? { signal } : {}),
      });
      const record = requireRecord(value);
      if (record.revoked !== true || record.keyId !== keyId) throw invalidResponse();
    },
    async listAgentGrants(grantScope: string, signal?: AbortSignal) {
      assertAgentGrantScope(grantScope);
      const query = new URLSearchParams({ grantScope });
      const value = await requestJson(fetcher, `/api/connectors/agent-grants?${query.toString()}`, signal ? { signal } : {});
      return parseAgentGrants(value, grantScope);
    },
    async putAgentGrant(input: ConnectorAgentGrantInput, signal?: AbortSignal) {
      assertAgentGrantScope(input.grantScope);
      await requestJson(fetcher, '/api/connectors/agent-grants', {
        method: 'PUT', body: JSON.stringify({
          grantScope: input.grantScope,
          connectorId: input.connectorId,
          capabilityId: input.capabilityId,
          constraints: input.constraints,
        }),
        ...(signal ? { signal } : {}),
      });
    },
    async deleteAgentGrant(input: ConnectorAgentGrantDeleteInput, signal?: AbortSignal) {
      assertAgentGrantScope(input.grantScope);
      await requestJson(fetcher, '/api/connectors/agent-grants', {
        method: 'DELETE', body: JSON.stringify({
          grantScope: input.grantScope,
          connectorId: input.connectorId,
          capabilityId: input.capabilityId,
        }),
        ...(signal ? { signal } : {}),
      });
    },
    async gmailStatus(signal?: AbortSignal) {
      return parseGmailStatus(await requestJson(fetcher, '/api/integrations/gmail/status', signal ? { signal } : {}, 'gmail'));
    },
    async prepareEvidenceVault(signal?: AbortSignal) {
      const result = requireRecord(await requestJson(fetcher, '/api/config/evidence-vault/prepare', { method: 'POST', ...(signal ? { signal } : {}) }));
      if (result.prepared !== true || result.restartRequired !== true) throw invalidResponse();
      return { restartRequired: true as const };
    },
    async gmailReadSettings(signal?: AbortSignal) {
      return parseGmailReadSettings(await requestJson(fetcher, '/api/connectors/settings/gmail/read', signal ? { signal } : {}));
    },
    async setGmailReadEnabled(enabled: boolean, signal?: AbortSignal) {
      return parseGmailReadSettings(await requestJson(fetcher, '/api/connectors/settings/gmail/read', {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
        ...(signal ? { signal } : {}),
      }));
    },
    async gmailNewsletterSettings(signal?: AbortSignal) {
      return parseGmailNewsletterSettings(await requestJson(
        fetcher, '/api/connectors/settings/gmail/newsletters', signal ? { signal } : {}, 'gmail',
      ));
    },
    async setGmailNewsletterSettings(input: GmailNewsletterSettingsInput, signal?: AbortSignal) {
      return parseGmailNewsletterSettings(await requestJson(fetcher, '/api/connectors/settings/gmail/newsletters', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: input.enabled, senders: input.senders, labelIds: input.labelIds }),
        ...(signal ? { signal } : {}),
      }, 'gmail'));
    },
    async gmailWriteSettings(signal?: AbortSignal) {
      return parseGmailWriteSettings(await requestJson(fetcher, '/api/connectors/settings/gmail', signal ? { signal } : {}));
    },
    async setGmailWriteEnabled(enabled: boolean, signal?: AbortSignal) {
      return parseGmailWriteSettings(await requestJson(fetcher, '/api/connectors/settings/gmail', {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
        ...(signal ? { signal } : {}),
      }));
    },
    async gmailLabels(signal?: AbortSignal, mailboxKey?: string) {
      const result = await invoke('gmail', 'gmail.labels.list', {}, (value) => {
        const record = requireRecord(value);
        if (!Array.isArray(record.labels) || record.labels.length > 100) throw invalidResponse();
        return { labels: record.labels.map(parseGmailLabel) };
      }, signal, mailboxKey);
      return result.labels;
    },
    gmailSearch(input: { limit: number; query?: string; labelIds?: string[]; pageToken?: string }, signal?: AbortSignal, mailboxKey?: string) {
      return invoke('gmail', 'gmail.search', input, parseGmailSearchResult, signal, mailboxKey);
    },
    async gmailNewsletters(input: { limit: number }, signal?: AbortSignal) {
      if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 20) {
        throw new ExternalAppsClientError('The Gmail newsletter limit must be between 1 and 20.', 'request_failed', 0);
      }
      const query = new URLSearchParams({ limit: String(input.limit) });
      return parseGmailNewsletters(await requestJson(fetcher, `/api/connectors/gmail/newsletters?${query.toString()}`,
        signal ? { signal } : {}, 'gmail'));
    },
    gmailMessage(messageId: string, input: { labelIds?: string[]; includeBody: boolean } = { includeBody: true }, signal?: AbortSignal, mailboxKey?: string) {
      return invoke('gmail', 'gmail.message.get', { messageId, ...input }, parseGmailMessageResult, signal, mailboxKey);
    },
    gmailThread(threadId: string, input: { labelIds?: string[]; includeBody: boolean } = { includeBody: true }, signal?: AbortSignal, mailboxKey?: string) {
      return invoke('gmail', 'gmail.thread.get', { threadId, ...input }, parseGmailThreadResult, signal, mailboxKey);
    },
    previewGmailEvidence(messageId: string, signal?: AbortSignal, mailboxKey?: string) {
      return previewAttestedEvidence('gmail', messageId, signal, mailboxKey);
    },
    saveGmailEvidence(previewToken: string, previewDigest: string, signal?: AbortSignal, mailboxKey?: string) {
      return saveAttestedEvidence('gmail', previewToken, previewDigest, signal, mailboxKey);
    },
    previewXEvidence(postId: string, signal?: AbortSignal, readRevision?: string) {
      return previewAttestedEvidence('x', postId, signal, readRevision);
    },
    saveXEvidence(previewToken: string, previewDigest: string, signal?: AbortSignal, readRevision?: string) {
      return saveAttestedEvidence('x', previewToken, previewDigest, signal, readRevision);
    },
    async xStatus(signal?: AbortSignal) {
      return parseXStatus(await requestJson(fetcher, '/api/integrations/x/status', signal ? { signal } : {}, 'x'));
    },
    async xReadSettings(signal?: AbortSignal, options?: { includeRevision: boolean }) {
      return parseXReadSettings(await requestJson(fetcher, '/api/connectors/settings/x/read', {
        ...(options?.includeRevision ? { headers: { 'X-GE-X-Read-Revision': 'request' } } : {}),
        ...(signal ? { signal } : {}),
      }, 'x'));
    },
    async setXReadsEnabled(enabled: boolean, signal?: AbortSignal) {
      return parseXReadSettings(await requestJson(fetcher, '/api/connectors/settings/x/read', {
        method: 'PATCH', body: JSON.stringify({ enabled }), ...(signal ? { signal } : {}),
      }, 'x'));
    },
    xTimeline(input: { limit: number; paginationToken?: string }, signal?: AbortSignal, readRevision?: string) {
      return invoke('x', 'x.timeline', input, parseXPostsResult, signal, readRevision);
    },
    xMentions(input: { limit: number; paginationToken?: string }, signal?: AbortSignal, readRevision?: string) {
      return invoke('x', 'x.mentions', input, parseXPostsResult, signal, readRevision);
    },
    xSearch(input: { query: string; paginationToken?: string }, signal?: AbortSignal, readRevision?: string) {
      return invoke('x', 'x.search', input, parseXPostsResult, signal, readRevision);
    },
    /** Public Spaces metadata (live, scheduled); needs the optional Spaces permission on the X connection. */
    xSpaces(input: { query: string; state?: 'live' | 'scheduled' | 'all' }, signal?: AbortSignal) {
      return invoke('x', 'x.spaces.search', { query: input.query, state: input.state || 'live' }, parseXSpaces, signal);
    },
    xPost(postId: string, signal?: AbortSignal, readRevision?: string) {
      if (!/^\d{1,30}$/.test(postId)) throw new ExternalAppsClientError('The X post ID is invalid.', 'request_failed', 0);
      return invoke('x', 'x.post', { postId }, parseXPostResult, signal, readRevision);
    },
  };
}

export type XSpace = { id: string; title: string; state: 'live' | 'scheduled' | 'ended'; url: string; hosts: Array<{ username?: string; name?: string }>; participantCount?: number; scheduledStart?: string; startedAt?: string; language?: string; ticketed?: boolean };
function parseXSpaces(value: unknown): { spaces: XSpace[] } {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  if (!record || !Array.isArray(record.spaces) || record.spaces.length > 25) throw new ExternalAppsClientError('X returned an invalid Spaces response.', 'invalid_response', 0);
  const spaces = record.spaces.flatMap((raw): XSpace[] => {
    const space = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
    if (!space || typeof space.id !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(space.id) || typeof space.title !== 'string' || !['live', 'scheduled', 'ended'].includes(String(space.state))) return [];
    return [{ id: space.id, title: space.title.slice(0, 200), state: space.state as XSpace['state'], url: `https://x.com/i/spaces/${space.id}`,
      hosts: (Array.isArray(space.hosts) ? space.hosts : []).slice(0, 8).map((host: any) => ({ ...(typeof host?.username === 'string' ? { username: host.username.slice(0, 15) } : {}), ...(typeof host?.name === 'string' ? { name: host.name.slice(0, 100) } : {}) })),
      ...(Number.isSafeInteger(space.participantCount) ? { participantCount: space.participantCount as number } : {}),
      ...(typeof space.scheduledStart === 'string' ? { scheduledStart: space.scheduledStart } : {}), ...(typeof space.startedAt === 'string' ? { startedAt: space.startedAt } : {}),
      ...(space.ticketed === true ? { ticketed: true } : {}) }];
  });
  return { spaces };
}

export type ExternalAppsClient = ReturnType<typeof createExternalAppsClient>;

export const externalAppsClient = createExternalAppsClient();
