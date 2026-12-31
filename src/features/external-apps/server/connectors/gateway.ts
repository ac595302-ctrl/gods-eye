import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { ConnectorStore } from './connectorStore';
import { ConnectorPermissions, type ProviderConnectionResolver } from './permissions';
import { ConnectorRateLimiter } from './rateLimit';
import { ConnectorError, ConnectorNoEffectError } from './types';
import type { ApprovalStatus, ConnectorDriver, ConnectorId, ConnectorOperation, OperationKind, Principal, ProviderConnectionSnapshot } from './types';

const APPROVAL_TTL_MS = 30 * 60 * 1000;
const APPROVAL_KEY_MAX_LENGTH = 200;
const INPUT_MAX_BYTES = 512 * 1024;
const ABSOLUTE_INPUT_MAX_BYTES = 12 * 1024 * 1024;
const INPUT_MAX_ITEMS = 2_000;
const OUTPUT_MAX_BYTES = 1024 * 1024;
const OUTPUT_MAX_ITEMS = 10_000;
const AGENT_OUTPUT_MAX_BYTES = 16 * 1024;
const AGENT_OUTPUT_MAX_ITEMS = 100;
const PREVIEW_MAX_BYTES = 512 * 1024;

export type PrincipalAuthenticator = (actor: unknown) => Principal | null;

export type InvokeResult =
  | { status: 'completed'; operationId: string; result: unknown }
  | { status: 'pending_approval'; operationId: string; approvalId: string; summary: string }
  | { status: 'approval_replay'; operationId: string; approvalId: string; approvalStatus: ApprovalStatus };

export type DecisionResult =
  | { status: 'approved'; approvalId: string; result?: unknown; edited: boolean }
  | { status: 'pending_approval'; approvalId: string; preview: unknown; previewDigest: string; edited: true }
  | { status: 'denied' | 'expired' | 'stale' | 'executing' | 'unknown_external_outcome' | 'failed_before_send'; approvalId: string; failureCode?: string };

export interface ApprovalReview {
  id: string;
  operationId: string;
  summary: string;
  status: ApprovalStatus;
  preview?: unknown;
  previewDigest: string | null;
  expiresAt: string;
  edited: boolean;
  payloadPurged: boolean;
  failureCode?: string;
}

export interface ApprovalStatusView {
  approvalId: string;
  status: ApprovalStatus;
  edited: boolean;
  failureCode?: string;
}

export interface ReviewedApprovalAttachment {
  index: number;
  sha256: string;
}

export interface ApprovalAttachmentBytes extends ReviewedApprovalAttachment {
  filename: string;
  contentType: string;
  sizeBytes: number;
  bytes: Buffer;
}

export interface ConnectorGatewayOptions {
  drivers: readonly ConnectorDriver[];
  store: ConnectorStore;
  connection: ProviderConnectionResolver;
  authenticate: PrincipalAuthenticator;
  rateLimiter?: ConnectorRateLimiter;
  now?: () => Date;
  rateLimitNow?: () => number;
}

function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ConnectorError('invalid_input', 'Connector input is not canonical JSON.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => item === undefined ? 'null' : canonicalJson(item)).join(',')}]`;
  if (!value || typeof value !== 'object' || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new ConnectorError('invalid_input', 'Connector input is not canonical JSON.');
  }
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).filter((key) => object[key] !== undefined).sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(',')}}`;
}

function sha256(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function connectionBindingHash(connection: Pick<ProviderConnectionSnapshot, 'accountId' | 'generation'>) {
  return sha256(canonicalJson({ accountId: connection.accountId, generation: connection.generation }));
}

function sanitizePreview(value: unknown, depth = 0): unknown {
  if (depth > 10) throw new ConnectorError('invalid_input', 'Approval preview is too deeply nested.');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ConnectorError('invalid_input', 'Approval preview is invalid.');
    return value;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    if (Buffer.byteLength(cleaned, 'utf8') > PREVIEW_MAX_BYTES) {
      throw new ConnectorError('invalid_input', 'Approval preview text exceeds the review limit.');
    }
    return cleaned;
  }
  if (Array.isArray(value)) {
    if (value.length > 100) throw new ConnectorError('invalid_input', 'Approval preview contains too many items.');
    return value.map((item) => sanitizePreview(item, depth + 1));
  }
  if (!value || typeof value !== 'object' || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new ConnectorError('invalid_input', 'Approval preview must contain plain JSON values.');
  }
  const redactedKey = /(?:token|secret|credential|password|authorization|api.?key)/i;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key.length > 100) throw new ConnectorError('invalid_input', 'Approval preview has an oversized field name.');
    if (!redactedKey.test(key)) result[key] = sanitizePreview(child, depth + 1);
  }
  return result;
}

function enforceJsonBounds(value: unknown, maxBytes: number, maxItems: number, code: 'invalid_output' | 'invalid_input') {
  let itemCount = 0;
  const visit = (current: unknown, depth: number, ancestors: Set<object>) => {
    if (depth > 20) throw new ConnectorError(code, 'Connector data exceeds the nesting limit.');
    itemCount += 1;
    if (itemCount > maxItems) throw new ConnectorError(code, 'Connector data contains too many items.');
    if (current === null || typeof current === 'string' || typeof current === 'boolean') return;
    if (typeof current === 'number' && Number.isFinite(current)) return;
    if (Array.isArray(current)) {
      if (ancestors.has(current)) throw new ConnectorError(code, 'Connector data contains a cycle.');
      ancestors.add(current);
      for (const item of current) visit(item === undefined ? null : item, depth + 1, ancestors);
      ancestors.delete(current);
      return;
    }
    if (!current || typeof current !== 'object' || (Object.getPrototypeOf(current) !== Object.prototype && Object.getPrototypeOf(current) !== null)) {
      throw new ConnectorError(code, 'Connector data must contain plain JSON values.');
    }
    if (ancestors.has(current)) throw new ConnectorError(code, 'Connector data contains a cycle.');
    ancestors.add(current);
    for (const child of Object.values(current as Record<string, unknown>)) {
      if (child !== undefined) visit(child, depth + 1, ancestors);
    }
    ancestors.delete(current);
  };
  visit(value, 0, new Set());
  let encoded: string;
  try { encoded = JSON.stringify(value); } catch { throw new ConnectorError(code, 'Connector data is not JSON serializable.'); }
  if (encoded === undefined || Buffer.byteLength(encoded, 'utf8') > maxBytes) {
    const limit = maxBytes === ABSOLUTE_INPUT_MAX_BYTES ? '12 MiB request' : `${maxBytes} byte`;
    throw new ConnectorError(code, `Connector data exceeds the ${limit} limit.`);
  }
  return value;
}

export class ConnectorGateway {
  private readonly operations = new Map<string, ConnectorOperation<any, any>>();
  private readonly capabilities = new Map<string, ConnectorDriver['capabilities'][number]>();
  private readonly permissions: ConnectorPermissions;
  private readonly now: () => Date;
  private readonly rateLimitNow: () => number;
  private readonly rateLimiter: ConnectorRateLimiter;

  constructor(private readonly options: ConnectorGatewayOptions) {
    if (typeof options.authenticate !== 'function') throw new Error('ConnectorGateway requires a trusted principal authenticator.');
    this.permissions = new ConnectorPermissions(options.store);
    this.now = options.now || (() => new Date());
    this.rateLimitNow = options.rateLimitNow || (() => performance.now());
    this.rateLimiter = options.rateLimiter || new ConnectorRateLimiter();

    const connectorIds = new Set<string>();
    for (const driver of options.drivers) {
      if (connectorIds.has(driver.id)) throw new Error(`Duplicate connector driver: ${driver.id}`);
      connectorIds.add(driver.id);
      for (const capability of driver.capabilities) {
        if (capability.connectorId !== driver.id) throw new Error(`Capability ${capability.id} is registered under the wrong connector.`);
        const key = this.capabilityKey(capability.connectorId, capability.id);
        if (this.capabilities.has(key)) throw new Error(`Duplicate connector capability: ${key}`);
        this.capabilities.set(key, capability);
      }
      for (const operation of driver.operations) {
        if (operation.connectorId !== driver.id) throw new Error(`Operation ${operation.id} is registered under the wrong connector.`);
        if (this.operations.has(operation.id)) throw new Error(`Duplicate connector operation: ${operation.id}`);
        if (!this.capabilities.has(this.capabilityKey(operation.connectorId, operation.capabilityId))) {
          throw new Error(`Operation ${operation.id} references an unknown capability.`);
        }
        if (operation.kind === 'write' && operation.approval !== 'operator') {
          throw new Error(`Write operation ${operation.id} must require operator approval.`);
        }
        if (operation.kind === 'write' && typeof operation.approvalPreview !== 'function') {
          throw new Error(`Write operation ${operation.id} must define a sanitized approval preview.`);
        }
        if (operation.bindApproval && (operation.kind !== 'write' || operation.approval !== 'operator'))
          throw new Error('Evidence binding requires an operator-approved write.');
        if (operation.assertApprovalReviewable && (operation.kind !== 'write' || operation.approval !== 'operator')) {
          throw new Error(`Operation ${operation.id} has an approval review preflight outside an approved write.`);
        }
        if (operation.kind === 'read' && (!operation.projectAgentOutput || !operation.agentOutput)) {
          throw new Error(`Read operation ${operation.id} must define an agent output projection and schema.`);
        }
        if (operation.constraintKeys?.length && !operation.constrain) {
          throw new Error(`Operation ${operation.id} declares constraint keys without a constraint handler.`);
        }
        if (operation.requiredAgentConstraintKeys?.length && (operation.kind !== 'read'
          || !operation.constrain || operation.requiredAgentConstraintKeys.some((key) => !operation.constraintKeys?.includes(key)))) {
          throw new Error(`Operation ${operation.id} has an unenforceable required agent constraint.`);
        }
        if (operation.maxInputBytes !== undefined && (!Number.isSafeInteger(operation.maxInputBytes)
          || operation.maxInputBytes < 1 || operation.maxInputBytes > ABSOLUTE_INPUT_MAX_BYTES)) {
          throw new Error(`Operation ${operation.id} has an invalid input byte limit.`);
        }
        this.operations.set(operation.id, operation);
      }
    }
  }

  /** Host guards remain mandatory; this independently rejects an agent at operator-only routes. */
  assertOperator(actor: unknown) {
    this.requireTrustedOperator(actor);
  }

  /** Internal host boundary for account-generation-bound connector settings. */
  getProviderConnection(actor: unknown, connectorId: ConnectorId): ProviderConnectionSnapshot | null {
    this.requireTrustedOperator(actor);
    return this.resolveConnection(connectorId);
  }

  /** Explicit operator send/draft: reuse the durable execution ledger without a second UI approval. */
  async executeDirectGmail(actor: unknown, kind: 'send' | 'draft', input: unknown, requestKey: string, signal?: AbortSignal): Promise<DecisionResult> {
    this.requireTrustedOperator(actor);
    if (!['send', 'draft'].includes(kind)) throw new ConnectorError('invalid_input', 'Unsupported direct Gmail action.');
    if (signal?.aborted) throw new ConnectorError('provider_error', 'Gmail action cancelled before dispatch.');
    // Direct mode currently accepts text-only messages. Attachment attestations
    // remain on the reviewed path until the direct composer can show exact files.
    if (Array.isArray((input as { attachments?: unknown } | null)?.attachments) && (input as { attachments: unknown[] }).attachments.length) throw new ConnectorError('invalid_input', 'Use the reviewed path for outgoing attachments.');
    const result = await this.invoke(actor, `gmail.${kind}`, input, requestKey, signal);
    if (result.status === 'completed') throw new ConnectorError('invalid_output', 'Missing durable Gmail execution record.');
    const review = this.getApproval(actor, result.approvalId);
    if (signal?.aborted) { await this.decide(actor, result.approvalId, 'deny'); throw new ConnectorError('provider_error', 'Gmail action cancelled before dispatch.'); }
    return this.decide(actor, result.approvalId, 'approve', review.previewDigest || undefined);
  }

  async invoke(actor: unknown, operationId: string, rawInput: unknown, requestKey?: string, signal?: AbortSignal): Promise<InvokeResult> {
    const principal = this.authenticate(actor);
    this.options.store.purgeRetainedData(this.now());
    const operation = this.operations.get(operationId);
    if (!operation) throw new ConnectorError('invalid_input', 'Unknown connector operation.');
    const inputMaxBytes = operation.maxInputBytes ?? INPUT_MAX_BYTES;
    const capability = this.requireCapability(operation);
    const startedAt = Date.now();

    let input: unknown;
    try {
      enforceJsonBounds(rawInput, inputMaxBytes, INPUT_MAX_ITEMS, 'invalid_input');
      input = operation.input.parse(rawInput);
      enforceJsonBounds(input, inputMaxBytes, INPUT_MAX_ITEMS, 'invalid_input');
    }
    catch (error) {
      this.audit(principal, operation, 'invalid_input', undefined, startedAt);
      throw this.inputError(error);
    }

    const connection = this.resolveConnection(operation.connectorId);
    let permission: ReturnType<ConnectorPermissions['check']>;
    let effectiveInput: unknown;
    try {
      permission = this.permissions.check(principal, capability, connection);
      if (principal.kind === 'agent' && operation.requiredAgentConstraintKeys?.some((key) => !Object.hasOwn(permission.constraints, key))) {
        throw new ConnectorError('unsupported_constraint', 'This agent grant lacks a required selector for the operation.');
      }
      effectiveInput = this.applyConstraints(operation, input, permission.constraints);
      enforceJsonBounds(effectiveInput, inputMaxBytes, INPUT_MAX_ITEMS, 'invalid_input');
    } catch (error) {
      const connectorError = this.asConnectorError(error);
      this.audit(principal, operation, connectorError.code, undefined, startedAt);
      throw connectorError;
    }

    if (operation.approval === 'operator') {
      if (typeof requestKey !== 'string' || !requestKey.trim() || requestKey.length > APPROVAL_KEY_MAX_LENGTH) {
        throw new ConnectorError('missing_request_key', 'A caller-stable request key is required for approval proposals.');
      }
      const bindingHash = connectionBindingHash(connection!);
      // Labels and run IDs are transport metadata. A process restart must not create a new approval.
      const stablePrincipal = principal.kind === 'operator'
        ? { kind: 'operator' }
        : { kind: 'agent', grantScope: principal.grantScope };
      const principalHash = sha256(canonicalJson(stablePrincipal));
      const requestKeyHash = sha256(requestKey);
      const inputHash = sha256(canonicalJson(input));
      const prior = this.options.store.findApprovalByRequestKey(principalHash, requestKeyHash);
      if (prior) {
        if (prior.connectorId !== operation.connectorId || prior.operationId !== operation.id
          || prior.bindingHash !== bindingHash || prior.inputHash !== inputHash) {
          throw new ConnectorError('idempotency_conflict', 'The request key was already used for a different account or action.');
        }
        this.audit(principal, operation, 'approval_replayed', prior.id, startedAt);
        if (prior.status === 'pending') {
          return { status: 'pending_approval', operationId, approvalId: prior.id, summary: prior.summary };
        }
        return { status: 'approval_replay', operationId, approvalId: prior.id, approvalStatus: prior.status };
      }

      // Resolve only after permission checks and idempotent request replay.
      if(operation.bindApproval){
        effectiveInput=operation.bindApproval(effectiveInput);
        enforceJsonBounds(effectiveInput,inputMaxBytes,INPUT_MAX_ITEMS,'invalid_input');
      }
      operation.assertApprovalReviewable?.(effectiveInput);
      const preview = this.makeApprovalPreview(operation, effectiveInput, connection!);
      const previewDigest = sha256(canonicalJson(effectiveInput));
      const limit = this.consumeRateLimit(connection!, operation, 'write');
      if (limit.allowed === false) {
        this.audit(principal, operation, 'rate_limited', undefined, startedAt);
        throw new ConnectorError('rate_limited', 'Connector operation rate limit exceeded.', { retryAfterMs: limit.retryAfterMs });
      }
      const createdAt = this.now();
      const created = this.options.store.createApproval({
        id: `approval_${crypto.randomUUID()}`,
        connectorId: operation.connectorId,
        operationId: operation.id,
        kind: operation.kind,
        principal,
        input,
        preview,
        previewDigest,
        bindingHash,
        principalHash,
        requestKeyHash,
        inputHash,
        summary: operation.title,
        createdAt: createdAt.toISOString(),
        expiresAt: new Date(createdAt.getTime() + APPROVAL_TTL_MS).toISOString(),
      });
      if ('conflict' in created) throw new ConnectorError('idempotency_conflict', 'The request key was already used for a different account or action.');
      if (!created.created) {
        const priorApproval = created.approval;
        if (priorApproval.status === 'pending') {
          return { status: 'pending_approval', operationId, approvalId: priorApproval.id, summary: priorApproval.summary };
        }
        return { status: 'approval_replay', operationId, approvalId: priorApproval.id, approvalStatus: priorApproval.status };
      }
      this.audit(principal, operation, 'pending_approval', created.approval.id, startedAt);
      return {
        status: 'pending_approval', operationId, approvalId: created.approval.id, summary: operation.title,
      };
    }

    const limit = this.consumeRateLimit(connection!, operation, 'read');
    if (limit.allowed === false) {
      this.audit(principal, operation, 'rate_limited', undefined, startedAt);
      throw new ConnectorError('rate_limited', 'Connector operation rate limit exceeded.', { retryAfterMs: limit.retryAfterMs });
    }

    let rawResult: unknown;
    // A switch can be revoked and restored while the driver awaits OAuth.
    // Recheck at the driver's existing pre-dispatch and page boundaries too.
    const revision = principal.kind !== 'operator' ? undefined
      : operation.connectorId === 'x' ? (current: ProviderConnectionSnapshot) => this.options.store.xOperatorReadRevision(current)
      : operation.connectorId === 'gmail' ? () => this.options.store.gmailReadRevision() : undefined;
    const context = this.operationContext(operation.connectorId, connection!, signal, revision);
    try {
      context.assertCurrentConnection();
      rawResult = await operation.run(effectiveInput, context);
      context.assertCurrentConnection();
    } catch (error) {
      const connectorError = error instanceof ConnectorError ? error : new ConnectorError('provider_error', 'Connector operation failed.');
      this.audit(principal, operation, connectorError.code, undefined, startedAt);
      throw connectorError;
    }
    try {
      // A grant may still exist after its bearer key is revoked. Recheck the
      // trusted host credential before releasing an asynchronous read result.
      const currentPrincipal = this.authenticate(actor);
      if (currentPrincipal.kind !== principal.kind
        || (principal.kind === 'agent' && (currentPrincipal.kind !== 'agent'
          || currentPrincipal.grantScope !== principal.grantScope))) {
        throw new ConnectorError('permission_changed', 'The connector principal changed during the request.');
      }
      context.assertCurrentConnection();
      const currentPermission = this.permissions.check(principal, capability, this.resolveConnection(operation.connectorId));
      if (canonicalJson(currentPermission.constraints) !== canonicalJson(permission.constraints)) {
        throw new ConnectorError('permission_changed', 'The connector grant changed during the request.');
      }
    } catch (error) {
      const connectorError = this.asConnectorError(error);
      this.audit(principal, operation, connectorError.code, undefined, startedAt);
      throw connectorError;
    }
    let result: unknown;
    try {
      enforceJsonBounds(rawResult, OUTPUT_MAX_BYTES, OUTPUT_MAX_ITEMS, 'invalid_output');
      result = operation.output.parse(rawResult);
    } catch {
      this.audit(principal, operation, 'invalid_output', undefined, startedAt);
      throw new ConnectorError('invalid_output', 'Connector operation returned data that failed its output contract.');
    }

    try {
      if (principal.kind === 'agent') {
        if (!operation.projectAgentOutput || !operation.agentOutput) throw new ConnectorError('unsupported_projection', 'This operation does not allow agent output.');
        const projected = operation.projectAgentOutput(result, {
          input: effectiveInput,
          constraints: permission.constraints,
          connection: { accountId: connection!.accountId, generation: connection!.generation },
        });
        const parsedProjection = operation.agentOutput.parse(projected);
        enforceJsonBounds(parsedProjection, AGENT_OUTPUT_MAX_BYTES, AGENT_OUTPUT_MAX_ITEMS, 'invalid_output');
        result = parsedProjection;
      } else {
        enforceJsonBounds(result, OUTPUT_MAX_BYTES, OUTPUT_MAX_ITEMS, 'invalid_output');
      }
      this.audit(principal, operation, 'completed', undefined, startedAt);
      return { status: 'completed', operationId, result };
    } catch (error) {
      const connectorError = error instanceof ConnectorError ? error : new ConnectorError('invalid_output', 'Connector output failed its projection contract.');
      this.audit(principal, operation, connectorError.code, undefined, startedAt);
      throw connectorError;
    }
  }

  getApproval(actor: unknown, approvalId: string): ApprovalReview {
    this.requireTrustedOperator(actor);
    this.options.store.purgeRetainedData(this.now());
    const approval = this.options.store.getApproval(approvalId);
    if (!approval) throw new ConnectorError('not_found', 'Approval was not found.');
    return {
      id: approval.id,
      operationId: approval.operationId,
      summary: approval.summary,
      status: approval.status,
      ...(approval.preview === undefined ? {} : { preview: approval.preview }),
      previewDigest: approval.previewDigest,
      expiresAt: approval.expiresAt,
      edited: approval.edited,
      payloadPurged: approval.payloadPurged,
      ...(approval.failureCode ? { failureCode: approval.failureCode } : {}),
    };
  }

  getApprovalAttachment(actor: unknown, approvalId: string, attachmentIndex: number): ApprovalAttachmentBytes {
    this.requireTrustedOperator(actor);
    if (!Number.isSafeInteger(attachmentIndex) || attachmentIndex < 0 || attachmentIndex >= 8) {
      throw new ConnectorError('invalid_input', 'Invalid Gmail attachment index.');
    }
    this.options.store.purgeRetainedData(this.now());
    let approval: ReturnType<ConnectorStore['getApproval']>;
    try { approval = this.options.store.getApproval(approvalId); }
    catch {
      this.staleAttachmentApproval(approvalId);
    }
    if (!approval) throw new ConnectorError('not_found', 'Approval was not found.');
    if (approval.status !== 'pending' || approval.payloadPurged || approval.input === undefined || approval.preview === undefined) {
      throw new ConnectorError('approval_stale', 'Attachment bytes are available only for an unexpired pending approval.');
    }
    const operation = this.operations.get(approval.operationId);
    if (!operation || operation.connectorId !== 'gmail' || !['gmail.send', 'gmail.draft'].includes(approval.operationId)) {
      throw new ConnectorError('unsupported_projection', 'This approval has no reviewable Gmail attachment.');
    }
    const attachments = this.verifiedGmailAttachments(approval);
    const attachment = attachments[attachmentIndex];
    if (!attachment) throw new ConnectorError('not_found', 'Gmail attachment was not found.');
    return attachment;
  }

  listPendingApprovals(actor: unknown, limit = 50, afterId?: string) {
    this.requireTrustedOperator(actor);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100
      || (afterId !== undefined && !/^approval_[a-f0-9-]{36}$/.test(afterId))) {
      throw new ConnectorError('invalid_input', 'Invalid approval page request.');
    }
    this.options.store.purgeRetainedData(this.now());
    try { return this.options.store.listPendingApprovals(limit, afterId); }
    catch { throw new ConnectorError('invalid_input', 'Approval cursor is no longer available. Restart from the first page.'); }
  }

  getApprovalStatus(actor: unknown, approvalId: string): ApprovalStatusView {
    const principal = this.authenticate(actor);
    this.options.store.purgeRetainedData(this.now());
    const approval = this.options.store.getApprovalStatus(approvalId);
    if (!approval || (principal.kind === 'agent'
      && (approval.principal.kind !== 'agent' || approval.principal.grantScope !== principal.grantScope))) {
      throw new ConnectorError('not_found', 'Approval was not found.');
    }
    return { approvalId, status: approval.status, edited: approval.edited,
      ...(approval.failureCode ? { failureCode: approval.failureCode } : {}) };
  }

  async decide(
    actor: unknown,
    approvalId: string,
    decision: 'approve' | 'deny',
    expectedPreviewDigest?: string,
    editedInput?: unknown,
    reviewedAttachments?: readonly ReviewedApprovalAttachment[],
  ): Promise<DecisionResult> {
    this.requireTrustedOperator(actor);
    this.options.store.purgeRetainedData(this.now());
    const approval = this.options.store.getApproval(approvalId);
    if (!approval) throw new ConnectorError('not_found', 'Approval was not found.');
    const operation = this.operations.get(approval.operationId);
    if (!operation) throw new ConnectorError('not_found', 'The approved operation is no longer registered.');
    const inputMaxBytes = operation.maxInputBytes ?? INPUT_MAX_BYTES;

    if (approval.status !== 'pending') {
      this.audit({ kind: 'operator' }, operation, decision === 'approve' && approval.status === 'approved' ? 'approval_replayed' : `decision_ignored_${approval.status}`, approvalId);
      return this.existingDecision(approval);
    }
    if (decision === 'deny') {
      const denied = this.options.store.denyApproval(approvalId, this.now().toISOString());
      if (denied.status === 'missing') throw new ConnectorError('not_found', 'Approval was not found.');
      if (denied.status === 'denied' || denied.status === 'expired') this.audit({ kind: 'operator' }, operation, denied.status, approvalId, Date.now());
      return this.decisionFor(denied.status, denied.approval);
    }

    if (typeof expectedPreviewDigest !== 'string' || expectedPreviewDigest !== approval.previewDigest) {
      throw new ConnectorError('approval_stale', 'The approval preview changed; review it again before confirming.');
    }

    if (approval.payloadPurged || approval.input === undefined || !approval.previewDigest || !approval.bindingHash) {
      this.options.store.markApprovalStale(approvalId, this.now().toISOString());
      throw new ConnectorError('approval_stale', 'The approval payload is unavailable; submit a new proposal.');
    }
    const connection = this.resolveConnection(operation.connectorId);
    if (!connection) throw new ConnectorError('not_connected', 'The provider account is not connected.');
    const bindingHash = connectionBindingHash(connection);
    if (bindingHash !== approval.bindingHash) {
      this.options.store.markApprovalStale(approvalId, this.now().toISOString());
      this.audit({ kind: 'operator' }, operation, 'connection_changed', approvalId, Date.now());
      throw new ConnectorError('connection_changed', 'The provider account or connection generation changed; submit a new proposal.');
    }

    let permission: ReturnType<ConnectorPermissions['check']>;
    let baselineInput: unknown;
    let baselinePreviewDigest: string;
    try {
      permission = this.permissions.check(approval.principal, this.requireCapability(operation), connection);
      baselineInput = this.applyConstraints(operation, approval.input, permission.constraints);
      if(operation.bindApproval){
        try{baselineInput=operation.bindApproval(baselineInput);}
        catch{
          this.options.store.markApprovalStale(approvalId,this.now().toISOString());
          throw new ConnectorError('approval_stale','The approved evidence is no longer available.');
        }
        enforceJsonBounds(baselineInput,inputMaxBytes,INPUT_MAX_ITEMS,'invalid_input');
      }
      baselinePreviewDigest = sha256(canonicalJson(baselineInput));
    } catch (error) {
      const connectorError = this.asConnectorError(error);
      this.audit({ kind: 'operator' }, operation, connectorError.code, approvalId, Date.now());
      throw connectorError;
    }
    if (baselinePreviewDigest !== approval.previewDigest) {
      this.options.store.markApprovalStale(approvalId, this.now().toISOString());
      this.audit({ kind: 'operator' }, operation, 'approval_stale', approvalId, Date.now());
      throw new ConnectorError('approval_stale', 'The effective action changed with the current grant; submit a new proposal.');
    }

    if (editedInput !== undefined) {
      let parsedEdit: unknown;
      let editedEffective: unknown;
      let editedPreview: unknown;
      try {
        enforceJsonBounds(editedInput, inputMaxBytes, INPUT_MAX_ITEMS, 'invalid_input');
        parsedEdit = operation.input.parse(editedInput);
        editedEffective = this.applyConstraints(operation, parsedEdit, permission.constraints);
        if(operation.bindApproval)editedEffective=operation.bindApproval(editedEffective);
        enforceJsonBounds(editedEffective, inputMaxBytes, INPUT_MAX_ITEMS, 'invalid_input');
        operation.assertApprovalReviewable?.(editedEffective);
        editedPreview = this.makeApprovalPreview(operation, editedEffective, connection);
      } catch (error) {
        const connectorError = this.asConnectorError(error);
        this.audit({ kind: 'operator' }, operation, connectorError.code, approvalId, Date.now());
        throw connectorError;
      }
      const editedDigest = sha256(canonicalJson(editedEffective));
      // Persist the parsed source action, not its raw form or constrained result.
      // A later decision can apply current grant constraints exactly once and
      // compare the same effective action that the operator reconfirmed.
      const updated = this.options.store.updateApprovalProposal(approvalId, parsedEdit, editedPreview, editedDigest, this.now().toISOString());
      if (updated.status === 'missing') throw new ConnectorError('not_found', 'Approval was not found.');
      if (updated.status !== 'pending' || updated.approval.previewDigest !== editedDigest || updated.approval.preview === undefined) {
        return this.decisionFor(updated.status, updated.approval);
      }
      this.audit({ kind: 'operator' }, operation, 'approval_edited', approvalId, Date.now());
      return { status: 'pending_approval', approvalId, preview: updated.approval.preview, previewDigest: editedDigest, edited: true };
    }

    operation.assertApprovalReviewable?.(baselineInput);
    if (operation.connectorId === 'gmail') {
      this.requireReviewedGmailAttachments(approval, reviewedAttachments);
    } else if (reviewedAttachments !== undefined && reviewedAttachments.length > 0) {
      throw new ConnectorError('invalid_input', 'Attachment review proofs are not valid for this operation.');
    }
    const limit = this.consumeRateLimit(connection, operation, 'write');
    if (limit.allowed === false) {
      this.audit({ kind: 'operator' }, operation, 'rate_limited', approvalId, Date.now());
      throw new ConnectorError('rate_limited', 'Connector operation rate limit exceeded.', { retryAfterMs: limit.retryAfterMs });
    }

    const claim = this.options.store.claimApproval(
      approvalId,
      operation.bindApproval ? baselineInput : this.applyConstraints(operation, approval.input, permission.constraints),
      approval.previewDigest,
      bindingHash,
      this.now().toISOString(),
    );
    if (claim.status === 'missing') throw new ConnectorError('not_found', 'Approval was not found.');
    if (claim.status !== 'claimed') {
      if (claim.status === 'stale') {
        this.audit({ kind: 'operator' }, operation, 'approval_stale', approvalId, Date.now());
        throw new ConnectorError('approval_stale', 'The approval changed before it could be claimed.');
      }
      return this.decisionFor(claim.status, claim.approval);
    }

    this.audit({ kind: 'operator' }, operation, 'approval_claimed', approvalId, Date.now());
    try {
      const rawResult = await operation.run(claim.approval.input, this.operationContext(operation.connectorId, connection));
      enforceJsonBounds(rawResult, OUTPUT_MAX_BYTES, OUTPUT_MAX_ITEMS, 'invalid_output');
      const result = operation.output.parse(rawResult);
      enforceJsonBounds(result, OUTPUT_MAX_BYTES, OUTPUT_MAX_ITEMS, 'invalid_output');
      if (!this.options.store.finishApproval(approvalId, result, this.now().toISOString())) return this.currentDecision(approvalId);
    } catch (error) {
      if (error instanceof ConnectorNoEffectError) {
        try {
          if (this.options.store.markFailedBeforeSend(approvalId, error.code, this.now().toISOString())) {
            this.audit({ kind: 'operator' }, operation, 'failed_before_send', approvalId, Date.now());
            return this.currentDecision(approvalId);
          }
        } catch { /* If recording fails, preserve ambiguity for startup recovery. */ }
      }
      try { this.options.store.markUnknownExternalOutcome(approvalId, this.now().toISOString()); } catch { /* Startup recovery handles a remaining executing row. */ }
      this.audit({ kind: 'operator' }, operation, 'unknown_external_outcome', approvalId, Date.now());
      return { status: 'unknown_external_outcome', approvalId };
    }
    this.audit({ kind: 'operator' }, operation, 'approved', approvalId, Date.now());
    return this.currentDecision(approvalId);
  }

  private consumeRateLimit(connection: ProviderConnectionSnapshot, operation: ConnectorOperation<any, any>, kind: OperationKind) {
    const key = sha256(canonicalJson({ accountId: connection.accountId, connectorId: operation.connectorId, operationId: operation.id }));
    return this.rateLimiter.consume(key, kind, this.rateLimitNow());
  }

  private operationContext(connectorId: string, boundConnection: ProviderConnectionSnapshot, signal?: AbortSignal,
    readRevision?: (current: ProviderConnectionSnapshot) => string | null | undefined) {
    const revision = readRevision?.(boundConnection);
    const binding = connectionBindingHash(boundConnection);
    return {
      connection: { accountId: boundConnection.accountId, generation: boundConnection.generation },
      ...(signal ? { signal } : {}),
      assertCurrentConnection: () => {
        if (signal?.aborted) throw new ConnectorError('provider_error', 'The connector request was cancelled.');
        const current = this.resolveConnection(connectorId);
        if (!current || connectionBindingHash(current) !== binding || readRevision?.(current) !== revision) {
          throw new ConnectorError('connection_changed', 'The provider account changed before the request.');
        }
      },
    };
  }

  private resolveConnection(connectorId: string): ProviderConnectionSnapshot | null {
    const connection = this.options.connection(connectorId);
    if (!connection || typeof connection.accountId !== 'string' || !connection.accountId.trim()
      || typeof connection.generation !== 'string' || !connection.generation.trim()
      || !Array.isArray(connection.scopes) || connection.scopes.some((scope) => typeof scope !== 'string')) return null;
    return { accountId: connection.accountId, generation: connection.generation, scopes: [...connection.scopes] };
  }

  private makeApprovalPreview(operation: ConnectorOperation<any, any>, effectiveInput: unknown, connection: ProviderConnectionSnapshot) {
    if (!operation.approvalPreview) throw new ConnectorError('unsupported_projection', 'This write operation has no approval preview.');
    let preview: unknown;
    try {
      preview = {
        connectorId: operation.connectorId,
        providerAccount: connection.accountId,
        action: sanitizePreview(operation.approvalPreview(effectiveInput)),
      };
    }
    catch (error) {
      if (error instanceof ConnectorError) throw error;
      throw new ConnectorError('invalid_input', 'Approval preview could not be generated.');
    }
    return enforceJsonBounds(preview, PREVIEW_MAX_BYTES, 200, 'invalid_input');
  }

  private verifiedGmailAttachments(approval: NonNullable<ReturnType<ConnectorStore['getApproval']>>): ApprovalAttachmentBytes[] {
    const stale = () => this.staleAttachmentApproval(approval.id);
    if (approval.operationId !== 'gmail.send' && approval.operationId !== 'gmail.draft') return stale();
    if (!approval.preview || typeof approval.preview !== 'object' || Array.isArray(approval.preview)
      || !approval.input || typeof approval.input !== 'object' || Array.isArray(approval.input)) return stale();
    const action = (approval.input as Record<string, unknown>);
    const preview = approval.preview as Record<string, unknown>;
    const previewAction = preview.action;
    if (!previewAction || typeof previewAction !== 'object' || Array.isArray(previewAction)) return stale();
    const storedAttachments = action.attachments;
    const previewAttachments = (previewAction as Record<string, unknown>).attachments;
    if (!Array.isArray(storedAttachments) || !Array.isArray(previewAttachments)
      || storedAttachments.length > 8 || previewAttachments.length !== storedAttachments.length) return stale();

    return storedAttachments.map((value, index) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)
        || !previewAttachments[index] || typeof previewAttachments[index] !== 'object' || Array.isArray(previewAttachments[index])) return stale();
      const stored = value as Record<string, unknown>;
      const metadata = previewAttachments[index] as Record<string, unknown>;
      if (Object.hasOwn(metadata, 'data') || typeof stored.filename !== 'string' || !stored.filename.trim()
        || stored.filename.length > 180 || /[\u0000-\u001f\u007f"\\]/.test(stored.filename)
        || typeof stored.contentType !== 'string' || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(stored.contentType)
        || typeof stored.data !== 'string' || stored.data.length > ABSOLUTE_INPUT_MAX_BYTES
        || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(stored.data)
        || !Number.isSafeInteger(stored.sizeBytes) || (stored.sizeBytes as number) < 1
        || typeof stored.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(stored.sha256)) return stale();
      const bytes = Buffer.from(stored.data, 'base64');
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      if (!bytes.length || bytes.toString('base64') !== stored.data || bytes.length !== stored.sizeBytes || sha256 !== stored.sha256
        || metadata.filename !== stored.filename || metadata.contentType !== stored.contentType
        || metadata.sizeBytes !== bytes.length || metadata.sha256 !== sha256) return stale();
      return {
        index,
        filename: stored.filename,
        contentType: stored.contentType,
        sizeBytes: bytes.length,
        sha256,
        bytes,
      };
    });
  }

  private requireReviewedGmailAttachments(
    approval: NonNullable<ReturnType<ConnectorStore['getApproval']>>,
    reviewedAttachments?: readonly ReviewedApprovalAttachment[],
  ) {
    const attachments = this.verifiedGmailAttachments(approval);
    if (reviewedAttachments !== undefined && (!Array.isArray(reviewedAttachments)
      || reviewedAttachments.length > 8
      || reviewedAttachments.some((item, index) => !item || !Number.isSafeInteger(item.index) || item.index < 0
        || item.index >= 8 || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)
        || reviewedAttachments.findIndex((candidate) => candidate?.index === item.index) !== index))) {
      throw new ConnectorError('invalid_input', 'Gmail attachment review proofs are invalid.');
    }
    const submitted = reviewedAttachments || [];
    if (submitted.length !== attachments.length || attachments.some((attachment, index) =>
      submitted[index]?.index !== index || submitted[index]?.sha256 !== attachment.sha256)) {
      throw new ConnectorError('invalid_input', 'Review every attachment against the current preview before approving this Gmail action.');
    }
  }

  private staleAttachmentApproval(approvalId: string): never {
    try { this.options.store.markApprovalStale(approvalId, this.now().toISOString()); } catch { /* The attachment response remains fail-closed. */ }
    throw new ConnectorError('approval_stale', 'Stored Gmail attachment data no longer matches its review preview; submit a new proposal.');
  }

  private applyConstraints(operation: ConnectorOperation<any, any>, value: unknown, constraints: Readonly<Record<string, unknown>>) {
    const keys = Object.keys(constraints);
    // invoke/editedInput already parsed this value before reaching here. Keeping that
    // exact effective action is essential for approvals: a second parse could run
    // a revised provider policy or normalization and change what the operator saw.
    if (!keys.length) return value;
    const supported = new Set(operation.constraintKeys || []);
    if (!operation.constrain || !supported.size || keys.some((key) => !supported.has(key))) {
      throw new ConnectorError('unsupported_constraint', 'The operation cannot safely enforce this grant constraint.');
    }
    try {
      return operation.input.parse(operation.constrain(operation.input.parse(value), constraints));
    } catch (error) {
      if (error instanceof ConnectorError) throw error;
      throw new ConnectorError('unsupported_constraint', 'The operation rejected an unsupported or invalid grant constraint.');
    }
  }

  private currentDecision(approvalId: string): DecisionResult {
    const approval = this.options.store.getApproval(approvalId);
    if (!approval) throw new ConnectorError('not_found', 'Approval was not found.');
    return this.decisionFor(approval.status, approval);
  }

  private existingDecision(approval: NonNullable<ReturnType<ConnectorStore['getApproval']>>): DecisionResult {
    if (approval.status === 'approved') {
      return { status: 'approved', approvalId: approval.id, ...(approval.result === undefined ? {} : { result: approval.result }), edited: approval.edited };
    }
    return this.decisionFor(approval.status, approval);
  }

  private decisionFor(status: ApprovalStatus, approval: NonNullable<ReturnType<ConnectorStore['getApproval']>>): DecisionResult {
    if (status === 'approved') {
      return { status, approvalId: approval.id, ...(approval.result === undefined ? {} : { result: approval.result }), edited: approval.edited };
    }
    if (status === 'denied' || status === 'expired' || status === 'stale' || status === 'executing'
      || status === 'unknown_external_outcome' || status === 'failed_before_send') {
      return { status, approvalId: approval.id, ...(approval.failureCode ? { failureCode: approval.failureCode } : {}) };
    }
    throw new Error(`Unexpected approval decision state: ${status}`);
  }

  private requireTrustedOperator(actor: unknown) {
    if (this.authenticate(actor).kind !== 'operator') throw new ConnectorError('not_authorized', 'A trusted operator actor is required.');
  }

  private authenticate(actor: unknown): Principal {
    let principal: Principal | null = null;
    try { principal = this.options.authenticate(actor); } catch { /* Fail closed if the host authenticator errors. */ }
    if (principal?.kind === 'operator') return { kind: 'operator' };
    if (principal?.kind === 'agent' && typeof principal.grantScope === 'string' && principal.grantScope.trim()) {
      return {
        kind: 'agent', grantScope: principal.grantScope,
        ...(typeof principal.agentLabel === 'string' ? { agentLabel: principal.agentLabel } : {}),
        ...(typeof principal.runId === 'string' ? { runId: principal.runId } : {}),
      };
    }
    throw new ConnectorError('not_authorized', 'A trusted connector actor is required.');
  }

  private inputError(error: unknown) {
    if (error instanceof ConnectorError) return error;
    const path = error && typeof error === 'object' && 'path' in error && typeof error.path === 'string'
      ? ` (${error.path})`
      : '';
    return new ConnectorError('invalid_input', `Connector input is invalid${path}.`);
  }

  private asConnectorError(error: unknown) {
    return error instanceof ConnectorError ? error : this.inputError(error);
  }

  private requireCapability(operation: ConnectorOperation<any, any>) {
    const capability = this.capabilities.get(this.capabilityKey(operation.connectorId, operation.capabilityId));
    if (!capability) throw new ConnectorError('not_found', 'Connector capability is not registered.');
    return capability;
  }

  private audit(principal: Principal, operation: ConnectorOperation<any, any>, outcome: string, approvalId?: string, startedAt?: number) {
    const elapsed = startedAt == null ? undefined : Math.max(0, Date.now() - startedAt);
    this.options.store.appendAudit({
      at: this.now().toISOString(),
      principal,
      connectorId: operation.connectorId,
      operationId: operation.id,
      kind: operation.kind as OperationKind,
      outcome,
      ...(approvalId ? { approvalId } : {}),
      ...(elapsed == null ? {} : { durationMs: elapsed }),
    });
  }

  private capabilityKey(connectorId: string, capabilityId: string) {
    return `${connectorId}:${capabilityId}`;
  }
}
