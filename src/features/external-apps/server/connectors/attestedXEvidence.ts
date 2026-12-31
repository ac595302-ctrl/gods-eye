import { ConnectorError } from './types';
import { createSealedEvidencePreview } from './sealedEvidencePreview';
import type {
  ConnectorEvidenceItem, ConnectorEvidencePreview, ConnectorEvidenceReceipt,
  ConnectorEvidenceRetention, ConnectorEvidenceService,
} from './connectorEvidenceService';

export interface XPostSnapshot {
  id: string;
  text: string;
  textTruncated: boolean;
  url: string;
  author: { username?: string; name?: string };
  createdAt?: string;
  links: string[];
}

interface ConnectionSnapshot { accountId: string; generation: string }

export interface AttestedXEvidenceDependencies {
  key: string | Uint8Array;
  evidence: ConnectorEvidenceService;
  connection(actor: unknown): ConnectionSnapshot | null;
  readPost(actor: unknown, postId: string, signal?: AbortSignal): Promise<XPostSnapshot | null>;
  now?: () => number;
}

function validPostId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,30}$/.test(value);
}

export function createAttestedXEvidence(deps: AttestedXEvidenceDependencies) {
  const now = deps.now || Date.now;
  const sealed = createSealedEvidencePreview('x', deps.key, now);

  return {
    async preview(actor: unknown, postId: unknown, retention: ConnectorEvidenceRetention, signal?: AbortSignal): Promise<{
      preview: ConnectorEvidencePreview; previewToken: string;
    }> {
      if (!validPostId(postId) || !['session', '30_days', '1_year'].includes(retention)) {
        throw new ConnectorError('invalid_input', 'A valid X post ID and retention are required.');
      }
      const before = deps.connection(actor);
      if (!before) throw new ConnectorError('not_connected', 'X is not connected.');
      const post = await deps.readPost(actor, postId, signal);
      if (signal?.aborted) throw new ConnectorError('connection_changed', 'The X evidence read was cancelled.');
      const after = deps.connection(actor);
      if (!after || after.accountId !== before.accountId || after.generation !== before.generation) {
        throw new ConnectorError('connection_changed', 'The X connection changed during the evidence read.');
      }
      if (!post || post.id !== postId) throw new ConnectorError('not_found', 'The X post is unavailable to this account.');
      if (post.textTruncated || !post.text.trim()) {
        throw new ConnectorError('invalid_output', 'The X post text is incomplete and cannot be saved as evidence.');
      }
      const item: ConnectorEvidenceItem = {
        connectorId: 'x', accountId: before.accountId, connectionGeneration: before.generation,
        remoteId: post.id, title: `X post by ${post.author.username ? `@${post.author.username}` : post.author.name || 'unknown author'}`,
        text: post.text, contentFormat: 'text/plain', observedAt: new Date(now()).toISOString(),
        sourceCreatedAt: post.createdAt || null, sourceRevisionNumber: 1,
        author: post.author.username ? `@${post.author.username}` : post.author.name || null,
        links: post.links, sourceUrl: post.url, sensitivity: 'public',
      };
      const preview = deps.evidence.preview({ principal: { kind: 'operator' }, item, retention });
      return { preview, previewToken: sealed.seal({ version: 1, expiresAt: now() + sealed.lifetimeMs, item, retention, previewDigest: preview.previewDigest }) };
    },

    save(actor: unknown, token: unknown, previewDigest: unknown): ConnectorEvidenceReceipt {
      const snapshot = sealed.open(token);
      if (previewDigest !== snapshot.previewDigest) sealed.invalid();
      const current = deps.connection(actor);
      if (!current || current.accountId !== snapshot.item.accountId
        || current.generation !== snapshot.item.connectionGeneration) {
        throw new ConnectorError('connection_changed', 'The X account changed after preview. Review the post again.');
      }
      return deps.evidence.save({ principal: { kind: 'operator' }, item: snapshot.item,
        retention: snapshot.retention, previewDigest: snapshot.previewDigest, confirmed: true });
    },
  };
}

export type AttestedXEvidence = ReturnType<typeof createAttestedXEvidence>;
