export type ConnectorApprovalStatus =
  | 'pending'
  | 'executing'
  | 'approved'
  | 'denied'
  | 'expired'
  | 'stale'
  | 'failed_before_send'
  | 'unknown_external_outcome';

export interface ConnectorApprovalSummary {
  id: string;
  connectorId: string;
  operationId: string;
  summary: string;
  createdAt: string;
  expiresAt: string;
  edited: boolean;
}

export interface ConnectorApprovalPage {
  items: ConnectorApprovalSummary[];
  nextCursor: string | null;
  total: number;
}

export interface ConnectorApprovalReview {
  id: string;
  operationId: string;
  summary: string;
  status: ConnectorApprovalStatus;
  preview?: unknown;
  previewDigest: string | null;
  expiresAt: string;
  edited: boolean;
  payloadPurged: boolean;
  failureCode?: string;
}

export interface ConnectorApprovalAttachmentMetadata {
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

export interface ConnectorApprovalAttachmentReviewProof {
  index: number;
  sha256: string;
}

export type ConnectorApprovalDecisionInput =
  | { decision: 'deny' }
  | {
    decision: 'approve';
    previewDigest: string;
    editedInput?: unknown;
    reviewedAttachments?: ConnectorApprovalAttachmentReviewProof[];
  };

export type ConnectorApprovalDecisionResult =
  | { status: 'approved'; approvalId: string; result?: unknown; edited: boolean }
  | { status: 'pending_approval'; approvalId: string; preview: unknown; previewDigest: string; edited: true }
  | {
    status: Exclude<ConnectorApprovalStatus, 'pending' | 'approved'>;
    approvalId: string;
    failureCode?: string;
  };

export interface ConnectorApprovalRequestOptions {
  signal?: AbortSignal;
}

export interface ConnectorApprovalListOptions extends ConnectorApprovalRequestOptions {
  limit?: number;
  afterId?: string;
}

export class ConnectorApprovalClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly retryAfter?: string,
  ) {
    super(message);
    this.name = 'ConnectorApprovalClientError';
  }
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const APPROVAL_STATUSES = new Set<ConnectorApprovalStatus>([
  'pending', 'executing', 'approved', 'denied', 'expired', 'stale',
  'failed_before_send', 'unknown_external_outcome',
]);
const PREVIEW_DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isApprovalStatus(value: unknown): value is ConnectorApprovalStatus {
  return typeof value === 'string' && APPROVAL_STATUSES.has(value as ConnectorApprovalStatus);
}

function isDecisionStatus(value: unknown): value is Exclude<ConnectorApprovalStatus, 'pending' | 'approved'> {
  return isApprovalStatus(value) && value !== 'pending' && value !== 'approved';
}

function invalidResponse(): never {
  throw new ConnectorApprovalClientError('The connector approval service returned an invalid response.', 0, 'invalid_response');
}

async function readResponse(response: Response): Promise<unknown> {
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) throw responseError(response, payload);
  return payload;
}

function responseError(response: Response, payload: unknown) {
  const body = isRecord(payload) ? payload : {};
  const message = typeof body.error === 'string'
    ? body.error
    : `Connector approval request failed (${response.status}).`;
  return new ConnectorApprovalClientError(
    message,
    response.status,
    typeof body.code === 'string' ? body.code : undefined,
    response.headers.get('Retry-After') || undefined,
  );
}

function validAttachmentMetadata(value: ConnectorApprovalAttachmentMetadata) {
  return typeof value.filename === 'string' && value.filename.length > 0
    && typeof value.contentType === 'string'
    && Number.isSafeInteger(value.sizeBytes) && value.sizeBytes > 0
    && typeof value.sha256 === 'string' && PREVIEW_DIGEST_PATTERN.test(value.sha256);
}

function encodeFilenameHeader(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function parseSummary(value: unknown): ConnectorApprovalSummary {
  if (!isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.connectorId !== 'string'
    || typeof value.operationId !== 'string'
    || typeof value.summary !== 'string'
    || typeof value.createdAt !== 'string'
    || typeof value.expiresAt !== 'string'
    || typeof value.edited !== 'boolean') return invalidResponse();
  return {
    id: value.id,
    connectorId: value.connectorId,
    operationId: value.operationId,
    summary: value.summary,
    createdAt: value.createdAt,
    expiresAt: value.expiresAt,
    edited: value.edited,
  };
}

function parsePage(value: unknown): ConnectorApprovalPage {
  if (!isRecord(value)
    || !Array.isArray(value.items)
    || !Number.isSafeInteger(value.total)
    || (value.total as number) < 0
    || !(value.nextCursor === null || typeof value.nextCursor === 'string')) return invalidResponse();
  const nextCursor = value.nextCursor;
  return {
    items: value.items.map(parseSummary),
    nextCursor: nextCursor as string | null,
    total: value.total as number,
  };
}

function parseReview(value: unknown): ConnectorApprovalReview {
  if (!isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.operationId !== 'string'
    || typeof value.summary !== 'string'
    || !isApprovalStatus(value.status)
    || !(value.previewDigest === null || typeof value.previewDigest === 'string')
    || (typeof value.previewDigest === 'string' && !PREVIEW_DIGEST_PATTERN.test(value.previewDigest))
    || typeof value.expiresAt !== 'string'
    || typeof value.edited !== 'boolean'
    || typeof value.payloadPurged !== 'boolean'
    || (value.failureCode !== undefined && typeof value.failureCode !== 'string')) return invalidResponse();
  const previewDigest = value.previewDigest;
  return {
    id: value.id,
    operationId: value.operationId,
    summary: value.summary,
    status: value.status,
    ...(Object.hasOwn(value, 'preview') ? { preview: value.preview } : {}),
    previewDigest: previewDigest as string | null,
    expiresAt: value.expiresAt,
    edited: value.edited,
    payloadPurged: value.payloadPurged,
    ...(typeof value.failureCode === 'string' ? { failureCode: value.failureCode } : {}),
  };
}

function parseDecision(value: unknown): ConnectorApprovalDecisionResult {
  if (!isRecord(value) || typeof value.approvalId !== 'string' || typeof value.status !== 'string') return invalidResponse();
  if (value.status === 'pending_approval') {
    if (typeof value.previewDigest !== 'string' || !PREVIEW_DIGEST_PATTERN.test(value.previewDigest)
      || value.edited !== true || !Object.hasOwn(value, 'preview')) return invalidResponse();
    return {
      status: 'pending_approval',
      approvalId: value.approvalId,
      preview: value.preview,
      previewDigest: value.previewDigest,
      edited: true,
    };
  }
  if (value.status === 'approved') {
    if (typeof value.edited !== 'boolean') return invalidResponse();
    return {
      status: 'approved',
      approvalId: value.approvalId,
      ...(Object.hasOwn(value, 'result') ? { result: value.result } : {}),
      edited: value.edited,
    };
  }
  if (!isDecisionStatus(value.status)) return invalidResponse();
  if (value.failureCode !== undefined && typeof value.failureCode !== 'string') return invalidResponse();
  return {
    status: value.status,
    approvalId: value.approvalId,
    ...(typeof value.failureCode === 'string' ? { failureCode: value.failureCode } : {}),
  };
}

export function createConnectorApprovalClient(
  fetcher: Fetcher = (input, init) => fetch(input, init),
  basePath = '/api/connectors/approvals',
) {
  const path = basePath.replace(/\/$/, '');

  return {
    async listPending(options: ConnectorApprovalListOptions = {}): Promise<ConnectorApprovalPage> {
      const limit = options.limit ?? DEFAULT_PAGE_SIZE;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
        throw new RangeError(`Approval page size must be between 1 and ${MAX_PAGE_SIZE}.`);
      }
      const query = new URLSearchParams({ limit: String(limit) });
      if (options.afterId) query.set('afterId', options.afterId);
      const response = await fetcher(`${path}?${query.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: options.signal,
      });
      return parsePage(await readResponse(response));
    },

    async getApproval(approvalId: string, options: ConnectorApprovalRequestOptions = {}): Promise<ConnectorApprovalReview> {
      const response = await fetcher(`${path}/${encodeURIComponent(approvalId)}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: options.signal,
      });
      return parseReview(await readResponse(response));
    },

    async getAttachment(
      approvalId: string,
      index: number,
      expected: ConnectorApprovalAttachmentMetadata,
      options: ConnectorApprovalRequestOptions = {},
    ): Promise<Blob> {
      if (!Number.isSafeInteger(index) || index < 0 || index >= 8 || !validAttachmentMetadata(expected)) {
        throw new TypeError('A valid Gmail attachment preview is required for inspection.');
      }
      const response = await fetcher(`${path}/${encodeURIComponent(approvalId)}/attachments/${index}`, {
        method: 'GET',
        headers: { Accept: 'application/octet-stream' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: options.signal,
      });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        throw responseError(response, payload);
      }
      const contentType = response.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
      const disposition = response.headers.get('Content-Disposition') || '';
      const cacheControl = response.headers.get('Cache-Control') || '';
      const sizeHeader = response.headers.get('X-Connector-Attachment-Size');
      const digestHeader = response.headers.get('X-Connector-Attachment-SHA256');
      const filenameHeader = response.headers.get('X-Connector-Attachment-Filename');
      const nosniff = response.headers.get('X-Content-Type-Options')?.toLowerCase();
      if (contentType !== 'application/octet-stream' || !/^attachment\s*;/i.test(disposition)
        || !/(?:^|,)\s*no-store\b/i.test(cacheControl) || nosniff !== 'nosniff'
        || sizeHeader !== String(expected.sizeBytes) || digestHeader !== expected.sha256
        || filenameHeader !== encodeFilenameHeader(expected.filename)) {
        throw new ConnectorApprovalClientError('The attachment response did not match its reviewed preview.', 0, 'integrity_mismatch');
      }
      const blob = await response.blob();
      const bytes = await blob.arrayBuffer();
      if (bytes.byteLength !== expected.sizeBytes) {
        throw new ConnectorApprovalClientError('The attachment size did not match its reviewed preview.', 0, 'integrity_mismatch');
      }
      const subtle = globalThis.crypto?.subtle;
      if (!subtle) throw new ConnectorApprovalClientError('Attachment integrity verification is unavailable in this browser.', 0, 'integrity_unavailable');
      const digest = Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)))
        .map((byte) => byte.toString(16).padStart(2, '0')).join('');
      if (digest !== expected.sha256) {
        throw new ConnectorApprovalClientError('The attachment checksum did not match its reviewed preview.', 0, 'integrity_mismatch');
      }
      return new Blob([bytes], { type: 'application/octet-stream' });
    },

    async decide(
      approvalId: string,
      decision: ConnectorApprovalDecisionInput,
      options: ConnectorApprovalRequestOptions = {},
    ): Promise<ConnectorApprovalDecisionResult> {
      if (decision.decision === 'approve' && !PREVIEW_DIGEST_PATTERN.test(decision.previewDigest)) {
        throw new TypeError('A valid reviewed preview digest is required to approve.');
      }
      if (decision.decision === 'approve' && decision.reviewedAttachments !== undefined
        && (!Array.isArray(decision.reviewedAttachments) || decision.reviewedAttachments.length > 8
          || decision.reviewedAttachments.some((proof, index) => !Number.isSafeInteger(proof.index) || proof.index < 0
            || proof.index >= 8 || !PREVIEW_DIGEST_PATTERN.test(proof.sha256)
            || decision.reviewedAttachments?.findIndex((candidate) => candidate.index === proof.index) !== index))) {
        throw new TypeError('Gmail attachment review proofs are invalid.');
      }
      const response = await fetcher(`${path}/${encodeURIComponent(approvalId)}/decide`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: options.signal,
        body: JSON.stringify(decision),
      });
      return parseDecision(await readResponse(response));
    },
  };
}

export const connectorApprovalClient = createConnectorApprovalClient();
