import type { RuntimeSchema } from './schema';

export type ConnectorId = string;
export type OperationKind = 'read' | 'write';
export type ApprovalRequirement = 'none' | 'operator';
export type ApprovalStatus =
  | 'pending'
  | 'executing'
  | 'approved'
  | 'denied'
  | 'expired'
  | 'stale'
  | 'failed_before_send'
  | 'unknown_external_outcome';

export interface ProviderConnectionSnapshot {
  accountId: string;
  generation: string;
  scopes: readonly string[];
}

export interface OperationContext {
  connection: Pick<ProviderConnectionSnapshot, 'accountId' | 'generation'>;
  /** Optional request cancellation propagated by the trusted HTTP host. */
  signal?: AbortSignal;
  // Drivers must call this immediately before resolving a token or performing a provider request.
  assertCurrentConnection(): void;
}

export type Principal =
  | { kind: 'operator' }
  | { kind: 'agent'; grantScope: string; agentLabel?: string; runId?: string };

export type GrantConstraints = Readonly<Record<string, unknown>>;

export interface AgentProjectionContext<I> {
  input: I;
  constraints: GrantConstraints;
  connection: Pick<ProviderConnectionSnapshot, 'accountId' | 'generation'>;
}

export interface CapabilityDefinition {
  id: string;
  connectorId: ConnectorId;
  requiredScopes: readonly string[];
  /** Provider APIs such as Gmail permit any one of several OAuth scopes. */
  requiredScopeAnyOf?: readonly string[];
}

export interface ConnectorOperation<I = unknown, O = unknown> {
  id: string;
  connectorId: ConnectorId;
  capabilityId: string;
  kind: OperationKind;
  approval: ApprovalRequirement;
  title: string;
  input: RuntimeSchema<I>;
  output: RuntimeSchema<O>;
  // Raising the default bound is explicit per operation (for example, attachment-bearing mail).
  maxInputBytes?: number;
  constraintKeys?: readonly string[];
  /** Agent reads may require a nonempty grant selector before any provider I/O. */
  requiredAgentConstraintKeys?: readonly string[];
  constrain?(input: I, constraints: GrantConstraints): I;
  /** Bind a write to live source versions after authorization. Included in
   * the effective approval digest only. Never supplied by the caller. */
  bindApproval?(input:I):I;
  approvalPreview?(input: I): unknown;
  /** Pure release preflight: reject actions whose full effect cannot yet be reviewed. */
  assertApprovalReviewable?(input: I): void;
  projectAgentOutput?(output: O, context: AgentProjectionContext<I>): unknown;
  agentOutput?: RuntimeSchema<unknown>;
  run(input: I, context: OperationContext): O | Promise<O>;
}

export interface ConnectorDriver {
  id: ConnectorId;
  capabilities: readonly CapabilityDefinition[];
  operations: readonly ConnectorOperation<any, any>[];
}

export type ConnectorErrorCode =
  | 'invalid_input'
  | 'invalid_output'
  | 'scope_missing'
  | 'not_connected'
  | 'connection_changed'
  | 'capability_disabled'
  | 'not_granted'
  | 'permission_changed'
  | 'unsupported_constraint'
  | 'missing_request_key'
  | 'idempotency_conflict'
  | 'rate_limited'
  | 'not_authorized'
  | 'unsupported_projection'
  | 'newsletter_opt_in_required'
  | 'approval_stale'
  | 'not_found'
  | 'provider_error';

export class ConnectorError extends Error {
  constructor(readonly code: ConnectorErrorCode, message: string, readonly detail: { missingScopes?: string[]; retryAfterMs?: number } = {}) {
    super(message);
    this.name = 'ConnectorError';
  }
}

/** A driver may use this only when it can prove no external mutation occurred. */
export class ConnectorNoEffectError extends Error {
  constructor(readonly code: ConnectorErrorCode) {
    super('The provider did not perform the requested write.');
    this.name = 'ConnectorNoEffectError';
  }
}

export interface ConnectorAuditRecord {
  id: string;
  at: string;
  principal: { kind: 'operator' } | { kind: 'agent'; grantScopeHash: string };
  connectorId: ConnectorId;
  operationId: string;
  kind: OperationKind;
  outcome: string;
  approvalId?: string;
  durationMs?: number;
  summary: string;
}
