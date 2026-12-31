export type HarnessId = string;
export type HarnessIsoDate = string;

export type AlcoHarnessMode = 'standard' | 'deep_think' | 'custom';
export type WorkflowObedience = 'strict' | 'guided' | 'adaptive';
export type HarnessTurnRoute = 'conversation' | 'direct' | 'adaptive' | 'workflow';
export type HarnessRunStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'awaiting_approval'
  | 'blocked'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export type HarnessNodeStatus =
  | 'queued'
  | 'running'
  | 'awaiting_effect'
  | 'sleeping'
  | 'planning'
  | 'awaiting_approval'
  | 'awaiting_child'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type HarnessNodeKind =
  | 'agent'
  | 'tool_action'
  | 'app_read'
  | 'app_write'
  | 'router'
  | 'condition'
  | 'parallel'
  | 'join'
  | 'loop'
  | 'timer'
  | 'planning'
  | 'approval'
  | 'spawn'
  | 'team_coordinator'
  | 'verifier'
  | 'state_commit'
  | 'state_audit'
  | 'artifact_writer'
  | 'synthesizer'
  | 'completion_gate'
  | 'final_publisher'
  | 'subworkflow'
  | 'stage_transition';

export type HarnessBindingKind =
  | 'tool_grant'
  | 'app_capability'
  | 'data_scope'
  | 'memory_scope'
  | 'world_model_expert'
  | 'skill'
  | 'model_policy'
  | 'permission_policy'
  | 'budget_policy'
  | 'output_contract';

export type HarnessResourceKind =
  | 'investigation_state'
  | 'evidence_library'
  | 'artifact_store'
  | 'session_context'
  | 'team_board';

export type HarnessEffectKind =
  | 'model.invoke'
  | 'tool.invoke'
  | 'feature.read'
  | 'feature.write'
  | 'state.audit'
  | 'artifact.write'
  | 'child.start';

export interface HarnessModePolicy {
  mode: AlcoHarnessMode;
  maxThinking: boolean;
  reasoningEffort: 'fast' | 'balanced' | 'deep' | 'maximum';
  maximumModelTurns: number;
  maximumWorkers: number;
  maximumRecursionDepth: number;
  maximumParallelism: number;
  verification: 'risk_based' | 'standard' | 'adversarial';
  curiosity: {
    breadth: number;
    depth: number;
    noveltyTarget: number;
    sourceDiversity: number;
    contradictionSeeking: number;
    crossLanguage: boolean;
    unknownUnknownExploration: boolean;
  };
  visibleSearchLimit: number | null;
  hostEmergency: {
    maximumModelCalls: number;
    maximumToolCalls: number;
    maximumSearches: number;
    maximumWorkers: number;
    maximumRuntimeMs: number;
  };
}

export interface HarnessPermissionPolicySnapshot {
  id: string;
  grantedScopes: string[];
  deniedScopes: string[];
  approvalRequiredScopes: string[];
  dangerousSkipConfirmations: boolean;
  dangerousSkipExclusions: string[];
  importedWorkflow: boolean;
  personalMemoryEnabled: boolean;
  externalWritesEnabled: boolean;
}

export interface HarnessTurnRequest {
  sessionId?: HarnessId;
  message: string;
  mode?: AlcoHarnessMode;
  maxThinking?: boolean;
  obedience?: WorkflowObedience;
  modelRoute?: string;
  customWorkflowId?: HarnessId;
  featureContext?: Array<{
    featureId: string;
    selectionId?: string;
    packetId?: string;
    data?: unknown;
  }>;
  attachments?: Array<{
    id: HarnessId;
    kind: 'file' | 'image' | 'artifact' | 'app_packet' | 'text';
    title: string;
    contentLocation?: string;
    mimeType?: string;
  }>;
  memory?: {
    autoMemory?: boolean;
    embeddedSelf?: boolean;
    allowedScopes?: string[];
    allowedFolders?: string[];
  };
  permissions?: string[];
}

export interface HarnessTurnRecord {
  id: HarnessId;
  sessionId: HarnessId;
  userMessage: string;
  route: HarnessTurnRoute;
  routeReason: string;
  mode: AlcoHarnessMode;
  maxThinking: boolean;
  status: 'received' | 'running' | 'awaiting_user' | 'completed' | 'failed' | 'cancelled';
  runId?: HarnessId;
  answerArtifactId?: HarnessId;
  createdAt: HarnessIsoDate;
  updatedAt: HarnessIsoDate;
}

export interface HarnessSessionRecord {
  id: HarnessId;
  title: string;
  projectId?: string;
  activeMode: AlcoHarnessMode;
  maxThinking: boolean;
  createdAt: HarnessIsoDate;
  updatedAt: HarnessIsoDate;
}

export interface HarnessNodeDefinition {
  kind: HarnessNodeKind;
  displayName: string;
  category: 'intelligence' | 'action' | 'control' | 'state' | 'artifact';
  executor: 'model' | 'host' | 'effect' | 'suspension';
  description: string;
  suspendable: boolean;
  cancellable: boolean;
  defaultPermissionScopes: string[];
}

export interface HarnessBindingDefinition {
  kind: HarnessBindingKind;
  displayName: string;
  description: string;
}

export interface HarnessResourceDefinition {
  kind: HarnessResourceKind;
  displayName: string;
  description: string;
}

export interface HarnessGraphNode {
  id: HarnessId;
  kind: HarnessNodeKind;
  label: string;
  config: Record<string, unknown>;
  temporary?: boolean;
  parentNodeId?: HarnessId;
  position?: { x: number; y: number };
}

export interface HarnessGraphEdge {
  id: HarnessId;
  source: HarnessId;
  target: HarnessId;
  kind: 'control' | 'success' | 'failure' | 'data' | 'state';
  condition?: Record<string, unknown>;
}

export interface HarnessRuntimeContext {
  modelRoute?: string;
  featureContext?: HarnessTurnRequest['featureContext'];
  attachments?: HarnessTurnRequest['attachments'];
  memory?: HarnessTurnRequest['memory'];
  permissions?: string[];
  customWorkflowId?: string;
  contextReceipt?: unknown;
  permissionPolicy?: HarnessPermissionPolicySnapshot;
  approvedEffectIds?: string[];
  importedWorkflow?: boolean;
  trustedWorkflow?: boolean;
  workflowVersion?: number;
  workflowContentHash?: string;
  recursionDepth?: number;
}

export interface HarnessRunRecord {
  id: HarnessId;
  turnId: HarnessId;
  sessionId: HarnessId;
  status: HarnessRunStatus;
  mode: AlcoHarnessMode;
  maxThinking: boolean;
  obedience: WorkflowObedience;
  runtimeRevision: number;
  graph: {
    nodes: HarnessGraphNode[];
    edges: HarnessGraphEdge[];
    entryNodeIds: HarnessId[];
    terminalNodeIds: HarnessId[];
  };
  policy: HarnessModePolicy;
  activeStageId?: string;
  stageHistory?: Array<{
    fromStageId?: string;
    toStageId: string;
    nodeId: string;
    at: HarnessIsoDate;
  }>;
  runtimeContext?: HarnessRuntimeContext;
  createdAt: HarnessIsoDate;
  updatedAt: HarnessIsoDate;
  completedAt?: HarnessIsoDate;
}

export interface HarnessNodeExecutionRecord {
  id: HarnessId;
  runId: HarnessId;
  nodeId: HarnessId;
  nodeKind: HarnessNodeKind;
  status: HarnessNodeStatus;
  attempt: number;
  input: unknown;
  output?: unknown;
  error?: string;
  selectedOutputPortIds: string[];
  startedAt: HarnessIsoDate;
  updatedAt: HarnessIsoDate;
  completedAt?: HarnessIsoDate;
}

export interface HarnessEffectRecord {
  id: HarnessId;
  runId: HarnessId;
  executionId: HarnessId;
  nodeId: HarnessId;
  kind: HarnessEffectKind;
  operation: string;
  status: 'pending' | 'leased' | 'completed' | 'failed' | 'cancelled';
  payload: unknown;
  result?: unknown;
  error?: string;
  permissionScopes: string[];
  idempotencyKey: string;
  leaseOwner?: string;
  leaseExpiresAt?: HarnessIsoDate;
  attempts: number;
  createdAt: HarnessIsoDate;
  updatedAt: HarnessIsoDate;
}

export type InvestigationRecordType =
  | 'note'
  | 'finding'
  | 'research_task'
  | 'decision'
  | 'entity'
  | 'claim'
  | 'relationship'
  | 'event'
  | 'hypothesis'
  | 'assumption'
  | 'contradiction'
  | 'theme'
  | 'expected_observation'
  | 'falsifier'
  | 'next_action'
  | 'search_pivot'
  | 'confidence_shift'
  | 'prediction'
  | 'stop_continue_assessment';

export type InvestigationRecordStatus =
  | 'proposed'
  | 'accepted'
  | 'challenged'
  | 'verified'
  | 'superseded'
  | 'rejected';

export interface InvestigationStateRecord {
  id: HarnessId;
  runId: HarnessId;
  type: InvestigationRecordType;
  status: InvestigationRecordStatus;
  title?: string;
  content: string;
  confidence?: number;
  evidenceRefs: string[];
  relatedRecordIds: string[];
  author: {
    kind: 'user' | 'alco' | 'agent' | 'tool' | 'host';
    id: string;
  };
  sourceNodeId?: HarnessId;
  sourceAgentId?: HarnessId;
  revision: number;
  createdAt: HarnessIsoDate;
  updatedAt: HarnessIsoDate;
}

export interface InvestigationStateDelta {
  proposedRecords?: Array<Omit<InvestigationStateRecord, 'id' | 'runId' | 'revision' | 'createdAt' | 'updatedAt'>>;
  statusChanges?: Array<{
    recordId: HarnessId;
    to: InvestigationRecordStatus;
    reason: string;
  }>;
  links?: Array<{
    leftRecordId: HarnessId;
    relationship: string;
    rightRecordId: HarnessId;
  }>;
}

export interface StateAuditRecord {
  id: HarnessId;
  runId: HarnessId;
  recordId: HarnessId;
  outcome: 'accepted' | 'accepted_with_warning' | 'challenged' | 'rejected' | 'competing_hypothesis';
  reasons: string[];
  verificationRequested: boolean;
  createdAt: HarnessIsoDate;
}

export interface HarnessAgentSpec {
  id?: HarnessId;
  name: string;
  mission: string;
  successCriteria: string[];
  parentAgentId?: HarnessId;
  teamId?: HarnessId;
  allowedCapabilities: string[];
  memoryScopes: string[];
  modelRoute?: string;
  maximumTurns: number;
  maximumChildren: number;
  outputContract: 'agent_handoff_v2' | 'user_answer_v1' | 'freeform';
  visibility: 'trace_only' | 'inspectable_chat';
  ephemeral: boolean;
}

export interface HarnessAgentRecord extends Required<Pick<HarnessAgentSpec,
  'name' | 'mission' | 'successCriteria' | 'allowedCapabilities' | 'memoryScopes' |
  'maximumTurns' | 'maximumChildren' | 'outputContract' | 'visibility' | 'ephemeral'>> {
  id: HarnessId;
  runId: HarnessId;
  parentAgentId?: HarnessId;
  teamId?: HarnessId;
  modelRoute?: string;
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  createdAt: HarnessIsoDate;
  updatedAt: HarnessIsoDate;
}

export interface HarnessAgentMessage {
  id: HarnessId;
  runId: HarnessId;
  agentId: HarnessId;
  senderKind: 'user' | 'alco' | 'agent' | 'host';
  senderId: string;
  recipientAgentId?: HarnessId;
  messageType: 'instruction' | 'peer_message' | 'steering' | 'finding' | 'challenge' | 'report' | 'completion';
  content: string;
  stateRecordIds: string[];
  createdAt: HarnessIsoDate;
}

export interface HarnessArtifactRecord {
  id: HarnessId;
  runId: HarnessId;
  turnId: HarnessId;
  kind: 'answer' | 'report' | 'file' | 'dataset' | 'graph' | 'map' | 'other';
  title: string;
  markdown?: string;
  payload?: unknown;
  citations: Array<{
    id: string;
    sourceId: string;
    url?: string;
    title?: string;
    claimIds?: string[];
  }>;
  limitations: string[];
  conflicts: string[];
  unansweredQuestions: string[];
  version: number;
  createdAt: HarnessIsoDate;
}

export interface HarnessAnswerCandidate {
  markdown: string;
  citations?: HarnessArtifactRecord['citations'];
  limitations?: string[];
  conflicts?: string[];
  unansweredQuestions?: string[];
  recommendedNextActions?: string[];
}

export type HarnessEventType =
  | 'session.created'
  | 'turn.created'
  | 'turn.routed'
  | 'run.created'
  | 'run.status_changed'
  | 'node.started'
  | 'node.awaiting_effect'
  | 'node.suspended'
  | 'node.completed'
  | 'node.failed'
  | 'effect.requested'
  | 'effect.leased'
  | 'effect.completed'
  | 'effect.failed'
  | 'agent.spawned'
  | 'agent.message'
  | 'agent.steered'
  | 'team.created'
  | 'state.proposed'
  | 'state.committed'
  | 'state.challenged'
  | 'graph.patched'
  | 'stage.transitioned'
  | 'context.receipt'
  | 'permission.decision'
  | 'artifact.created'
  | 'answer.published';

export interface HarnessEventRecord {
  id: HarnessId;
  runId?: HarnessId;
  turnId?: HarnessId;
  sequence: number;
  type: HarnessEventType;
  payload: unknown;
  createdAt: HarnessIsoDate;
}

export interface HarnessGraphPatch {
  id?: HarnessId;
  reason: string;
  requestedByAgentId?: HarnessId;
  addNodes?: HarnessGraphNode[];
  addEdges?: HarnessGraphEdge[];
  updateNodes?: HarnessGraphNode[];
  removeEdgeIds?: HarnessId[];
  disableNodeIds?: HarnessId[];
  temporary?: boolean;
}

export interface HarnessRunSnapshot {
  run: HarnessRunRecord;
  turn: HarnessTurnRecord;
  session: HarnessSessionRecord;
  executions: HarnessNodeExecutionRecord[];
  effects: HarnessEffectRecord[];
  agents: HarnessAgentRecord[];
  agentMessages: HarnessAgentMessage[];
  state: InvestigationStateRecord[];
  audits: StateAuditRecord[];
  artifacts: HarnessArtifactRecord[];
  events: HarnessEventRecord[];
}
