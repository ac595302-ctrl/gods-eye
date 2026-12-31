import { ConnectorError } from './types';

export const GMAIL_NEWSLETTER_MAX_ITEMS = 20;
export const GMAIL_NEWSLETTER_MAX_SELECTORS = 8;
export const GMAIL_NEWSLETTER_MAX_SENDERS = 8;
export const GMAIL_NEWSLETTER_MAX_LABELS = 8;

export interface GmailNewsletterSelection {
  senders: string[];
  labelIds: string[];
}

export interface GmailNewsletterSelector {
  sender?: string;
  labelId?: string;
}

export interface GmailNewsletterItem {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  receivedAt: string;
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null));
}

/** Conservative ASCII mailbox subset so values are safe as exact Gmail `from:` operands. */
export function normalizeNewsletterSender(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254) {
    throw new ConnectorError('invalid_input', 'Newsletter senders must be exact email addresses.');
  }
  const normalized = value.trim().toLowerCase();
  const separator = normalized.indexOf('@');
  const local = separator > 0 ? normalized.slice(0, separator) : '';
  const domain = separator > 0 ? normalized.slice(separator + 1) : '';
  if (!normalized || normalized.length > 254 || normalized.includes(' ') || normalized.includes('\t')
    || normalized.includes('\n') || normalized.includes('\r')
    || !/^[a-z0-9_%+-]+(?:\.[a-z0-9_%+-]+)*$/.test(local) || local.length > 64
    || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    throw new ConnectorError('invalid_input', 'Newsletter senders must be exact email addresses.');
  }
  return normalized;
}

export function parseGmailNewsletterSettingsInput(value: unknown): { enabled: boolean } & GmailNewsletterSelection {
  if (!plainObject(value) || Object.keys(value).length !== 3
    || Object.keys(value).some((key) => !['enabled', 'senders', 'labelIds'].includes(key))
    || typeof value.enabled !== 'boolean' || !Array.isArray(value.senders) || !Array.isArray(value.labelIds)
    || value.senders.length > GMAIL_NEWSLETTER_MAX_SENDERS || value.labelIds.length > GMAIL_NEWSLETTER_MAX_LABELS) {
    throw new ConnectorError('invalid_input', 'Invalid Gmail newsletter settings.');
  }

  const senders = value.senders.map(normalizeNewsletterSender);
  const labelIds = value.labelIds.map((labelId) => {
    if (typeof labelId !== 'string' || !/^Label_[A-Za-z0-9_-]{1,123}$/.test(labelId)) {
      throw new ConnectorError('invalid_input', 'Newsletter labels must be user-label IDs.');
    }
    return labelId;
  });
  if (new Set(senders).size !== senders.length || new Set(labelIds).size !== labelIds.length) {
    throw new ConnectorError('invalid_input', 'Newsletter sender and label selections must be unique.');
  }
  if (value.enabled) {
    if (!senders.length && !labelIds.length) {
      throw new ConnectorError('invalid_input', 'Choose at least one newsletter sender or user label.');
    }
    const combinations = Math.max(1, senders.length) * Math.max(1, labelIds.length);
    if (combinations > GMAIL_NEWSLETTER_MAX_SELECTORS) {
      throw new ConnectorError('invalid_input', 'The combined newsletter sender and label selection is too large.');
    }
  } else if (senders.length || labelIds.length) {
    throw new ConnectorError('invalid_input', 'Disable the newsletter feed with empty sender and label selections.');
  }
  return { enabled: value.enabled, senders, labelIds };
}

/** OR within each allowlist; when both are set, sender AND label are required. */
export function gmailNewsletterSelectors(selection: GmailNewsletterSelection): GmailNewsletterSelector[] {
  const senders: Array<string | undefined> = selection.senders.length ? selection.senders : [undefined];
  const labelIds: Array<string | undefined> = selection.labelIds.length ? selection.labelIds : [undefined];
  if (senders.length * labelIds.length > GMAIL_NEWSLETTER_MAX_SELECTORS) {
    throw new ConnectorError('invalid_input', 'The combined newsletter sender and label selection is too large.');
  }
  return senders.flatMap((sender) => labelIds.map((labelId) => ({
    ...(sender ? { sender } : {}),
    ...(labelId ? { labelId } : {}),
  })));
}

function exactMailboxFromHeader(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  const angleAddress = /<\s*([^<>\s]+)\s*>/.exec(value);
  const candidate = angleAddress ? angleAddress[1] : value.trim();
  try { return normalizeNewsletterSender(candidate); }
  catch { return null; }
}

function safeSubject(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
}

/** Independently enforces allowlists, then constructs a content-free Social Feed projection. */
export function projectGmailNewsletterMessage(value: unknown, selection: GmailNewsletterSelection): GmailNewsletterItem | null {
  if (!plainObject(value)) throw new ConnectorError('invalid_output', 'Gmail returned an invalid newsletter candidate.');
  const { id, threadId, labelIds, from, receivedAt } = value;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(id)
    || typeof threadId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(threadId)
    || !Array.isArray(labelIds) || labelIds.length > 40 || labelIds.some((label) => typeof label !== 'string')
    || typeof receivedAt !== 'string' || receivedAt.length > 40) {
    throw new ConnectorError('invalid_output', 'Gmail returned an invalid newsletter candidate.');
  }

  const mailbox = exactMailboxFromHeader(from);
  if (!mailbox) return null;
  const senderMatches = !selection.senders.length || selection.senders.includes(mailbox);
  const labelMatches = !selection.labelIds.length || selection.labelIds.some((labelId) => labelIds.includes(labelId));
  if (!senderMatches || !labelMatches) return null;

  const timestamp = Date.parse(receivedAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  // Keep this explicit: Gmail metadata responses can contain a snippet, but it is not a feed field.
  return {
    id,
    threadId,
    subject: safeSubject(value.subject),
    from: mailbox,
    receivedAt: new Date(timestamp).toISOString(),
  };
}

export function sameGmailNewsletterSelection(left: GmailNewsletterSelection, right: GmailNewsletterSelection): boolean {
  return left.senders.length === right.senders.length && left.labelIds.length === right.labelIds.length
    && left.senders.every((sender, index) => sender === right.senders[index])
    && left.labelIds.every((labelId, index) => labelId === right.labelIds[index]);
}
