/**
 * Canonical, UI-independent feature data contracts.
 *
 * These definitions deliberately describe data crossing a feature boundary,
 * not a feature's private React/Zustand state. Definitions are immutable and
 * versioned so a running packet can retain the exact contract it was checked
 * against even after an operator publishes a newer contract.
 */

export type DataPlaneJsonPrimitive = string | number | boolean | null;
export type DataPlaneJsonValue = DataPlaneJsonPrimitive | DataPlaneJsonValue[] | { [key: string]: DataPlaneJsonValue };

export interface DataPlaneJsonSchema {
  readonly $id?: string;
  readonly $schema?: string;
  readonly type?: string | readonly string[];
  readonly title?: string;
  readonly description?: string;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, DataPlaneJsonSchema>>;
  readonly items?: DataPlaneJsonSchema | readonly DataPlaneJsonSchema[];
  readonly enum?: readonly DataPlaneJsonPrimitive[];
  readonly const?: DataPlaneJsonPrimitive;
  readonly additionalProperties?: boolean | DataPlaneJsonSchema;
  readonly oneOf?: readonly DataPlaneJsonSchema[];
  readonly anyOf?: readonly DataPlaneJsonSchema[];
  readonly allOf?: readonly DataPlaneJsonSchema[];
  readonly [extension: `x-${string}`]: unknown;
}

export interface DataSchemaRef {
  readonly id: string;
  readonly version: number;
  readonly schema?: DataPlaneJsonSchema;
  /** Explicitly compatible schema ids accepted in addition to `id`. */
  readonly compatibleSchemaIds?: readonly string[];
}

export type DataSensitivity = 'public' | 'internal' | 'sensitive' | 'restricted';
export type DataRetention = 'session' | '30_days' | '1_year' | 'indefinite';
export type DataDeletionPolicy = 'source_cascade' | 'retain_canonical' | 'workspace_cascade' | 'manual_review';
export type DataPortDirection = 'input' | 'output';
export type DataPortMultiplicity = 'one' | 'optional' | 'many' | 'stream';
export type DataPortAction = 'read' | 'write' | 'subscribe' | 'publish' | 'delete' | 'export' | 'model_process';

export interface DataFreshnessContract {
  readonly mode: 'snapshot' | 'stream';
  /** Oldest record this port promises to produce or agrees to consume. */
  readonly maxAgeMs: number;
  /** A live stream is degraded after this interval without a successful item. */
  readonly staleAfterMs?: number;
}

export interface DataSensitivityContract {
  readonly allowed: readonly DataSensitivity[];
  readonly default: DataSensitivity;
}

export interface FeatureDataPort {
  readonly id: string;
  readonly label: string;
  readonly direction: DataPortDirection;
  readonly schema: DataSchemaRef;
  readonly acceptedPacketKinds: readonly string[];
  readonly multiplicity: DataPortMultiplicity;
  readonly freshness: DataFreshnessContract;
  readonly sensitivity: DataSensitivityContract;
  readonly actions: readonly DataPortAction[];
  readonly requiredPermissionScopes: readonly string[];
  readonly description?: string;
}

export interface FeatureDataContract {
  readonly id: string;
  readonly version: number;
  readonly featureId: string;
  readonly label: string;
  readonly status: 'draft' | 'published' | 'retired';
  readonly inputPorts: readonly FeatureDataPort[];
  readonly outputPorts: readonly FeatureDataPort[];
  readonly publishedAt?: string;
  readonly supersedesVersion?: number;
  readonly contentHash: string;
}

export interface FeatureDataContractInput extends Omit<FeatureDataContract, 'contentHash' | 'inputPorts' | 'outputPorts'> {
  readonly contentHash?: string;
  readonly inputPorts: readonly Omit<FeatureDataPort, 'direction'>[];
  readonly outputPorts: readonly Omit<FeatureDataPort, 'direction'>[];
}

export interface DataCompatibilityIssue {
  readonly severity: 'error' | 'warning' | 'info';
  readonly code: string;
  readonly message: string;
  readonly sourcePath?: string;
  readonly targetPath?: string;
}

export interface FeaturePortCompatibility {
  readonly compatible: boolean;
  readonly sourceFeatureId: string;
  readonly sourcePortId: string;
  readonly targetFeatureId: string;
  readonly targetPortId: string;
  readonly sharedPacketKinds: readonly string[];
  readonly sharedSensitivity: readonly DataSensitivity[];
  readonly issues: readonly DataCompatibilityIssue[];
}

export interface DataPlaneProvenance {
  readonly sourceFeatureId: string;
  readonly sourcePortId: string;
  readonly sourceRecordId?: string;
  readonly sourcePacketId?: string;
  readonly method: 'direct' | 'imported' | 'derived' | 'model' | 'operator' | 'legacy_adapter';
  readonly capturedAt: string;
  readonly confidence?: number;
}

/** Required policy material for a new, governed server ingress path. */
export interface ServerDataScopeEnvelope {
  readonly schema: 'gods-eye.server-data-scope';
  readonly schemaVersion: 1;
  readonly envelopeId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly sourceFeatureId: string;
  readonly sourcePortId: string;
  readonly packetSchema: DataSchemaRef;
  readonly sensitivity: DataSensitivity;
  readonly retention: DataRetention;
  readonly deletionPolicy: DataDeletionPolicy;
  readonly policyVersion: number;
  readonly allowedConsumerFeatureIds: readonly string[];
  readonly provenance: readonly DataPlaneProvenance[];
  readonly approvedAt: string;
}

export interface ServerDataScopeEnvelopeInput {
  readonly workspaceId?: string;
  readonly sessionId?: string;
  readonly sourceFeatureId?: string;
  readonly sourcePortId?: string;
  readonly packetSchema?: Partial<DataSchemaRef>;
  readonly sensitivity?: DataSensitivity;
  readonly retention?: DataRetention;
  readonly deletionPolicy?: DataDeletionPolicy;
  readonly policyVersion?: number;
  readonly allowedConsumerFeatureIds?: readonly string[];
  readonly provenance?: readonly Partial<DataPlaneProvenance>[];
}

export interface DataQuarantineReason {
  readonly code: string;
  readonly message: string;
  readonly path?: string;
  readonly severity: 'error' | 'warning';
}

export type ServerDataScopeDecision =
  | {
      readonly disposition: 'accepted';
      readonly envelope: ServerDataScopeEnvelope;
      readonly reasons: readonly [];
    }
  | {
      readonly disposition: 'quarantined';
      readonly envelope?: undefined;
      readonly reasons: readonly DataQuarantineReason[];
    };

const SENSITIVITY_VALUES = new Set<DataSensitivity>(['public', 'internal', 'sensitive', 'restricted']);
const RETENTION_VALUES = new Set<DataRetention>(['session', '30_days', '1_year', 'indefinite']);
const DELETION_VALUES = new Set<DataDeletionPolicy>(['source_cascade', 'retain_canonical', 'workspace_cascade', 'manual_review']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function immutableClone<T>(value: T, seen = new WeakMap<object, unknown>(), active = new WeakSet<object>()): T {
  if (value === null || typeof value !== 'object') return value;
  if (active.has(value as object)) throw new TypeError('Data-plane definitions must not contain circular references.');
  if (seen.has(value as object)) return seen.get(value as object) as T;
  active.add(value as object);
  if (Array.isArray(value)) {
    const clone: unknown[] = [];
    seen.set(value, clone);
    value.forEach((item) => clone.push(immutableClone(item, seen, active)));
    active.delete(value);
    return Object.freeze(clone) as T;
  }
  if (!isPlainObject(value)) throw new TypeError('Data-plane definitions may contain only plain JSON-compatible objects.');
  const clone: Record<string, unknown> = {};
  seen.set(value as object, clone);
  Object.keys(value as Record<string, unknown>).sort().forEach((key) => {
    const item = (value as Record<string, unknown>)[key];
    if (typeof item !== 'undefined') clone[key] = immutableClone(item, seen, active);
  });
  active.delete(value as object);
  return Object.freeze(clone) as T;
}

export function immutableDataPlaneValue<T>(value: T): Readonly<T> {
  return immutableClone(value);
}

export function canonicalDataPlaneJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Data-plane definitions cannot contain non-finite numbers.');
    return JSON.stringify(value);
  }
  if (typeof value === 'undefined') return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalDataPlaneJson).join(',')}]`;
  if (!isPlainObject(value)) throw new TypeError('Data-plane definitions may contain only JSON-compatible values.');
  return `{${Object.keys(value).sort().filter((key) => typeof value[key] !== 'undefined').map((key) => `${JSON.stringify(key)}:${canonicalDataPlaneJson(value[key])}`).join(',')}}`;
}

export function dataPlaneDigest(value: unknown): string {
  const text = canonicalDataPlaneJson(value);
  let hashA = 0x811c9dc5;
  let hashB = 0x9e3779b9;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    hashA = Math.imul(hashA ^ code, 0x01000193) >>> 0;
    hashB = Math.imul(hashB ^ (code + index), 0x85ebca6b) >>> 0;
  }
  return `${hashA.toString(36).padStart(7, '0')}${hashB.toString(36).padStart(7, '0')}`;
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function isoTimestamp(value: unknown): value is string {
  return nonEmptyText(value) && Number.isFinite(new Date(value).getTime());
}

function schemaCompatible(source: DataSchemaRef, target: DataSchemaRef) {
  const targetIds = new Set([target.id, ...(target.compatibleSchemaIds || [])]);
  const sourceIds = new Set([source.id, ...(source.compatibleSchemaIds || [])]);
  if (!targetIds.has(source.id) && !sourceIds.has(target.id)) return false;
  return source.version === target.version || source.id !== target.id;
}

export function assessFeaturePortCompatibility(input: {
  readonly sourceFeatureId: string;
  readonly sourcePort: FeatureDataPort;
  readonly targetFeatureId: string;
  readonly targetPort: FeatureDataPort;
}): FeaturePortCompatibility {
  const issues: DataCompatibilityIssue[] = [];
  const source = input.sourcePort;
  const target = input.targetPort;
  if (source.direction !== 'output') issues.push({ severity: 'error', code: 'source_not_output', message: 'Source port must be an output port.', sourcePath: `${input.sourceFeatureId}.${source.id}` });
  if (target.direction !== 'input') issues.push({ severity: 'error', code: 'target_not_input', message: 'Target port must be an input port.', targetPath: `${input.targetFeatureId}.${target.id}` });
  if (!schemaCompatible(source.schema, target.schema)) {
    issues.push({ severity: 'error', code: 'schema_incompatible', message: `Schema ${source.schema.id}@${source.schema.version} is not accepted by ${target.schema.id}@${target.schema.version}.` });
  }
  const targetKinds = new Set(target.acceptedPacketKinds);
  const sharedPacketKinds = source.acceptedPacketKinds.filter((kind) => targetKinds.has(kind));
  if (!sharedPacketKinds.length) issues.push({ severity: 'error', code: 'packet_kind_incompatible', message: 'Source and target do not share an accepted packet kind.' });
  const targetSensitivity = new Set(target.sensitivity.allowed);
  const sharedSensitivity = source.sensitivity.allowed.filter((level) => targetSensitivity.has(level));
  if (!sharedSensitivity.length) issues.push({ severity: 'error', code: 'sensitivity_incompatible', message: 'Target does not accept any sensitivity emitted by the source.' });
  else if (sharedSensitivity.length < source.sensitivity.allowed.length) issues.push({ severity: 'warning', code: 'sensitivity_partial', message: 'Some source sensitivity levels require quarantine or a different destination.' });
  if (source.freshness.maxAgeMs > target.freshness.maxAgeMs) {
    issues.push({ severity: 'error', code: 'freshness_incompatible', message: `Source may emit records up to ${source.freshness.maxAgeMs}ms old; target requires ${target.freshness.maxAgeMs}ms or newer.` });
  }
  if (!target.actions.includes('write') && !target.actions.includes('subscribe')) {
    issues.push({ severity: 'error', code: 'target_not_writable', message: 'Target port permits neither write nor subscribe delivery.' });
  }
  return immutableDataPlaneValue({
    compatible: !issues.some((issue) => issue.severity === 'error'),
    sourceFeatureId: input.sourceFeatureId,
    sourcePortId: source.id,
    targetFeatureId: input.targetFeatureId,
    targetPortId: target.id,
    sharedPacketKinds,
    sharedSensitivity,
    issues,
  }) as FeaturePortCompatibility;
}

export function createFeatureDataContract(input: FeatureDataContractInput): FeatureDataContract {
  if (!nonEmptyText(input.id) || !nonEmptyText(input.featureId) || !nonEmptyText(input.label)) throw new TypeError('Feature data contract id, featureId, and label are required.');
  if (!Number.isInteger(input.version) || input.version < 1) throw new TypeError('Feature data contract version must be a positive integer.');
  const inputPorts = input.inputPorts.map((port) => ({ ...port, direction: 'input' as const }));
  const outputPorts = input.outputPorts.map((port) => ({ ...port, direction: 'output' as const }));
  const portIds = [...inputPorts, ...outputPorts].map((port) => port.id);
  if (new Set(portIds).size !== portIds.length || portIds.some((id) => !nonEmptyText(id))) throw new TypeError(`Feature data contract ${input.id} contains missing or duplicate port ids.`);
  for (const port of [...inputPorts, ...outputPorts]) {
    if (!nonEmptyText(port.schema?.id) || !Number.isInteger(port.schema?.version) || port.schema.version < 1) throw new TypeError(`Port ${port.id} requires a versioned schema reference.`);
    if (!port.acceptedPacketKinds.length) throw new TypeError(`Port ${port.id} must declare at least one accepted packet kind.`);
    if (!port.sensitivity.allowed.length || !port.sensitivity.allowed.includes(port.sensitivity.default)) throw new TypeError(`Port ${port.id} has an invalid sensitivity contract.`);
    if (!Number.isFinite(port.freshness.maxAgeMs) || port.freshness.maxAgeMs < 0) throw new TypeError(`Port ${port.id} has an invalid freshness window.`);
  }
  const draft = { ...input, inputPorts, outputPorts };
  delete (draft as { contentHash?: string }).contentHash;
  return immutableDataPlaneValue({ ...draft, contentHash: input.contentHash || `fdc:${dataPlaneDigest(draft)}` }) as FeatureDataContract;
}

export function decideServerDataScope(
  input: ServerDataScopeEnvelopeInput,
  options: { readonly knownFeatureIds?: ReadonlySet<string>; readonly approvedAt?: string } = {},
): ServerDataScopeDecision {
  const reasons: DataQuarantineReason[] = [];
  const required = (path: string, value: unknown) => {
    if (!nonEmptyText(value)) reasons.push({ code: 'missing_required_scope_field', message: `${path} is required for governed server ingress.`, path, severity: 'error' });
  };
  required('workspaceId', input.workspaceId);
  required('sessionId', input.sessionId);
  required('sourceFeatureId', input.sourceFeatureId);
  required('sourcePortId', input.sourcePortId);
  required('packetSchema.id', input.packetSchema?.id);
  if (!Number.isInteger(input.packetSchema?.version) || Number(input.packetSchema?.version) < 1) reasons.push({ code: 'invalid_schema_version', message: 'packetSchema.version must be a positive integer.', path: 'packetSchema.version', severity: 'error' });
  if (!input.sensitivity || !SENSITIVITY_VALUES.has(input.sensitivity)) reasons.push({ code: 'missing_sensitivity', message: 'A recognized sensitivity decision is required.', path: 'sensitivity', severity: 'error' });
  if (!input.retention || !RETENTION_VALUES.has(input.retention)) reasons.push({ code: 'missing_retention', message: 'A recognized retention decision is required.', path: 'retention', severity: 'error' });
  if (!input.deletionPolicy || !DELETION_VALUES.has(input.deletionPolicy)) reasons.push({ code: 'missing_deletion_policy', message: 'A recognized deletion policy is required.', path: 'deletionPolicy', severity: 'error' });
  if (!Number.isInteger(input.policyVersion) || Number(input.policyVersion) < 1) reasons.push({ code: 'missing_policy_version', message: 'policyVersion must identify the policy used for this decision.', path: 'policyVersion', severity: 'error' });
  if (!Array.isArray(input.allowedConsumerFeatureIds) || !input.allowedConsumerFeatureIds.length || input.allowedConsumerFeatureIds.some((id) => !nonEmptyText(id))) reasons.push({ code: 'missing_allowed_consumers', message: 'At least one explicit consumer feature is required.', path: 'allowedConsumerFeatureIds', severity: 'error' });
  if (options.knownFeatureIds && input.sourceFeatureId && !options.knownFeatureIds.has(input.sourceFeatureId)) reasons.push({ code: 'unknown_source_feature', message: `Feature ${input.sourceFeatureId} is not registered.`, path: 'sourceFeatureId', severity: 'error' });
  if (options.knownFeatureIds) {
    (input.allowedConsumerFeatureIds || []).forEach((featureId, index) => {
      if (!options.knownFeatureIds!.has(featureId)) reasons.push({ code: 'unknown_consumer_feature', message: `Feature ${featureId} is not registered.`, path: `allowedConsumerFeatureIds.${index}`, severity: 'error' });
    });
  }
  if (!Array.isArray(input.provenance) || !input.provenance.length) {
    reasons.push({ code: 'missing_provenance', message: 'At least one provenance record is required.', path: 'provenance', severity: 'error' });
  } else {
    input.provenance.forEach((record, index) => {
      if (!nonEmptyText(record.sourceFeatureId) || !nonEmptyText(record.sourcePortId) || !record.method || !isoTimestamp(record.capturedAt)) {
        reasons.push({ code: 'invalid_provenance', message: 'Provenance requires source feature, source port, method, and an ISO timestamp.', path: `provenance.${index}`, severity: 'error' });
      }
      if (typeof record.confidence !== 'undefined' && (!Number.isFinite(record.confidence) || record.confidence < 0 || record.confidence > 1)) reasons.push({ code: 'invalid_provenance_confidence', message: 'Provenance confidence must be between 0 and 1.', path: `provenance.${index}.confidence`, severity: 'error' });
    });
  }
  if (reasons.length) return immutableDataPlaneValue({ disposition: 'quarantined', reasons }) as ServerDataScopeDecision;

  const approvedAt = options.approvedAt || new Date().toISOString();
  if (!isoTimestamp(approvedAt)) throw new TypeError('approvedAt must be an ISO-compatible timestamp.');
  const normalized = {
    workspaceId: input.workspaceId!.trim(),
    sessionId: input.sessionId!.trim(),
    sourceFeatureId: input.sourceFeatureId!.trim(),
    sourcePortId: input.sourcePortId!.trim(),
    packetSchema: { ...input.packetSchema } as DataSchemaRef,
    sensitivity: input.sensitivity!,
    retention: input.retention!,
    deletionPolicy: input.deletionPolicy!,
    policyVersion: input.policyVersion!,
    allowedConsumerFeatureIds: Array.from(new Set(input.allowedConsumerFeatureIds!.map((id) => id.trim()))).sort(),
    provenance: input.provenance!.map((record) => ({ ...record } as DataPlaneProvenance)),
  };
  const envelope: ServerDataScopeEnvelope = {
    schema: 'gods-eye.server-data-scope',
    schemaVersion: 1,
    envelopeId: `scope:${dataPlaneDigest(normalized)}`,
    ...normalized,
    approvedAt,
  };
  return immutableDataPlaneValue({ disposition: 'accepted', envelope, reasons: [] }) as ServerDataScopeDecision;
}
