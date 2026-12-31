import { noJson } from '../../../shared/noJson';
import { notifyConnectorChange } from '../../../platform/connectorChanges';

export interface GmailCompositionOwner { writeOwner: string; mailboxKey?: string }

function ownerHeaders(owner?: GmailCompositionOwner) {
  return owner ? { 'X-GE-Gmail-Owner': owner.writeOwner, ...(owner.mailboxKey ? { 'X-GE-Mailbox': owner.mailboxKey } : {}) } : {};
}

/** Gmail client for External Apps. The approval and send rules live in the External
 * Apps server routes (gmailLegacyRoutes); this client only sends requests and reads the
 * confirmed outcome. Moved out of Sentinel's mission client, unchanged, so Gmail no
 * longer depends on Sentinel. */
async function gmailFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    cache: 'no-store',
  });
  const data = await response.json().catch(noJson);
  if (!response.ok) {
    if (data?.code === 'connection_changed') notifyConnectorChange('gmail');
    throw new Error(data?.error || `Gmail request failed (${response.status})`);
  }
  return data as T;
}

export type GmailWriteOutcome =
  | { status: 'awaiting_approval'; approvalId: string }
  | { status: 'executing'; approvalId: string }
  | { status: 'sent'; messageId: string; threadId?: string }
  | { status: 'draft_saved'; draftId: string; messageId?: string; threadId?: string }
  | { status: 'denied' | 'expired' | 'stale' | 'failed_before_send' | 'unknown_external_outcome'; approvalId?: string };

/** A 2xx response means only that the request was accepted, not that Gmail acted. */
export function parseGmailWriteOutcome(value: unknown, kind: 'send' | 'draft'): GmailWriteOutcome {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Gmail write response; outcome is unknown.');
  const result = value as Record<string, unknown>;
  if (result.status === 'awaiting_approval' && typeof result.approvalId === 'string' && result.approvalId) {
    return { status: 'awaiting_approval', approvalId: result.approvalId };
  }
  if (result.status === 'executing' && typeof result.approvalId === 'string' && result.approvalId) {
    return { status: 'executing', approvalId: result.approvalId };
  }
  if (result.status === 'denied' || result.status === 'expired' || result.status === 'stale'
    || result.status === 'failed_before_send' || result.status === 'unknown_external_outcome') {
    return { status: result.status, ...(typeof result.approvalId === 'string' ? { approvalId: result.approvalId } : {}) };
  }
  if (result.ok === false) {
    throw new Error('Gmail did not return a confirmed outcome. Check Gmail and approvals before retrying.');
  }
  if (kind === 'send' && result.status === 'sent'
    && typeof result.messageId === 'string' && result.messageId.trim()) {
    return { status: 'sent', messageId: result.messageId,
      ...(typeof result.threadId === 'string' ? { threadId: result.threadId } : {}) };
  }
  if (kind === 'draft' && result.status === 'draft_saved'
    && typeof result.draftId === 'string' && result.draftId.trim()) {
    return { status: 'draft_saved', draftId: result.draftId,
      ...(typeof result.messageId === 'string' ? { messageId: result.messageId } : {}),
      ...(typeof result.threadId === 'string' ? { threadId: result.threadId } : {}) };
  }
  throw new Error('Gmail did not return a confirmed outcome. Check Gmail and approvals before retrying.');
}

export const gmailClient = {
  sendGmail: async (payload: {
    execution?: 'direct';
    requestKey: string;
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    html: string;
    text?: string;
    attachments?: Array<{ filename: string; contentType?: string; data: string }>;
  }, owner?: GmailCompositionOwner) => parseGmailWriteOutcome(await gmailFetch<unknown>('/api/deliveries/gmail/send', { method: 'POST', headers: ownerHeaders(owner), body: JSON.stringify(payload) }), 'send'),
  saveGmailDraft: async (payload: {
    execution?: 'direct';
    requestKey: string;
    draftId?: string;
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    html: string;
    text?: string;
    threadId?: string;
    inReplyTo?: string;
    references?: string;
    attachments?: Array<{ filename: string; contentType?: string; data: string }>;
  }, owner?: GmailCompositionOwner) => parseGmailWriteOutcome(await gmailFetch<unknown>('/api/gmail/drafts', { method: 'POST', headers: ownerHeaders(owner), body: JSON.stringify(payload) }), 'draft'),
  gmailStatus: () =>
    gmailFetch<{
      connected: boolean;
      expiresAt?: number | null;
      refreshAvailable?: boolean;
      accountEmail?: string | null;
      redirectUri?: string;
      clientConfigured?: boolean;
      secretConfigured?: boolean;
      rateLimitUntil?: number | null;
      sendRateLimitUntil?: number | null;
      scopes?: string[];
      missingScopes?: string[];
      readEnabled?: boolean;
      connectorReadEnabled?: boolean;
      sendEnabled?: boolean;
      modifyEnabled?: boolean;
      composeEnabled?: boolean;
      needsReauth?: boolean;
    }>('/api/integrations/gmail/status'),
  gmailMessages: (limit = 20, query = 'in:anywhere -in:spam -in:trash newer_than:180d') =>
    gmailFetch<{
      events: unknown[];
      nextPageToken?: string;
      query?: string;
      limit?: number;
    }>(`/api/integrations/gmail/messages?${new URLSearchParams({ limit: String(limit), q: query, summaryOnly: '1' }).toString()}`),
  replyGmail: async (payload: {
    execution?: 'direct';
    requestKey: string;
    messageId: string;
    to?: string[];
    cc?: string[];
    bcc?: string[];
    subject?: string;
    html: string;
    text?: string;
    attachments?: Array<{ filename: string; contentType?: string; data: string }>;
  }, owner?: GmailCompositionOwner) => parseGmailWriteOutcome(await gmailFetch<unknown>('/api/gmail/reply', { method: 'POST', headers: ownerHeaders(owner), body: JSON.stringify(payload) }), 'send'),
  gmailApprovalOutcome: async (approvalId: string, kind: 'send' | 'draft') =>
    parseGmailWriteOutcome(await gmailFetch<unknown>(`/api/deliveries/gmail/approvals/${encodeURIComponent(approvalId)}`), kind),
};
