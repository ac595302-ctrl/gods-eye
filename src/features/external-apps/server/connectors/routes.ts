import { sharedHub } from '../hub/sharedHub';
import crypto from 'node:crypto';
import { gmailMailboxKey } from './drivers/gmail/gmailConnection';
import type { Express, Request, RequestHandler, Response } from 'express';
import { ConnectorStore } from './connectorStore';
import { ConnectorGateway, type ReviewedApprovalAttachment } from './gateway';
import { ConnectorError, type ConnectorId, type GrantConstraints } from './types';
import {
  GMAIL_NEWSLETTER_MAX_ITEMS,
  gmailNewsletterSelectors,
  parseGmailNewsletterSettingsInput,
  projectGmailNewsletterMessage,
  sameGmailNewsletterSelection,
  type GmailNewsletterItem,
} from './gmailNewsletterPolicy';
import {
  ConnectorEvidenceError,
} from './connectorEvidenceService';
import type { AttestedXEvidence } from './attestedXEvidence';
import type { AttestedGmailEvidence } from './attestedGmailEvidence';

export interface ConnectorRouteDeps {
  gateway: ConnectorGateway;
  store: ConnectorStore;
  // The host must authenticate local or agent requests before they reach the gateway.
  // The gateway independently authenticates the Request object; never pass req.body as the actor.
  requireConnectorRead: RequestHandler;
  requireConnectorMutation: RequestHandler;
  requireOperatorMutation: RequestHandler;
  /** Omitted means the provider-attested Save as evidence API is not mounted. */
  attestedGmailEvidence?: AttestedGmailEvidence;
  attestedXEvidence?: AttestedXEvidence;
  /** Explicit operator activation resolves X's account before the durable switch is enabled. */
  ensureXConnection(): Promise<unknown | null>;
}

function sendError(res: Response, error: unknown) {
  if (!(error instanceof ConnectorError)) {
    res.status(500).json({ error: 'Connector request failed.' });
    return;
  }
  const status = error.code === 'not_authorized' || error.code === 'not_connected' ? 401
    : error.code === 'not_found' ? 404
      : error.code === 'rate_limited' ? 429
        : error.code === 'provider_error' || error.code === 'invalid_output' ? 502
          : error.code === 'connection_changed' || error.code === 'approval_stale'
            || error.code === 'idempotency_conflict' || error.code === 'permission_changed' ? 409
            : error.code === 'invalid_input' || error.code === 'missing_request_key' ? 400
              : 403;
  if (error.detail.retryAfterMs != null) res.setHeader('Retry-After', String(Math.ceil(error.detail.retryAfterMs / 1000)));
  res.status(status).json({ error: error.message, code: error.code, ...error.detail });
}

function requestCancellation(req: Request, res: Response) {
  const controller = new AbortController();
  const abortUnlessComplete = () => { if (!res.writableEnded) controller.abort(); };
  req.once('aborted', abortUnlessComplete);
  res.once('close', abortUnlessComplete);
  return {
    signal: controller.signal,
    dispose() {
      req.removeListener('aborted', abortUnlessComplete);
      res.removeListener('close', abortUnlessComplete);
    },
  };
}

const GMAIL_NEWSLETTER_READ_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://mail.google.com/',
] as const;

function requireGmailNewsletterRead(store: ConnectorStore, scopes: readonly string[]) {
  if (!store.isCapabilityEnabled('gmail', 'gmail.read')) {
    throw new ConnectorError('capability_disabled', 'Gmail reads are disabled by the operator.');
  }
  if (!GMAIL_NEWSLETTER_READ_SCOPES.some((scope) => scopes.includes(scope))) {
    throw new ConnectorError('scope_missing', 'The connected Gmail account is missing message-read access.');
  }
}

function parseNewsletterFeedLimit(query: Request['query']) {
  const keys = Object.keys(query);
  if (keys.some((key) => key !== 'limit') || keys.length > 1) {
    throw new ConnectorError('invalid_input', 'Invalid Gmail newsletter feed request.');
  }
  const raw = query.limit;
  if (raw === undefined) return GMAIL_NEWSLETTER_MAX_ITEMS;
  if (typeof raw !== 'string' || !/^(?:[1-9]|1[0-9]|20)$/.test(raw)) {
    throw new ConnectorError('invalid_input', 'Gmail newsletter limit must be between 1 and 20.');
  }
  return Number(raw);
}

function completedGmailResult(value: unknown, operationId: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (value as Record<string, unknown>).status !== 'completed'
    || (value as Record<string, unknown>).operationId !== operationId
    || !Object.hasOwn(value, 'result')) {
    throw new ConnectorError('invalid_output', 'The Gmail read did not complete under its gateway contract.');
  }
  const result = (value as Record<string, unknown>).result;
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new ConnectorError('invalid_output', 'Gmail returned an invalid newsletter response.');
  }
  return result as Record<string, unknown>;
}

function newsletterSettingsView(
  store: ConnectorStore,
  connection: ReturnType<ConnectorGateway['getProviderConnection']>,
) {
  const stored = connection
    ? store.getGmailNewsletterOptIn(connection.accountId, connection.generation)
    : null;
  const enabled = Boolean(connection && stored && store.isCapabilityEnabled('gmail', 'gmail.read'));
  return {
    enabled,
    ...(connection ? { accountEmail: connection.accountId, connectionGeneration: connection.generation } : {}),
    senders: enabled && stored ? [...stored.senders] : [],
    labelIds: enabled && stored ? [...stored.labelIds] : [],
  };
}

function sameConnection(
  left: ReturnType<ConnectorGateway['getProviderConnection']>,
  right: ReturnType<ConnectorGateway['getProviderConnection']>,
) {
  return Boolean(left && right && left.accountId === right.accountId && left.generation === right.generation);
}

function approvalId(req: Request) {
  const value = req.params.approvalId;
  if (typeof value !== 'string' || !/^approval_[a-f0-9-]{36}$/.test(value)) {
    throw new ConnectorError('invalid_input', 'Invalid approval ID.');
  }
  return value;
}

function reviewedAttachments(value: unknown): ReviewedApprovalAttachment[] {
  if (!Array.isArray(value) || value.length > 8) {
    throw new ConnectorError('invalid_input', 'Invalid Gmail attachment review proofs.');
  }
  const seen = new Set<number>();
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).some((key) => !['index', 'sha256'].includes(key))) {
      throw new ConnectorError('invalid_input', 'Invalid Gmail attachment review proofs.');
    }
    const proof = item as Record<string, unknown>;
    if (!Number.isSafeInteger(proof.index) || (proof.index as number) < 0 || (proof.index as number) >= 8
      || typeof proof.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(proof.sha256)
      || seen.has(proof.index as number)) {
      throw new ConnectorError('invalid_input', 'Invalid Gmail attachment review proofs.');
    }
    seen.add(proof.index as number);
    return { index: proof.index as number, sha256: proof.sha256 };
  });
}

function attachmentIndex(req: Request) {
  const value = req.params.attachmentIndex;
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]?)$/.test(value)) {
    throw new ConnectorError('invalid_input', 'Invalid Gmail attachment index.');
  }
  const index = Number(value);
  if (index > 7) throw new ConnectorError('invalid_input', 'Invalid Gmail attachment index.');
  return index;
}

function safeFilenameHeader(filename: string) {
  const fallback = filename.replace(/[^A-Za-z0-9._ -]/g, '_').replace(/[ .]+$/g, '').slice(0, 120) || 'attachment.bin';
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

// Explicitly mirrors capabilities registered by the mounted Gmail and X drivers;
// any future capability must be added here with a matching constraint policy.
const AGENT_GRANT_CAPABILITIES: readonly { connectorId: ConnectorId; capabilityId: string }[] = [
  { connectorId: 'gmail', capabilityId: 'gmail.read' },
  { connectorId: 'gmail', capabilityId: 'gmail.labels' },
  { connectorId: 'gmail', capabilityId: 'gmail.send' },
  { connectorId: 'gmail', capabilityId: 'gmail.draft' },
  { connectorId: 'x', capabilityId: 'x.read' },
  { connectorId: 'x', capabilityId: 'x.following' },
  // God's Eye's own features (drivers/app/appDriver.ts); grants carry no selectors.
  { connectorId: 'godseye', capabilityId: 'godseye.memory.read' },
  { connectorId: 'godseye', capabilityId: 'godseye.alerts.read' },
  { connectorId: 'godseye', capabilityId: 'godseye.alerts.write' },
  { connectorId: 'godseye', capabilityId: 'godseye.alerts.decide' },
  { connectorId: 'godseye', capabilityId: 'godseye.reports.write' },
  { connectorId: 'godseye', capabilityId: 'godseye.maps.write' },
  { connectorId: 'godseye', capabilityId: 'godseye.market.read' },
  { connectorId: 'godseye', capabilityId: 'godseye.citations.read' },
];
const AGENT_GRANT_IDENTITY_FIELDS = ['grantScope', 'connectorId', 'capabilityId'] as const;
const AGENT_GRANT_FIELDS = ['grantScope', 'connectorId', 'capabilityId', 'constraints'] as const;

interface AgentGrantIdentity {
  grantScope: string;
  connectorId: ConnectorId;
  capabilityId: string;
}

interface AgentGrantView {
  grantScope: AgentGrantIdentity['grantScope'];
  connectorId: AgentGrantIdentity['connectorId'];
  capabilityId: AgentGrantIdentity['capabilityId'];
  constraints: GrantConstraints;
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype);
}

function invalidAgentGrant(): never {
  throw new ConnectorError('invalid_input', 'Invalid agent grant request.');
}

function validateAgentGrantIdentity(value: unknown): AgentGrantIdentity {
  if (!plainObject(value) || Object.keys(value).length !== AGENT_GRANT_IDENTITY_FIELDS.length
    || Object.keys(value).some((key) => !AGENT_GRANT_IDENTITY_FIELDS.includes(key as typeof AGENT_GRANT_IDENTITY_FIELDS[number]))) {
    return invalidAgentGrant();
  }
  const { grantScope, connectorId, capabilityId } = value;
  if (typeof grantScope !== 'string' || !/^agent:[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(grantScope)
    || typeof connectorId !== 'string' || typeof capabilityId !== 'string'
    || !AGENT_GRANT_CAPABILITIES.some((capability) => capability.connectorId === connectorId
      && capability.capabilityId === capabilityId)) {
    return invalidAgentGrant();
  }
  return { grantScope, connectorId, capabilityId };
}

function validateAgentGrant(value: unknown): AgentGrantView {
  if (!plainObject(value) || Object.keys(value).length !== AGENT_GRANT_FIELDS.length
    || Object.keys(value).some((key) => !AGENT_GRANT_FIELDS.includes(key as typeof AGENT_GRANT_FIELDS[number]))) {
    return invalidAgentGrant();
  }

  const identity = validateAgentGrantIdentity({
    grantScope: value.grantScope,
    connectorId: value.connectorId,
    capabilityId: value.capabilityId,
  });
  const { connectorId, capabilityId } = identity;
  const constraints = value.constraints;
  if (!plainObject(constraints)) return invalidAgentGrant();

  if (connectorId === 'gmail' && (capabilityId === 'gmail.read' || capabilityId === 'gmail.labels')) {
    const keys = Object.keys(constraints);
    const allowedLabelIds = constraints.allowedLabelIds;
    if (keys.length !== 1 || keys[0] !== 'allowedLabelIds' || !Array.isArray(allowedLabelIds)
      || allowedLabelIds.length < 1 || allowedLabelIds.length > 16
      || allowedLabelIds.some((id) => typeof id !== 'string' || !/^Label_[A-Za-z0-9_-]{1,123}$/.test(id))
      || new Set(allowedLabelIds).size !== allowedLabelIds.length) {
      return invalidAgentGrant();
    }
    return { ...identity, constraints: { allowedLabelIds: [...allowedLabelIds] } };
  }

  if (Object.keys(constraints).length !== 0) return invalidAgentGrant();
  return { ...identity, constraints: {} };
}

function auditAgentGrantMutation(
  store: ConnectorStore,
  action: 'set' | 'remove',
  grant: Pick<AgentGrantView, 'grantScope' | 'connectorId' | 'capabilityId'>,
) {
  const scopeHash = crypto.createHash('sha256').update(grant.grantScope).digest('hex').slice(0, 16);
  store.appendAudit({
    at: new Date().toISOString(),
    principal: { kind: 'operator' },
    connectorId: grant.connectorId,
    operationId: `agent-grants.${action}:${grant.capabilityId}:${scopeHash}`,
    kind: 'write',
    outcome: action === 'set' ? 'grant_set' : 'grant_removed',
  });
}

function sendEvidenceError(res: Response, error: unknown) {
  if (error instanceof ConnectorError) return sendError(res, error);
  if (!(error instanceof ConnectorEvidenceError)) {
    res.status(500).json({ error: 'Connector evidence request failed.' });
    return;
  }
  const status = error.code === 'operator_required' ? 401
    : error.code === 'invalid_item' || error.code === 'explicit_confirmation_required' ? 400
      : error.code === 'preview_mismatch' || error.code === 'connection_changed'
        || error.code === 'source_identity_conflict' ? 409
        : error.code === 'source_removed' ? 410
          : error.code === 'world_memory_receipt_invalid' ? 502
            : error.code === 'world_memory_policy_unavailable'
              || error.code === 'world_memory_policy_invalid'
              || error.code === 'world_memory_encryption_unavailable'
              || error.code === 'source_scope_too_large' ? 503
                : 500;
  res.status(status).json({ error: error.message, code: error.code });
}

export function registerConnectorRoutes(app: Express, deps: ConnectorRouteDeps) {
  // A revision pins a manual workspace or Feed read to the local selection. It never
  // replaces the operation's own gateway authentication or provider checks.
  const xReadRevision = (req: Request) => deps.store.xOperatorReadRevision(deps.gateway.getProviderConnection(req, 'x'));
  const assertReviewedXRead = (req: Request, operationId: string) => {
    const expected = req.get('X-GE-X-Read-Revision');
    if (expected === undefined) return;
    if (!['x.timeline', 'x.search', 'x.mentions', 'x.post'].includes(operationId) || !expected || expected !== xReadRevision(req)) {
      throw new ConnectorError('connection_changed', 'X access changed. Check the current account before reading again.');
    }
  };
  const assertReviewedMailbox = (req: Request) => {
    const expected = req.get('X-GE-Mailbox');
    if (expected === undefined) return; // Background callers still have their own constrained gateway grant.
    deps.gateway.assertOperator(req);
    if (!expected || expected !== gmailMailboxKey(deps.gateway.getProviderConnection(req, 'gmail'), deps.store.gmailReadRevision())) {
      throw new ConnectorError('connection_changed', 'Gmail changed. Refresh your inbox and select this message again.');
    }
  };
  // Approval details may contain private mail text. No connector response, including
  // an error or a one-time agent credential, may be stored by a browser or proxy.
  app.use('/api/connectors', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  if (deps.attestedGmailEvidence) {
    app.post('/api/connectors/evidence/gmail/preview', deps.requireConnectorRead, async (req, res) => {
      const cancellation = requestCancellation(req, res);
      try {
        deps.gateway.assertOperator(req);
        if (!plainObject(req.body) || Object.keys(req.body).some((key) => !['messageId', 'retention'].includes(key))) {
          throw new ConnectorError('invalid_input', 'Invalid Gmail evidence preview request.');
        }
        const retention = req.body.retention;
        if (retention !== 'session' && retention !== '30_days' && retention !== '1_year') {
          throw new ConnectorError('invalid_input', 'Invalid Gmail evidence retention.');
        }
        assertReviewedMailbox(req);
        const result = await deps.attestedGmailEvidence.preview(req, req.body.messageId, retention, cancellation.signal);
        assertReviewedMailbox(req);
        if (!cancellation.signal.aborted) res.json(result);
      } catch (error) { if (!cancellation.signal.aborted && !res.destroyed) sendEvidenceError(res, error); }
      finally { cancellation.dispose(); }
    });

    app.post('/api/connectors/evidence/gmail/save', deps.requireOperatorMutation, (req, res) => {
      try {
        deps.gateway.assertOperator(req);
        if (!plainObject(req.body) || Object.keys(req.body).some((key) => !['previewToken', 'previewDigest', 'confirmed'].includes(key))
          || req.body.confirmed !== true) {
          throw new ConnectorError('invalid_input', 'An exact reviewed Gmail preview and confirmation are required.');
        }
        assertReviewedMailbox(req);
        res.status(201).json(deps.attestedGmailEvidence!.save(req, req.body.previewToken, req.body.previewDigest));
      } catch (error) { sendEvidenceError(res, error); }
    });
  }

  if (deps.attestedXEvidence) {
    app.post('/api/connectors/evidence/x/preview', deps.requireConnectorRead, async (req, res) => {
      const cancellation = requestCancellation(req, res);
      try {
        deps.gateway.assertOperator(req);
        if (!plainObject(req.body) || Object.keys(req.body).some((key) => !['postId', 'retention'].includes(key))) {
          throw new ConnectorError('invalid_input', 'Invalid X evidence preview request.');
        }
        const retention = req.body.retention;
        if (retention !== 'session' && retention !== '30_days' && retention !== '1_year') {
          throw new ConnectorError('invalid_input', 'Invalid X evidence retention.');
        }
        assertReviewedXRead(req, 'x.post');
        const result = await deps.attestedXEvidence!.preview(req, req.body.postId, retention, cancellation.signal);
        assertReviewedXRead(req, 'x.post');
        if (!cancellation.signal.aborted) res.json(result);
      } catch (error) { if (!cancellation.signal.aborted && !res.destroyed) sendEvidenceError(res, error); }
      finally { cancellation.dispose(); }
    });

    app.post('/api/connectors/evidence/x/save', deps.requireOperatorMutation, (req, res) => {
      try {
        deps.gateway.assertOperator(req);
        if (!plainObject(req.body) || Object.keys(req.body).some((key) => !['previewToken', 'previewDigest', 'confirmed'].includes(key))
          || req.body.confirmed !== true) {
          throw new ConnectorError('invalid_input', 'An exact reviewed X preview and confirmation are required.');
        }
        assertReviewedXRead(req, 'x.post');
        res.status(201).json(deps.attestedXEvidence!.save(req, req.body.previewToken, req.body.previewDigest));
      } catch (error) { sendEvidenceError(res, error); }
    });
  }

  app.get('/api/connectors/settings/gmail', deps.requireConnectorRead, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      res.json({
        sendEnabled: deps.store.isCapabilityEnabled('gmail', 'gmail.send'),
        draftEnabled: deps.store.isCapabilityEnabled('gmail', 'gmail.draft'),
      });
    } catch (error) { sendError(res, error); }
  });

  app.patch('/api/connectors/settings/gmail', deps.requireOperatorMutation, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).length !== 1 || typeof req.body.enabled !== 'boolean') {
        throw new ConnectorError('invalid_input', 'A Gmail approval capability switch is required.');
      }
      deps.store.setGmailWritesEnabled(req.body.enabled);
      res.json({ sendEnabled: req.body.enabled, draftEnabled: req.body.enabled });
    } catch (error) { sendError(res, error); }
  });

  // God's Eye features for agents: one operator switch per capability (off until the operator turns it on), on top of
  // each agent key's own grant. Every change is audited.
  const appCapabilities = AGENT_GRANT_CAPABILITIES.filter((capability) => capability.connectorId === 'godseye').map((capability) => capability.capabilityId);
  app.get('/api/connectors/settings/godseye', deps.requireConnectorRead, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      res.json({ capabilities: Object.fromEntries(appCapabilities.map((id) => [id, deps.store.isCapabilityEnabled('godseye', id)])) });
    } catch (error) { sendError(res, error); }
  });
  app.patch('/api/connectors/settings/godseye', deps.requireOperatorMutation, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      const body = req.body;
      if (!plainObject(body) || Object.keys(body).length !== 2 || typeof body.enabled !== 'boolean'
        || typeof body.capabilityId !== 'string' || !appCapabilities.includes(body.capabilityId)) {
        throw new ConnectorError('invalid_input', 'A God\'s Eye capability and an on/off value are required.');
      }
      deps.store.setCapabilityEnabled('godseye', body.capabilityId, body.enabled);
      deps.store.appendAudit({ at: new Date().toISOString(), principal: { kind: 'operator' }, connectorId: 'godseye',
        operationId: `settings.${body.enabled ? 'enable' : 'disable'}:${body.capabilityId}`, kind: 'write', outcome: body.enabled ? 'capability_enabled' : 'capability_disabled' });
      res.json({ capabilities: Object.fromEntries(appCapabilities.map((id) => [id, deps.store.isCapabilityEnabled('godseye', id)])) });
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/connectors/settings/gmail/read', deps.requireConnectorRead, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      res.json({
        mailboxKey: gmailMailboxKey(deps.gateway.getProviderConnection(req, 'gmail'), deps.store.gmailReadRevision()),
        readEnabled: deps.store.isCapabilityEnabled('gmail', 'gmail.read'),
        labelsEnabled: deps.store.isCapabilityEnabled('gmail', 'gmail.labels'),
      });
    } catch (error) { sendError(res, error); }
  });

  const redditReadSettings = () => ({ readEnabled: deps.store.isCapabilityEnabled('reddit', 'reddit.read'),
    profileEnabled: deps.store.isCapabilityEnabled('reddit', 'reddit.profile'),
    subscriptionsEnabled: deps.store.isCapabilityEnabled('reddit', 'reddit.subscriptions'),
    savedEnabled: deps.store.isCapabilityEnabled('reddit', 'reddit.saved') });
  app.get('/api/connectors/settings/reddit/read', deps.requireConnectorRead, (req, res) => {
    try { deps.gateway.assertOperator(req); res.setHeader('Cache-Control', 'no-store'); res.json(redditReadSettings()); }
    catch (error) { sendError(res, error); }
  });
  app.patch('/api/connectors/settings/reddit/read', deps.requireOperatorMutation, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      const input = req.body;
      if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.readEnabled !== 'boolean'
        || Object.keys(input).some(key => !['readEnabled', 'profileEnabled', 'subscriptionsEnabled', 'savedEnabled'].includes(key) || typeof input[key] !== 'boolean')) {
        throw new ConnectorError('invalid_input', 'Choose explicit Reddit read settings.');
      }
      if (input.readEnabled) {
        const connection = deps.gateway.getProviderConnection(req, 'reddit');
        if (!connection) throw new ConnectorError('not_connected', 'Connect Reddit before enabling reads.');
        const required = ['read', ...(input.profileEnabled ? ['identity'] : []), ...(input.subscriptionsEnabled ? ['mysubreddits'] : []), ...(input.savedEnabled ? ['history'] : [])];
        if (!required.every(scope => connection.scopes.includes(scope))) throw new ConnectorError('scope_missing', 'Reconnect Reddit with the requested read scopes.');
      }
      deps.store.setRedditReadSettings(input);
      res.setHeader('Cache-Control', 'no-store'); res.json(redditReadSettings());
    } catch (error) { sendError(res, error); }
  });

  app.patch('/api/connectors/settings/gmail/read', deps.requireOperatorMutation, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).length !== 1 || typeof req.body.enabled !== 'boolean') {
        throw new ConnectorError('invalid_input', 'A Gmail read capability switch is required.');
      }
      deps.store.setGmailReadsEnabled(req.body.enabled);
      sharedHub()?.refresh('gmail');
      res.json({ readEnabled: req.body.enabled, labelsEnabled: req.body.enabled,
        mailboxKey: gmailMailboxKey(deps.gateway.getProviderConnection(req, 'gmail'), deps.store.gmailReadRevision()) });
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/connectors/settings/gmail/newsletters', deps.requireConnectorRead, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      res.json(newsletterSettingsView(deps.store, deps.gateway.getProviderConnection(req, 'gmail')));
    } catch (error) { sendError(res, error); }
  });

  app.patch('/api/connectors/settings/gmail/newsletters', deps.requireOperatorMutation, async (req, res) => {
    const cancellation = requestCancellation(req, res);
    try {
      deps.gateway.assertOperator(req);
      const input = parseGmailNewsletterSettingsInput(req.body);
      const connection = deps.gateway.getProviderConnection(req, 'gmail');
      if (!input.enabled) {
        deps.store.clearGmailNewsletterOptIn(connection?.accountId);
        res.json(newsletterSettingsView(deps.store, deps.gateway.getProviderConnection(req, 'gmail')));
        return;
      }
      if (!connection) throw new ConnectorError('not_connected', 'Connect Gmail before enabling newsletter reads.');
      requireGmailNewsletterRead(deps.store, connection.scopes);

      if (input.labelIds.length) {
        const result = await deps.gateway.invoke(req, 'gmail.labels.list', {}, undefined, cancellation.signal);
        const labels = completedGmailResult(result, 'gmail.labels.list').labels;
        if (!Array.isArray(labels) || labels.length > 100) {
          throw new ConnectorError('invalid_output', 'Gmail returned an invalid label catalog.');
        }
        const userLabels = new Set(labels.flatMap((label) => {
          if (!label || typeof label !== 'object' || Array.isArray(label)) return [];
          const record = label as Record<string, unknown>;
          return record.type === 'user' && typeof record.id === 'string' ? [record.id] : [];
        }));
        if (input.labelIds.some((labelId) => !userLabels.has(labelId))) {
          throw new ConnectorError('invalid_input', 'Only existing Gmail user labels can be selected for newsletter reads.');
        }
      }

      const current = deps.gateway.getProviderConnection(req, 'gmail');
      if (!sameConnection(connection, current)) {
        throw new ConnectorError('connection_changed', 'The Gmail account changed while newsletter settings were being saved.');
      }
      deps.store.setGmailNewsletterOptIn({
        accountId: connection.accountId,
        connectionGeneration: connection.generation,
        senders: input.senders,
        labelIds: input.labelIds,
      });
      res.json(newsletterSettingsView(deps.store, deps.gateway.getProviderConnection(req, 'gmail')));
    } catch (error) {
      if (!res.destroyed && !cancellation.signal.aborted) sendError(res, error);
    } finally {
      cancellation.dispose();
    }
  });

  app.get('/api/connectors/gmail/newsletters', deps.requireConnectorRead, async (req, res) => {
    const cancellation = requestCancellation(req, res);
    try {
      deps.gateway.assertOperator(req);
      const limit = parseNewsletterFeedLimit(req.query);
      const connection = deps.gateway.getProviderConnection(req, 'gmail');
      if (!connection) throw new ConnectorError('not_connected', 'Connect Gmail before loading newsletters.');
      requireGmailNewsletterRead(deps.store, connection.scopes);
      const selection = deps.store.getGmailNewsletterOptIn(connection.accountId, connection.generation);
      if (!selection) {
        throw new ConnectorError('newsletter_opt_in_required', 'Enable newsletter reads for this Gmail account before loading the feed.');
      }

      const itemsById = new Map<string, GmailNewsletterItem>();
      const selectors = gmailNewsletterSelectors(selection);
      // Bound metadata work across the whole selector fan-in, not once per selector.
      // This can underfill after exact sender/label checks or duplicate results, by design.
      const perSelectorLimit = Math.ceil(limit / selectors.length);
      for (const selector of selectors) {
        const liveConnection = deps.gateway.getProviderConnection(req, 'gmail');
        if (!liveConnection || !sameConnection(connection, liveConnection)) {
          throw new ConnectorError('connection_changed', 'The Gmail account changed while newsletters were loading.');
        }
        requireGmailNewsletterRead(deps.store, liveConnection.scopes);
        const liveSelection = deps.store.getGmailNewsletterOptIn(connection.accountId, connection.generation);
        if (!liveSelection || !sameGmailNewsletterSelection(selection, liveSelection)) {
          throw new ConnectorError('newsletter_opt_in_required', 'Newsletter sharing changed while the feed was loading.');
        }
        if (cancellation.signal.aborted) return;
        if (!selector.sender && !selector.labelId) {
          throw new ConnectorError('invalid_input', 'A newsletter sender or user-label selector is required.');
        }
        const searchInput = {
          limit: perSelectorLimit,
          ...(selector.sender ? { query: `from:${selector.sender}` } : {}),
          ...(selector.labelId ? { labelIds: [selector.labelId] } : {}),
        };
        const invoked = await deps.gateway.invoke(req, 'gmail.search', searchInput, undefined, cancellation.signal);
        const result = completedGmailResult(invoked, 'gmail.search');
        if (!Array.isArray(result.messages) || result.messages.length > perSelectorLimit) {
          throw new ConnectorError('invalid_output', 'Gmail returned an invalid newsletter result page.');
        }
        for (const candidate of result.messages) {
          const projected = projectGmailNewsletterMessage(candidate, selection);
          if (projected) itemsById.set(projected.id, projected);
        }
      }

      const current = deps.gateway.getProviderConnection(req, 'gmail');
      requireGmailNewsletterRead(deps.store, current?.scopes || []);
      if (!sameConnection(connection, current)) {
        throw new ConnectorError('connection_changed', 'The Gmail account changed while newsletters were loading.');
      }
      const latestSelection = deps.store.getGmailNewsletterOptIn(connection.accountId, connection.generation);
      if (!latestSelection || !sameGmailNewsletterSelection(selection, latestSelection)) {
        throw new ConnectorError('newsletter_opt_in_required', 'Newsletter sharing changed while the feed was loading.');
      }
      if (cancellation.signal.aborted) return;
      const items = [...itemsById.values()]
        .sort((left, right) => Date.parse(right.receivedAt) - Date.parse(left.receivedAt) || left.id.localeCompare(right.id))
        .slice(0, limit);
      res.json({ items });
    } catch (error) {
      if (!res.destroyed && !cancellation.signal.aborted) sendError(res, error);
    } finally {
      cancellation.dispose();
    }
  });

  app.get('/api/connectors/settings/x/read', deps.requireConnectorRead, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      res.json({
        readEnabled: deps.store.isCapabilityEnabled('x', 'x.read'),
        followingEnabled: deps.store.isCapabilityEnabled('x', 'x.following'),
        ...(req.get('X-GE-X-Read-Revision') === 'request' ? { readRevision: xReadRevision(req) } : {}),
      });
    } catch (error) { sendError(res, error); }
  });

  app.patch('/api/connectors/settings/x/read', deps.requireOperatorMutation, async (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).length !== 1 || typeof req.body.enabled !== 'boolean') {
        throw new ConnectorError('invalid_input', 'An X read capability switch is required.');
      }
      const enabled = req.body.enabled as boolean;
      if (enabled) {
        try {
          if (!await deps.ensureXConnection()) throw new ConnectorError('not_connected', 'Connect X and retry enabling X reads.');
        } catch (error) {
          if (error instanceof ConnectorError) throw error;
          throw new ConnectorError('provider_error', 'X account verification failed; X reads remain disabled.');
        }
      }
      deps.store.setXReadsEnabled(enabled);
      res.json({ readEnabled: enabled, followingEnabled: enabled });
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/connectors/agent-keys', deps.requireConnectorRead, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      res.json({ keys: deps.store.listAgentKeys() });
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/connectors/agent-grants', deps.requireConnectorRead, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      if (Object.keys(req.query).length !== 1 || typeof req.query.grantScope !== 'string'
        || !/^agent:[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(req.query.grantScope)) {
        throw new ConnectorError('invalid_input', 'A valid agent grant scope is required.');
      }
      const grantScope = req.query.grantScope;
      const grants = AGENT_GRANT_CAPABILITIES.flatMap(({ connectorId, capabilityId }) => {
        const constraints = deps.store.getGrant(grantScope, connectorId, capabilityId);
        if (constraints === null) return [];
        try {
          return [validateAgentGrant({ grantScope, connectorId, capabilityId, constraints })];
        } catch {
          // Do not return unexpected/deprecated stored constraint data to a client.
          throw new ConnectorError('invalid_output', 'A stored agent grant is invalid.');
        }
      });
      res.json({ grants });
    } catch (error) { sendError(res, error); }
  });

  app.put('/api/connectors/agent-grants', deps.requireOperatorMutation, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      const grant = validateAgentGrant(req.body);
      deps.store.setGrant(grant.grantScope, grant.connectorId, grant.capabilityId, grant.constraints);
      auditAgentGrantMutation(deps.store, 'set', grant);
      res.json({ grant });
    } catch (error) { sendError(res, error); }
  });

  app.delete('/api/connectors/agent-grants', deps.requireOperatorMutation, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      const grant = validateAgentGrantIdentity(req.body);
      if (!deps.store.removeGrant(grant.grantScope, grant.connectorId, grant.capabilityId)) {
        throw new ConnectorError('not_found', 'Agent grant was not found.');
      }
      auditAgentGrantMutation(deps.store, 'remove', grant);
      res.json({ removed: true, grantScope: grant.grantScope, connectorId: grant.connectorId, capabilityId: grant.capabilityId });
    } catch (error) { sendError(res, error); }
  });

  app.post('/api/connectors/agent-keys', deps.requireOperatorMutation, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).some((key) => !['grantScope', 'label'].includes(key))
        || typeof req.body.grantScope !== 'string' || typeof req.body.label !== 'string') {
        throw new ConnectorError('invalid_input', 'Invalid agent key request.');
      }
      let created: ReturnType<ConnectorStore['createAgentKey']>;
      try { created = deps.store.createAgentKey(req.body.grantScope, req.body.label); }
      catch (error) {
        if (error instanceof Error && /active agent key limit/.test(error.message)) {
          throw new ConnectorError('rate_limited', 'The active agent key limit has been reached.');
        }
        throw new ConnectorError('invalid_input', 'Invalid agent key details.');
      }
      res.status(201).json(created);
    } catch (error) { sendError(res, error); }
  });

  app.post('/api/connectors/agent-keys/:keyId/revoke', deps.requireOperatorMutation, (req, res) => {
    try {
      deps.gateway.assertOperator(req);
      if (typeof req.params.keyId !== 'string' || !/^[0-9a-f]{32}$/.test(req.params.keyId)
        || !req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length) {
        throw new ConnectorError('invalid_input', 'Invalid agent key revocation request.');
      }
      if (!deps.store.revokeAgentKey(req.params.keyId)) throw new ConnectorError('not_found', 'Active agent key was not found.');
      res.json({ revoked: true, keyId: req.params.keyId });
    } catch (error) { sendError(res, error); }
  });

  app.post('/api/connectors/invoke', deps.requireConnectorMutation, async (req, res) => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).some((key) => !['operationId', 'input', 'requestKey'].includes(key))) {
        throw new ConnectorError('invalid_input', 'Invalid connector operation request.');
      }
      const { operationId, input, requestKey } = req.body || {};
      if (typeof operationId !== 'string' || operationId.length > 100
        || (requestKey !== undefined && typeof requestKey !== 'string')) {
        throw new ConnectorError('invalid_input', 'Invalid connector operation request.');
      }
      assertReviewedMailbox(req);
      assertReviewedXRead(req, operationId);
      const result = await deps.gateway.invoke(req, operationId, input, requestKey);
      assertReviewedXRead(req, operationId);
      assertReviewedMailbox(req);
      res.status(result.status === 'pending_approval' ? 202 : 200).json(result);
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/connectors/approvals/:approvalId/status', deps.requireConnectorRead, (req, res) => {
    try { res.json(deps.gateway.getApprovalStatus(req, approvalId(req))); }
    catch (error) { sendError(res, error); }
  });

  app.get('/api/connectors/approvals', deps.requireConnectorRead, (req, res) => {
    try {
      const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
      const afterId = req.query.afterId;
      if (afterId !== undefined && typeof afterId !== 'string') {
        throw new ConnectorError('invalid_input', 'Invalid approval cursor.');
      }
      res.json(deps.gateway.listPendingApprovals(req, limit, typeof afterId === 'string' ? afterId : undefined));
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/connectors/approvals/:approvalId', deps.requireConnectorRead, (req, res) => {
    try { res.json(deps.gateway.getApproval(req, approvalId(req))); }
    catch (error) { sendError(res, error); }
  });

  app.get('/api/connectors/approvals/:approvalId/attachments/:attachmentIndex', deps.requireConnectorRead, (req, res) => {
    try {
      const attachment = deps.gateway.getApprovalAttachment(req, approvalId(req), attachmentIndex(req));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', safeFilenameHeader(attachment.filename));
      res.setHeader('Content-Length', String(attachment.bytes.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Connector-Attachment-Filename', Buffer.from(attachment.filename, 'utf8').toString('base64url'));
      res.setHeader('X-Connector-Attachment-Size', String(attachment.sizeBytes));
      res.setHeader('X-Connector-Attachment-SHA256', attachment.sha256);
      res.status(200).end(attachment.bytes);
    } catch (error) { sendError(res, error); }
  });

  app.post('/api/connectors/approvals/:approvalId/decide', deps.requireOperatorMutation, async (req, res) => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).some((key) => !['decision', 'previewDigest', 'editedInput', 'reviewedAttachments'].includes(key))) {
        throw new ConnectorError('invalid_input', 'Invalid approval decision request.');
      }
      const { decision, previewDigest, editedInput } = req.body || {};
      const attachmentProofs = Object.hasOwn(req.body, 'reviewedAttachments')
        ? reviewedAttachments(req.body.reviewedAttachments)
        : undefined;
      if (decision !== 'approve' && decision !== 'deny') throw new ConnectorError('invalid_input', 'Invalid approval decision.');
      if (decision === 'approve' && (typeof previewDigest !== 'string' || !/^[a-f0-9]{64}$/.test(previewDigest))) {
        throw new ConnectorError('invalid_input', 'A reviewed preview digest is required for approval.');
      }
      if (decision === 'deny' && editedInput !== undefined) throw new ConnectorError('invalid_input', 'Denial cannot include edited input.');
      const result = await deps.gateway.decide(req, approvalId(req), decision, previewDigest, editedInput, attachmentProofs);
      res.status(result.status === 'pending_approval' || result.status === 'executing' ? 202 : 200).json(result);
    } catch (error) { sendError(res, error); }
  });
}
