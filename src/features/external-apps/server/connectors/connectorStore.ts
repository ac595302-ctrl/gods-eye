import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { smallPageCache } from '../../../../platform/process/server/pageCaches';
import { decryptLocalSecret, encryptLocalSecret } from '../../../../platform/workspace/server/workspaceStore';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { parseGmailNewsletterSettingsInput } from './gmailNewsletterPolicy';
import type { ApprovalStatus, ConnectorAuditRecord, ConnectorErrorCode, ConnectorId, GrantConstraints, OperationKind, Principal, ProviderConnectionSnapshot } from './types';
import type { GmailMapPin } from '../../../../shared/worldView';

type Sqlite = Database.Database;
type ApprovalRow = {
  id: string;
  connector_id: string;
  operation_id: string;
  kind: OperationKind;
  principal_json: string;
  input_envelope: string | null;
  result_envelope: string | null;
  preview_envelope: string | null;
  preview_digest: string | null;
  binding_hash: string | null;
  principal_hash: string | null;
  request_key_hash: string | null;
  input_hash: string | null;
  summary: string;
  status: ApprovalStatus;
  failure_code: string | null;
  edited: number;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
};

type EncryptedEnvelope = { ciphertext: string; iv: string; tag: string };

export interface StoredApproval {
  id: string;
  connectorId: ConnectorId;
  operationId: string;
  kind: OperationKind;
  principal: Principal;
  input?: unknown;
  result?: unknown;
  preview?: unknown;
  previewDigest: string | null;
  bindingHash: string | null;
  principalHash: string | null;
  requestKeyHash: string | null;
  inputHash: string | null;
  payloadPurged: boolean;
  summary: string;
  status: ApprovalStatus;
  failureCode?: string;
  edited: boolean;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
}

export interface PendingApprovalSummary {
  id: string;
  connectorId: ConnectorId;
  operationId: string;
  summary: string;
  createdAt: string;
  expiresAt: string;
  edited: boolean;
}

export interface AgentKeySummary {
  id: string;
  grantScope: string;
  label: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface CreatedAgentKey {
  /** The credential is returned once; only its digest is persisted. */
  credential: string;
  key: AgentKeySummary;
}

export interface GmailNewsletterOptIn {
  accountId: string;
  connectionGeneration: string;
  senders: string[];
  labelIds: string[];
}

type AgentKeyRow = {
  id: string;
  grant_scope: string;
  label: string;
  key_digest: string;
  created_at: string;
  revoked_at: string | null;
};

export interface CreateApprovalInput {
  id: string;
  connectorId: ConnectorId;
  operationId: string;
  kind: OperationKind;
  principal: Principal;
  input: unknown;
  preview: unknown;
  previewDigest: string;
  bindingHash: string;
  principalHash: string;
  requestKeyHash: string;
  inputHash: string;
  summary: string;
  createdAt: string;
  expiresAt: string;
}

export interface AuditInput extends Omit<ConnectorAuditRecord, 'id' | 'summary' | 'principal'> {
  id?: string;
  principal: Principal;
}

export type ApprovalStateResult =
  | { status: 'missing' }
  | { status: ApprovalStatus; approval: StoredApproval };

export type ApprovalClaim = { status: 'claimed'; approval: StoredApproval } | ApprovalStateResult;

export interface ConnectorRetentionPolicy {
  approvalPayloadRetentionMs: number;
  auditRetentionMs: number;
}

export type CreateApprovalResult =
  | { created: boolean; approval: StoredApproval }
  | { conflict: true };

const ENVELOPE_AAD = 'gods-eye.connector-approval.v1';
const GMAIL_NEWSLETTER_AAD = 'gods-eye.connector-gmail-newsletter.v1';
const AGENT_KEY_PREFIX = 'gek_v1';
const AGENT_KEY_PATTERN = /^gek_v1\.([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/;
const AGENT_KEY_LIMIT = 100;

function agentKeyDigest(credential: string) {
  return crypto.createHash('sha256').update('gods-eye.connector-agent-key.v1\0').update(credential).digest('hex');
}

function agentKeySummary(row: AgentKeyRow): AgentKeySummary {
  return { id: row.id, grantScope: row.grant_scope, label: row.label, createdAt: row.created_at, revokedAt: row.revoked_at };
}

function associatedData(id: string, part: 'input' | 'result' | 'preview') {
  return `${ENVELOPE_AAD}:${id}:${part}`;
}

function newsletterAssociatedData(accountId: string, generation: string) {
  return `${GMAIL_NEWSLETTER_AAD}:${accountId}:${generation}`;
}

function grantAssociatedData(grantScope: string, connectorId: ConnectorId, capabilityId: string) {
  return `gods-eye.connector-grant.v1:${grantScope}:${connectorId}:${capabilityId}`;
}

function seal(value: unknown, id: string, part: 'input' | 'result' | 'preview') {
  // Reuses the application's existing vault key; this is not an independent hardware-backed at-rest boundary.
  const json = JSON.stringify(value);
  if (json === undefined) throw new Error('Approval data must be JSON serializable.');
  return JSON.stringify(encryptLocalSecret(json, associatedData(id, part)));
}

function unseal(envelopeJson: string, id: string, part: 'input' | 'result' | 'preview'): unknown {
  const envelope = JSON.parse(envelopeJson) as Partial<EncryptedEnvelope>;
  if (typeof envelope.ciphertext !== 'string' || typeof envelope.iv !== 'string' || typeof envelope.tag !== 'string') {
    throw new Error('Stored approval envelope is invalid.');
  }
  return JSON.parse(decryptLocalSecret(envelope as EncryptedEnvelope, associatedData(id, part))) as unknown;
}

function parsePrincipal(value: string): Principal {
  const principal = JSON.parse(value) as Principal;
  if (principal?.kind === 'operator') return { kind: 'operator' };
  if (principal?.kind === 'agent' && typeof principal.grantScope === 'string') {
    return {
      kind: 'agent',
      grantScope: principal.grantScope,
      ...(typeof principal.agentLabel === 'string' ? { agentLabel: principal.agentLabel } : {}),
      ...(typeof principal.runId === 'string' ? { runId: principal.runId } : {}),
    };
  }
  throw new Error('Stored connector principal is invalid.');
}

function principalForStorage(principal: Principal): Principal {
  return principal.kind === 'operator' ? { kind: 'operator' } : { kind: 'agent', grantScope: principal.grantScope };
}

function parseConstraints(value: string): GrantConstraints {
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Stored connector grant constraints are invalid.');
  return parsed as GrantConstraints;
}

export class ConnectorStore {
  readonly path: string;
  private readonly db: Sqlite;
  private readonly lockToken = crypto.randomUUID();
  private readonly retention: ConnectorRetentionPolicy;
  private lockAcquired = false;

  constructor(
    databasePath = process.env.GODS_EYE_CONNECTOR_DB || godsEyeDataPath('connectors.sqlite'),
    retention: ConnectorRetentionPolicy = { approvalPayloadRetentionMs: 30 * 24 * 60 * 60 * 1000, auditRetentionMs: 365 * 24 * 60 * 60 * 1000 },
  ) {
    this.path = databasePath;
    if (databasePath !== ':memory:') fs.mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });
    this.db = smallPageCache(new Database(databasePath));
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.retention = retention;
    try {
      this.initializeRuntimeLockTable();
      this.acquireProcessLock();
      this.migrate();
      if (databasePath !== ':memory:') fs.chmodSync(databasePath, 0o600);
      this.recoverInterruptedApprovals();
      this.purgeRetainedData();
    } catch (error) {
      if (this.lockAcquired) {
        try { this.db.prepare('DELETE FROM connector_runtime_lock WHERE singleton = 1 AND owner_token = ?').run(this.lockToken); } catch { /* Preserve the startup failure. */ }
      }
      this.db.close();
      throw error;
    }
  }

  close() {
    if (this.lockAcquired) this.db.prepare('DELETE FROM connector_runtime_lock WHERE singleton = 1 AND owner_token = ?').run(this.lockToken);
    this.db.close();
  }

  setCapabilityEnabled(connectorId: ConnectorId, capabilityId: string, enabled: boolean, at = new Date().toISOString()) {
    // Gmail and X bind active selections to this persisted switch revision.
    // Advance it atomically even during a same-millisecond toggle or clock rollback.
    this.db.prepare(`
      INSERT INTO connector_settings (connector_id, capability, enabled, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(connector_id, capability) DO UPDATE SET
        enabled = excluded.enabled,
        updated_at = CASE
          WHEN excluded.updated_at > connector_settings.updated_at THEN excluded.updated_at
          ELSE strftime('%Y-%m-%dT%H:%M:%fZ', connector_settings.updated_at, '+0.001 seconds')
        END
    `).run(connectorId, capabilityId, enabled ? 1 : 0, at);
  }

  /** The operator's Gmail switch changes both write capabilities as one policy revision. */
  setGmailWritesEnabled(enabled: boolean) {
    this.db.transaction(() => {
      const at = new Date().toISOString();
      this.setCapabilityEnabled('gmail', 'gmail.send', enabled, at);
      this.setCapabilityEnabled('gmail', 'gmail.draft', enabled, at);
    })();
  }

  /** Read and label access are one explicit operator choice, separate from writes. */
  setGmailReadsEnabled(enabled: boolean) {
    this.db.transaction(() => {
      const at = new Date().toISOString();
      this.setCapabilityEnabled('gmail', 'gmail.read', enabled, at);
      this.setCapabilityEnabled('gmail', 'gmail.labels', enabled, at);
      if (!enabled) this.db.prepare('DELETE FROM connector_gmail_newsletter_opt_in').run();
      if (!enabled) this.db.prepare('DELETE FROM connector_gmail_map_grants').run();
      if (!enabled) this.db.prepare('DELETE FROM connector_gmail_neural_grants').run();
    })();
  }

  /** X timeline/search/following share one durable operator-controlled read switch. */
  setXReadsEnabled(enabled: boolean) {
    this.db.transaction(() => {
      const at = new Date().toISOString();
      this.setCapabilityEnabled('x', 'x.read', enabled, at);
      this.setCapabilityEnabled('x', 'x.following', enabled, at);
    })();
  }

  /** Reddit private saved/community lists require their own explicit switches. */
  setRedditReadSettings(input: { readEnabled: boolean; profileEnabled?: boolean; subscriptionsEnabled?: boolean; savedEnabled?: boolean }) {
    this.db.transaction(() => {
      const at = new Date().toISOString();
      this.setCapabilityEnabled('reddit', 'reddit.read', input.readEnabled, at);
      for (const [field, capability] of [['profileEnabled', 'reddit.profile'], ['subscriptionsEnabled', 'reddit.subscriptions'], ['savedEnabled', 'reddit.saved']] as const) {
        if (!input.readEnabled || input[field] !== undefined) this.setCapabilityEnabled('reddit', capability, input.readEnabled && input[field] === true, at);
      }
    })();
  }

  /** Stores only operator-selected newsletter selectors, bound to one Gmail account generation. */
  setGmailNewsletterOptIn(input: GmailNewsletterOptIn, at = new Date().toISOString()) {
    if (!input || typeof input.accountId !== 'string' || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(input.accountId)
      || typeof input.connectionGeneration !== 'string' || !input.connectionGeneration.trim()
      || input.connectionGeneration.length > 160) {
      throw new Error('Invalid Gmail newsletter opt-in.');
    }
    let selection: { senders: string[]; labelIds: string[] };
    try {
      const parsed = parseGmailNewsletterSettingsInput({ enabled: true, senders: input.senders, labelIds: input.labelIds });
      selection = { senders: parsed.senders, labelIds: parsed.labelIds };
    } catch {
      throw new Error('Invalid Gmail newsletter opt-in.');
    }
    const json = JSON.stringify(selection);
    const envelope = JSON.stringify(encryptLocalSecret(json, newsletterAssociatedData(input.accountId, input.connectionGeneration)));
    this.db.prepare(`
      INSERT INTO connector_gmail_newsletter_opt_in
        (account_id, connection_generation, selection_envelope, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET
        connection_generation = excluded.connection_generation,
        selection_envelope = excluded.selection_envelope,
        updated_at = excluded.updated_at
    `).run(input.accountId, input.connectionGeneration, envelope, at);
  }

  getGmailNewsletterOptIn(accountId: string, connectionGeneration: string): GmailNewsletterOptIn | null {
    const row = this.db.prepare(`
      SELECT account_id, connection_generation, selection_envelope
      FROM connector_gmail_newsletter_opt_in WHERE account_id = ?
    `).get(accountId) as { account_id: string; connection_generation: string; selection_envelope: string } | undefined;
    if (!row || row.connection_generation !== connectionGeneration) return null;
    const envelope = JSON.parse(row.selection_envelope) as EncryptedEnvelope;
    const selection = JSON.parse(decryptLocalSecret(envelope, newsletterAssociatedData(row.account_id, row.connection_generation))) as unknown;
    if (!selection || typeof selection !== 'object' || Array.isArray(selection) || Object.keys(selection).length !== 2) {
      throw new Error('Stored Gmail newsletter opt-in is invalid.');
    }
    let canonical: { senders: string[]; labelIds: string[] };
    try {
      const record = selection as Record<string, unknown>;
      const parsed = parseGmailNewsletterSettingsInput({ enabled: true, senders: record.senders, labelIds: record.labelIds });
      canonical = { senders: parsed.senders, labelIds: parsed.labelIds };
      if (canonical.senders.some((sender, index) => sender !== (record.senders as unknown[])[index])) {
        throw new Error('Stored sender is not normalized.');
      }
    } catch {
      throw new Error('Stored Gmail newsletter opt-in is invalid.');
    }
    return {
      accountId: row.account_id,
      connectionGeneration: row.connection_generation,
      senders: canonical.senders,
      labelIds: canonical.labelIds,
    };
  }

  setGmailNeuralGrant(accountId: string, generation: string, grant: {sourceId:string;messageId:string;contentRevision:string;label:string;topics:string[];evidenceGeneration:number;expiresAt:string;grantedAt:string}) {
    const aad = `gods-eye.gmail-neural.v1:${grant.sourceId}:${accountId}:${generation}`;
    const envelope = JSON.stringify(encryptLocalSecret(JSON.stringify(grant), aad));
    this.db.prepare('INSERT INTO connector_gmail_neural_grants(source_id,account_id,connection_generation,envelope,expires_at) VALUES (?,?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET account_id=excluded.account_id,connection_generation=excluded.connection_generation,envelope=excluded.envelope,expires_at=excluded.expires_at').run(grant.sourceId,accountId,generation,envelope,grant.expiresAt);
  }
  listGmailNeuralGrants(accountId:string,generation:string,after='',limit=101) {
    const rows=this.db.prepare('SELECT source_id,envelope FROM connector_gmail_neural_grants WHERE account_id=? AND connection_generation=? AND source_id>? ORDER BY source_id LIMIT ?').all(accountId,generation,after,Math.max(1,Math.min(101,limit))) as {source_id:string;envelope:string}[];
    return rows.map(row=>JSON.parse(decryptLocalSecret(JSON.parse(row.envelope),`gods-eye.gmail-neural.v1:${row.source_id}:${accountId}:${generation}`)) as {sourceId:string;messageId:string;contentRevision:string;label:string;topics:string[];evidenceGeneration:number;expiresAt:string;grantedAt:string});
  }
  getGmailNeuralGrant(accountId:string,generation:string,sourceId:string) {
    const row=this.db.prepare('SELECT envelope FROM connector_gmail_neural_grants WHERE account_id=? AND connection_generation=? AND source_id=?').get(accountId,generation,sourceId) as {envelope:string}|undefined;
    return row ? JSON.parse(decryptLocalSecret(JSON.parse(row.envelope),`gods-eye.gmail-neural.v1:${sourceId}:${accountId}:${generation}`)) as ReturnType<ConnectorStore['listGmailNeuralGrants']>[number] : null;
  }
  retireGmailNeuralGrants(accountId:string,generation:string) {
    this.db.prepare('DELETE FROM connector_gmail_neural_grants WHERE expires_at<=? OR (account_id=? AND connection_generation<>?)').run(new Date().toISOString(),accountId,generation);
  }
  revokeLocalGmailNeuralGrant(sourceId:string) { this.db.prepare('DELETE FROM connector_gmail_neural_grants WHERE source_id=?').run(sourceId); }

  setGmailMapGrant(accountId: string, generation: string, pin: GmailMapPin & { messageId: string; evidenceGeneration:number; expiresAt:string }) {
    const aad = `gods-eye.gmail-map.v1:${pin.sourceId}:${accountId}:${generation}`;
    const envelope = JSON.stringify(encryptLocalSecret(JSON.stringify(pin), aad));
    this.db.prepare('INSERT INTO connector_gmail_map_grants(source_id,account_id,connection_generation,envelope,expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(source_id) DO UPDATE SET account_id=excluded.account_id, connection_generation=excluded.connection_generation, envelope=excluded.envelope,expires_at=excluded.expires_at').run(pin.sourceId, accountId, generation, envelope,pin.expiresAt);
  }
  listGmailMapGrants(accountId: string, generation: string, after = '', limit = 100) {
    const rows = this.db.prepare('SELECT source_id,envelope FROM connector_gmail_map_grants WHERE account_id=? AND connection_generation=? AND source_id>? ORDER BY source_id LIMIT ?').all(accountId,generation,after,Math.max(1,Math.min(limit,101))) as {source_id:string;envelope:string}[];
    return rows.map(row=>JSON.parse(decryptLocalSecret(JSON.parse(row.envelope), `gods-eye.gmail-map.v1:${row.source_id}:${accountId}:${generation}`)) as GmailMapPin & {messageId:string;evidenceGeneration:number;expiresAt:string});
  }
  retireGmailMapGrants(accountId:string,generation:string){this.db.prepare('DELETE FROM connector_gmail_map_grants WHERE expires_at<=? OR (account_id=? AND connection_generation<>?)').run(new Date().toISOString(),accountId,generation);}
  revokeGmailMapGrant(sourceId: string, accountId: string, generation: string) {
    this.db.prepare('DELETE FROM connector_gmail_map_grants WHERE source_id=? AND account_id=? AND connection_generation=?').run(sourceId,accountId,generation);
  }

  /** Local owner can revoke a stored grant even after OAuth/read access is gone. */
  revokeLocalGmailMapGrant(sourceId: string) {
    this.db.prepare('DELETE FROM connector_gmail_map_grants WHERE source_id = ?').run(sourceId);
  }

  /** Disabling with no active account clears any stale account-generation bindings too. */
  clearGmailNewsletterOptIn(accountId?: string) {
    if (accountId) this.db.prepare('DELETE FROM connector_gmail_newsletter_opt_in WHERE account_id = ?').run(accountId);
    else this.db.prepare('DELETE FROM connector_gmail_newsletter_opt_in').run();
  }

  getXReadCooldownUntil() {
    const row = this.db.prepare(`
      SELECT until_ms FROM connector_x_read_cooldown WHERE singleton = 1
    `).get() as { until_ms: number } | undefined;
    return row?.until_ms ?? 0;
  }

  /** Concurrent route handlers can only extend, never shorten, the provider cooldown. */
  extendXReadCooldownUntil(untilMs: number, at = new Date().toISOString()) {
    if (!Number.isSafeInteger(untilMs) || untilMs < 0) throw new Error('Invalid X read cooldown deadline.');
    this.db.prepare(`
      INSERT INTO connector_x_read_cooldown (singleton, until_ms, updated_at)
      VALUES (1, ?, ?)
      ON CONFLICT(singleton) DO UPDATE SET
        until_ms = MAX(connector_x_read_cooldown.until_ms, excluded.until_ms),
        updated_at = excluded.updated_at
    `).run(untilMs, at);
  }

  /** Preserve an operator's existing switch when a capability is registered at startup. */
  initializeCapability(connectorId: ConnectorId, capabilityId: string, enabled: boolean, at = new Date().toISOString()) {
    this.db.prepare(`
      INSERT OR IGNORE INTO connector_settings (connector_id, capability, enabled, updated_at)
      VALUES (?, ?, ?, ?)
    `).run(connectorId, capabilityId, enabled ? 1 : 0, at);
  }

  /** Bind shared reads to the switch and the exact saved grant, including revoke then re-enable. */
  xAgentReadRevision() {
    const row = this.db.prepare(`SELECT s.updated_at AS setting, g.created_at AS grantAt, g.constraints_json AS envelope
      FROM connector_settings s JOIN connector_grants g ON g.connector_id = s.connector_id AND g.capability = s.capability
      WHERE s.connector_id = 'x' AND s.capability = 'x.read' AND s.enabled = 1 AND g.grant_scope = 'agent:default'`).get();
    return row ? crypto.createHash('sha256').update(JSON.stringify(row)).digest('hex') : null;
  }

  /** The operator's X feed depends on both switches and the current local
   * account. A token refresh keeps the connection generation unchanged. */
  xOperatorReadRevision(connection: ProviderConnectionSnapshot | null) {
    if (!connection) return undefined;
    const rows = this.db.prepare(`SELECT capability, updated_at FROM connector_settings
      WHERE connector_id = 'x' AND capability IN ('x.read','x.following') AND enabled = 1
      ORDER BY capability`).all();
    if (rows.length !== 2) return undefined;
    return crypto.createHash('sha256').update(JSON.stringify(['x-operator-read-v1', connection.accountId,
      connection.generation, [...connection.scopes].sort(), rows])).digest('hex');
  }

  gmailReadRevision() {
    const rows = this.db.prepare(`SELECT capability, updated_at FROM connector_settings
      WHERE connector_id = 'gmail' AND capability IN ('gmail.read','gmail.labels') AND enabled = 1
      ORDER BY capability`).all() as Array<{ updated_at: string }>;
    return rows.length === 2 ? rows.map(row => row.updated_at).join('/') : null;
  }

  isCapabilityEnabled(connectorId: ConnectorId, capabilityId: string) {
    const row = this.db.prepare(`
      SELECT enabled FROM connector_settings WHERE connector_id = ? AND capability = ?
    `).get(connectorId, capabilityId) as { enabled: number } | undefined;
    return row ? row.enabled === 1 : false;
  }

  setGrant(grantScope: string, connectorId: ConnectorId, capabilityId: string, constraints: GrantConstraints = {}, at = new Date().toISOString()) {
    if (!grantScope.trim()) throw new Error('Grant scope is required.');
    if (!constraints || typeof constraints !== 'object' || Array.isArray(constraints)) throw new Error('Grant constraints must be an object.');
    const constraintsJson = JSON.stringify(constraints);
    if (constraintsJson === undefined || Buffer.byteLength(constraintsJson, 'utf8') > 16 * 1024) {
      throw new Error('Grant constraints must be JSON serializable and fit the size limit.');
    }
    const constraintsEnvelope = JSON.stringify(encryptLocalSecret(constraintsJson, grantAssociatedData(grantScope, connectorId, capabilityId)));
    this.db.prepare(`
      INSERT INTO connector_grants (grant_scope, connector_id, capability, constraints_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(grant_scope, connector_id, capability) DO UPDATE
      SET constraints_json = excluded.constraints_json, created_at = excluded.created_at
    `).run(grantScope, connectorId, capabilityId, constraintsEnvelope, at);
  }

  removeGrant(grantScope: string, connectorId: ConnectorId, capabilityId: string) {
    return this.db.prepare(`
      DELETE FROM connector_grants WHERE grant_scope = ? AND connector_id = ? AND capability = ?
    `).run(grantScope, connectorId, capabilityId).changes > 0;
  }

  getGrant(grantScope: string, connectorId: ConnectorId, capabilityId: string): GrantConstraints | null {
    const row = this.db.prepare(`
      SELECT constraints_json FROM connector_grants WHERE grant_scope = ? AND connector_id = ? AND capability = ?
    `).get(grantScope, connectorId, capabilityId) as { constraints_json: string } | undefined;
    if (!row) return null;
    const envelope = JSON.parse(row.constraints_json) as EncryptedEnvelope;
    return parseConstraints(decryptLocalSecret(envelope, grantAssociatedData(grantScope, connectorId, capabilityId)));
  }

  createAgentKey(grantScope: string, label: string, at = new Date().toISOString()): CreatedAgentKey {
    if (typeof grantScope !== 'string' || !/^agent:[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(grantScope)) {
      throw new Error('Agent key grant scope is invalid.');
    }
    if (typeof label !== 'string') throw new Error('Agent key label is invalid.');
    const normalizedLabel = label.trim();
    if (!normalizedLabel || normalizedLabel.length > 80 || /[\u0000-\u001f\u007f]/.test(label)) {
      throw new Error('Agent key label is invalid.');
    }
    const id = crypto.randomBytes(16).toString('hex');
    const credential = `${AGENT_KEY_PREFIX}.${id}.${crypto.randomBytes(32).toString('base64url')}`;
    const key = this.db.transaction(() => {
      const active = (this.db.prepare('SELECT COUNT(*) AS count FROM connector_agent_keys WHERE revoked_at IS NULL')
        .get() as { count: number }).count;
      if (active >= AGENT_KEY_LIMIT) throw new Error('The active agent key limit has been reached.');
      this.db.prepare(`
        INSERT INTO connector_agent_keys (id, grant_scope, label, key_digest, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, grantScope, normalizedLabel, agentKeyDigest(credential), at);
      return { id, grantScope, label: normalizedLabel, createdAt: at, revokedAt: null };
    }).immediate();
    return { credential, key };
  }

  authenticateAgentKey(credential: string): Principal | null {
    if (typeof credential !== 'string' || credential.length !== 83) return null;
    const match = AGENT_KEY_PATTERN.exec(credential);
    if (!match) return null;
    const row = this.db.prepare(`
      SELECT id, grant_scope, label, key_digest, created_at, revoked_at
      FROM connector_agent_keys WHERE id = ?
    `).get(match[1]) as AgentKeyRow | undefined;
    if (!row || row.revoked_at || !/^[0-9a-f]{64}$/.test(row.key_digest)) return null;
    const presented = Buffer.from(agentKeyDigest(credential), 'hex');
    const stored = Buffer.from(row.key_digest, 'hex');
    if (!crypto.timingSafeEqual(presented, stored)) return null;
    return { kind: 'agent', grantScope: row.grant_scope, agentLabel: row.label };
  }

  revokeAgentKey(id: string, at = new Date().toISOString()) {
    if (!/^[0-9a-f]{32}$/.test(id)) return false;
    return this.db.prepare(`
      UPDATE connector_agent_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL
    `).run(at, id).changes === 1;
  }

  listAgentKeys(limit = 100): AgentKeySummary[] {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('Agent key page size must be between 1 and 100.');
    const rows = this.db.prepare(`
      SELECT id, grant_scope, label, key_digest, created_at, revoked_at
      FROM connector_agent_keys ORDER BY (revoked_at IS NULL) DESC, created_at DESC, id DESC LIMIT ?
    `).all(limit) as AgentKeyRow[];
    return rows.map(agentKeySummary);
  }

  findApprovalByRequestKey(principalHash: string, requestKeyHash: string): StoredApproval | null {
    const row = this.db.prepare(`
      SELECT * FROM connector_approvals WHERE principal_hash = ? AND request_key_hash = ?
    `).get(principalHash, requestKeyHash) as ApprovalRow | undefined;
    return row ? this.hydrateApproval(row) : null;
  }

  createApproval(input: CreateApprovalInput): CreateApprovalResult {
    return this.db.transaction((): CreateApprovalResult => {
      const prior = this.db.prepare(`
        SELECT * FROM connector_approvals WHERE principal_hash = ? AND request_key_hash = ?
      `).get(input.principalHash, input.requestKeyHash) as ApprovalRow | undefined;
      if (prior) {
        const sameRequest = prior.connector_id === input.connectorId
          && prior.operation_id === input.operationId
          && prior.input_hash === input.inputHash
          && prior.binding_hash === input.bindingHash;
        return sameRequest
          ? { created: false, approval: this.hydrateApproval(prior) }
          : { conflict: true };
      }
      this.db.prepare(`
        INSERT INTO connector_approvals
          (id, connector_id, operation_id, kind, principal_json, input_envelope, preview_envelope,
           preview_digest, binding_hash, principal_hash, request_key_hash, input_hash,
           summary, status, edited, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)
      `).run(
        input.id,
        input.connectorId,
        input.operationId,
        input.kind,
        JSON.stringify(principalForStorage(input.principal)),
        seal(input.input, input.id, 'input'),
        seal(input.preview, input.id, 'preview'),
        input.previewDigest,
        input.bindingHash,
        input.principalHash,
        input.requestKeyHash,
        input.inputHash,
        input.summary,
        input.createdAt,
        input.expiresAt,
      );
      return { created: true, approval: this.getApproval(input.id)! };
    }).immediate();
  }

  getApproval(id: string): StoredApproval | null {
    const row = this.db.prepare('SELECT * FROM connector_approvals WHERE id = ?').get(id) as ApprovalRow | undefined;
    return row ? this.hydrateApproval(row) : null;
  }

  getApprovalStatus(id: string): { principal: Principal; status: ApprovalStatus; edited: boolean; failureCode?: string } | null {
    const row = this.db.prepare('SELECT principal_json, status, edited, failure_code FROM connector_approvals WHERE id = ?')
      .get(id) as Pick<ApprovalRow, 'principal_json' | 'status' | 'edited' | 'failure_code'> | undefined;
    return row ? { principal: parsePrincipal(row.principal_json), status: row.status, edited: row.edited === 1,
      ...(row.failure_code ? { failureCode: row.failure_code } : {}) } : null;
  }

  listPendingApprovals(limit: number, afterId?: string): { items: PendingApprovalSummary[]; nextCursor: string | null; total: number } {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('Approval page size must be between 1 and 100.');
    const cursor = afterId
      ? this.db.prepare('SELECT created_at, id FROM connector_approvals WHERE id = ?')
        .get(afterId) as { created_at: string; id: string } | undefined
      : undefined;
    if (afterId && !cursor) throw new Error('Approval cursor was not found.');
    const rows = this.db.prepare(`
      SELECT id, connector_id, operation_id, summary, created_at, expires_at, edited
      FROM connector_approvals
      WHERE status = 'pending'
        AND (created_at > ? OR (created_at = ? AND id > ?))
      ORDER BY created_at, id
      LIMIT ?
    `).all(cursor?.created_at ?? '', cursor?.created_at ?? '', cursor?.id ?? '', limit + 1) as Array<Pick<ApprovalRow,
      'id' | 'connector_id' | 'operation_id' | 'summary' | 'created_at' | 'expires_at' | 'edited'>>;
    const page = rows.slice(0, limit);
    const total = (this.db.prepare(`SELECT COUNT(*) AS count FROM connector_approvals WHERE status = 'pending'`)
      .get() as { count: number }).count;
    return {
      items: page.map((row) => ({
        id: row.id,
        connectorId: row.connector_id,
        operationId: row.operation_id,
        summary: row.summary,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        edited: row.edited === 1,
      })),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
      total,
    };
  }

  claimApproval(id: string, input: unknown, previewDigest: string, bindingHash: string, at: string): ApprovalClaim {
    const inputEnvelope = seal(input, id, 'input');
    const claim = this.db.transaction((): ApprovalClaim => {
      const row = this.db.prepare('SELECT * FROM connector_approvals WHERE id = ?').get(id) as ApprovalRow | undefined;
      if (!row) return { status: 'missing' };
      if (row.status !== 'pending') return { status: row.status, approval: this.hydrateApproval(row) };

      if (row.binding_hash !== bindingHash || row.preview_digest !== previewDigest) {
        this.db.prepare(`UPDATE connector_approvals SET status = 'stale', decided_at = ? WHERE id = ? AND status = 'pending'`).run(at, id);
        return { status: 'stale', approval: this.getApproval(id)! };
      }

      if (row.expires_at <= at) {
        this.db.prepare(`
          UPDATE connector_approvals SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending'
        `).run(at, id);
        const expired = this.getApproval(id)!;
        return { status: 'expired', approval: expired };
      }

      const update = this.db.prepare(`
        UPDATE connector_approvals
        SET status = 'executing', input_envelope = ?, decided_at = ?
        WHERE id = ? AND status = 'pending' AND expires_at > ?
      `).run(inputEnvelope, at, id, at);
      if (update.changes !== 1) {
        const current = this.getApproval(id);
        return current ? { status: current.status, approval: current } : { status: 'missing' };
      }
      return { status: 'claimed', approval: this.getApproval(id)! };
    });
    return claim();
  }

  updateApprovalProposal(id: string, input: unknown, preview: unknown, previewDigest: string, at: string): ApprovalStateResult {
    const update = this.db.prepare(`
      UPDATE connector_approvals
      SET input_envelope = ?, preview_envelope = ?, preview_digest = ?, edited = 1
      WHERE id = ? AND status = 'pending' AND expires_at > ?
    `).run(seal(input, id, 'input'), seal(preview, id, 'preview'), previewDigest, id, at);
    const approval = this.getApproval(id);
    if (!approval) return { status: 'missing' };
    if (update.changes === 1) return { status: 'pending', approval };
    if (approval.status === 'pending' && approval.expiresAt <= at) {
      this.db.prepare(`UPDATE connector_approvals SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending'`).run(at, id);
      return { status: 'expired', approval: this.getApproval(id)! };
    }
    return { status: approval.status, approval };
  }

  markApprovalStale(id: string, at: string): ApprovalStateResult {
    const update = this.db.prepare(`
      UPDATE connector_approvals SET status = 'stale', decided_at = ? WHERE id = ? AND status = 'pending'
    `).run(at, id);
    const approval = this.getApproval(id);
    if (!approval) return { status: 'missing' };
    return { status: update.changes === 1 ? 'stale' : approval.status, approval };
  }

  denyApproval(id: string, at: string): ApprovalStateResult {
    const decide = this.db.transaction((): ApprovalStateResult => {
      const row = this.db.prepare('SELECT * FROM connector_approvals WHERE id = ?').get(id) as ApprovalRow | undefined;
      if (!row) return { status: 'missing' };
      if (row.status !== 'pending') return { status: row.status, approval: this.hydrateApproval(row) };
      const status: ApprovalStatus = row.expires_at <= at ? 'expired' : 'denied';
      const update = this.db.prepare(`
        UPDATE connector_approvals SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'
      `).run(status, at, id);
      const current = this.getApproval(id);
      if (!current) return { status: 'missing' };
      if (update.changes === 1) return { status, approval: current };
      return { status: current.status, approval: current };
    });
    return decide();
  }

  finishApproval(id: string, result: unknown, at: string) {
    const resultEnvelope = seal(result, id, 'result');
    const update = this.db.prepare(`
      UPDATE connector_approvals
      SET status = 'approved', result_envelope = ?, decided_at = ?
      WHERE id = ? AND status = 'executing'
    `).run(resultEnvelope, at, id);
    return update.changes === 1;
  }

  markUnknownExternalOutcome(id: string, at: string) {
    const update = this.db.prepare(`
      UPDATE connector_approvals
      SET status = 'unknown_external_outcome', decided_at = ?
      WHERE id = ? AND status = 'executing'
    `).run(at, id);
    return update.changes === 1;
  }

  markFailedBeforeSend(id: string, failureCode: ConnectorErrorCode, at: string) {
    const update = this.db.prepare(`
      UPDATE connector_approvals
      SET status = 'failed_before_send', failure_code = ?, decided_at = ?
      WHERE id = ? AND status = 'executing'
    `).run(failureCode, at, id);
    return update.changes === 1;
  }

  appendAudit(input: AuditInput) {
    const record: ConnectorAuditRecord = {
      ...input,
      id: input.id || crypto.randomUUID(),
      principal: input.principal.kind === 'operator'
        ? { kind: 'operator' }
        : { kind: 'agent', grantScopeHash: crypto.createHash('sha256').update(input.principal.grantScope).digest('hex') },
      // The store derives this from fixed operation metadata and an outcome code; callers cannot pass payload text.
      summary: `${input.operationId} · ${input.outcome}`,
    };
    this.insertAudit(record);
    return record;
  }

  /** What outside AI apps did, newest first. The rows hold the operation and its outcome, never the words of it. */
  listAgentActivity(limit: number): Array<{ id: string; at: string; grantScopeHash: string; operationId: string; outcome: string; approvalId?: string; approval?: string }> {
    const rows = this.db.prepare("SELECT a.id, a.at, a.grant_scope, a.operation_id, a.outcome, a.approval_id, p.status AS approval FROM connector_audit a LEFT JOIN connector_approvals p ON p.id = a.approval_id WHERE a.principal_kind = 'agent' ORDER BY a.at DESC, a.rowid DESC LIMIT ?")
      .all(Math.max(1, Math.min(400, Math.trunc(limit)))) as Array<{ id: string; at: string; grant_scope: string | null; operation_id: string; outcome: string; approval_id: string | null; approval: string | null }>;
    return rows.map(row => ({ id: row.id, at: row.at, grantScopeHash: row.grant_scope || '', operationId: row.operation_id, outcome: row.outcome, ...(row.approval_id ? { approvalId: row.approval_id } : {}), ...(row.approval ? { approval: row.approval } : {}) }));
  }

  listAudit(): ConnectorAuditRecord[] {
    const rows = this.db.prepare('SELECT * FROM connector_audit ORDER BY at, rowid').all() as Array<{
      id: string;
      at: string;
      principal_kind: 'operator' | 'agent';
      grant_scope: string | null;
      connector_id: string;
      operation_id: string;
      kind: OperationKind;
      outcome: string;
      approval_id: string | null;
      duration_ms: number | null;
      summary: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      at: row.at,
      principal: row.principal_kind === 'agent'
        ? { kind: 'agent', grantScopeHash: row.grant_scope || '' }
        : { kind: 'operator' },
      connectorId: row.connector_id,
      operationId: row.operation_id,
      kind: row.kind,
      outcome: row.outcome,
      ...(row.approval_id ? { approvalId: row.approval_id } : {}),
      ...(row.duration_ms == null ? {} : { durationMs: row.duration_ms }),
      summary: row.summary,
    }));
  }

  purgeRetainedData(now = new Date()) {
    const timestamp = now.toISOString();
    const approvalCutoff = new Date(now.getTime() - this.retention.approvalPayloadRetentionMs).toISOString();
    const auditCutoff = new Date(now.getTime() - this.retention.auditRetentionMs).toISOString();
    const purge = this.db.transaction(() => {
      this.db.prepare('DELETE FROM connector_gmail_map_grants WHERE expires_at<=?').run(timestamp);
      this.db.prepare('DELETE FROM connector_gmail_neural_grants WHERE expires_at<=?').run(timestamp);
      this.db.prepare(`
        UPDATE connector_approvals SET status = 'expired', decided_at = ?
        WHERE status = 'pending' AND expires_at <= ?
      `).run(timestamp, timestamp);
      const approvals = this.db.prepare(`
        UPDATE connector_approvals
        SET input_envelope = NULL, result_envelope = NULL, preview_envelope = NULL,
            principal_json = '{"kind":"operator"}', summary = 'Approval payload purged'
        WHERE status IN ('approved', 'denied', 'expired', 'stale', 'failed_before_send', 'unknown_external_outcome')
          AND COALESCE(decided_at, created_at) <= ?
          AND (input_envelope IS NOT NULL OR result_envelope IS NOT NULL OR preview_envelope IS NOT NULL)
      `).run(approvalCutoff).changes;
      const audit = this.db.prepare('DELETE FROM connector_audit WHERE at <= ?').run(auditCutoff).changes;
      return { approvals, audit };
    });
    return purge();
  }

  private hydrateApproval(row: ApprovalRow): StoredApproval {
    return {
      id: row.id,
      connectorId: row.connector_id,
      operationId: row.operation_id,
      kind: row.kind,
      principal: parsePrincipal(row.principal_json),
      ...(row.input_envelope ? { input: unseal(row.input_envelope, row.id, 'input') } : {}),
      ...(row.result_envelope ? { result: unseal(row.result_envelope, row.id, 'result') } : {}),
      ...(row.preview_envelope ? { preview: unseal(row.preview_envelope, row.id, 'preview') } : {}),
      previewDigest: row.preview_digest,
      bindingHash: row.binding_hash,
      principalHash: row.principal_hash,
      requestKeyHash: row.request_key_hash,
      inputHash: row.input_hash,
      payloadPurged: row.input_envelope === null && row.result_envelope === null && row.preview_envelope === null,
      summary: row.summary,
      status: row.status,
      ...(row.failure_code ? { failureCode: row.failure_code } : {}),
      edited: row.edited === 1,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      ...(row.decided_at ? { decidedAt: row.decided_at } : {}),
    };
  }

  private insertAudit(record: ConnectorAuditRecord) {
    const principal = record.principal;
    this.db.prepare(`
      INSERT INTO connector_audit
        (id, at, principal_kind, grant_scope, connector_id, operation_id,
         kind, outcome, approval_id, duration_ms, summary)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.at,
      principal.kind,
      principal.kind === 'agent' ? principal.grantScopeHash : null,
      record.connectorId,
      record.operationId,
      record.kind,
      record.outcome,
      record.approvalId || null,
      record.durationMs ?? null,
      record.summary.slice(0, 180),
    );
  }

  private recoverInterruptedApprovals() {
    const recover = this.db.transaction(() => {
      const rows = this.db.prepare(`SELECT * FROM connector_approvals WHERE status = 'executing'`).all() as ApprovalRow[];
      const at = new Date().toISOString();
      for (const row of rows) {
        const update = this.db.prepare(`
          UPDATE connector_approvals SET status = 'unknown_external_outcome', decided_at = ?
          WHERE id = ? AND status = 'executing'
        `).run(at, row.id);
        if (update.changes !== 1) continue;
        this.appendAudit({
          id: crypto.randomUUID(),
          at,
          principal: parsePrincipal(row.principal_json),
          connectorId: row.connector_id,
          operationId: row.operation_id,
          kind: row.kind,
          outcome: 'unknown_external_outcome',
          approvalId: row.id,
        });
      }
    });
    recover();
  }

  private acquireProcessLock() {
    const startMs = Date.now() - Math.floor(process.uptime() * 1000);
    this.db.transaction(() => {
      const current = this.db.prepare(`SELECT owner_pid, owner_start_ms, owner_token FROM connector_runtime_lock WHERE singleton = 1`)
        .get() as { owner_pid: number; owner_start_ms: number; owner_token: string } | undefined;
      if (current) {
        let alive = true;
        try { process.kill(current.owner_pid, 0); } catch (error) {
          alive = (error as NodeJS.ErrnoException).code !== 'ESRCH';
        }
        // A crashed process can eventually have its PID reused by this very process.
        // For other live PIDs, remain fail-closed rather than guessing at ownership.
        if (alive && current.owner_pid === process.pid && Math.abs(current.owner_start_ms - startMs) > 2000) {
          alive = false;
        }
        if (alive) throw new Error('ConnectorStore is already open in a live server process.');
      }
      this.db.prepare(`
        INSERT INTO connector_runtime_lock (singleton, owner_pid, owner_start_ms, owner_token)
        VALUES (1, ?, ?, ?)
        ON CONFLICT(singleton) DO UPDATE SET owner_pid = excluded.owner_pid,
          owner_start_ms = excluded.owner_start_ms, owner_token = excluded.owner_token
      `).run(process.pid, startMs, this.lockToken);
    }).immediate();
    this.lockAcquired = true;
  }

  private initializeRuntimeLockTable() {
    // Schema rewrites must happen only after this process owns the store.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS connector_runtime_lock (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        owner_pid INTEGER NOT NULL,
        owner_start_ms INTEGER NOT NULL,
        owner_token TEXT NOT NULL
      );
    `);
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS connector_settings (
        connector_id TEXT NOT NULL,
        capability TEXT NOT NULL,
        enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (connector_id, capability)
      );
      CREATE TABLE IF NOT EXISTS connector_x_read_cooldown (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        until_ms INTEGER NOT NULL CHECK(until_ms >= 0),
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS connector_gmail_newsletter_opt_in (
        account_id TEXT PRIMARY KEY,
        connection_generation TEXT NOT NULL,
        selection_envelope TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS connector_gmail_neural_grants (
        source_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, connection_generation TEXT NOT NULL,
        envelope TEXT NOT NULL, expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gmail_neural_scope ON connector_gmail_neural_grants(account_id,connection_generation,source_id);
      CREATE TABLE IF NOT EXISTS connector_gmail_map_grants (
        source_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        connection_generation TEXT NOT NULL,
        envelope TEXT NOT NULL,
        expires_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z'
      );
      CREATE INDEX IF NOT EXISTS idx_gmail_map_scope ON connector_gmail_map_grants(account_id,connection_generation,source_id);
      CREATE TABLE IF NOT EXISTS connector_grants (
        grant_scope TEXT NOT NULL,
        connector_id TEXT NOT NULL,
        capability TEXT NOT NULL,
        constraints_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        PRIMARY KEY (grant_scope, connector_id, capability)
      );
      CREATE TABLE IF NOT EXISTS connector_agent_keys (
        id TEXT PRIMARY KEY,
        grant_scope TEXT NOT NULL,
        label TEXT NOT NULL,
        key_digest TEXT NOT NULL,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE TABLE IF NOT EXISTS connector_approvals (
        id TEXT PRIMARY KEY,
        connector_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('read', 'write')),
        principal_json TEXT NOT NULL,
        input_envelope TEXT,
        result_envelope TEXT,
        preview_envelope TEXT,
        preview_digest TEXT,
        binding_hash TEXT,
        principal_hash TEXT,
        request_key_hash TEXT,
        input_hash TEXT,
        summary TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending', 'executing', 'approved', 'denied', 'expired', 'stale', 'failed_before_send', 'unknown_external_outcome')),
        failure_code TEXT,
        edited INTEGER NOT NULL DEFAULT 0 CHECK(edited IN (0, 1)),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        decided_at TEXT
      );
      CREATE INDEX IF NOT EXISTS connector_approvals_status_idx ON connector_approvals(status, expires_at);
      CREATE UNIQUE INDEX IF NOT EXISTS connector_approvals_idempotency_idx
        ON connector_approvals(principal_hash, request_key_hash)
        WHERE principal_hash IS NOT NULL AND request_key_hash IS NOT NULL;
      CREATE TABLE IF NOT EXISTS connector_audit (
        id TEXT PRIMARY KEY,
        at TEXT NOT NULL,
        principal_kind TEXT NOT NULL CHECK(principal_kind IN ('operator', 'agent')),
        grant_scope TEXT,
        connector_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('read', 'write')),
        outcome TEXT NOT NULL,
        approval_id TEXT,
        duration_ms INTEGER,
        summary TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS connector_audit_at_idx ON connector_audit(at);
    `);
    if(!(this.db.prepare('PRAGMA table_info(connector_gmail_map_grants)').all() as {name:string}[]).some(row=>row.name==='expires_at'))this.db.exec("ALTER TABLE connector_gmail_map_grants ADD COLUMN expires_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z'");
    this.migrateNoEffectStatus();
  }

  private migrateNoEffectStatus() {
    const existing = this.db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'connector_approvals'`)
      .get() as { sql: string } | undefined;
    if (!existing || existing.sql.includes("'failed_before_send'")) return;
    this.db.transaction(() => {
      this.db.exec(`
        ALTER TABLE connector_approvals RENAME TO connector_approvals_before_no_effect;
        CREATE TABLE connector_approvals (
          id TEXT PRIMARY KEY,
          connector_id TEXT NOT NULL,
          operation_id TEXT NOT NULL,
          kind TEXT NOT NULL CHECK(kind IN ('read', 'write')),
          principal_json TEXT NOT NULL,
          input_envelope TEXT,
          result_envelope TEXT,
          preview_envelope TEXT,
          preview_digest TEXT,
          binding_hash TEXT,
          principal_hash TEXT,
          request_key_hash TEXT,
          input_hash TEXT,
          summary TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('pending', 'executing', 'approved', 'denied', 'expired', 'stale', 'failed_before_send', 'unknown_external_outcome')),
          failure_code TEXT,
          edited INTEGER NOT NULL DEFAULT 0 CHECK(edited IN (0, 1)),
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          decided_at TEXT
        );
        INSERT INTO connector_approvals (
          id, connector_id, operation_id, kind, principal_json, input_envelope, result_envelope,
          preview_envelope, preview_digest, binding_hash, principal_hash, request_key_hash, input_hash,
          summary, status, failure_code, edited, created_at, expires_at, decided_at
        ) SELECT
          id, connector_id, operation_id, kind, principal_json, input_envelope, result_envelope,
          preview_envelope, preview_digest, binding_hash, principal_hash, request_key_hash, input_hash,
          summary, status, NULL, edited, created_at, expires_at, decided_at
        FROM connector_approvals_before_no_effect;
        DROP TABLE connector_approvals_before_no_effect;
        CREATE INDEX connector_approvals_status_idx ON connector_approvals(status, expires_at);
        CREATE UNIQUE INDEX connector_approvals_idempotency_idx
          ON connector_approvals(principal_hash, request_key_hash)
          WHERE principal_hash IS NOT NULL AND request_key_hash IS NOT NULL;
      `);
    }).immediate();
  }
}
