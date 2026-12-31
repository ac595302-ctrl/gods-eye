import type { BlackboardState, MeaningState } from './intel';

export type IntelRunMode = 'standard' | 'deep_think' | 'deep_think_extended' | 'v4_preview' | 'compare_shadow_gates';
export type IntelV4RunMode = 'v3_pro' | 'v4_preview' | 'compare_shadow_gates';
export type IntelLearningMode = 'on' | 'audit_only' | 'off';
export type IntelRunStatus =
  | 'queued'
  | 'running'
  | 'pausing'
  | 'awaiting_plan_approval'
  | 'paused'
  | 'recovering'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export type IntelStageId =
  | 'intake'
  | 'vanguard_recon'
  | 'specialist_planning'
  | 'plan_review'
  | 'hidden_trail'
  | 'specialist_swarm'
  | 'reinforcement'
  | 'red_team'
  | 'synthesis'
  | 'alco_final';

export type IntelStageStatus = 'pending' | 'ready' | 'running' | 'completed' | 'blocked' | 'cancelled';
export type IntelTaskStatus = 'queued' | 'leased' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
export type RunControlDirective = 'run' | 'pause' | 'cancel';

export type IntelBudget = {
  tokenBudget: number;
  searchBudget: number;
  dollarBudgetUsd: number;
  wallClockSec: number;
  browserSec?: number;
  modelCallBudget?: number;
  toolCallBudget?: number;
};

export type IntelBudgetLedger = IntelBudget & {
  tokensUsed: number;
  searchesUsed: number;
  dollarsUsedUsd: number;
  wallClockUsedSec: number;
  browserUsedSec: number;
  modelCalls: number;
  toolCalls: number;
};

export interface IntelStage {
  id: IntelStageId;
  runId: string;
  label: string;
  objective: string;
  status: IntelStageStatus;
  dependencies: IntelStageId[];
  parallel: boolean;
  completionCriteria: string[];
  checkpointId?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface IntelRun {
  id: string;
  sessionId?: string | null;
  scope: 'general' | 'tactical' | 'alco' | 'feature' | 'news-reader';
  title: string;
  objective: string;
  mode: IntelRunMode;
  status: IntelRunStatus;
  controlDirective: RunControlDirective;
  modelRoute: string;
  modelSnapshot: ModelBenchmarkRecord | null;
  activeStage: IntelStageId;
  planVersion: number;
  executedPlanVersion?: number | null;
  acceptedPlanHash?: string | null;
  selectedAgents: string[];
  selectedSkillVersions: string[];
  budget: IntelBudgetLedger;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface V4TaskProfile {
  id: string;
  runId: string;
  taskKind: 'conversation' | 'direct' | 'research' | 'analysis' | 'planning' | 'high_impact';
  userIntent: string;
  outputShape: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  needsFreshSearch: boolean;
  needsHypothesisBeam: boolean;
  needsFullRedTeam: boolean;
  sourceClasses: string[];
  entities: string[];
  blockingUncertainties: string[];
  decisiveTests: string[];
  verificationMode?: 'standard' | 'cyber_authorized_oracle';
  frameworkTags?: string[];
  evidenceStatePolicy?: string[];
  maxSpecialists: number;
  searchBudget: number;
  /**
   * External search budget known to be available this turn (per-session remaining),
   * regardless of whether the task requires fresh search. Lets the runtime expose a
   * bounded discretionary allowance and report an honest live budget to the model.
   */
  externalSearchAvailable: number;
  /**
   * Small bounded search allowance granted to non-conversational turns when budget
   * remains, so the model MAY verify a claim or close a named gap even when the task
   * was not classified as research. 0 for pure conversation.
   */
  discretionarySearchBudget: number;
  answerContract: string;
  createdAt: string;
}

export interface SearchBatch {
  id: string;
  runId: string;
  purpose:
    | 'official_anchor'
    | 'primary_document'
    | 'independent_confirmation'
    | 'platform_native'
    | 'contradiction_correction'
    | 'archive_cache'
    | 'local_language'
    | 'timeline'
    | 'relationship_graph'
    | 'negative_disambiguation';
  queries: QueryNode[];
  maxCalls: number;
  successSignal: string;
  failureMutation: QueryMutation;
}

export interface SearchWorldModel {
  id: string;
  runId: string;
  taskProfileId: string;
  claimTypes: string[];
  entityAnchors: string[];
  sourceEcology: {
    governing: string[];
    supporting: string[];
    weakLeads: string[];
    likelyPollution: string[];
  };
  verificationPolicy?: {
    mode: 'standard' | 'cyber_authorized_oracle';
    frameworkTags: string[];
    candidateStates: string[];
    verificationRules: string[];
  };
  batches: SearchBatch[];
  stopConditions: string[];
  memoryIds: string[];
  createdAt: string;
}

export interface QueryPerformanceRecord {
  id: string;
  runId: string;
  queryNodeId: string;
  query: string;
  mutationType: QueryMutation;
  provider: string;
  domain: string;
  claimType: string;
  resultCount: number;
  openedResults: number;
  usefulSourcesFound: number;
  primarySourcesFound: number;
  duplicateRate: number;
  confidenceGain: number;
  citationUsedInFinal: boolean;
  auditorQualityScore?: number | null;
  userFeedbackCorrelation?: 'positive' | 'negative' | 'neutral' | null;
  createdAt: string;
}

export interface EvidenceUnit {
  id: string;
  runId: string;
  sourceId: string;
  sourceClass: string;
  sourceTitle: string;
  sourceLocator: string;
  sourceDate?: string | null;
  retrievedAt: string;
  rawText: string;
  normalizedClaim: string;
  claimType: string;
  entities: string[];
  dates: string[];
  epistemicStatus: 'observed' | 'inferred' | 'assumption' | 'hypothesis' | 'discarded';
  confidence: number;
  freshnessStatus: 'fresh' | 'acceptable' | 'stale' | 'unknown';
  contradictionCandidates: string[];
  downstreamUse: string[];
  leadOnly: boolean;
}

export interface HypothesisBeamNode {
  id: string;
  statement: string;
  prior: number;
  expectedEvidence: string[];
  suspiciousAbsences: string[];
  falsifiers: string[];
  supportingClaimIds: string[];
  attackingClaimIds: string[];
  authorityWeightedSupport: number;
  confidence: number;
  nextDecisiveTest: string;
}

export interface HypothesisBeam {
  nodes: HypothesisBeamNode[];
  leaderId?: string | null;
  strongestRivalId?: string | null;
  confidenceMargin: number;
  collapseAllowed: boolean;
}

export interface RelationChainLedgerItem {
  id: string;
  path: string[];
  edgeIds: string[];
  chainType: 'direct_edge' | 'bridged_edge' | 'shared_context' | 'coincidence_risk' | 'discarded_path';
  weakestEdgeId?: string | null;
  confidence: number;
  chronologyStatus: 'valid' | 'unclear' | 'impossible' | 'stale';
  rivalExplanations: string[];
  nextEdgeTest?: string;
}

export interface ClaimGraph {
  claims: CompiledClaim[];
  evidenceUnits: EvidenceUnit[];
  edges: Array<{
    from: string;
    to: string;
    kind: 'supports' | 'opposes' | 'derived_from' | 'contradicts';
  }>;
}

export interface AnswerCompilationPlan {
  taskProfileId: string;
  allowedClaimIds: string[];
  blockedClaimIds: string[];
  requiredCaveats: string[];
  unresolvedContradictionIds: string[];
  hypothesisSummary?: string;
  redTeamMode: 'none' | 'claim_linter' | 'full_adversarial';
  redTeamRepairs: string[];
  outputShape: string;
  userStylePreferences: string[];
}

export interface AnswerRuntimeMetadata {
  runtimeSystem: 'v3' | 'v4' | 'alco_v5';
  runtimeVersion: string;
  promptManifestId?: string | null;
  fallbackFrom?: 'v4' | null;
  memoryIds: string[];
  supervisorRevision?: number | null;
  benchmarkPairId?: string | null;
  modelRoute: string;
  modelFallbackFrom?: string | null;
  latencyMs: number;
}

export interface IntelTask {
  id: string;
  runId: string;
  branchId: string;
  stageId: IntelStageId;
  agentName: string;
  objective: string;
  evidenceGap: string;
  expectedArtifact: string;
  allowedTools: string[];
  modelClass: 'small' | 'standard' | 'strong' | 'extended';
  budgets: IntelBudget;
  dependencies: string[];
  stopConditions: string[];
  status: IntelTaskStatus;
  priority: number;
  idempotencyKey: string;
  attempt: number;
  maxAttempts: number;
  leaseOwner?: string | null;
  leaseToken?: string | null;
  heartbeatAt?: string | null;
  leaseExpiresAt?: string | null;
  failure?: IntelFailureRecord | null;
  createdAt: string;
  updatedAt: string;
}

export type IntelBudgetAmount = {
  tokens?: number;
  searches?: number;
  dollarsUsd?: number;
  wallClockSec?: number;
  browserSec?: number;
  modelCalls?: number;
  toolCalls?: number;
};

export interface BudgetReservation {
  id: string;
  runId: string;
  taskId?: string | null;
  idempotencyKey: string;
  status: 'reserved' | 'settled' | 'released';
  requested: Required<IntelBudgetAmount>;
  actual?: Required<IntelBudgetAmount> | null;
  createdAt: string;
  settledAt?: string | null;
}

export interface TaskHeartbeat {
  task: IntelTask;
  directive: RunControlDirective;
}

export interface IntelFailureRecord {
  type: 'provider_error' | 'rate_limited' | 'timeout' | 'browser_blocked' | 'budget_exhausted' | 'schema_rejected' | 'cancelled' | 'unknown';
  message: string;
  retryable: boolean;
  detail?: Record<string, unknown>;
}

export interface AgentPlanProposal {
  id: string;
  agentName: string;
  objective: string;
  evidenceGaps: string[];
  proposedQueries: string[];
  proposedTools: string[];
  expectedArtifacts: string[];
  dependencies: string[];
  risks: string[];
  stopConditions: string[];
  budget: IntelBudget;
}

export interface InvestigationPlanTask {
  id: string;
  agentName: string;
  stageId: IntelStageId;
  objective: string;
  evidenceGap: string;
  expectedArtifact: string;
  proposedQueries: string[];
  allowedTools: string[];
  dependencies: string[];
  parallelSafe: boolean;
  budget: IntelBudget;
  stopConditions: string[];
}

export interface InvestigationPlan {
  id: string;
  runId: string;
  version: number;
  status: 'draft' | 'awaiting_approval' | 'accepted' | 'rejected' | 'superseded';
  summary: string;
  vanguardFindings: string;
  proposals: AgentPlanProposal[];
  tasks: InvestigationPlanTask[];
  risks: string[];
  budget: IntelBudget;
  planHash: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
  rejectionReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntelCitation {
  artifactId: string;
  locator?: string;
  url?: string;
  title?: string;
  claimRef?: string;
}

export interface RunArtifact {
  id: string;
  runId: string;
  taskId?: string | null;
  kind:
    | 'input'
    | 'evidence'
    | 'plan'
    | 'checkpoint'
    | 'hidden_trail'
    | 'browser_trace'
    | 'media'
    | 'state'
    | 'reasoning_ir'
    | 'query_graph'
    | 'validation_report'
    | 'v4_supervisor_snapshot'
    | 'v4_comparison'
    | 'benchmark_result'
    | 'benchmark_export'
    | 'final_report';
  title: string;
  summary: string;
  payload: unknown;
  citations: IntelCitation[];
  sourceRefs: Array<Record<string, unknown>>;
  contentHash: string;
  sensitivity: 'public' | 'internal' | 'sensitive' | 'restricted';
  createdAt: string;
}

export interface IntelRunEvent {
  id: string;
  runId: string;
  sequence: number;
  type: string;
  source: string;
  content: string;
  payload?: Record<string, unknown>;
  createdAt: string;
}

export interface IntelCheckpoint {
  id: string;
  runId: string;
  stageId: IntelStageId;
  sequence: number;
  blackboard?: BlackboardState;
  meaningState?: MeaningState;
  jepaState?: unknown;
  budget: IntelBudgetLedger;
  browserState?: unknown;
  providerState?: unknown;
  createdAt: string;
}

export interface ModelBenchmarkRecord {
  route: string;
  provider: string;
  model: string;
  displayName: string;
  artificialAnalysisAlias?: string | null;
  intelligenceIndexEdition?: string | null;
  intelligenceScore?: number | null;
  sourceUrl?: string | null;
  retrievedAt?: string | null;
  verification: 'verified' | 'estimated' | 'unavailable';
  configLabel?: string | null;
  manuallyOverridden?: boolean;
  overrideReason?: string | null;
  updatedAt: string;
}

export type BrowserCapability =
  | 'public_read'
  | 'authenticated_read'
  | 'provider_prompt_send'
  | 'media_capture'
  | 'file_download'
  | 'external_write'
  | 'account_mutation'
  | 'financial_action'
  | 'credential_access';

export interface BrowserAccountProfile {
  id: string;
  provider: 'chatgpt' | 'gemini' | 'grok' | 'social';
  label: string;
  profileDirectory: string;
  allowedOrigins: string[];
  capabilities: BrowserCapability[];
  status: 'disconnected' | 'ready' | 'leased' | 'reauth_required' | 'error';
  concurrencyLimit: number;
  leaseOwner?: string | null;
  leaseToken?: string | null;
  leaseExpiresAt?: string | null;
  lastHealthCheckAt?: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BrowserTask {
  id: string;
  runId: string;
  taskId?: string | null;
  profileId: string;
  provider: BrowserAccountProfile['provider'];
  promptPacket: string;
  expectedOutput: string;
  requiredCapabilities: BrowserCapability[];
  timeoutSec: number;
  captureTrace: boolean;
  status: 'queued' | 'running' | 'awaiting_user' | 'completed' | 'failed' | 'cancelled';
  promptHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface BrowserLiveSession {
  profileId: string;
  provider: BrowserAccountProfile['provider'];
  label: string;
  mode: 'setup' | 'worker' | 'manual' | 'takeover' | 'native';
  owner: string;
  runId?: string | null;
  taskId?: string | null;
  url: string;
  title: string;
  startedAt: string;
  updatedAt: string;
}

export type IntelContradictionKind =
  | 'identity_mismatch'
  | 'timeline_conflict'
  | 'source_disagreement'
  | 'numerical_inconsistency'
  | 'missing_expected_evidence'
  | 'causal_conflict'
  | 'scope_definition_mismatch';

export interface IntelContradiction {
  id: string;
  kind: IntelContradictionKind;
  claimIds: string[];
  severity: 'low' | 'medium' | 'high' | 'critical';
  summary: string;
  resolutionStatus: 'open' | 'bounded' | 'resolved';
  nextTest?: string;
}

export type QueryMutation =
  | 'seed'
  | 'canonical_name'
  | 'former_name_alias'
  | 'official_registry'
  | 'contradiction_falsifier'
  | 'archive_historical'
  | 'local_language'
  | 'document_filetype'
  | 'relationship_pivot'
  | 'domain_author_pivot'
  | 'negative_term_refinement';

export interface QueryNode {
  id: string;
  query: string;
  intent: string;
  evidenceGap: string;
  aliases: string[];
  sourceClass: string;
  authorityTarget?: string;
  language?: string;
  jurisdiction?: string;
  temporalBounds?: { from?: string; to?: string };
  negativeTerms: string[];
  expectedSignal: string;
  parentId?: string | null;
  mutation: QueryMutation;
  status: 'planned' | 'running' | 'completed' | 'failed' | 'stopped';
  resultCount: number;
  informationGain: number;
  diagnostics: string[];
}

export interface QueryIntentGraph {
  id: string;
  runId: string;
  revision: number;
  nodes: QueryNode[];
  edges: Array<{ from: string; to: string; reason: string }>;
  stopped: boolean;
  stopReason?: string;
  createdAt: string;
}

export interface SourceAuthorityProfile {
  id: string;
  version: number;
  claimType: string;
  domain: string;
  jurisdiction: string;
  preferredSourceClasses: string[];
  authorityRanks: Record<string, number>;
  freshnessTtlSec: number;
  corroborationRequired: number;
  knownLimitations: string[];
  authenticationRequired: boolean;
  archiveAlternatives: string[];
  status: 'draft' | 'active' | 'archived';
  createdAt: string;
}

export interface SourceAuthorityDecision {
  profileId?: string | null;
  sourceClass: string;
  authorityScore: number;
  fresh: boolean;
  corroborationSatisfied: boolean;
  reasons: string[];
}

export interface CompiledClaim {
  id: string;
  canonicalText: string;
  claimType: string;
  classification: 'observed' | 'inferred' | 'contested';
  confidence: number;
  evidenceStrength: number;
  citationIds: string[];
  supportingClaimIds: string[];
  opposingClaimIds: string[];
  sourceAuthority?: SourceAuthorityDecision;
  finalAnswerUsage: boolean;
  validationStatus: 'pending' | 'valid' | 'blocked';
  blockReasons: string[];
}

export interface ClaimValidationReport {
  runId: string;
  revision: number;
  passed: boolean;
  factualSentenceCount: number;
  mappedSentenceCount: number;
  claimCoverage: number;
  citationResolution: number;
  contestedClaimIds: string[];
  blockedClaimIds: string[];
  brokenCitationIds: string[];
  answerWithLimitations?: boolean;
  generatedAt: string;
}

export interface UncertaintyState {
  bestHypothesisId?: string | null;
  strongestRivalId?: string | null;
  hypothesisMargin: number;
  criticalUnresolvedClaims: number;
  authorityDeficit: number;
  contradictionSeverity: number;
  expectedInformationGain: number;
  remainingBudgetRatio: number;
  answerable: boolean;
  stopReason?: string;
}

export interface AnswerabilityGate {
  mode: 'answer-now' | 'needs-evidence' | 'needs-tools' | 'needs-specialists' | 'bounded-uncertainty';
  reason: string;
  minimumEvidence: string[];
  stopCondition: string;
  highStakes: boolean;
  needsFreshEvidence: boolean;
  hasEvidence: boolean;
}

export interface InvestigationIR {
  id: string;
  runId: string;
  revision: number;
  objective: string;
  answerContract: string;
  resolvedEntityIds: string[];
  unresolvedEntities: string[];
  claims: CompiledClaim[];
  hypothesisIds: string[];
  contradictions: IntelContradiction[];
  expectedEvidence: string[];
  suspiciousAbsences: string[];
  queryGraph: QueryIntentGraph;
  sourceRequirements: string[];
  uncertainty: UncertaintyState;
  answerabilityGate: AnswerabilityGate;
  selectedSpecialists: RoutingDecision[];
  stopConditions: string[];
  budgetProjection: IntelBudgetLedger;
  createdAt: string;
}

export interface RoutingDecision {
  id: string;
  runId: string;
  specialist: string;
  modelRoute?: string;
  required: boolean;
  activationCost: number;
  expectedUncertaintyReduction: number;
  expectedValue: number;
  activated: boolean;
  reasons: string[];
  outcome?: 'pending' | 'accepted' | 'redundant' | 'rejected';
  changedClaimIds?: string[];
  finalAnswerUsed?: boolean;
}

export interface ModelPerformanceProfile {
  route: string;
  taskClass: string;
  observations: number;
  schemaSuccessRate: number;
  claimLintPassRate: number;
  evidenceYield: number;
  citationValidity: number;
  contradictionResolution: number;
  meanLatencyMs: number;
  meanCostUsd: number;
  retryRate: number;
  userRevisionRate: number;
  posteriorScore: number;
  updatedAt: string;
}

export interface BrowserAdapterHealth {
  provider: Exclude<BrowserAccountProfile['provider'], 'social'>;
  selectorVersion: string;
  layoutFingerprint?: string | null;
  status: 'healthy' | 'degraded' | 'blocked';
  consecutiveFailures: number;
  checks: Record<string, boolean>;
  lastCheckedAt: string;
  lastError?: string | null;
  screenshotArtifactId?: string | null;
}

export interface EvaluationCase {
  id: string;
  name: string;
  category: string;
  input: unknown;
  expected: Record<string, unknown>;
  tags: string[];
  active: boolean;
}

export interface EvaluationRun {
  id: string;
  caseId: string;
  runtime: 'v3' | 'v4_shadow' | 'v4';
  status: 'queued' | 'running' | 'passed' | 'failed';
  metrics: Record<string, number>;
  detail: Record<string, unknown>;
  createdAt: string;
  completedAt?: string | null;
}

export interface CognitiveSupervisorConfig {
  runMode: IntelV4RunMode;
  strictGate: boolean;
  realRunCapture: boolean;
  learningMode?: IntelLearningMode;
  memoryEnabled?: boolean;
  excludedMemoryIds?: string[];
  modelPolicy: 'tiered' | 'quality_max' | 'cost_saver';
  blackboardModelRoute: string;
  meaningModelRoute: string;
  jepaModelRoute: string;
  maxSupervisorEvents: number;
  maxV4WallClockSec: number;
}

export type CognitiveStateJobStage =
  | 'triage'
  | 'blackboard'
  | 'meaning'
  | 'jepa'
  | 'compile'
  | 'lint'
  | 'compare'
  | 'benchmark';

export interface CognitiveStateJob {
  id: string;
  runId: string;
  eventId?: string | null;
  stage: CognitiveStateJobStage;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'skipped';
  priority: number;
  payload: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface CognitiveSupervisorSnapshot {
  id: string;
  runId: string;
  revision: number;
  mode: IntelV4RunMode;
  status: 'idle' | 'running' | 'completed' | 'degraded' | 'failed';
  config: CognitiveSupervisorConfig;
  processedEventCount: number;
  materialUncertaintyChanged: boolean;
  jepaTriggered: boolean;
  modelRoutes: {
    blackboard: string;
    meaning: string;
    jepa: string;
  };
  modelInvocations?: Array<{
    stage: 'triage' | 'blackboard' | 'meaning' | 'jepa' | 'executive' | 'executive_synthesis_retry' | 'audit' | 'judge';
    modelRoute: string;
    status: 'completed' | 'failed' | 'skipped';
    latencyMs: number;
    outputHash?: string;
    error?: string;
  }>;
  taskProfile?: V4TaskProfile | null;
  searchWorldModel?: SearchWorldModel | null;
  hypothesisBeam?: HypothesisBeam | null;
  claimGraph?: ClaimGraph | null;
  answerPlan?: AnswerCompilationPlan | null;
  attachedMemoryIds?: string[];
  blackboardSummary: string[];
  meaningSummary: {
    entities: number;
    claims: number;
    hypotheses: number;
    tensions: number;
    evidence: number;
    frontier: number;
  };
  reasoning: InvestigationIR | null;
  validation: ClaimValidationReport | null;
  blockers: Array<Record<string, unknown>>;
  comparisonId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface V4ComparisonRun {
  id: string;
  runId: string;
  mode: 'shadow' | 'preview' | 'benchmark';
  taskClass: string;
  v3: {
    answer: string;
    route: string[];
    metrics: Record<string, number>;
    summary: string;
    reasoningSummary?: string;
    validation?: ClaimValidationReport;
  };
  v4: {
    answer: string;
    route: string[];
    metrics: Record<string, number>;
    summary: string;
    reasoningSummary?: string;
    validation?: ClaimValidationReport;
    modelRoute?: string;
  };
  deltas: {
    routeChanged: boolean;
    answerChanged: boolean;
    claimCoverageDelta: number;
    citationResolutionDelta: number;
    contradictionDelta: number;
    costDelta: number;
    latencyDelta: number;
    unnecessaryAgentDelta: number;
    overallDelta: number;
  };
  recommendation: 'v3_preferred' | 'v4_recommended' | 'tie' | 'insufficient_data';
  comparisonBasis?: 'dual_answer' | 'legacy_state_assessment';
  markdown: string;
  raw: Record<string, unknown>;
  createdAt: string;
}

export interface ComparisonPair {
  id: string;
  parentRunId: string;
  v3RunId: string;
  v4RunId: string;
  inputHash: string;
  budgetHash: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  humanVerdict?: 'v3' | 'v4' | 'tie' | 'neither' | null;
  createdAt: string;
  completedAt?: string | null;
}

export interface UserFeedbackEvent {
  id: string;
  runId: string;
  answerId: string;
  runtimeSystem: 'v3' | 'v4' | 'alco_v5';
  rating: 'thumbs_up' | 'thumbs_down' | 'neutral';
  chips: string[];
  freeText?: string | null;
  pairVerdict?: 'v3' | 'v4' | 'tie' | 'neither' | null;
  context: {
    taskKind: string;
    route: string[];
    modelRoute: string;
    answerLength: number;
    latencyMs: number;
    costUsd?: number;
  };
  auditStatus: 'queued' | 'completed' | 'failed' | 'skipped';
  createdAt: string;
}

export interface TechnicalAuditReport {
  id: string;
  feedbackId: string;
  runId: string;
  answerId: string;
  blindScores: {
    taskFit: number;
    routing: number;
    search: number;
    sourceAuthority: number;
    claimSupport: number;
    contradictionHandling: number;
    reasoning: number;
    usefulness: number;
    latencyCost: number;
    nonRegression: number;
  };
  feedbackReconciliation:
    | 'valid_technical_failure'
    | 'valid_preference_signal'
    | 'user_misunderstood_grounded_answer'
    | 'liked_but_technically_risky'
    | 'insufficient_evidence';
  rootCauses: string[];
  whatWorked: string[];
  whatFailed: string[];
  proposedPatchIds: string[];
  auditorRoutes: string[];
  createdAt: string;
}

export interface AgentMemory {
  id: string;
  layer: 'user_preference' | 'global_lesson' | 'search_strategy' | 'source_ecology' | 'entity_evidence' | 'project_private';
  scopeKey: string;
  title: string;
  content: string;
  tags: string[];
  domain?: string | null;
  claimType?: string | null;
  projectId?: string | null;
  sourceRunIds: string[];
  sourceAuditIds: string[];
  confidence: number;
  useCount: number;
  successCount: number;
  failureCount: number;
  pinned: boolean;
  archived: boolean;
  containsAuthenticatedContent: boolean;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type LearningPatchStatus =
  | 'observation_only'
  | 'candidate_patch'
  | 'shadow_test'
  | 'limited_rollout'
  | 'default_enabled'
  | 'reverted'
  | 'rejected';

export interface LearningPatch {
  id: string;
  patchType:
    | 'prompt_patch'
    | 'query_pattern_patch'
    | 'search_world_model_patch'
    | 'source_atlas_patch'
    | 'routing_threshold_patch'
    | 'claim_linter_patch'
    | 'contradiction_rule_patch'
    | 'chronology_rule_patch'
    | 'identity_ladder_patch'
    | 'relationship_edge_patch'
    | 'style_preference_patch'
    | 'eval_case_patch';
  targetComponent: string;
  status: LearningPatchStatus;
  scope: 'personal_preference' | 'global_system' | 'experiment_only';
  proposedChange: unknown;
  rationale: string;
  expectedMetricImprovement: Record<string, string>;
  regressionRisk: string;
  evalsRequired: string[];
  supportingAuditIds: string[];
  comparableCases: number;
  reversible: boolean;
  rollbackCondition: string;
  previousVersionId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatchDeployment {
  id: string;
  patchId: string;
  status: 'shadow' | 'limited_rollout' | 'active' | 'rolled_back';
  rolloutPercent: number;
  metricsBefore: Record<string, number>;
  metricsAfter: Record<string, number>;
  rollbackReason?: string | null;
  startedAt: string;
  endedAt?: string | null;
}

export interface PromptModuleVersion {
  id: string;
  moduleKey: string;
  version: number;
  title: string;
  body: string;
  modelTier: 'compact' | 'standard' | 'strong' | 'all';
  status: 'draft' | 'shadow' | 'active' | 'archived' | 'reverted';
  parentVersionId?: string | null;
  checksum: string;
  validation: {
    valid: boolean;
    warnings: string[];
    benchmarkResultIds: string[];
  };
  createdAt: string;
  updatedAt: string;
}

export interface BenchmarkCase {
  id: string;
  name: string;
  category: string;
  source: 'seed' | 'real_run' | 'manual';
  input: unknown;
  expected: Record<string, unknown>;
  tags: string[];
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface BenchmarkResult {
  id: string;
  caseId: string;
  runId?: string | null;
  comparisonId?: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed';
  metrics: Record<string, number>;
  summary: string;
  recommendation: V4ComparisonRun['recommendation'];
  raw: Record<string, unknown>;
  createdAt: string;
  completedAt?: string | null;
}

export interface BenchmarkExport {
  id: string;
  format: 'json' | 'csv' | 'markdown';
  content: string;
  contentType: string;
  filename: string;
  createdAt: string;
}

export interface RuntimePromotionRecommendation {
  taskClass: string;
  comparableCases: number;
  v3Score: number;
  v4Score: number;
  delta: number;
  criticalRegressions: number;
  recommendation: 'keep_v3' | 'recommend_v4' | 'insufficient_data';
  rationale: string;
  updatedAt: string;
}

export interface IntelSkillVersion {
  id: string;
  skillId: string;
  version: number;
  name: string;
  description: string;
  body: string;
  triggers: string[];
  examples: string[];
  preferredAgents: string[];
  preferredTools: string[];
  status: 'draft' | 'active' | 'archived' | 'superseded';
  auditWarnings: string[];
  createdAt: string;
}

export interface IntelRunSnapshot {
  run: IntelRun;
  stages: IntelStage[];
  tasks: IntelTask[];
  events: IntelRunEvent[];
  artifacts: RunArtifact[];
  plan: InvestigationPlan | null;
  checkpoint: IntelCheckpoint | null;
  reasoning?: InvestigationIR | null;
  validation?: ClaimValidationReport | null;
  v4?: {
    supervisor: CognitiveSupervisorSnapshot | null;
    comparison: V4ComparisonRun | null;
    recommendations?: RuntimePromotionRecommendation[];
  };
}

export const INTEL_STAGE_BLUEPRINT: Array<Omit<IntelStage, 'runId' | 'status'>> = [
  { id: 'intake', label: 'Intake + Context Compilation', objective: 'Normalize the conversation, app packets, files, images, state, and attached skills.', dependencies: [], parallel: false, completionCriteria: ['Input packet persisted'] },
  { id: 'vanguard_recon', label: 'Vanguard Quick Reconnaissance', objective: 'Collect a bounded, deduplicated source-grounded seed packet.', dependencies: ['intake'], parallel: false, completionCriteria: ['Vanguard artifact persisted'] },
  { id: 'specialist_planning', label: 'Specialist Planning Wave', objective: 'Gather one evidence-gap plan from every selected specialist.', dependencies: ['vanguard_recon'], parallel: true, completionCriteria: ['All required proposals validated'] },
  { id: 'plan_review', label: 'ALCO/Nexus Plan Review', objective: 'Merge proposals into a dependency-valid operator-editable investigation plan.', dependencies: ['specialist_planning'], parallel: false, completionCriteria: ['Plan accepted or rejected'] },
  { id: 'hidden_trail', label: 'Five-Minute Hidden Trail', objective: 'Develop rival hypotheses, suspicious absences, obscure source pivots, and falsifiers for the accepted plan.', dependencies: ['plan_review'], parallel: false, completionCriteria: ['300-second deliberation budget completed', 'Hidden Trail memo persisted'] },
  { id: 'specialist_swarm', label: 'Specialist Swarm', objective: 'Execute accepted evidence-gap tasks with typed handoffs.', dependencies: ['hidden_trail'], parallel: true, completionCriteria: ['Accepted specialist tasks terminal'] },
  { id: 'reinforcement', label: 'Adaptive Reinforcement', objective: 'Spawn bounded follow-up work only where information value remains material.', dependencies: ['specialist_swarm'], parallel: true, completionCriteria: ['Marginal information value below threshold or budget exhausted'] },
  { id: 'red_team', label: 'Red Team + Evaluator Gate', objective: 'Attack joins, chronology, reliability, causality, confidence, and missing expected evidence.', dependencies: ['reinforcement'], parallel: false, completionCriteria: ['Red Team verdict persisted'] },
  { id: 'synthesis', label: 'Dialectical Synthesis', objective: 'Reconcile leading and rival explanations without erasing contradictions.', dependencies: ['red_team'], parallel: false, completionCriteria: ['Synthesis artifact persisted'] },
  { id: 'alco_final', label: 'ALCO Final Monitor', objective: 'Apply answerability, confidence, state, and presentation contracts.', dependencies: ['synthesis'], parallel: false, completionCriteria: ['Final report persisted'] },
];
