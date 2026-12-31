import { ConnectorError } from './types';
import { createSealedEvidencePreview } from './sealedEvidencePreview';
import type {
  ConnectorEvidenceItem, ConnectorEvidencePreview, ConnectorEvidenceReceipt,
  ConnectorEvidenceRetention, ConnectorEvidenceService,
} from './connectorEvidenceService';

export interface GmailMessageSnapshot {
  id: string;
  labelIds: string[];
  subject?: string;
  from?: string;
  receivedAt?: string;
  bodyText?: string;
}

interface ConnectionSnapshot { accountId: string; generation: string }

export function gmailEvidenceItem(before: ConnectionSnapshot, message: GmailMessageSnapshot, observedAt: string): ConnectorEvidenceItem {
  return {
    connectorId: 'gmail', accountId: before.accountId, connectionGeneration: before.generation,
    remoteId: message.id, title: message.subject || '(no subject)', text: message.bodyText!,
    contentFormat: 'text/plain', observedAt,
    sourceCreatedAt: message.receivedAt || null, sourceRevisionNumber: 1,
    author: message.from || null, sensitivity: 'restricted',
  };
}

export interface AttestedGmailEvidenceDependencies {
  key: string | Uint8Array;
  evidence: ConnectorEvidenceService;
  connection(actor: unknown): ConnectionSnapshot | null;
  readMessage(actor: unknown, messageId: string, signal?: AbortSignal): Promise<GmailMessageSnapshot | null>;
  now?: () => number;
}

export function createAttestedGmailEvidence(deps: AttestedGmailEvidenceDependencies) {
  const now = deps.now || Date.now;
  const sealed = createSealedEvidencePreview('gmail', deps.key, now);
  return {
    async preview(actor: unknown, messageId: unknown, retention: ConnectorEvidenceRetention, signal?: AbortSignal): Promise<{
      preview: ConnectorEvidencePreview; previewToken: string;
    }> {
      if (typeof messageId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(messageId)
        || !['session', '30_days', '1_year'].includes(retention)) {
        throw new ConnectorError('invalid_input', 'A valid Gmail message ID and retention are required.');
      }
      const before = deps.connection(actor);
      if (!before) throw new ConnectorError('not_connected', 'Gmail is not connected.');
      const message = await deps.readMessage(actor, messageId, signal);
      if (signal?.aborted) throw new ConnectorError('connection_changed', 'The Gmail evidence read was cancelled.');
      const after = deps.connection(actor);
      if (!after || after.accountId !== before.accountId || after.generation !== before.generation) {
        throw new ConnectorError('connection_changed', 'The Gmail account changed during the evidence read.');
      }
      if (!message || message.id !== messageId) {
        throw new ConnectorError('not_found', 'The Gmail message is unavailable to this account.');
      }
      if (message.labelIds.includes('DRAFT')) {
        throw new ConnectorError('invalid_input', 'Editable Gmail drafts cannot be saved as immutable evidence.');
      }
      if (!message.bodyText?.trim()) {
        throw new ConnectorError('invalid_output', 'The Gmail message has no bounded plain-text body to review as evidence.');
      }
      const item = gmailEvidenceItem(before, message, new Date(now()).toISOString());
      const preview = deps.evidence.preview({ principal: { kind: 'operator' }, item, retention });
      return { preview, previewToken: sealed.seal({ version: 1, expiresAt: now() + sealed.lifetimeMs,
        item, retention, previewDigest: preview.previewDigest }) };
    },

    save(actor: unknown, token: unknown, previewDigest: unknown): ConnectorEvidenceReceipt {
      const snapshot = sealed.open(token);
      if (previewDigest !== snapshot.previewDigest) sealed.invalid();
      const current = deps.connection(actor);
      if (!current || current.accountId !== snapshot.item.accountId
        || current.generation !== snapshot.item.connectionGeneration) {
        throw new ConnectorError('connection_changed', 'The Gmail account changed after preview. Review the message again.');
      }
      return deps.evidence.save({ principal: { kind: 'operator' }, item: snapshot.item,
        retention: snapshot.retention, previewDigest: snapshot.previewDigest, confirmed: true });
    },
  };
}

export type AttestedGmailEvidence = ReturnType<typeof createAttestedGmailEvidence>;
