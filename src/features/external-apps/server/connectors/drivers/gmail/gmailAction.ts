import crypto from 'node:crypto';
import { prepareOutboundGmailEmail, type GmailTemplateSource } from '../../../gmail/gmailTemplates';
import { ConnectorError } from '../../types';

export interface GmailAttachmentInput {
  filename: string;
  contentType?: string;
  data: string;
}

export interface GmailActionInput {
  kind: 'send' | 'draft';
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  html?: string;
  text?: string;
  attachments?: GmailAttachmentInput[];
  draftId?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  sourceType?: GmailTemplateSource;
  missionId?: string;
  runId?: string;
}

export interface PreparedGmailAttachment {
  filename: string;
  contentType: string;
  data: string;
  sizeBytes: number;
  sha256: string;
}

export interface PreparedGmailAction {
  kind: 'send' | 'draft';
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  html: string;
  text: string;
  attachments: PreparedGmailAttachment[];
  draftId?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  sourceType: GmailTemplateSource;
  missionId?: string;
  runId?: string;
  headers: Record<string, string>;
  deliverability: ReturnType<typeof prepareOutboundGmailEmail>['diagnostics'];
}

const MAX_ATTACHMENT_COUNT = 8;
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_RECIPIENTS_PER_FIELD = 25;

function invalid(message: string): never {
  throw new ConnectorError('invalid_input', message);
}

function recipients(value: string[] | undefined, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_RECIPIENTS_PER_FIELD) invalid(`Gmail ${field} must contain at most 25 addresses.`);
  const cleaned = value.map((address) => {
    if (typeof address !== 'string') invalid(`Gmail ${field} contains an invalid address.`);
    const trimmed = address.trim();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(trimmed)) invalid(`Gmail ${field} contains an invalid address.`);
    return trimmed;
  });
  return Array.from(new Set(cleaned));
}

function optionalHeader(value: string | undefined, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > 500 || /[\r\n\u0000-\u001f]/.test(value)) invalid(`Gmail ${field} is invalid.`);
  return value.trim() || undefined;
}

function attachment(input: GmailAttachmentInput): PreparedGmailAttachment {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Gmail attachment is invalid.');
  const filename = optionalHeader(input.filename, 'attachment filename');
  if (!filename || filename.length > 180 || /["\\]/.test(filename)) invalid('Gmail attachment filename is invalid.');
  const contentType = optionalHeader(input.contentType || 'application/octet-stream', 'attachment content type');
  if (!contentType || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(contentType)) invalid('Gmail attachment content type is invalid.');
  if (typeof input.data !== 'string') invalid('Gmail attachment data must be base64.');
  const encoded = input.data.startsWith('data:')
    ? input.data.match(/^data:[^,]*;base64,([A-Za-z0-9+/_=-]+)$/i)?.[1]
    : input.data;
  if (!encoded || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(encoded)) invalid('Gmail attachment data must be base64.');
  const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Buffer.from(normalized, 'base64');
  if (!bytes.length || bytes.toString('base64').replace(/=+$/, '') !== normalized.replace(/=+$/, '')) {
    invalid('Gmail attachment data must be canonical base64.');
  }
  return {
    filename,
    contentType,
    data: bytes.toString('base64'),
    sizeBytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
}

/** The sole normalized action represented by both the approval and eventual provider request. */
export function prepareGmailAction(input: GmailActionInput): PreparedGmailAction {
  if (!input || (input.kind !== 'send' && input.kind !== 'draft')) invalid('Gmail action is invalid.');
  const to = recipients(input.to, 'to');
  const cc = recipients(input.cc, 'cc');
  const bcc = recipients(input.bcc, 'bcc');
  if (input.kind === 'send' && !to.length) invalid('At least one Gmail recipient is required.');
  if (input.kind === 'send' && !String(input.html || input.text || '').trim()) invalid('Gmail send requires a body.');
  if (input.kind === 'draft' && !to.length && !String(input.subject || '').trim()
    && !String(input.html || input.text || '').trim()) invalid('Gmail draft needs a recipient, subject, or body.');
  if (input.kind === 'send' && input.draftId !== undefined) invalid('Gmail send cannot specify a draft ID.');
  if (input.kind === 'draft' && (input.missionId !== undefined || input.runId !== undefined)) invalid('Gmail draft cannot specify mission delivery metadata.');
  const missionId = optionalHeader(input.missionId, 'mission ID');
  const runId = optionalHeader(input.runId, 'run ID');
  if (missionId && !/^[A-Za-z0-9_-]{1,160}$/.test(missionId)) invalid('Gmail mission ID is invalid.');
  if (runId && !/^[A-Za-z0-9_-]{1,160}$/.test(runId)) invalid('Gmail run ID is invalid.');
  if (input.sourceType !== undefined && !['manual', 'reply', 'draft', 'mission', 'automation'].includes(input.sourceType)) {
    invalid('Gmail source type is invalid.');
  }
  if (input.attachments !== undefined && (!Array.isArray(input.attachments) || input.attachments.length > MAX_ATTACHMENT_COUNT)) {
    invalid('Gmail accepts at most eight attachments.');
  }
  const attachments = (input.attachments || []).map(attachment);
  if (attachments.reduce((total, item) => total + item.sizeBytes, 0) > MAX_ATTACHMENT_BYTES) {
    invalid('Gmail attachments exceed the 20MB local limit.');
  }
  const sourceType = input.sourceType || (input.kind === 'draft' ? 'draft' : missionId ? 'mission' : input.threadId ? 'reply' : 'manual');
  const prepared = prepareOutboundGmailEmail({
    subject: input.subject || (input.kind === 'draft' ? "God's Eye Draft" : "God's Eye Mission Alert"),
    html: input.html,
    text: input.text,
    sourceType,
    attachmentCount: attachments.length,
    missionId,
    runId,
  });
  return {
    kind: input.kind,
    to, cc, bcc,
    subject: prepared.subject,
    html: prepared.html,
    text: prepared.text,
    attachments,
    draftId: optionalHeader(input.draftId, 'draft ID'),
    threadId: optionalHeader(input.threadId, 'thread ID'),
    inReplyTo: optionalHeader(input.inReplyTo, 'reply target'),
    references: optionalHeader(input.references, 'reply references'),
    sourceType,
    missionId,
    runId,
    headers: prepared.headers,
    deliverability: prepared.diagnostics,
  };
}

/** Full effective content is reviewable; attachment bytes stay encrypted in the proposal, not the preview. */
export function gmailActionPreview(action: PreparedGmailAction) {
  return {
    kind: action.kind,
    recipients: { to: action.to, cc: action.cc, bcc: action.bcc },
    subject: action.subject,
    text: action.text,
    html: action.html,
    ...(action.threadId ? { threadId: action.threadId } : {}),
    ...(action.draftId ? { draftId: action.draftId } : {}),
    ...(action.inReplyTo ? { inReplyTo: action.inReplyTo } : {}),
    ...(action.references ? { references: action.references } : {}),
    sourceType: action.sourceType,
    ...(action.missionId ? { missionId: action.missionId } : {}),
    ...(action.runId ? { runId: action.runId } : {}),
    headers: action.headers,
    attachments: action.attachments.map(({ filename, contentType, sizeBytes, sha256 }) => ({ filename, contentType, sizeBytes, sha256 })),
    deliverability: action.deliverability,
  };
}
