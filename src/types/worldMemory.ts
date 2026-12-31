import type {MemoryGraphSelection} from '../shared/memoryGraphSelection';
import type { WorldMemoryOriginClass, WorldMemoryProjectionPolicy } from '../features/unified-memory/runtime/worldMemoryWritePolicy';
import type { WorldMemoryReadPolicyProfile } from '../features/unified-memory/runtime/worldMemoryReadPolicy';

export type WorldMemorySourceKind =
  | 'manual_packet'
  | 'app_data'
  | 'blackboard'
  | 'intel_run'
  | 'notepad'
  | 'file_import'
  | 'browser_capture'
  | 'feed_item'
  | 'geo_location'
  | 'market_context'
  | 'legacy_agent_memory'
  | 'entity_record'
  | 'dataset_import'
  | 'session_event'
  | 'flash_wire'
  | 'world_model_seed';

export type WorldMemorySensitivity = 'public' | 'internal' | 'sensitive' | 'restricted';
export type WorldMemoryEncryptionState = 'encrypted' | 'plaintext';
/** 'none': the legacy 384-d lane is retired (F-002). New chunks carry no
 * token-hash or unversioned vector; meaning search uses the versioned embedding
 * space. The other values describe rows written before retirement. */
export type WorldMemoryEmbeddingMethod = 'none' | 'sqlite_vec_external' | 'external_embedding' | 'local_hash_fallback';

export interface WorldMemoryPolicyEnvelope {
  version: 1;
  scope: string;
  sensitivity: WorldMemorySensitivity;
  retention: 'session' | '30_days' | '1_year' | 'indefinite';
  allowedApplications: string[];
  exportPolicy: 'allowed' | 'restricted' | 'prohibited';
  modelProcessing: 'allowed' | 'local_only' | 'prohibited';
  piiClassification: 'none' | 'possible' | 'confirmed' | 'unknown';
  jurisdiction?: string | null;
  /** Absolute end of the source's retention. A copy keeps its parent's expiry
   * instead of restarting the retention clock (F-043/F-076). */
  expiresAt?: string | null;
  approvedAt: string;
  approvedBy: 'server_policy_v1';
}

export type WorldMemoryObjectKind =
  | 'entity'
  | 'event'
  | 'location'
  | 'identifier'
  | 'source'
  | 'evidence'
  | 'claim'
  | 'hypothesis'
  | 'contradiction'
  | 'agent'
  | 'task'
  | 'investigation_run'
  | 'dataset';

export type WorldMemoryConfidenceTargetType = 'object' | 'relation';
export type WorldMemoryConfidenceMode = 'shadow' | 'active';
export type WorldMemoryConfidenceContributionType =
  | 'legacy_baseline'
  | 'source_support'
  | 'source_contradiction'
  | 'extraction'
  | 'identity_resolution'
  | 'relationship_support'
  | 'source_reliability'
  | 'operator_review';

export interface WorldMemoryConfidenceContributionInput {
  id?: string;
  targetType: WorldMemoryConfidenceTargetType;
  targetId: string;
  sourceId?: string | null;
  dependencyGroupKey?: string;
  dependencyGroupType?: string;
  contributionType: WorldMemoryConfidenceContributionType;
  direction?: 1 | -1;
  weight?: number;
  extractionScore?: number;
  identityResolutionScore?: number;
  relationshipSupportScore?: number;
  sourceReliabilityScore?: number;
  evidenceHash?: string;
  metadata?: Record<string, unknown>;
  isActive?: boolean;
}

export interface WorldMemoryConfidenceContribution
  extends Omit<
    WorldMemoryConfidenceContributionInput,
    'id' | 'sourceId' | 'dependencyGroupKey' | 'dependencyGroupType'
  > {
  id: string;
  sourceId?: string | null;
  dependencyGroupId: string;
  dependencyGroupKey: string;
  dependencyGroupType: string;
  direction: 1 | -1;
  weight: number;
  extractionScore: number;
  identityResolutionScore: number;
  relationshipSupportScore: number;
  sourceReliabilityScore: number;
  evidenceHash: string;
  metadata: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorldMemoryConfidenceScorecard {
  targetType: WorldMemoryConfidenceTargetType;
  targetId: string;
  finalConfidence: number;
  extractionScore: number;
  identityResolutionScore: number;
  relationshipSupportScore: number;
  sourceReliabilityScore: number;
  independentDependencyGroups: number;
  supportingEvidenceCount: number;
  contradictingEvidenceCount: number;
  contributionCount: number;
  aggregateMethod: 'dependency-group-evidence-v1';
  calibratedProbability: false;
  computedAt: string;
}

export interface WorldMemoryObject {
  id: string;
  canonicalKey: string;
  kind: WorldMemoryObjectKind;
  subtype: string;
  displayLabel: string;
  normalizedLabel: string;
  description: string;
  aliases: string[];
  identifiers: Record<string, string>;
  metadata: Record<string, unknown>;
  epistemicClass: string;
  quarantineStatus: string;
  projectId?: string | null;
  datasetId?: string | null;
  sensitivity: WorldMemorySensitivity;
  confidence: number;
  computedConfidence?: number | null;
  confidenceScorecard?: WorldMemoryConfidenceScorecard | null;
  confidenceMode: WorldMemoryConfidenceMode;
  calibratedProbability: false;
  reviewStatus: 'unreviewed' | 'verified' | 'rejected' | 'merged';
  sourceCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  deletedReason?: string | null;
  revision: number;
}

export interface WorldMemoryObjectSource {
  objectId: string;
  sourceId: string;
  localReference?: string | null;
  localReferences?: string[];
  role: 'described_by' | 'mentioned_by' | 'supported_by' | 'reported_by' | 'derived_from' | 'manually_created';
  confidence: number;
  extractionMethod: string;
  provenance: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface WorldMemoryRelation {
  id: string;
  relationKey: string;
  sourceObjectId: string;
  targetObjectId: string;
  relationType: string;
  direction: 'directed' | 'symmetric';
  label: string;
  description: string;
  confidence: number;
  computedConfidence?: number | null;
  confidenceScorecard?: WorldMemoryConfidenceScorecard | null;
  confidenceMode: WorldMemoryConfidenceMode;
  calibratedProbability: false;
  status: 'draft' | 'verified' | 'rejected';
  evidence: Array<Record<string, unknown>>;
  originSourceId?: string | null;
  metadata: Record<string, unknown>;
  epistemicStatus: string;
  validationStatus: string;
  quarantineStatus: string;
  /** Present on hierarchy edges only (docs/UNIFIED_MEMORY_HIERARCHY_2026-11-27.md): source = child, target = parent. */
  hierarchy?: { scheme: string; validFrom: string | null; validTo: string | null };
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  deletedReason?: string | null;
  revision: number;
}

export interface WorldMemoryCatalogResult {
  /** Optional bounded equality side lane, not part of the cursor page. */
  exactMatches?: WorldMemoryObject[];
  objects: WorldMemoryObject[];
  total: number;
  hasMore: boolean;
  relations: WorldMemoryRelation[];
  /** True when this bounded catalog read omitted further incident relations. */
  relationsHasMore?: boolean;
  graphRevision: number;
  policyProfile: WorldMemoryReadPolicyProfile;
  policyFingerprint: string;
}

export type NeuralAnalysisClaimClassification = 'observed' | 'inference' | 'hypothesis' | 'limitation';
export type NeuralAnalysisReferenceKind = 'node' | 'relation';

export interface NeuralAnalysisAliasPacket {
  schemaVersion: 2;
  graphRevision: number;
  graphFingerprint: string;
  policyFingerprint: string;
  nodes: Array<{
    alias: string;
    canonicalId: string;
    label: string;
    type: string;
    description: string;
    degree: number;
  }>;
  relations: Array<{
    alias: string;
    canonicalId: string;
    sourceAlias: string;
    targetAlias: string;
    label: string;
    /** Supplied assessment only; missing is unknown, never a layout-weight default. */
    confidence?: number;
  }>;
}

export interface NeuralAnalysisClaim {
  id: string;
  classification: NeuralAnalysisClaimClassification;
  text: string;
  confidence: number;
  references: string[];
}

export interface NeuralAnalysisRelationProposal {
  sourceAlias: string;
  targetAlias: string;
  relation: string;
  confidence: number;
  rationale: string;
}

export interface NeuralAnalysisResolvedRelationProposal extends NeuralAnalysisRelationProposal {
  sourceId: string;
  targetId: string;
}

export interface NeuralAnalysisReference {
  alias: string;
  kind: NeuralAnalysisReferenceKind;
  canonicalId: string;
  label: string;
}

export interface NeuralAnalysisReportV2 {
  schemaVersion: 2;
  graphRevision: number;
  graphFingerprint: string;
  policyFingerprint: string;
  executiveSummary: string;
  claims: NeuralAnalysisClaim[];
  proposedRelations: NeuralAnalysisRelationProposal[];
  limitations: string[];
  references: NeuralAnalysisReference[];
}

export interface NeuralAnalysisValidatedReport {
  report: NeuralAnalysisReportV2;
  resolvedProposals: NeuralAnalysisResolvedRelationProposal[];
}

export interface WorldMemoryAnalysisArtifact {
  id: string;
  workspaceId: string;
  scope: string;
  view: string;
  objective: string;
  graphRevision: number;
  graphFingerprint: string;
  provider: string;
  model: string;
  status: 'running' | 'succeeded' | 'failed';
  summaryMarkdown: string;
  visibleReasoningSummary: string;
  structuredReport?: NeuralAnalysisReportV2 | null;
  metrics: Record<string, unknown>;
  error?: Record<string, unknown> | null;
  supersedesId?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  staleAt?: string | null;
}

export interface LegacyEntityMigrationReport {
  runId: string;
  fingerprint: string;
  entityCount: number;
  relationCount: number;
  createdObjects: number;
  matchedObjects: number;
  createdRelations: number;
  matchedRelations: number;
  orphanRelationIds: string[];
  completedAt: string;
}

export interface WorldMemoryInputChunk {
  id?: string;
  text: string;
  title?: string;
  embedding?: number[];
  metadata?: Record<string, unknown>;
}

export interface WorldMemoryIngestRequest {
  id?: string;
  title: string;
  sourceApp: string;
  sourceKind: WorldMemorySourceKind;
  scopeKey?: string | null;
  projectId?: string | null;
  datasetId?: string | null;
  sensitivity?: WorldMemorySensitivity;
  text?: string;
  chunks?: WorldMemoryInputChunk[];
  tags?: string[];
  labels?: string[];
  entities?: string[];
  metadata?: Record<string, unknown>;
  policy?: Partial<Omit<WorldMemoryPolicyEnvelope, 'version' | 'approvedAt' | 'approvedBy'>>;
  createdAt?: string;
}

export interface WorldMemorySource {
  id: string;
  title: string;
  sourceApp: string;
  sourceKind: WorldMemorySourceKind;
  scopeKey: string;
  projectId?: string | null;
  datasetId?: string | null;
  sensitivity: WorldMemorySensitivity;
  encryptionState: WorldMemoryEncryptionState;
  contentHash: string;
  byteSize: number;
  chunkCount: number;
  nodeCount: number;
  edgeCount: number;
  tags: string[];
  labels: string[];
  metadata: Record<string, unknown>;
  originClass: WorldMemoryOriginClass | 'legacy';
  projectionPolicy: WorldMemoryProjectionPolicy | 'legacy_compat';
  quarantineStatus: string;
  quarantineReason?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  deletedReason?: string | null;
}

export interface WorldMemoryDataset {
  id: string;
  name: string;
  description?: string | null;
  projectId?: string | null;
  sensitivity: WorldMemorySensitivity;
  tags: string[];
  labels: string[];
  metadata: Record<string, unknown>;
  sourceCount: number;
  byteSize: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  deletedReason?: string | null;
}

export interface WorldMemoryChunk {
  id: string;
  sourceId: string;
  chunkIndex: number;
  title?: string | null;
  preview: string;
  text?: string;
  contentHash: string;
  tokenCount: number;
  embeddingMethod: WorldMemoryEmbeddingMethod;
  embeddingDimensions: number;
  vectorRowid?: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface WorldMemoryNode {
  id: string;
  sourceId: string;
  nodeKey: string;
  label: string;
  kind:
    | 'source'
    | 'chunk'
    | 'entity'
    | 'tag'
    | 'app'
    | 'scope'
    | 'project'
    | 'domain'
    | 'strategy'
    | 'claim_type'
    | 'framework'
    | 'event'
    | 'location'
    | 'identifier'
    | 'claim'
    | 'evidence'
    | 'hypothesis'
    | 'contradiction'
    | 'agent'
    | 'task'
    | 'investigation_run'
    | 'dataset';
  weight: number;
  metadata?: Record<string, unknown>;
}

export interface WorldMemoryEdge {
  id: string;
  sourceId: string;
  sourceNodeKey: string;
  targetNodeKey: string;
  relation:
    | 'contains'
    | 'mentions'
    | 'tagged_with'
    | 'refers_to'
    | 'from_app'
    | 'in_scope'
    | 'in_project'
    | 'co_occurs_with'
    | 'supports_strategy'
    | 'uses_framework'
    | 'in_dataset'
    | 'describes_event'
    | 'same_event_as'
    | 'shares_entity'
    | 'shares_location'
    | 'located_at'
    | 'linked_to'
    | 'has_identifier'
    | 'has_pin'
    | 'nearby'
    | 'visual_affinity'
    | 'reports_on'
    | 'participates_in'
    | 'acts_on'
    | 'precedes'
    | 'causes'
    | 'caused_by'
    | 'contributes_to'
    | 'results_in'
    | 'enables'
    | 'prevents'
    | 'mitigates'
    | 'moves_from'
    | 'moves_to'
    | 'supplies'
    | 'depends_on'
    | 'operates'
    | 'owns'
    | 'controls'
    | 'stored_at'
    | 'transited'
    | 'scheduled_for'
    | 'delayed_by'
    | 'disrupted_by'
    | 'derived_from'
    | 'supported_by'
    | 'supports'
    | 'contradicts'
    | 'produced_by'
    | 'assigned_to'
    | 'part_of_run'
    | 'cites';
  weight: number;
  metadata?: Record<string, unknown>;
}

export type WorldMemoryGraphIntegrity = 'healthy' | 'sparse' | 'degraded' | 'empty';

export interface WorldMemoryGraphDiagnostics {
  integrity: WorldMemoryGraphIntegrity;
  countsExact: boolean;
  includeInfrastructure: boolean;
  sourceCount: number;
  totalCandidateNodes: number;
  totalEligibleNodes: number;
  returnedNodes: number;
  totalCandidateEdges: number;
  returnedEdges: number;
  orphanNodeCount: number;
  rejectedInvalidLabelCount: number;
  kindCounts: Partial<Record<WorldMemoryNode['kind'], number>>;
  policyProfile?: WorldMemoryReadPolicyProfile;
  policyFingerprint?: string;
}

export interface WorldMemoryGraphResult {
  nodes: WorldMemoryNode[];
  edges: WorldMemoryEdge[];
  offset: number;
  nextOffset?: number;
  totalEligible: number;
  hasMore: boolean;
  truncated: boolean;
  diagnostics: WorldMemoryGraphDiagnostics;
}

export interface WorldMemoryGraphQueryV2 {
  provenance?: import("../shared/memoryProvenance").MemoryProvenanceFilter;
  selections?: MemoryGraphSelection[];
  /** Exact canonical seeds, never label-based identity merging. */
  objectIds?: string[];
  query?: string;
  sourceIds?: string[];
  projectId?: string;
  sourceApp?: string;
  limit?: number;
  cursor?: string;
  includeInfrastructure?: boolean;
  policyProfile?: WorldMemoryReadPolicyProfile;
}

export interface WorldMemoryGraphPageV2 {
  connectionsIncomplete?: boolean;
  /** Policy-cleared incident assertions; clients render only loaded endpoint pairs. */
  incidentEdges?: WorldMemoryEdge[];
  graphRevision: number;
  queryFingerprint: string;
  policyFingerprint: string;
  cursor?: string;
  seedNodes: WorldMemoryNode[];
  contextNodes: WorldMemoryNode[];
  edges: WorldMemoryEdge[];
  evidenceOnlyRecords: WorldMemoryNode[];
  counts: {
    totalMatchingSeeds: number | null;
    returnedSeeds: number;
    returnedContext: number;
    returnedNodes: number;
    returnedEdges: number;
    remainingSeeds: number | null;
    hasMore: boolean;
    supportingSources: number;
    seedClassificationExact: boolean;
  };
  quality: {
    dataQuality: 'healthy' | 'warning' | 'degraded';
    connectivity: 'connected' | 'sparse' | 'disconnected' | 'empty';
    reviewCoverage: number;
    unresolvedEndpointCount: number;
    quarantinedCount: number;
    candidateCount: number;
  };
  diagnostics: WorldMemoryGraphDiagnostics;
}

export interface WorldMemoryIngestResult {
  source: WorldMemorySource;
  chunks: Array<Omit<WorldMemoryChunk, 'text'>>;
  nodes: WorldMemoryNode[];
  edges: WorldMemoryEdge[];
  vectorIndexed: boolean;
}

export const WORLD_MEMORY_DELIVERY_IDENTITY_VERSION = 1 as const;

export type WorldMemoryIngressOutcome =
  | 'created'
  | 'reused'
  | 'updated'
  | 'stale'
  | 'rejected'
  | 'retryable'
  | 'failed'
  | 'revoked'
  | 'superseded';

/**
 * Semantic identity for one World Memory delivery. This identifies the
 * source revision being admitted, not a canonical object or a transport
 * request. Request ids, retries, tab ids, and timestamps are deliberately not
 * part of this identity.
 */
export interface WorldMemoryDeliveryIdentity {
  schemaVersion: typeof WORLD_MEMORY_DELIVERY_IDENTITY_VERSION;
  sourceId: string;
  contentRevision: string;
  policyRevision: string;
  producerId: string;
  originClass: WorldMemoryOriginClass;
  projectionPolicy: WorldMemoryProjectionPolicy;
  sourceRevision?: string | null;
  sourceRevisionNumber?: number | null;
  generation: number;
  deliveryKey: string;
}

export interface WorldMemoryIngressEnvelopeV2 {
  schemaVersion: 2;
  idempotencyKey: string;
  producerId: string;
  originClass: WorldMemoryOriginClass;
  requestedProjectionPolicy?: WorldMemoryProjectionPolicy;
  delivery?: WorldMemoryDeliveryIdentity;
  packet: WorldMemoryIngestRequest;
}

export interface WorldMemoryWriteEffectCounts {
  sources: number;
  candidateObjects: number;
  candidateRelations: number;
}

export interface WorldMemoryIngressReceipt {
  id: string;
  idempotencyKey: string;
  contentHash: string;
  deliveryKey: string | null;
  sourceId: string | null;
  contentRevision: string | null;
  policyRevision: string | null;
  sourceRevision: string | null;
  sourceRevisionNumber: number | null;
  generation: number;
  outcome: WorldMemoryIngressOutcome;
  attemptCount: number;
  producerId: string;
  originClass: WorldMemoryOriginClass;
  projectionPolicy: WorldMemoryProjectionPolicy;
  status: 'processing' | 'completed' | 'failed';
  sourceIds: string[];
  effectCounts: WorldMemoryWriteEffectCounts;
  error?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorldMemoryIngressResponseV2 {
  replayed: boolean;
  receipt: WorldMemoryIngressReceipt;
  outcome?: WorldMemoryIngressOutcome;
  result?: WorldMemoryIngestResult;
}

export interface WorldMemoryPromotionObjectInput {
  clientRef: string;
  localReference?: string;
  object: Partial<WorldMemoryObject> & Pick<WorldMemoryObject, 'kind' | 'displayLabel'>;
}

export interface WorldMemoryPromotionRelationInput {
  clientRef: string;
  sourceRef: string;
  targetRef: string;
  relation: Partial<WorldMemoryRelation> & Pick<WorldMemoryRelation, 'relationType'>;
}

export interface WorldMemoryPromotionBatchRequest {
  idempotencyKey: string;
  producerId: 'library-source-project' | 'research-retention-project' | 'stock-workspace-project' | 'stock-filings-project' | 'stock-earnings-project' | 'global-feed-video-project' | 'sports-desk-project' | 'global-feed-social-project' | 'global-feed-radio-project' | 'cyber-indicator-project' | 'investigation-project' | 'world-dataset-project' | 'live-dataset-graph-project' | 'analytics-import-review' | 'entity-staging-review' | 'canonical-news-promote' | 'canonical-news-auto-promote' | 'canonical-news-actor-project' | 'reader-entity-project';
  expectedGraphRevision?: number;
  originSourceId?: string;
  objects: WorldMemoryPromotionObjectInput[];
  relations: WorldMemoryPromotionRelationInput[];
}

export interface WorldMemoryRelationCandidate {
  id: string;
  clientRef: string;
  sourceObjectId: string;
  targetObjectId: string;
  requestedRelationType: string;
  validationReason: string;
  status: 'review';
}

export interface WorldMemoryPromotionBatchResult {
  replayed: boolean;
  batchId: string;
  graphRevision: number;
  objects: Array<{ clientRef: string; object: WorldMemoryObject }>;
  relations: Array<{ clientRef: string; relation: WorldMemoryRelation }>;
  relationCandidates: WorldMemoryRelationCandidate[];
}

export interface WorldMemoryIdentityCandidate {
  id: string;
  leftObjectId: string;
  rightObjectId: string;
  leftLabel: string;
  rightLabel: string;
  leftType: string;
  rightType: string;
  /** Short record descriptions for record-level candidates (review context only). */
  leftSummary?: string;
  rightSummary?: string;
  leftCanonicalKey?: string;
  rightCanonicalKey?: string;
  leftRevision?: number;
  rightRevision?: number;
  blockingMethod: string;
  features: Record<string, unknown>;
  candidateScore: number;
  scoreModelVersion: string;
  status: string;
  calibratedProbability: false;
  createdAt: string;
  updatedAt: string;
}

export interface WorldMemoryIdentityCandidatePage {
  candidates: WorldMemoryIdentityCandidate[];
  total: number;
  hasNext: boolean;
  nextCursor: string | null;
}

export interface WorldMemoryVectorStatus {
  sqliteVecAvailable: boolean;
  sqliteVecVersion?: string | null;
  embeddingDimensions: number;
  indexName: string;
  fallbackReason?: string | null;
}

export interface WorldMemoryStatus {
  enabled: boolean;
  storageRoot: string;
  encryptionState: WorldMemoryEncryptionState;
  keySource: 'environment' | 'generated_local_dev_key' | 'unavailable';
  vector: WorldMemoryVectorStatus;
  sourceCount: number;
  deletedSourceCount?: number;
  datasetCount?: number;
  chunkCount: number;
  nodeCount: number;
  edgeCount: number;
  objectCount: number;
  relationCount: number;
  graphRevision: number;
}

export interface WorldMemoryBundle {
  version: 1;
  exportedAt: string;
  datasets?: WorldMemoryDataset[];
  sources: WorldMemorySource[];
  chunks: Array<Omit<WorldMemoryChunk, 'text'> & { text?: string }>;
  nodes: WorldMemoryNode[];
  edges: WorldMemoryEdge[];
}

export interface WorldMemorySourceListResult {
  sources: WorldMemorySource[];
  total: number;
}

export interface WorldMemoryStoragePreparation {
  storageRoot: string;
  inboxDir: string;
  processedDir: string;
  rawDir: string;
  wikiDir: string;
  promptsDir: string;
  exportsDir: string;
  bundlesDir: string;
  manifestsDir: string;
  manifestPath: string;
  readmePath: string;
  archivistPromptPath?: string;
  preparedAt: string;
}

export interface WorldMemoryInboxImportResult {
  storageRoot: string;
  inboxDir: string;
  processedDir: string;
  scanned: number;
  importedSources: number;
  importedDatasets: number;
  skipped: Array<{ file: string; reason: string }>;
  importedFiles: Array<{ file: string; sourceIds: string[]; datasetIds: string[]; byteSize: number }>;
  importedAt: string;
}
