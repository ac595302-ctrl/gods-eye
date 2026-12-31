import type { AlcoSensitivity, AlcoSourceQuality } from './alcoMarket';

export const NEURAL_CONTEXT_SCHEMA_VERSION = 'neural-context/v1';

export type NeuralContextView = 'knowledge';
export type NeuralContextSensitivity = AlcoSensitivity | 'sensitive';

export interface NeuralContextAuthorization {
  authorizationId: string;
  actorId: string;
  workspaceId: string;
  sessionId: string;
  allowedViews: NeuralContextView[];
  allowedFeatureIds: string[];
  allowedInstrumentIds: string[];
  allowAllInstruments?: boolean;
  maxSensitivity: NeuralContextSensitivity;
  maxNodes: number;
  maxEdges: number;
  maxTokenBudget: number;
  includeRawSamples: boolean;
  expiresAt: string;
  issuedAt: string;
  provenance: Record<string, unknown>;
}

export interface NeuralContextRequest {
  workspaceId: string;
  view: NeuralContextView;
  selection?: {
    nodeIds?: string[];
    edgeIds?: string[];
    featureIds?: string[];
    instrumentIds?: string[];
    packetIds?: string[];
  };
  query?: string;
  filters?: Array<{ field: string; operator: string; value: unknown; policyId?: string }>;
  timeWindow?: { from?: string; to?: string };
  expansion?: { depth: number; relationTypes?: string[]; maxNodes: number; maxEdges: number };
  includeEvidence?: boolean;
  includeRawSamples?: boolean;
  includeVisualState?: boolean;
  tokenBudget: number;
}

export interface StructuredNeuralNode {
  id: string;
  kind: string;
  label: string;
  featureId: string;
  instrumentId?: string;
  sourceQuality?: AlcoSourceQuality;
  sensitivity?: NeuralContextSensitivity;
  data: Record<string, unknown>;
  provenance: Record<string, unknown>;
}

export interface StructuredNeuralEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  featureId: string;
  data: Record<string, unknown>;
  provenance: Record<string, unknown>;
}

export interface NeuralLineagePath {
  id: string;
  nodeIds: string[];
  edgeIds: string[];
  explanation: string;
}

export interface NeuralContextPacket {
  id: string;
  schemaVersion: string;
  graphRevision: number;
  marketRevision: number;
  workspaceId: string;
  view: NeuralContextView;
  selectedFeatureIds: string[];
  selectedInstrumentIds: string[];
  selectedNodes: StructuredNeuralNode[];
  selectedEdges: StructuredNeuralEdge[];
  lineagePaths: NeuralLineagePath[];
  packetRefs: string[];
  evidenceRefs: string[];
  sourceHealth: Array<Record<string, unknown>>;
  filterExplanations: Array<Record<string, unknown>>;
  observedEstimatedBreakdown: Partial<Record<AlcoSourceQuality, number>>;
  budgets: { tokenBudget: number; maxNodes: number; maxEdges: number; expansionDepth: number };
  digest: string;
  omissions: string[];
  provenance: Record<string, unknown>;
  createdAt: string;
}

export interface NeuralContextAuditEvent {
  id: string;
  authorizationId: string;
  actorId: string;
  workspaceId: string;
  sessionId: string;
  operation: string;
  requestDigest: string;
  packetId?: string | null;
  status: 'allowed' | 'denied' | 'failed';
  reason?: string | null;
  metrics: Record<string, unknown>;
  createdAt: string;
}

export interface NeuralContextComparison {
  leftPacketId: string;
  rightPacketId: string;
  addedNodeIds: string[];
  removedNodeIds: string[];
  addedEdgeIds: string[];
  removedEdgeIds: string[];
  changedNodeIds: string[];
  sourceQualityDelta: Partial<Record<AlcoSourceQuality, number>>;
}

export interface FeatureDataPacketProvider {
  featureId: string;
  query(request: NeuralContextRequest, authorization: NeuralContextAuthorization): Promise<NeuralContextPacket> | NeuralContextPacket;
}
