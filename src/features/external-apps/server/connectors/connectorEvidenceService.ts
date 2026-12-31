import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createWorldMemoryIngressEnvelope } from '../../../unified-memory/runtime/worldMemoryIngressIdentity';
import {
  getWorldMemoryProducerPolicy,
  type WorldMemoryProducerPolicy,
} from '../../../unified-memory/runtime/worldMemoryWritePolicy';
import type {
  WorldMemoryIngressEnvelopeV2,
  WorldMemoryIngressResponseV2,
  WorldMemorySource,
} from '../../../../types/worldMemory';
import type { Principal } from './types';

export const CONNECTOR_EVIDENCE_PRODUCER_ID = 'connector-evidence-save';
export const CONNECTOR_EVIDENCE_SOURCE_APP = 'connector-evidence';
export const CONNECTOR_EVIDENCE_IDENTITY_VERSION = 1 as const;

const MAX_TEXT_BYTES = 256 * 1024;
const MAX_PACKET_TEXT_BYTES = 512 * 1024;
const MAX_TITLE_CHARS = 500;
const MAX_LIST_ITEMS = 50;
const EVIDENCE_TEXT_PREFIX = '[Connector evidence — explicitly saved; verbatim plain text]\n\n';

export type ConnectorEvidenceConnectorId = 'gmail' | 'x' | 'reddit';
export type ConnectorEvidenceRetention = 'session' | '30_days' | '1_year' | 'indefinite';
export type ConnectorEvidenceVisibility = 'provider-live' | 'saved-evidence' | 'removed-at-source';

export interface ConnectorEvidenceAttachment {
  filename?: string;
  contentType?: string;
  sizeBytes?: number;
  sha256?: string;
}

/**
 * A normalized, server-authorized text selection from a connector read model.
 * The service never fetches from a provider and never accepts attachment bytes.
 * contentRevision, when supplied by the caller, is verified against the
 * semantic content fields below; observedAt is deliberately not part of it.
 */
export interface ConnectorEvidenceItem {
  connectorId: ConnectorEvidenceConnectorId;
  accountId: string;
  connectionGeneration: string;
  remoteId: string;
  title: string;
  text: string;
  contentFormat: 'text/plain';
  observedAt: string;
  sourceCreatedAt?: string | null;
  providerEditedAt?: string | null;
  providerRevision?: string | null;
  sourceRevisionNumber: number;
  contentRevision?: string;
  sensitivity?: 'public' | 'sensitive' | 'restricted';
  visibility?: ConnectorEvidenceVisibility;
  author?: string | null;
  participants?: readonly string[];
  links?: readonly string[];
  attachments?: readonly ConnectorEvidenceAttachment[];
  sourceUrl?: string | null;
}

export interface ConnectorEvidenceIdentity {
  connectorId: ConnectorEvidenceConnectorId;
  accountId: string;
  connectionGeneration: string;
  remoteId: string;
}

export interface ConnectorEvidencePolicyPreview {
  destination: 'world-memory-v2-evidence-only';
  sensitivity: 'public' | 'sensitive' | 'restricted';
  retention: ConnectorEvidenceRetention;
  allowedApplications: readonly string[];
  exportPolicy: 'prohibited';
  modelProcessing: 'allowed' | 'local_only' | 'prohibited';
  automaticModelProcessing: false;
  projectionPolicy: 'observations_only';
  materializeCanonical: false;
  automaticEntityCatalogPromotion: false;
  automaticNeuralMapPromotion: false;
  readerIntelProjection: 'disabled';
  automaticReaderIntelProjection: false;
}

export interface ConnectorEvidencePreview {
  schemaVersion: 1;
  connectorId: ConnectorEvidenceConnectorId;
  accountId: string;
  remoteId: string;
  contentRevision: string;
  sourceRevisionNumber: number;
  observedAt: string;
  title: string;
  selectedText: string;
  sourceUrl?: string;
  attachments: readonly ConnectorEvidenceAttachment[];
  policy: ConnectorEvidencePolicyPreview;
  previewDigest: string;
}

export type ConnectorEvidenceReceiptState =
  | 'created'
  | 'reused'
  | 'pending_review'
  | 'rejected'
  | 'superseded'
  | 'revoked';

export interface ConnectorEvidenceReceipt {
  state: ConnectorEvidenceReceiptState;
  receiptId: string | null;
  idempotencyKey: string;
  deliveryKey: string | null;
  sourceId: string;
  contentRevision: string;
  sourceRevisionNumber: number;
  generation: number;
  replayed: boolean;
  materializeCanonical: false;
  projectionPolicy: 'observations_only';
  automaticReaderIntelProjection: false;
  canonicalObjectsCreated: 0;
  canonicalRelationsCreated: 0;
}

export type ConnectorEvidenceRevocationReason = 'source_deleted' | 'account_revoked' | 'operator_revoked';

export type ConnectorEvidenceRevocationResult =
  | { state: 'revoked'; sourceId: string; replayed: boolean }
  | { state: 'not_found'; sourceId: string };

export interface ConnectorEvidenceSourceRecord extends Pick<WorldMemorySource,
  'id' | 'sourceApp' | 'scopeKey' | 'metadata' | 'deletedAt' | 'originClass' | 'projectionPolicy'> {}

/** Structural subset of the existing IntelRuntimeStore; this service owns no DB or receipt ledger. */
export interface ConnectorEvidenceWorldMemoryAuthority {
  ingestWorldMemoryEnvelopeV2(
    envelope: WorldMemoryIngressEnvelopeV2,
    options?: { clientSubmission?: boolean },
  ): WorldMemoryIngressResponseV2;
  listWorldMemorySources(input: {
    sourceApp?: string | null;
    scopeKey?: string | null;
    includeDeleted?: boolean;
    limit?: number;
  }): { sources: ConnectorEvidenceSourceRecord[]; total: number };
  getWorldMemorySourceById(sourceId: string): ConnectorEvidenceSourceRecord | null;
  deleteWorldMemorySource(sourceId: string, input?: { reason?: string; hard?: boolean }): boolean;
  getWorldMemoryStorageInfo(): {
    encryptionState: 'encrypted' | 'plaintext';
    keySource: 'environment' | 'generated_local_dev_key' | 'unavailable';
  };
}

export interface ConnectorEvidenceServiceDependencies {
  /** Stable, server-held key. Never use a new random key per process or request. */
  identityKey: string | Uint8Array;
  worldMemory: ConnectorEvidenceWorldMemoryAuthority;
  /** Must return true only for the currently authorized connector account and generation. */
  authorizeConnection?: (input: {
    principal: Principal;
    action: 'preview' | 'save';
    connectorId: ConnectorEvidenceConnectorId;
    accountId: string;
    connectionGeneration: string;
  }) => boolean;
  /** Lifecycle deletion is separately trusted; omitting this denies lifecycle calls. */
  authorizeLifecycleRevocation?: (input: {
    identity: ConnectorEvidenceIdentity;
    reason: ConnectorEvidenceRevocationReason;
  }) => boolean;
  /** Test seam; production uses the canonical World Memory producer registry. */
  getProducerPolicy?: (producerId: string) => WorldMemoryProducerPolicy;
  /** The live connection of a connector, read by the server from its own token store. Session-retention evidence
   * ends with the connection it was saved under (F-043); omitting this leaves session evidence in place. */
  currentConnection?: (connectorId: ConnectorEvidenceConnectorId) => { accountId: string; connectionGeneration: string } | null;
}

export interface ConnectorEvidenceService {
  preview(input: {
    principal: Principal;
    item: ConnectorEvidenceItem;
    retention: ConnectorEvidenceRetention;
  }): ConnectorEvidencePreview;
  save(input: {
    principal: Principal;
    item: ConnectorEvidenceItem;
    retention: ConnectorEvidenceRetention;
    previewDigest: string;
    confirmed: boolean;
  }): ConnectorEvidenceReceipt;
  revokeItem(input: {
    principal: Principal | { kind: 'connector-lifecycle' };
    identity: ConnectorEvidenceIdentity;
    reason: ConnectorEvidenceRevocationReason;
  }): ConnectorEvidenceRevocationResult;
  /** Withdraws evidence saved with session retention whose connection has ended (disconnect, reconnect or another
   * account). Dated retention stays until it expires. Research derived from a withdrawn item is withdrawn with it. */
  endSessionEvidence(connectorId: ConnectorEvidenceConnectorId): { revoked: number; kept: number; more: boolean };
}

export class ConnectorEvidenceError extends Error {
  constructor(
    readonly code:
      | 'invalid_item'
      | 'operator_required'
      | 'connection_changed'
      | 'explicit_confirmation_required'
      | 'preview_mismatch'
      | 'source_removed'
      | 'world_memory_policy_unavailable'
      | 'world_memory_policy_invalid'
      | 'world_memory_encryption_unavailable'
      | 'source_scope_too_large'
      | 'source_identity_conflict'
      | 'world_memory_receipt_invalid'
      | 'world_memory_source_delete_failed',
    message: string,
  ) {
    super(message);
    this.name = 'ConnectorEvidenceError';
  }
}

interface NormalizedItem extends ConnectorEvidenceItem {
  accountId: string;
  connectionGeneration: string;
  remoteId: string;
  title: string;
  text: string;
  observedAt: string;
  contentRevision: string;
  sourceCreatedAt?: string | null;
  providerEditedAt?: string | null;
  providerRevision?: string | null;
  visibility: ConnectorEvidenceVisibility;
  author?: string | null;
  participants: string[];
  links: string[];
  attachments: ConnectorEvidenceAttachment[];
  sourceUrl?: string | null;
}

interface DerivedIdentity {
  connectorId: ConnectorEvidenceConnectorId;
  sourceId: string;
  scopeKey: string;
  identityHash: string;
  accountScopeHash: string;
  connectionGenerationHash: string;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ConnectorEvidenceError('invalid_item', 'Evidence contains a non-finite number.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record).sort().filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  throw new ConnectorEvidenceError('invalid_item', 'Evidence must contain JSON-safe values.');
}

function digest(value: unknown) {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

function keyedDigest(key: Buffer, domain: string, value: unknown) {
  return createHmac('sha256', key)
    .update(`gods-eye.connector-evidence.v${CONNECTOR_EVIDENCE_IDENTITY_VERSION}\0${domain}\0`, 'utf8')
    .update(canonicalJson(value), 'utf8')
    .digest('hex');
}

function boundedString(value: unknown, field: string, max: number, required = false): string | undefined {
  if (value == null && !required) return undefined;
  if (typeof value !== 'string') throw new ConnectorEvidenceError('invalid_item', `${field} must be text.`);
  const normalized = value.normalize('NFC').trim();
  if (!normalized && required) throw new ConnectorEvidenceError('invalid_item', `${field} is required.`);
  if (normalized.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(normalized)) {
    throw new ConnectorEvidenceError('invalid_item', `${field} is invalid or exceeds its size limit.`);
  }
  return normalized || undefined;
}

function normalizedTimestamp(value: unknown, field: string, required = false): string | undefined {
  const normalized = boundedString(value, field, 80, required);
  if (!normalized) return undefined;
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) throw new ConnectorEvidenceError('invalid_item', `${field} must be a valid timestamp.`);
  return new Date(parsed).toISOString();
}

function safeHttpsUrl(value: unknown, field: string): string | undefined {
  const raw = boundedString(value, field, 2_048);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('unsafe');
    return `${url.origin}${url.pathname}`.slice(0, 2_048);
  } catch {
    throw new ConnectorEvidenceError('invalid_item', `${field} must be a credential-free HTTPS URL.`);
  }
}

function normalizeStringList(value: readonly string[] | undefined, field: string, maxItems: number, maxLength: number) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new ConnectorEvidenceError('invalid_item', `${field} exceeds its item limit.`);
  }
  return value.map((item) => boundedString(item, field, maxLength, true)!).filter(Boolean);
}

function normalizeAttachments(value: readonly ConnectorEvidenceAttachment[] | undefined) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > MAX_LIST_ITEMS) {
    throw new ConnectorEvidenceError('invalid_item', 'Attachment metadata exceeds its item limit.');
  }
  return value.map((attachment) => {
    if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)) {
      throw new ConnectorEvidenceError('invalid_item', 'Attachment metadata is invalid.');
    }
    const filename = boundedString(attachment.filename, 'Attachment filename', 300);
    const contentType = boundedString(attachment.contentType, 'Attachment content type', 160);
    const sha256 = boundedString(attachment.sha256, 'Attachment digest', 64);
    if (sha256 && !/^[a-f0-9]{64}$/i.test(sha256)) {
      throw new ConnectorEvidenceError('invalid_item', 'Attachment digest must be a SHA-256 hex digest.');
    }
    const sizeBytes = attachment.sizeBytes;
    if (sizeBytes != null && (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0 || sizeBytes > 100 * 1024 * 1024)) {
      throw new ConnectorEvidenceError('invalid_item', 'Attachment size is invalid.');
    }
    return {
      ...(filename ? { filename } : {}),
      ...(contentType ? { contentType } : {}),
      ...(sizeBytes == null ? {} : { sizeBytes }),
      ...(sha256 ? { sha256: sha256.toLowerCase() } : {}),
    };
  });
}

function normalizeIdentity(identity: ConnectorEvidenceIdentity) {
  if (!identity || !['gmail', 'x', 'reddit'].includes(identity.connectorId)) {
    throw new ConnectorEvidenceError('invalid_item', 'Unsupported connector evidence identity.');
  }
  const accountId = boundedString(identity.accountId, 'Account ID', 320, true)!;
  const connectionGeneration = boundedString(identity.connectionGeneration, 'Connection generation', 160, true)!;
  const normalizedAccount = identity.connectorId === 'gmail' ? accountId.toLowerCase() : accountId;
  if (identity.connectorId === 'gmail' && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(normalizedAccount)) {
    throw new ConnectorEvidenceError('invalid_item', 'Gmail evidence requires a normalized account email.');
  }
  const remoteId = boundedString(identity.remoteId, 'Remote item ID', 512, true)!;
  return { connectorId: identity.connectorId, accountId: normalizedAccount, connectionGeneration, remoteId };
}

function normalizeItem(item: ConnectorEvidenceItem): NormalizedItem {
  if (!item || typeof item !== 'object' || Array.isArray(item) || item.contentFormat !== 'text/plain') {
    throw new ConnectorEvidenceError('invalid_item', 'Evidence must be a normalized plain-text connector item.');
  }
  const identity = normalizeIdentity(item);
  const title = boundedString(item.title, 'Title', MAX_TITLE_CHARS, true)!;
  const text = boundedString(item.text, 'Selected text', MAX_TEXT_BYTES, true)!;
  if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) {
    throw new ConnectorEvidenceError('invalid_item', 'Selected text exceeds the evidence size limit.');
  }
  const observedAt = normalizedTimestamp(item.observedAt, 'Observed time', true)!;
  const sourceCreatedAt = normalizedTimestamp(item.sourceCreatedAt, 'Source creation time');
  const providerEditedAt = normalizedTimestamp(item.providerEditedAt, 'Provider edit time');
  const providerRevision = boundedString(item.providerRevision, 'Provider revision', 240);
  if (!Number.isSafeInteger(item.sourceRevisionNumber) || item.sourceRevisionNumber < 0) {
    throw new ConnectorEvidenceError('invalid_item', 'A non-negative, monotonic source revision number is required.');
  }
  const author = boundedString(item.author, 'Author', 500);
  const participants = normalizeStringList(item.participants, 'Participants', MAX_LIST_ITEMS, 500)
    .filter((participant) => participant.toLowerCase() !== identity.accountId.toLowerCase());
  if (item.links != null && (!Array.isArray(item.links) || item.links.length > MAX_LIST_ITEMS)) {
    throw new ConnectorEvidenceError('invalid_item', 'Links exceed their item limit.');
  }
  const links = (item.links || []).map((link) => safeHttpsUrl(link, 'Link')!).filter(Boolean);
  const attachments = normalizeAttachments(item.attachments);
  const sourceUrl = safeHttpsUrl(item.sourceUrl, 'Source URL');
  const visibility = item.visibility || 'provider-live';
  if (!['provider-live', 'saved-evidence', 'removed-at-source'].includes(visibility)) {
    throw new ConnectorEvidenceError('invalid_item', 'Connector item visibility is invalid.');
  }
  if (visibility === 'removed-at-source') {
    throw new ConnectorEvidenceError('source_removed', 'Items removed at the provider cannot be saved as new evidence.');
  }
  const sensitivity = item.connectorId === 'gmail' ? 'restricted' : item.sensitivity || 'public';
  if (!['public', 'sensitive', 'restricted'].includes(sensitivity)) {
    throw new ConnectorEvidenceError('invalid_item', 'Connector item sensitivity is invalid.');
  }

  const semanticContent = {
    title,
    text,
    sourceCreatedAt: sourceCreatedAt || null,
    providerEditedAt: providerEditedAt || null,
    providerRevision: providerRevision || null,
    author: author || null,
    participants,
    links,
    attachments,
    sourceUrl: item.connectorId === 'gmail' ? null : sourceUrl || null,
  };
  const contentRevision = digest(semanticContent);
  const suppliedRevision = boundedString(item.contentRevision, 'Content revision', 64);
  if (suppliedRevision && (!/^[a-f0-9]{64}$/i.test(suppliedRevision) || !safeDigestEqual(suppliedRevision.toLowerCase(), contentRevision))) {
    throw new ConnectorEvidenceError('invalid_item', 'Content revision does not match the selected connector content.');
  }
  return {
    ...identity,
    title,
    text,
    contentFormat: 'text/plain',
    observedAt,
    ...(sourceCreatedAt ? { sourceCreatedAt } : {}),
    ...(providerEditedAt ? { providerEditedAt } : {}),
    ...(providerRevision ? { providerRevision } : {}),
    sourceRevisionNumber: item.sourceRevisionNumber,
    contentRevision,
    sensitivity,
    visibility,
    ...(author ? { author } : {}),
    participants,
    links,
    attachments,
    ...(sourceUrl ? { sourceUrl } : {}),
  };
}

function safeDigestEqual(left: string, right: string) {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

export function computeConnectorEvidenceContentRevision(item: ConnectorEvidenceItem) {
  return normalizeItem({ ...item, contentRevision: undefined }).contentRevision;
}

function deriveIdentity(key: Buffer, input: ConnectorEvidenceIdentity): DerivedIdentity {
  const normalized = normalizeIdentity(input);
  const accountScopeHash = keyedDigest(key, 'account', {
    connectorId: normalized.connectorId,
    accountId: normalized.accountId,
  });
  const connectionGenerationHash = keyedDigest(key, 'connection-generation', {
    connectorId: normalized.connectorId,
    accountId: normalized.accountId,
    connectionGeneration: normalized.connectionGeneration,
  });
  const identityHash = keyedDigest(key, 'item', normalized);
  return {
    connectorId: normalized.connectorId,
    sourceId: `connector_evidence_v${CONNECTOR_EVIDENCE_IDENTITY_VERSION}_${identityHash}`,
    scopeKey: `${CONNECTOR_EVIDENCE_SOURCE_APP}:v${CONNECTOR_EVIDENCE_IDENTITY_VERSION}:${normalized.connectorId}:${accountScopeHash}`,
    identityHash,
    accountScopeHash,
    connectionGenerationHash,
  };
}

/** Identity check for separately granted, local-only map references. Never broadens evidence policy. */
export function connectorEvidenceIdentityMatches(key: string | Uint8Array, source: ConnectorEvidenceSourceRecord, input: ConnectorEvidenceIdentity) {
  const bytes=typeof key==='string'?Buffer.from(key,'utf8'):Buffer.from(key);
  if(bytes.length<32)return false;
  const expected = deriveIdentity(bytes, input);
  const marker = source.metadata?.connectorEvidence as Record<string, unknown> | undefined;
  return !source.deletedAt && source.id === expected.sourceId && source.sourceApp === CONNECTOR_EVIDENCE_SOURCE_APP
    && source.scopeKey === expected.scopeKey && marker?.identityHash === expected.identityHash
    && marker?.accountScopeHash === expected.accountScopeHash && marker?.connectionGenerationHash === expected.connectionGenerationHash
    && marker?.connectorId === input.connectorId;
}

/** The saved-evidence source ID an item has under this identity (null for an invalid identity).
 * Callers still verify the stored source with connectorEvidenceIdentityMatches. */
export function connectorEvidenceSourceIdFor(key: string | Uint8Array, input: ConnectorEvidenceIdentity) {
  const bytes=typeof key==='string'?Buffer.from(key,'utf8'):Buffer.from(key);
  if(bytes.length<32)return null;
  try { return deriveIdentity(bytes, input).sourceId; } catch { return null; }
}

function retentionAllowed(connectorId: ConnectorEvidenceConnectorId, retention: ConnectorEvidenceRetention) {
  const choices: Record<ConnectorEvidenceConnectorId, readonly ConnectorEvidenceRetention[]> = {
    gmail: ['session', '30_days', '1_year'],
    x: ['session', '30_days', '1_year'],
    reddit: ['session', '30_days'],
  };
  return choices[connectorId].includes(retention);
}

/** Owner, 24 Nov 2026: a public X post the operator saved is research evidence Codex may read when asked, on the
 * research surfaces. It is never exported (the platform's terms restrict redistribution), never used to train a model,
 * and nothing runs a model on it automatically. Gmail stays local-only and Reddit stays out of model use. */
const PUBLIC_X_RESEARCH_SURFACES = ['intel-search', 'global-feed', 'stock-desk', 'neural-map', 'world-map', 'article-reader'] as const;
const publicXForResearch = (item: Pick<NormalizedItem, 'connectorId' | 'sensitivity'>) => item.connectorId === 'x' && item.sensitivity === 'public';

function policyPreview(item: NormalizedItem, retention: ConnectorEvidenceRetention): ConnectorEvidencePolicyPreview {
  if (!retentionAllowed(item.connectorId, retention)) {
    throw new ConnectorEvidenceError('invalid_item', `Retention ${retention} is not permitted for ${item.connectorId} evidence.`);
  }
  return {
    destination: 'world-memory-v2-evidence-only',
    sensitivity: item.sensitivity!,
    retention,
    // The V2 resolver also adds sourceApp; keep Neural Map out of this policy.
    allowedApplications: [CONNECTOR_EVIDENCE_SOURCE_APP, 'external-apps', ...(publicXForResearch(item) ? PUBLIC_X_RESEARCH_SURFACES : [])],
    exportPolicy: 'prohibited',
    // Restricted Gmail remains local-only under the existing V2 policy resolver.
    // This service never calls a model or schedules Analyze/Extract work.
    modelProcessing: publicXForResearch(item) ? 'allowed' : item.sensitivity === 'restricted' ? 'local_only' : 'prohibited',
    automaticModelProcessing: false,
    projectionPolicy: 'observations_only',
    materializeCanonical: false,
    automaticEntityCatalogPromotion: false,
    automaticNeuralMapPromotion: false,
    readerIntelProjection: 'disabled',
    automaticReaderIntelProjection: false,
  };
}

function makeEvidenceText(item: NormalizedItem) {
  const lines = [
    EVIDENCE_TEXT_PREFIX.trimEnd(),
    `Connector: ${item.connectorId}`,
    `Item title: ${item.title}`,
    ...(item.sourceCreatedAt ? [`Source created: ${item.sourceCreatedAt}`] : []),
    ...(item.providerEditedAt ? [`Provider edited: ${item.providerEditedAt}`] : []),
    ...(item.providerRevision ? [`Provider revision: ${item.providerRevision}`] : []),
    ...(item.author ? [`Author: ${item.author}`] : []),
    ...(item.participants.length ? [`Participants: ${item.participants.join(', ')}`] : []),
    ...(item.links.length ? [`Links: ${item.links.join(', ')}`] : []),
    ...(item.sourceUrl && item.connectorId !== 'gmail' ? [`Source URL: ${item.sourceUrl}`] : []),
    ...(item.attachments.length
      ? [`Attachments (metadata only): ${item.attachments.map((attachment) => [
          attachment.filename,
          attachment.contentType,
          attachment.sizeBytes == null ? undefined : `${attachment.sizeBytes} bytes`,
          attachment.sha256,
        ].filter(Boolean).join(' · ')).join(' | ')}`]
      : []),
    '',
    'Selected plain-text content:',
    item.text,
  ];
  const result = lines.join('\n');
  if (Buffer.byteLength(result, 'utf8') > MAX_PACKET_TEXT_BYTES) {
    throw new ConnectorEvidenceError('invalid_item', 'Selected content and provenance exceed the World Memory packet limit.');
  }
  return result;
}

function assertOperator(principal: Principal) {
  if (!principal || principal.kind !== 'operator') {
    throw new ConnectorEvidenceError('operator_required', 'Only an authenticated operator can preview or save connector evidence.');
  }
}

function assertAuthorizedConnection(
  authorize: ConnectorEvidenceServiceDependencies['authorizeConnection'],
  principal: Principal,
  item: NormalizedItem,
  action: 'preview' | 'save',
) {
  let authorized = false;
  try {
    authorized = authorize?.({
      principal,
      action,
      connectorId: item.connectorId,
      accountId: item.accountId,
      connectionGeneration: item.connectionGeneration,
    }) === true;
  } catch {
    // A failed host authorization check is a denial.
  }
  if (!authorized) {
    throw new ConnectorEvidenceError('connection_changed', 'The connector account or connection generation is no longer authorized. Refresh the item and try again.');
  }
}

function mapReceipt(response: WorldMemoryIngressResponseV2, input: {
  idempotencyKey: string;
  deliveryKey: string;
  sourceId: string;
  contentRevision: string;
  sourceRevisionNumber: number;
  generation: number;
}): ConnectorEvidenceReceipt {
  const receipt = response.receipt;
  const effectCounts = receipt?.effectCounts;
  if (!receipt || receipt.producerId !== CONNECTOR_EVIDENCE_PRODUCER_ID
    || receipt.originClass !== 'raw_observation'
    || receipt.sourceId !== input.sourceId
    || receipt.idempotencyKey !== input.idempotencyKey
    || receipt.deliveryKey !== input.deliveryKey
    || receipt.generation !== input.generation
    || receipt.projectionPolicy !== 'observations_only'
    || receipt.sourceRevision !== input.contentRevision
    || receipt.sourceRevisionNumber !== input.sourceRevisionNumber
    || !Array.isArray(receipt.sourceIds)
    || receipt.sourceIds.length > 1
    || receipt.sourceIds.some((sourceId) => sourceId !== input.sourceId)
    || !effectCounts || !Number.isSafeInteger(effectCounts.sources) || effectCounts.sources < 0 || effectCounts.sources > 1
    || effectCounts.candidateObjects !== 0
    || effectCounts.candidateRelations !== 0
    || (receipt.status === 'completed' && effectCounts.sources > 0
      && (receipt.sourceIds.length !== effectCounts.sources || !receipt.sourceIds.includes(input.sourceId)))
    || typeof response.replayed !== 'boolean') {
    throw new ConnectorEvidenceError('world_memory_receipt_invalid', 'World Memory V2 returned a receipt outside connector evidence policy.');
  }
  let state: ConnectorEvidenceReceiptState;
  if (receipt.outcome === 'revoked') state = 'revoked';
  else if (receipt.outcome === 'stale' || receipt.outcome === 'superseded') state = 'superseded';
  else if (receipt.outcome === 'rejected' || receipt.status === 'failed') state = 'rejected';
  else if (receipt.status === 'processing') state = 'pending_review';
  else if (response.outcome === 'reused') state = 'reused';
  else if (response.outcome === 'created' || response.outcome === 'updated') state = 'created';
  else if (receipt.outcome === 'reused') state = 'reused';
  else {
    throw new ConnectorEvidenceError('world_memory_receipt_invalid', 'World Memory V2 returned an unrecognized evidence receipt state.');
  }
  return {
    state,
    receiptId: receipt.id,
    idempotencyKey: receipt.idempotencyKey,
    deliveryKey: receipt.deliveryKey,
    sourceId: input.sourceId,
    contentRevision: input.contentRevision,
    sourceRevisionNumber: input.sourceRevisionNumber,
    generation: receipt.generation,
    replayed: response.replayed,
    materializeCanonical: false,
    projectionPolicy: 'observations_only',
    automaticReaderIntelProjection: false,
    canonicalObjectsCreated: 0,
    canonicalRelationsCreated: 0,
  };
}

function assertEvidenceProducerPolicy(lookup: (producerId: string) => WorldMemoryProducerPolicy) {
  let policy: WorldMemoryProducerPolicy;
  try {
    policy = lookup(CONNECTOR_EVIDENCE_PRODUCER_ID);
  } catch {
    throw new ConnectorEvidenceError(
      'world_memory_policy_unavailable',
      `World Memory must register the server-only ${CONNECTOR_EVIDENCE_PRODUCER_ID} producer before connector Save as evidence can be enabled.`,
    );
  }
  if (!policy || typeof policy !== 'object'
    || policy.producerId !== CONNECTOR_EVIDENCE_PRODUCER_ID
    || policy.allowClientSubmission !== false
    || policy.originClass !== 'raw_observation'
    || policy.projectionPolicy !== 'observations_only'
    || policy.maxSourcesPerRequest !== 1
    || policy.maxCandidateObjectsPerRequest !== 0
    || policy.maxCandidateRelationsPerRequest !== 0) {
    throw new ConnectorEvidenceError('world_memory_policy_invalid', 'Connector evidence requires a server-only, source-only World Memory producer policy.');
  }
}

function assertRestrictedEvidenceStorage(worldMemory: ConnectorEvidenceWorldMemoryAuthority, item: NormalizedItem) {
  if (item.sensitivity !== 'restricted') return;
  let storage: ReturnType<ConnectorEvidenceWorldMemoryAuthority['getWorldMemoryStorageInfo']>;
  try { storage = worldMemory.getWorldMemoryStorageInfo(); }
  catch {
    throw new ConnectorEvidenceError('world_memory_encryption_unavailable', 'Restricted connector evidence requires verifiable encrypted World Memory storage.');
  }
  if (storage.encryptionState !== 'encrypted' || storage.keySource !== 'environment') {
    throw new ConnectorEvidenceError(
      'world_memory_encryption_unavailable',
      'Restricted connector evidence requires encrypted World Memory storage with an externally supplied key.',
    );
  }
}

function readEvidenceMarker(source: ConnectorEvidenceSourceRecord) {
  const marker = source.metadata?.connectorEvidence;
  return marker && typeof marker === 'object' && !Array.isArray(marker)
    ? marker as Record<string, unknown>
    : null;
}

function assertOwnedSource(source: ConnectorEvidenceSourceRecord, expected: DerivedIdentity) {
  const marker = readEvidenceMarker(source);
  const delivery = source.metadata?.worldMemoryDelivery;
  const worldMemoryDelivery = delivery && typeof delivery === 'object' && !Array.isArray(delivery)
    ? delivery as Record<string, unknown>
    : null;
  if (source.id !== expected.sourceId
    || source.sourceApp !== CONNECTOR_EVIDENCE_SOURCE_APP
    || source.scopeKey !== expected.scopeKey
    || source.originClass !== 'raw_observation'
    || source.projectionPolicy !== 'observations_only'
    || marker?.identityVersion !== CONNECTOR_EVIDENCE_IDENTITY_VERSION
    || marker?.identityHash !== expected.identityHash
    || marker?.accountScopeHash !== expected.accountScopeHash
    || marker?.connectionGenerationHash !== expected.connectionGenerationHash
    || marker?.connectorId !== expected.connectorId
    || worldMemoryDelivery?.producerId !== CONNECTOR_EVIDENCE_PRODUCER_ID
    || worldMemoryDelivery?.originClass !== 'raw_observation'
    || worldMemoryDelivery?.projectionPolicy !== 'observations_only') {
    throw new ConnectorEvidenceError('source_identity_conflict', 'World Memory source does not belong to this connector item identity.');
  }
}

export function createConnectorEvidenceService(dependencies: ConnectorEvidenceServiceDependencies): ConnectorEvidenceService {
  const identityKey = typeof dependencies.identityKey === 'string'
    ? Buffer.from(dependencies.identityKey, 'utf8')
    : Buffer.from(dependencies.identityKey);
  if (identityKey.byteLength < 32) throw new Error('Connector evidence identityKey must contain at least 32 stable bytes.');
  const lookupPolicy = dependencies.getProducerPolicy || getWorldMemoryProducerPolicy;

  const makePreview = ({ principal, item: inputItem, retention }: {
    principal: Principal;
    item: ConnectorEvidenceItem;
    retention: ConnectorEvidenceRetention;
  }, action: 'preview' | 'save'): ConnectorEvidencePreview => {
    assertOperator(principal);
    const item = normalizeItem(inputItem);
    assertAuthorizedConnection(dependencies.authorizeConnection, principal, item, action);
    assertEvidenceProducerPolicy(lookupPolicy);
    const policy = policyPreview(item, retention);
    assertRestrictedEvidenceStorage(dependencies.worldMemory, item);
    const identity = deriveIdentity(identityKey, item);
    const previewDigest = digest({
      schemaVersion: 1,
      identityHash: identity.identityHash,
      contentRevision: item.contentRevision,
      sourceRevisionNumber: item.sourceRevisionNumber,
      observedAt: item.observedAt,
      sourceUrl: item.sourceUrl || null,
      retention,
      sensitivity: policy.sensitivity,
      destination: policy.destination,
      projectionPolicy: policy.projectionPolicy,
      materializeCanonical: policy.materializeCanonical,
    });
    return {
      schemaVersion: 1,
      connectorId: item.connectorId,
      accountId: item.accountId,
      remoteId: item.remoteId,
      contentRevision: item.contentRevision,
      sourceRevisionNumber: item.sourceRevisionNumber,
      observedAt: item.observedAt,
      title: item.title,
      selectedText: item.text,
      ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
      attachments: item.attachments,
      policy,
      previewDigest,
    };
  };

  return {
    preview(input) { return makePreview(input, 'preview'); },

    save({ principal, item: inputItem, retention, previewDigest, confirmed }) {
      assertOperator(principal);
      if (confirmed !== true) {
        throw new ConnectorEvidenceError('explicit_confirmation_required', 'Save as evidence requires an explicit operator confirmation.');
      }
      const item = normalizeItem(inputItem);
      const preview = makePreview({ principal, item, retention }, 'save');
      if (!safeDigestEqual(preview.previewDigest, String(previewDigest || ''))) {
        throw new ConnectorEvidenceError('preview_mismatch', 'Evidence changed after preview; create and review a fresh preview.');
      }

      const identity = deriveIdentity(identityKey, item);
      const existing = dependencies.worldMemory.getWorldMemorySourceById(identity.sourceId);
      if (existing) {
        assertOwnedSource(existing, identity);
        if (existing.deletedAt) {
          return {
            state: 'revoked',
            receiptId: null,
            idempotencyKey: `connector-evidence:v${CONNECTOR_EVIDENCE_IDENTITY_VERSION}:${identity.identityHash}:${item.contentRevision}`,
            deliveryKey: null,
            sourceId: identity.sourceId,
            contentRevision: item.contentRevision,
            sourceRevisionNumber: item.sourceRevisionNumber,
            generation: 0,
            replayed: true,
            materializeCanonical: false,
            projectionPolicy: 'observations_only',
            automaticReaderIntelProjection: false,
            canonicalObjectsCreated: 0,
            canonicalRelationsCreated: 0,
          };
        }
      }

      const policy = preview.policy;
      const evidenceText = makeEvidenceText(item);
      const packet = {
        id: identity.sourceId,
        // Keep private subjects/titles out of the unencrypted source row. The
        // operator-reviewed title and provenance are included in source text.
        title: `Saved ${item.connectorId} evidence`,
        sourceApp: CONNECTOR_EVIDENCE_SOURCE_APP,
        sourceKind: 'app_data' as const,
        scopeKey: identity.scopeKey,
        sensitivity: policy.sensitivity,
        text: evidenceText,
        tags: ['connector-evidence', item.connectorId],
        labels: ['evidence-only'],
        metadata: {
          connectorEvidence: {
            identityVersion: CONNECTOR_EVIDENCE_IDENTITY_VERSION,
            identityHash: identity.identityHash,
            accountScopeHash: identity.accountScopeHash,
            connectorId: item.connectorId,
            contentRevision: item.contentRevision,
            sourceRevisionNumber: item.sourceRevisionNumber,
            connectionGenerationHash: identity.connectionGenerationHash,
            captureMode: 'explicit_operator_save',
            format: 'text/plain',
            readerIntelProjection: 'disabled',
            // observedAt and request/transport timestamps are intentionally
            // omitted so a refresh cannot create a new semantic delivery.
          },
        },
        policy: {
          scope: `connector-evidence:${item.connectorId}`,
          retention: policy.retention,
          allowedApplications: ['external-apps', ...(publicXForResearch(item) ? PUBLIC_X_RESEARCH_SURFACES : [])],
          exportPolicy: policy.exportPolicy,
          modelProcessing: policy.modelProcessing,
          piiClassification: item.connectorId === 'gmail' ? 'confirmed' as const : 'possible' as const,
        },
      };
      const idempotencyKey = `connector-evidence:v${CONNECTOR_EVIDENCE_IDENTITY_VERSION}:${identity.identityHash}:${item.contentRevision}`;
      const envelope = createWorldMemoryIngressEnvelope(packet, {
        producerId: CONNECTOR_EVIDENCE_PRODUCER_ID,
        originClass: 'raw_observation',
        requestedProjectionPolicy: 'observations_only',
        idempotencyKey,
        sourceRevision: item.contentRevision,
        sourceRevisionNumber: item.sourceRevisionNumber,
        generation: 0,
      });
      assertAuthorizedConnection(dependencies.authorizeConnection, principal, item, 'save');
      const response = dependencies.worldMemory.ingestWorldMemoryEnvelopeV2(envelope, { clientSubmission: false });
      return mapReceipt(response, {
        idempotencyKey,
        deliveryKey: envelope.delivery!.deliveryKey,
        sourceId: identity.sourceId,
        contentRevision: item.contentRevision,
        sourceRevisionNumber: item.sourceRevisionNumber,
        generation: 0,
      });
    },

    endSessionEvidence(connectorId) {
      if (!dependencies.currentConnection || !['gmail', 'x', 'reddit'].includes(connectorId)) return { revoked: 0, kept: 0, more: false };
      const current = dependencies.currentConnection(connectorId);
      // The live generation's hash; any other generation (or none, after a disconnect) has ended.
      const live = current ? deriveIdentity(identityKey, { connectorId, accountId: current.accountId, connectionGeneration: current.connectionGeneration, remoteId: 'session' }).connectionGenerationHash : null;
      const limit = 2000;
      const { sources, total } = dependencies.worldMemory.listWorldMemorySources({ sourceApp: CONNECTOR_EVIDENCE_SOURCE_APP, limit });
      let revoked = 0, kept = 0;
      for (const source of sources) {
        const marker = source.metadata?.connectorEvidence as Record<string, unknown> | undefined;
        const retention = (source.metadata?.policyEnvelope as Record<string, unknown> | undefined)?.retention;
        if (source.deletedAt || marker?.connectorId !== connectorId) continue;
        if (retention !== 'session' || marker.connectionGenerationHash === live) { kept++; continue; }
        if (!dependencies.worldMemory.deleteWorldMemorySource(source.id, { reason: 'connector_evidence_session_ended' })) {
          throw new ConnectorEvidenceError('world_memory_source_delete_failed', 'World Memory did not retire session evidence from an ended connection.');
        }
        revoked++;
      }
      return { revoked, kept, more: total > sources.length };
    },

    revokeItem({ principal, identity: inputIdentity, reason }) {
      if (!principal || (principal.kind !== 'operator' && principal.kind !== 'connector-lifecycle')) {
        throw new ConnectorEvidenceError('operator_required', 'Only an operator or trusted connector lifecycle handler can revoke evidence.');
      }
      if (!['source_deleted', 'account_revoked', 'operator_revoked'].includes(reason)) {
        throw new ConnectorEvidenceError('invalid_item', 'Evidence revocation reason is invalid.');
      }
      if (principal.kind === 'connector-lifecycle') {
        let authorized = false;
        try {
          authorized = dependencies.authorizeLifecycleRevocation?.({ identity: inputIdentity, reason }) === true;
        } catch {
          // A failed lifecycle authorization check is a denial.
        }
        if (!authorized) throw new ConnectorEvidenceError('operator_required', 'Trusted lifecycle authorization is required to revoke connector evidence.');
      }
      const identity = deriveIdentity(identityKey, inputIdentity);
      const source = dependencies.worldMemory.getWorldMemorySourceById(identity.sourceId);
      if (!source) return { state: 'not_found', sourceId: identity.sourceId };
      assertOwnedSource(source, identity);
      if (source.deletedAt) return { state: 'revoked', sourceId: identity.sourceId, replayed: true };
      const deleted = dependencies.worldMemory.deleteWorldMemorySource(identity.sourceId, {
        reason: `connector_evidence_${reason}`,
        // Soft deletion preserves V2 tombstones and deletion generations.
      });
      if (!deleted) throw new ConnectorEvidenceError('world_memory_source_delete_failed', 'World Memory did not retire the owned evidence source.');
      return { state: 'revoked', sourceId: identity.sourceId, replayed: false };
    },
  };
}
