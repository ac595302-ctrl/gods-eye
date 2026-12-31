import type {
  DataPlaneJsonValue,
  DataQuarantineReason,
  DataSchemaRef,
  DataSensitivity,
  ServerDataScopeEnvelope,
} from './featureData';
import { dataPlaneDigest, immutableDataPlaneValue } from './featureData';

export type DataFlowDefinitionStatus = 'draft' | 'published' | 'paused' | 'retired';
export type DataFlowDeliveryMode = 'push' | 'pull' | 'scheduled' | 'manual';

export interface DataFlowPortReference {
  readonly featureId: string;
  readonly contractId: string;
  readonly contractVersion: number;
  readonly portId: string;
}

export interface DataFlowStreamDefinition {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly status: DataFlowDefinitionStatus;
  readonly source: DataFlowPortReference;
  readonly schema: DataSchemaRef;
  readonly packetKinds: readonly string[];
  readonly sensitivity: readonly DataSensitivity[];
  readonly maxAgeMs: number;
  readonly contentHash: string;
}

export interface DataFlowSubscriptionDefinition {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly status: DataFlowDefinitionStatus;
  readonly streamId: string;
  readonly streamVersion: number;
  readonly destination: DataFlowPortReference;
  readonly delivery: {
    readonly mode: DataFlowDeliveryMode;
    readonly schedule?: string;
    readonly maxBatchSize: number;
    readonly maxAttempts: number;
  };
  readonly filterId?: string;
  readonly filterVersion?: number;
  readonly recipeId?: string;
  readonly recipeVersion?: number;
  readonly requiredPermissionScopes: readonly string[];
  readonly contentHash: string;
}

export type DataFlowTransformOperation =
  | 'select'
  | 'rename'
  | 'normalize_text'
  | 'coerce'
  | 'derive'
  | 'redact'
  | 'deduplicate'
  | 'join';

export interface DataFlowTransformDefinition {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly status: DataFlowDefinitionStatus;
  readonly operation: DataFlowTransformOperation;
  readonly inputSchema: DataSchemaRef;
  readonly outputSchema: DataSchemaRef;
  readonly config: Readonly<Record<string, DataPlaneJsonValue>>;
  readonly contentHash: string;
}

export type DataFlowPacketStatus = 'created' | 'validated' | 'delivered' | 'failed' | 'quarantined';

/** Immutable record of one delivery attempt using exact definition versions. */
export interface DataFlowPacketInstance {
  readonly id: string;
  readonly packetId: string;
  readonly createdAt: string;
  readonly status: DataFlowPacketStatus;
  readonly stream: { readonly id: string; readonly version: number };
  readonly subscription: { readonly id: string; readonly version: number };
  readonly recipe?: { readonly id: string; readonly version: number };
  readonly filter?: { readonly id: string; readonly version: number };
  readonly source: DataFlowPortReference;
  readonly destination: DataFlowPortReference;
  readonly scopeEnvelopeId: string;
  readonly payloadDigest: string;
  readonly lineageRecordId: string;
}

export type DataLineageEdgeKind = 'emitted_by' | 'filtered_by' | 'transformed_by' | 'joined_with' | 'bound_to' | 'delivered_to' | 'quarantined_by';

export interface DataLineageEdge {
  readonly id: string;
  readonly kind: DataLineageEdgeKind;
  readonly from: string;
  readonly to: string;
  readonly definitionId?: string;
  readonly definitionVersion?: number;
  readonly recordedAt: string;
  readonly explanation?: string;
}

export interface DataLineageRecord {
  readonly id: string;
  readonly packetInstanceId: string;
  readonly scopeEnvelopeId: string;
  readonly recordedAt: string;
  readonly edges: readonly DataLineageEdge[];
  readonly contentHash: string;
}

export interface DataFlowQuarantineRecord {
  readonly id: string;
  readonly createdAt: string;
  readonly status: 'pending' | 'released' | 'discarded';
  readonly packetId?: string;
  readonly runId?: string;
  readonly sourceRecordId?: string;
  readonly definitionId?: string;
  readonly definitionVersion?: number;
  readonly scopeEnvelope?: ServerDataScopeEnvelope;
  readonly reasons: readonly DataQuarantineReason[];
  readonly payloadDigest?: string;
}

export interface DataFlowGraphNode {
  readonly id: string;
  readonly kind:
    | 'feature'
    | 'port'
    | 'stream'
    | 'subscription'
    | 'filter'
    | 'transform'
    | 'recipe'
    | 'policy_gate'
    | 'schema_validator'
    | 'packet_instance'
    | 'health'
    | 'quarantine';
  readonly label: string;
  readonly definitionId: string;
  readonly version: number;
}

export interface DataFlowGraphEdge {
  readonly id: string;
  readonly kind: 'publishes' | 'subscribes' | 'filters' | 'transforms' | 'governs' | 'validates' | 'delivers' | 'reports' | 'quarantines';
  readonly source: string;
  readonly target: string;
}

export interface DataFlowCompiledGraph {
  readonly id: string;
  readonly version: number;
  readonly createdAt: string;
  readonly nodes: readonly DataFlowGraphNode[];
  readonly edges: readonly DataFlowGraphEdge[];
  readonly contentHash: string;
}

function requiredText(value: string, path: string) {
  if (!value?.trim()) throw new TypeError(`${path} is required.`);
}

function positiveVersion(value: number, path: string) {
  if (!Number.isInteger(value) || value < 1) throw new TypeError(`${path} must be a positive integer.`);
}

function hashedDefinition<T extends { readonly id: string; readonly version: number; readonly contentHash?: string }>(input: T): T & { readonly contentHash: string } {
  requiredText(input.id, 'id');
  positiveVersion(input.version, 'version');
  const draft = { ...input } as T & { contentHash?: string };
  delete draft.contentHash;
  return immutableDataPlaneValue({ ...draft, contentHash: input.contentHash || `flow:${dataPlaneDigest(draft)}` }) as T & { readonly contentHash: string };
}

export function createDataFlowStream(input: Omit<DataFlowStreamDefinition, 'contentHash'> & { readonly contentHash?: string }): DataFlowStreamDefinition {
  requiredText(input.label, 'label');
  if (!input.packetKinds.length || !input.sensitivity.length) throw new TypeError('A stream requires packet kinds and sensitivity levels.');
  if (!Number.isFinite(input.maxAgeMs) || input.maxAgeMs < 0) throw new TypeError('maxAgeMs must be a non-negative number.');
  return hashedDefinition(input);
}

export function createDataFlowSubscription(input: Omit<DataFlowSubscriptionDefinition, 'contentHash'> & { readonly contentHash?: string }): DataFlowSubscriptionDefinition {
  requiredText(input.label, 'label');
  positiveVersion(input.streamVersion, 'streamVersion');
  if (!Number.isInteger(input.delivery.maxBatchSize) || input.delivery.maxBatchSize < 1) throw new TypeError('delivery.maxBatchSize must be positive.');
  if (!Number.isInteger(input.delivery.maxAttempts) || input.delivery.maxAttempts < 1) throw new TypeError('delivery.maxAttempts must be positive.');
  if (input.delivery.mode === 'scheduled' && !input.delivery.schedule?.trim()) throw new TypeError('Scheduled delivery requires a schedule.');
  if (Boolean(input.filterId) !== Boolean(input.filterVersion)) throw new TypeError('filterId and filterVersion must be supplied together.');
  if (Boolean(input.recipeId) !== Boolean(input.recipeVersion)) throw new TypeError('recipeId and recipeVersion must be supplied together.');
  return hashedDefinition(input);
}

export function createDataLineageRecord(input: Omit<DataLineageRecord, 'contentHash'> & { readonly contentHash?: string }): DataLineageRecord {
  requiredText(input.id, 'id');
  requiredText(input.packetInstanceId, 'packetInstanceId');
  const edgeIds = input.edges.map((edge) => edge.id);
  if (new Set(edgeIds).size !== edgeIds.length) throw new TypeError('Lineage edge ids must be unique.');
  const draft = { ...input } as Omit<DataLineageRecord, 'contentHash'> & { contentHash?: string };
  delete draft.contentHash;
  return immutableDataPlaneValue({ ...draft, contentHash: input.contentHash || `lineage:${dataPlaneDigest(draft)}` }) as DataLineageRecord;
}

export function createDataFlowQuarantineRecord(input: Omit<DataFlowQuarantineRecord, 'id'> & { readonly id?: string }): DataFlowQuarantineRecord {
  if (!input.reasons.length) throw new TypeError('Quarantine records require at least one reason.');
  const normalized = { ...input, id: input.id || `quarantine:${dataPlaneDigest(input)}` };
  return immutableDataPlaneValue(normalized) as DataFlowQuarantineRecord;
}
