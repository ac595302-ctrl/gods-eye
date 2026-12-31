import type {
  IntelBudget,
  IntelRunMode,
  IntelStageId,
  InvestigationPlanTask,
} from './intelRuntime';

/**
 * Durable, provider-neutral V4.1 swarm authoring contract.
 *
 * The canvas is only an editor for this manifest. The runtime must validate and
 * compile the manifest before execution; arbitrary visual connections never grant
 * capabilities, data access, model upgrades, or additional budget.
 */
export const SWARM_SCHEMA_VERSION = '4.1' as const;
export type SwarmSchemaVersion = typeof SWARM_SCHEMA_VERSION;

export type SwarmPresetKind =
  | 'standard'
  | 'deep_think'
  | 'deep_think_extended'
  | 'v3_pro'
  | 'v4_preview'
  | 'compare_shadow'
  | 'custom';

export type SwarmNodeKind =
  | 'agent'
  | 'tool'
  | 'data_source'
  | 'router'
  | 'condition'
  | 'parallel_split'
  | 'join'
  | 'human_approval'
  | 'memory_read'
  | 'state_bus'
  | 'artifact_writer'
  | 'evaluator'
  | 'completion_gate'
  | 'final_answer'
  | 'timer'
  | 'planning'
  | 'stage_transition'
  | 'subworkflow';

export type SwarmPortDirection = 'input' | 'output';
export type SwarmPortDataType =
  | 'task'
  | 'requirement_ledger'
  | 'query_plan'
  | 'evidence'
  | 'claim_graph'
  | 'entity_graph'
  | 'timeline'
  | 'hypothesis'
  | 'meaning_state'
  | 'blackboard_state'
  | 'jepa_state'
  | 'artifact'
  | 'approval'
  | 'control'
  | 'plan'
  | 'suspension'
  | 'stage_transition'
  | 'child_workflow'
  | 'error'
  | 'any';

export interface SwarmPort {
  id: string;
  label: string;
  direction: SwarmPortDirection;
  dataType: SwarmPortDataType;
  required?: boolean;
  multiple?: boolean;
  description?: string;
}

export interface SwarmPosition {
  x: number;
  y: number;
}

export type SwarmQuantityPolicy =
  | { mode: 'fixed'; count: number }
  | { mode: 'bounded_adaptive'; min: number; max: number; scaleBy: 'requirements' | 'documents' | 'entities' | 'risk' }
  | { mode: 'fan_out_per_item'; itemType: 'document' | 'entity' | 'requirement' | 'data_partition'; max: number; maxConcurrency: number }
  | { mode: 'quorum'; count: number; quorum: number }
  | { mode: 'competitive'; count: number; selection: 'verifier' | 'majority' | 'score'; maxConcurrency: number }
  | { mode: 'conditional'; expression: SwarmConditionExpression; maxInstances: number }
  | { mode: 'recursive_bounded'; min: number; max: number; maxDepth: number; maxChildrenPerAgent: number };

export type SwarmModelCapability =
  | 'reasoning'
  | 'long_context'
  | 'vision'
  | 'code'
  | 'tool_use'
  | 'structured_output'
  | 'streaming'
  | 'private_local';

export type SwarmModelProfile =
  | 'fast'
  | 'balanced'
  | 'deep_reasoning'
  | 'long_context'
  | 'vision'
  | 'code'
  | 'private_local';

export interface SwarmModelPolicy {
  profile: SwarmModelProfile;
  requiredCapabilities: SwarmModelCapability[];
  preferredCapabilities?: SwarmModelCapability[];
  reasoningDepth: 'minimal' | 'standard' | 'deep' | 'extended';
  latencyPreference: 'lowest' | 'balanced' | 'quality_first';
  maxCostUsd?: number;
  maxContextTokens?: number;
  fallbackProfiles: SwarmModelProfile[];
  /** Exact provider/model routing remains a server-owned binding. */
  routeHint?: string;
}

export type SwarmToolKind = 'runtime' | 'app' | 'browser' | 'osint';
export type SwarmToolAccess = 'read_only' | 'write_scoped' | 'action_requires_approval';

export interface SwarmToolReference {
  id: string;
  label: string;
  kind: SwarmToolKind;
  operations: string[];
  access: SwarmToolAccess;
  permissionScopes: string[];
  timeoutSec?: number;
  requiresHumanApproval?: boolean;
}

export type SwarmDataScope = 'run' | 'session' | 'workspace' | 'private_collection' | 'public_app_corpus';
export type SwarmDataAccess = 'read' | 'append' | 'read_append';

export interface SwarmDataReference {
  id: string;
  label: string;
  sourceType: 'unified_memory' | 'app_packet' | 'user_dataset' | 'session_memory' | 'world_model' | 'web_evidence';
  scope: SwarmDataScope;
  access: SwarmDataAccess;
  retrievalPolicy: 'none' | 'exact' | 'semantic' | 'hybrid' | 'graph';
  maxItems?: number;
  sensitivity: SwarmSensitivity;
  allowedKinds?: string[];
}

export interface SwarmRetryPolicy {
  maxAttempts: number;
  backoff: 'none' | 'fixed' | 'exponential';
  initialDelayMs: number;
  retryOn: Array<'provider_error' | 'rate_limited' | 'timeout' | 'browser_blocked' | 'schema_rejected'>;
}

export interface SwarmCheckpointPolicy {
  mode: 'none' | 'on_completion' | 'before_and_after' | 'interval';
  intervalSec?: number;
}

export interface SwarmExecutionPolicy {
  timeoutSec: number;
  retry: SwarmRetryPolicy;
  checkpoint: SwarmCheckpointPolicy;
  cancellation: 'immediate' | 'safe_boundary';
  maxConcurrency: number;
  maxCalls: number;
  stopConditions: string[];
}

export interface SwarmHandoffContract {
  schemaId: string;
  requiredFields: Array<
    | 'summary'
    | 'evidence_refs'
    | 'uncertainty'
    | 'requirements_advanced'
    | 'unresolved_gaps'
    | 'artifact_refs'
    | 'recommended_next_action'
    | 'mission_status'
  >;
  maxNarrativeChars: number;
  requireEvidenceReferences: boolean;
  allowUnstructuredFallback: boolean;
}

export type SwarmSensitivity = 'public' | 'internal' | 'sensitive' | 'restricted';

export interface SwarmGovernancePolicy {
  privacyClass: SwarmSensitivity;
  safetyClass: 'standard' | 'high_impact' | 'restricted';
  humanApproval: 'never' | 'on_external_action' | 'on_sensitive_data' | 'always';
  allowedWorkspaces: string[];
  exportPolicy: 'manifest_only' | 'include_public_refs' | 'workspace_scoped';
  auditRequired: boolean;
  provenanceRequired: boolean;
  publicationStatus: 'draft' | 'reviewed' | 'published' | 'retired';
  evaluationStatus: 'untested' | 'benchmarked' | 'approved' | 'failed';
}

export interface SwarmMissionContract {
  goal: string;
  requirementsOwned: string[];
  nonGoals: string[];
  expectedArtifact: string;
  completionCriteria: string[];
  escalationCriteria: string[];
  evidenceThreshold: 'lead' | 'corroborated' | 'authoritative' | 'high_confidence';
}

export interface SwarmAgentGuardrail {
  id: string;
  phase: 'input' | 'output' | 'tool';
  kind: 'schema' | 'policy' | 'sensitivity' | 'evidence' | 'human_approval';
  action: 'reject' | 'redact' | 'quarantine' | 'request_approval';
  rule: string;
}

export interface SwarmAgentRelationshipPolicy {
  mode: 'handoff' | 'manager_as_tool' | 'agent_as_tool';
  targetBlueprintIds: string[];
  maxDepth: number;
  requireAcceptance: boolean;
}

export interface SwarmAgentSessionPolicy {
  isolation: 'per_invocation' | 'per_run' | 'per_session';
  persistent: boolean;
  retention: 'run' | 'session' | 'workspace';
  compaction: 'none' | 'bounded_summary' | 'evidence_preserving';
  maxContextTokens?: number;
}

export interface SwarmAgentLifecycleHook {
  id: string;
  event: 'before_run' | 'after_run' | 'before_tool' | 'after_tool' | 'on_handoff' | 'on_error';
  actionId: string;
  timeoutSec: number;
  failurePolicy: 'fail' | 'continue' | 'request_approval';
}

export interface SwarmAgentEvaluationCase {
  id: string;
  name: string;
  inputFixtureRef: string;
  expectedSchemaId: string;
  minimumScore: number;
  requiredEvidenceRefs?: number;
}

export interface AgentBlueprint {
  id: string;
  name: string;
  description: string;
  version: number;
  icon: string;
  roleClass:
    | 'orchestrator'
    | 'discovery'
    | 'verification'
    | 'analysis'
    | 'mapping'
    | 'chronology'
    | 'domain_specialist'
    | 'builder'
    | 'red_team'
    | 'synthesis';
  mission: SwarmMissionContract;
  staticInstructions: string[];
  worldModelMethodRefs: string[];
  /** Historical ExpertRAG entries are references only; prompt bodies are never injected. */
  legacyMethodRefs: string[];
  defaultQuantity: SwarmQuantityPolicy;
  defaultModelPolicy: SwarmModelPolicy;
  defaultTools: SwarmToolReference[];
  defaultData: SwarmDataReference[];
  executionPolicy: SwarmExecutionPolicy;
  handoff: SwarmHandoffContract;
  governance: SwarmGovernancePolicy;
  guardrails?: SwarmAgentGuardrail[];
  relationships?: SwarmAgentRelationshipPolicy[];
  selectedStateBindings?: SwarmSharedStateBinding[];
  sessionPolicy?: SwarmAgentSessionPolicy;
  lifecycleHooks?: SwarmAgentLifecycleHook[];
  evaluationCases?: SwarmAgentEvaluationCase[];
  metrics?: {
    traceEnabled: boolean;
    captureCost: boolean;
    captureLatency: boolean;
    captureToolCalls: boolean;
  };
  promotion?: {
    status: 'draft' | 'review' | 'approved' | 'retired';
    promotedFromVersion?: number;
    evaluationScore?: number;
  };
}

export interface SwarmNodeBase {
  id: string;
  kind: SwarmNodeKind;
  label: string;
  description: string;
  position: SwarmPosition;
  width?: number;
  height?: number;
  enabled: boolean;
  ports: SwarmPort[];
  /** Legacy Intel runtime stage. Retained for frozen V3/V4 manifests. */
  stageId?: IntelStageId;
  /** Manifest-owned workflow stage. This does not alter the legacy stage adapter. */
  workflowStageId?: string;
  /** State access is declarative and never inferred from a visual edge. */
  sharedStateBindings?: SwarmSharedStateBinding[];
  runtimePolicy?: SwarmNodeRuntimePolicy;
  metadata?: Record<string, string | number | boolean | null>;
}

export type SwarmSharedStateBus = 'jepa' | 'meaning_state' | 'blackboard';
export type SwarmSharedStateAccess = 'read' | 'write' | 'read_write';

export interface SwarmSharedStateBinding {
  id: string;
  bus: SwarmSharedStateBus;
  access: SwarmSharedStateAccess;
  /** Stable, dot-delimited namespace within the selected state bus. */
  key: string;
  required?: boolean;
  inputKey?: string;
  outputKey?: string;
  mergeStrategy?: 'append_only' | 'versioned_merge' | 'claim_aware_merge' | 'replace';
  channels?: string[];
  readTiming?: 'on_start' | 'before_model' | 'on_change' | 'explicit';
  writeTiming?: 'streaming_delta' | 'checkpoint' | 'on_completion' | 'explicit';
  retention?: 'run' | 'session' | 'workspace';
  conflictPolicy?: 'reject' | 'latest_version' | 'claim_aware_merge' | 'request_approval';
  sensitivity?: SwarmSensitivity;
}

export type SwarmNodeRuntimeStatus =
  | 'pending'
  | 'ready'
  | 'running'
  | 'paused'
  | 'sleeping'
  | 'planning'
  | 'wrap_requested'
  | 'awaiting_approval'
  | 'awaiting_child'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'skipped'
  | 'blocked';

export interface SwarmNodeRuntimePolicy {
  suspendable?: boolean;
  checkpointBeforeSuspend?: boolean;
  idempotencyScope?: 'execution' | 'node' | 'run';
  cancellation?: 'immediate' | 'safe_boundary';
}

export interface SwarmAgentNode extends SwarmNodeBase {
  kind: 'agent';
  config: {
    blueprintId: string;
    missionOverride?: Partial<SwarmMissionContract>;
    /** User-visible agent instructions. Replace mode still cannot override platform governance. */
    instructionOverrides?: string[];
    instructionMode?: 'append' | 'replace';
    quantity: SwarmQuantityPolicy;
    modelPolicy: SwarmModelPolicy;
    tools: SwarmToolReference[];
    data: SwarmDataReference[];
    worldModelMethodRefs: string[];
    legacyMethodRefs: string[];
    executionPolicy: SwarmExecutionPolicy;
    handoff: SwarmHandoffContract;
  };
}

export interface SwarmToolNode extends SwarmNodeBase {
  kind: 'tool';
  config: { tool: SwarmToolReference };
}

export interface SwarmDataSourceNode extends SwarmNodeBase {
  kind: 'data_source' | 'memory_read';
  config: { data: SwarmDataReference; queryTemplate?: string };
}

export interface SwarmStateBusNode extends SwarmNodeBase {
  kind: 'state_bus';
  config: {
    bus: SwarmSharedStateBus;
    access: SwarmSharedStateAccess;
    retention: 'run' | 'session' | 'workspace';
    mergeStrategy: 'append_only' | 'versioned_merge' | 'claim_aware_merge';
  };
}

export type SwarmConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'exists'
  | 'greater_than'
  | 'less_than'
  | 'at_least'
  | 'in';

export interface SwarmConditionExpression {
  field: string;
  operator: SwarmConditionOperator;
  value?: string | number | boolean | string[];
}

export interface SwarmControlNode extends SwarmNodeBase {
  kind: 'router' | 'condition' | 'parallel_split';
  config: {
    expression?: SwarmConditionExpression;
    routes?: Array<{ outputPortId: string; expression: SwarmConditionExpression }>;
    defaultOutputPortId?: string;
    maxParallelism?: number;
  };
}

export type SwarmJoinStrategy =
  | 'wait_for_all'
  | 'first_valid'
  | 'majority'
  | 'verifier_selection'
  | 'merge_non_conflicting'
  | 'requirement_coverage'
  | 'continue_on_disagreement';

export interface SwarmJoinNode extends SwarmNodeBase {
  kind: 'join';
  config: {
    strategy: SwarmJoinStrategy;
    minimumInputs: number;
    timeoutSec: number;
    onTimeout: 'fail' | 'continue_partial' | 'request_approval';
  };
}

export interface SwarmHumanApprovalNode extends SwarmNodeBase {
  kind: 'human_approval';
  config: {
    prompt: string;
    timeoutSec: number;
    onTimeout: 'fail' | 'reject' | 'pause';
    requiredRole?: string;
  };
}

export interface SwarmOutputNode extends SwarmNodeBase {
  kind: 'artifact_writer' | 'evaluator' | 'completion_gate' | 'final_answer';
  config: {
    artifactKind?: string;
    outputSchemaId?: string;
    validationRules: string[];
    minimumRequirementCoverage?: number;
    minimumEvidenceCoverage?: number;
    blockOnUnresolvedContradictions?: boolean;
  };
}

export interface SwarmTimerNode extends SwarmNodeBase {
  kind: 'timer';
  config: {
    schedule:
      | { kind: 'duration'; durationMs: number }
      | { kind: 'absolute'; wakeAt: string }
      | { kind: 'input_timestamp'; inputPath: string }
      | { kind: 'bounded_model_duration'; inputPath: string; defaultDurationMs: number };
    /** The host clamps every requested duration to these frozen bounds. */
    minDelayMs?: number;
    /** Optional hard limit applied after resolving either schedule form. */
    maxDelayMs?: number;
    reason?: string;
    alternateTransitionIds?: Partial<Record<'success' | 'timeout' | 'failure' | 'cancellation', string>>;
  };
}

export interface SwarmPlanningNode extends SwarmNodeBase {
  kind: 'planning';
  config: {
    mode: 'initial_plan' | 'replan' | 'wrap_up';
    goal?: string;
    prompt: string;
    outputSchemaId: string;
    timeoutSec: number;
    wrapUpLeadSec?: number;
    participants?: Array<{
      id: string;
      blueprintId: string;
      role: string;
      parentParticipantId?: string;
      chair?: boolean;
    }>;
    style?: 'parallel_proposals' | 'deliberation' | 'debate' | 'critique' | 'consensus';
    allowedToolIds?: string[];
    allowedDataIds?: string[];
    allowedStateBindings?: SwarmSharedStateBinding[];
    limits?: { maxRounds: number; maxModelCalls: number; maxConcurrency: number; maxCostUsd: number; maxTokens: number };
    participantFailure?: 'fail' | 'continue_partial' | 'replace';
    partialResult?: 'fail' | 'checkpoint_and_continue' | 'request_approval';
    requireApproval?: boolean;
  };
}

export interface SwarmStageTransitionNode extends SwarmNodeBase {
  kind: 'stage_transition';
  config: {
    transitionId: string;
  };
}

export interface SwarmSubworkflowNode extends SwarmNodeBase {
  kind: 'subworkflow';
  config: {
    manifestId: string;
    manifestVersion?: number;
    inputMapping?: Record<string, string>;
    outputMapping?: Record<string, string>;
    maxDepth: number;
    maxIterations?: number;
    maxChildren?: number;
    maxConcurrency?: number;
    budgetFractionLimit: number;
    statePolicy?: 'isolated' | 'inherit_read_only' | 'inherit_bound';
    terminationCriteria?: string[];
    awaitCompletion: boolean;
    onChildFailure: 'fail' | 'continue' | 'request_approval';
  };
}

export type SwarmNode =
  | SwarmAgentNode
  | SwarmToolNode
  | SwarmDataSourceNode
  | SwarmStateBusNode
  | SwarmControlNode
  | SwarmJoinNode
  | SwarmHumanApprovalNode
  | SwarmOutputNode
  | SwarmTimerNode
  | SwarmPlanningNode
  | SwarmStageTransitionNode
  | SwarmSubworkflowNode;

export type SwarmStageTransitionTrigger =
  | 'entered'
  | 'completed'
  | 'failed'
  | 'timed_out'
  | 'cancelled'
  | 'partial'
  | 'wrap_requested'
  | 'approval_granted'
  | 'approval_rejected'
  | 'condition_matched';

export type SwarmStageTransitionAction =
  | 'checkpoint'
  | 'emit_event'
  | 'clear_stage_state'
  | 'request_approval'
  | 'invoke_tool'
  | 'validate_artifact'
  | 'transform_artifact'
  | 'write_state'
  | 'create_packet'
  | 'start_timer'
  | 'start_planning'
  | 'evaluate_condition';

export interface SwarmStageDefinition {
  id: string;
  label: string;
  description?: string;
  parentStageId?: string;
  visual?: { color?: string; collapsed?: boolean };
  ownedNodeIds?: string[];
  entryNodeIds?: string[];
  terminalNodeIds?: string[];
  inputs?: SwarmPort[];
  outputs?: SwarmPort[];
  allowedToolIds?: string[];
  allowedDataIds?: string[];
  allowedModelProfiles?: SwarmModelProfile[];
  stateBindings?: SwarmSharedStateBinding[];
  budget?: Partial<SwarmBudgetPolicy>;
  maxConcurrency?: number;
  timeoutSec?: number;
  retry?: SwarmRetryPolicy;
  checkpoint?: SwarmCheckpointPolicy;
  completion?: { minimumTerminalNodes?: number; allowPartial?: boolean; requireApproval?: boolean };
}

export interface SwarmStageTransitionDefinition {
  id: string;
  fromStageId: string;
  toStageId: string;
  trigger: SwarmStageTransitionTrigger;
  condition?: SwarmConditionExpression;
  actions?: SwarmStageTransitionAction[];
}

export type SwarmEdgeKind =
  | 'always'
  | 'success'
  | 'failure'
  | 'blocked'
  | 'condition_matched'
  | 'requirement_unresolved'
  | 'contradiction_discovered'
  | 'confidence_below_threshold'
  | 'artifact_created'
  | 'approval_granted'
  | 'approval_rejected'
  | 'budget_remaining';

export interface SwarmEdge {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  kind: SwarmEdgeKind;
  enabled: boolean;
  priority: number;
  condition?: SwarmConditionExpression;
  dataContract?: {
    dataType: SwarmPortDataType;
    schemaId?: string;
    requiredFields?: string[];
  };
  loopPolicy?: {
    maxIterations: number;
    budgetFractionLimit: number;
  };
}

export interface SwarmBudgetPolicy extends IntelBudget {
  maxConcurrency: number;
  maxAgentInstances: number;
  maxGraphDepth: number;
  maxRetries: number;
}

export interface SwarmManifest {
  schemaVersion: SwarmSchemaVersion;
  id: string;
  name: string;
  description: string;
  version: number;
  presetKind: SwarmPresetKind;
  runtimeMode: IntelRunMode;
  entryNodeIds: string[];
  terminalNodeIds: string[];
  nodes: SwarmNode[];
  edges: SwarmEdge[];
  /** Workflow-owned reusable agent versions. Built-ins remain in the platform registry. */
  agentBlueprints?: AgentBlueprint[];
  /** Optional in schema 4.1 so every existing frozen manifest remains valid. */
  stages?: SwarmStageDefinition[];
  stageTransitions?: SwarmStageTransitionDefinition[];
  budget: SwarmBudgetPolicy;
  governance: SwarmGovernancePolicy;
  createdAt: string;
  updatedAt: string;
  sourcePresetId?: string;
  metadata: {
    author: string;
    tags: string[];
    legacyMode?: string;
    legacySelectedAgents?: string[];
  };
}

export type SwarmValidationIssueCode =
  | 'invalid_manifest'
  | 'unsupported_schema'
  | 'invalid_id'
  | 'duplicate_id'
  | 'unknown_node'
  | 'unknown_port'
  | 'invalid_port_direction'
  | 'incompatible_port_type'
  | 'invalid_edge'
  | 'cycle_without_bound'
  | 'unreachable_node'
  | 'missing_entry'
  | 'missing_terminal'
  | 'missing_blueprint'
  | 'invalid_quantity'
  | 'invalid_budget'
  | 'invalid_governance'
  | 'invalid_state_bus'
  | 'invalid_state_binding'
  | 'invalid_timer'
  | 'invalid_planning'
  | 'invalid_stage'
  | 'invalid_stage_transition'
  | 'invalid_subworkflow'
  | 'permission_escalation'
  | 'legacy_prompt_injection'
  | 'missing_required_field';

export interface SwarmValidationIssue {
  severity: 'error' | 'warning';
  code: SwarmValidationIssueCode;
  path: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface SwarmValidationResult {
  valid: boolean;
  errors: SwarmValidationIssue[];
  warnings: SwarmValidationIssue[];
  topologicalOrder: string[];
  executionLayers: string[][];
  reachableNodeIds: string[];
  manifestHash?: string;
}

export interface SwarmValidationOptions {
  allowDraft?: boolean;
  knownBlueprintIds?: readonly string[];
  maxNodes?: number;
  maxEdges?: number;
}

export interface SwarmCompileOptions {
  objective?: string;
  rootEvidenceGap?: string;
  quantityContext?: {
    /** Explicit counts supplied by the intake boundary; never inferred from prose when present. */
    itemCounts?: Partial<Record<'document' | 'entity' | 'requirement' | 'data_partition', number>>;
    /** Structured task facts used by conditional quantity policies. */
    fields?: Record<string, unknown>;
  };
  runBudgetOverride?: Partial<SwarmBudgetPolicy>;
  includeDisabled?: boolean;
  runOverrides?: SwarmRunOverrides;
}

/**
 * Ephemeral, run-scoped changes. These never mutate an immutable manifest
 * version; the server applies and freezes them alongside the compiled plan.
 */
export interface SwarmRunOverrides {
  disabledNodeIds?: string[];
  defaultModelProfile?: SwarmModelProfile;
  browserEnabled?: boolean;
}

export interface CompiledSwarmTask {
  nodeId: string;
  blueprintId: string;
  agentName: string;
  roleClass: AgentBlueprint['roleClass'];
  staticInstructions: string[];
  stageId: IntelStageId;
  objective: string;
  expectedArtifact: string;
  dependencies: string[];
  quantity: SwarmQuantityPolicy;
  /** Deterministic instance count resolved and frozen when the run is compiled. */
  resolvedInstanceCount: number;
  modelPolicy: SwarmModelPolicy;
  toolReferences: SwarmToolReference[];
  dataReferences: SwarmDataReference[];
  worldModelMethodRefs: string[];
  legacyMethodRefs: string[];
  executionPolicy: SwarmExecutionPolicy;
  handoff: SwarmHandoffContract;
  governance: SwarmGovernancePolicy;
}

export interface SwarmCompilationResult {
  manifestId: string;
  manifestVersion: number;
  manifestHash: string;
  mode: IntelRunMode;
  planSummary: string;
  tasks: InvestigationPlanTask[];
  runtimeTasks: CompiledSwarmTask[];
  executionOrder: string[][];
  executionGraph: {
    entryNodeIds: string[];
    terminalNodeIds: string[];
    layers: string[][];
    nodes: Array<{
      nodeId: string;
      kind: SwarmNodeKind;
      label: string;
      stageId?: IntelStageId;
      workflowStageId?: string;
      sharedStateBindings: SwarmSharedStateBinding[];
      runtimePolicy?: SwarmNodeRuntimePolicy;
      dependencies: string[];
      inputEdgeIds: string[];
      outputEdgeIds: string[];
      config: SwarmNode['config'];
    }>;
    edges: SwarmEdge[];
    stages: SwarmStageDefinition[];
    stageTransitions: SwarmStageTransitionDefinition[];
  };
  warnings: SwarmValidationIssue[];
}

export interface LegacySwarmConfig {
  deepThinkMode?: 'off' | 'standard' | 'extended';
  isDeepThink?: boolean;
  v4Mode?: 'v3_pro' | 'v4_preview' | 'compare_shadow_gates';
  selectedAgents?: string[];
  braveSearchBudget?: number;
  searchDepth?: 'basic' | 'advanced';
  selectedSkillVersionIds?: string[];
}

export interface SwarmMigrationResult {
  manifest: SwarmManifest;
  sourceMode: string;
  migratedAgentIds: string[];
  unresolvedLegacyAgentNames: string[];
  warnings: string[];
}

export class SwarmManifestValidationError extends Error {
  readonly validation: SwarmValidationResult;
  readonly statusCode = 422;

  constructor(validation: SwarmValidationResult, message?: string) {
    super(message || `Swarm manifest validation failed with ${validation.errors.length} error(s).`);
    this.name = 'SwarmManifestValidationError';
    this.validation = validation;
  }
}
