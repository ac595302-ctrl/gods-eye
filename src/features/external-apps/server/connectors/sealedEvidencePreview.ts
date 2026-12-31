import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { ConnectorError } from './types';
import type { ConnectorEvidenceConnectorId, ConnectorEvidenceItem, ConnectorEvidenceRetention } from './connectorEvidenceService';

const PREVIEW_LIFETIME_MS = 5 * 60_000;
const MAX_TOKEN_CHARS = 48_000;

export interface SealedEvidencePreview {
  version: 1;
  expiresAt: number;
  item: ConnectorEvidenceItem;
  retention: ConnectorEvidenceRetention;
  previewDigest: string;
}

/** Restart-safe, purpose-separated private snapshot. The client receives ciphertext, never authority to supply fields. */
export function createSealedEvidencePreview(connectorId: ConnectorEvidenceConnectorId, keyMaterial: string | Uint8Array, now: () => number = Date.now) {
  const purpose = `connector-${connectorId}-evidence-preview-v1`;
  const key = createHash('sha256').update(`${purpose}\0`).update(keyMaterial).digest();
  const invalid = (): never => { throw new ConnectorError('invalid_input', `The ${connectorId} evidence preview is invalid or expired. Review the item again.`); };
  return {
    invalid,
    seal(value: SealedEvidencePreview): string {
      if (value.item.connectorId !== connectorId) invalid();
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(Buffer.from(purpose));
      const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      const token = Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url');
      if (token.length > MAX_TOKEN_CHARS) throw new ConnectorError('invalid_output', `The ${connectorId} item exceeds the evidence preview limit.`);
      return token;
    },
    open(token: unknown): SealedEvidencePreview {
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+$/.test(token) || token.length > MAX_TOKEN_CHARS) invalid();
      try {
        const bytes = Buffer.from(token as string, 'base64url');
        if (bytes.length < 29 || bytes.toString('base64url') !== token) invalid();
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
        decipher.setAAD(Buffer.from(purpose));
        decipher.setAuthTag(bytes.subarray(12, 28));
        const value = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')) as SealedEvidencePreview;
        if (value.version !== 1 || !Number.isSafeInteger(value.expiresAt) || value.expiresAt < now()
          || value.expiresAt > now() + PREVIEW_LIFETIME_MS || value.item?.connectorId !== connectorId
          || typeof value.previewDigest !== 'string') invalid();
        return value;
      } catch { return invalid(); }
    },
    lifetimeMs: PREVIEW_LIFETIME_MS,
  };
}
