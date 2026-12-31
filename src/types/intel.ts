export interface DossierData {
  profile: {
    name: string;
    aliases: string[];
    roles: string[];
    location: string;
    confidenceScore: number;
    narrativeSummary: string;
    archetype: string;
    riskTolerance: string;
    dominantTraits: string[];
    demographics: {
      age: string;
      gender: string;
      ethnicity: string;
      nationality: string;
    };
  };
  financialForensics: {
    estimatedIncome: string;
    assets: string[];
  };
  digitalFootprint: {
    platforms: string[];
    vulnerabilities: string[];
  };
  neuralInference: {
    coreMotivations: string;
    predictedFutureVectors: string;
    shadowConnections: string;
  };
  timeline: {
    date: string;
    event: string;
    source: string;
  }[];
  network: {
    name: string;
    relation: string;
    notes?: string;
  }[];
  evidence: {
    fact: string;
    sources: { title: string; url: string }[];
  }[];
  experts?: {
    expertId?: string;
    expertName: string;
    domain: string;
    briefing: string;
    keyPoints: string[];
  }[];
  customSections?: {
    title: string;
    type: 'text' | 'list' | 'grid';
    content: any;
  }[];
  /** Set when synthesis used a degraded model path (e.g. rate-limit fallback). */
  generationWarning?: string;
}

export interface BlackboardState {
  target_id: string;
  epistemological_state: {
    cognitive_trace_log: string[];
    bias_warnings_active: string[];
  };
  temporal_state: {
    projected_life_stage: string;
    active_eras: string[];
  };
  base_anchors: {
    identities: string[];
    locations: string[];
  };
  verified_nodes_tier_1: {
    target_facts: string[];
    relational_proxies: string[];
  };
  disambiguation_firewall: {
    status: "CLEAR" | "AMBIGUOUS";
    doppelganger_candidates: string[];
  };
  active_task_queue: string[];
  target_images?: {
    name: string;
    base64: string;
    mimeType: string;
  }[];
}

export type EntityNode = {
  id: string; // e.g. "ENT-001"
  canonical_name: string;
  aliases: string[];
  type: "person" | "company" | "account" | "domain" | "wallet" | "location" | "event" | "artifact";
  attributes: Record<string, string | number | boolean>;
  confidence: number;
  embedding?: number[];
};

export type EvidenceNode = {
  id: string;
  sourceType: "webpage" | "social" | "public_record" | "expert_inference" | "manual_note";
  sourceRef: string;
  excerpt: string;
  reliability: number;
  timestampObserved: string;
  extractedBy: string;
};

export type ClaimNode = {
  id: string;
  subject_entity_id: string;
  predicate: string;
  object: string;
  confidence: number;
  source_refs: string[]; // references evidence IDs
  status: "observed" | "inferred" | "contested";
  claim_type?: string;
  canonical_text?: string;
  evidence_strength?: number;
  supporting_claim_ids?: string[];
  opposing_claim_ids?: string[];
  citation_ids?: string[];
  final_answer_usage?: boolean;
  validation_status?: "pending" | "valid" | "blocked";
  validation_reasons?: string[];
  embedding?: number[];
};

export type RelationEdge = {
  id: string;
  from: string;
  to: string;
  relation: string;
  confidence: number;
  evidence_claim_ids: string[];
  edge_status?: "observed" | "inferred" | "candidate" | "context" | "broken" | "contradicted";
  support_count?: number;
  independent_source_count?: number;
  valid_from?: string;
  valid_to?: string;
  weakest_edge_reason?: string;
  rival_explanations?: string[];
};

export type EventNode = {
  id: string;
  date_or_interval: string;
  description: string;
  involved_entities: string[];
  evidence_refs: string[];
};

export type HypothesisNode = {
  id: string;
  statement: string;
  supporting_claim_ids: string[];
  opposing_claim_ids: string[];
  missing_evidence: string[];
  likely_next_tests: string[];
  confidence: number;
  strongest_rival?: string;
};

export type AssumptionNode = {
  id: string;
  statement: string;
  context_basis: string[];
  expected_observations: string[];
  falsifiers: string[];
  confidence: number;
  status: "active" | "confirmed" | "falsified" | "retired";
  createdBy: string;
};

export type BeliefNode = {
  id: string;
  statement: string;
  confidence: number;
  support: string[];
  weak_points: string[];
  would_increase_confidence_if: string[];
  would_decrease_confidence_if: string[];
  status: "tentative" | "supported" | "contested" | "retired";
};

export type ExpectedEvidenceNode = {
  id: string;
  hypothesis_id?: string;
  expectation: string;
  observation_status: "untested" | "observed" | "missing" | "contradicted";
  support_refs: string[];
  falsifier_refs: string[];
  suspicious_absence: boolean;
};

export type WorldModelNodeType =
  | "principle"
  | "concept"
  | "causal_rule"
  | "constraint"
  | "base_rate"
  | "source_model"
  | "event_type"
  | "reasoning_failure"
  | "domain_practice"
  | "routing_rule"
  | "schema_rule"
  | "expert_lens"
  | "falsifier";

export type WorldModelNode = {
  id: string;
  type: WorldModelNodeType;
  domain: string;
  statement: string;
  operational_steps?: string[];
  diagnostic_questions?: string[];
  connects_to: string[];
  falsified_by: string[];
  retrieval_tags: string[];
  source: string;
  confidence: "low" | "medium" | "high" | "candidate";
  status: "active" | "candidate" | "retired";
  metadata?: Record<string, string | number | boolean>;
};

export type ActivatedWorldModelNode = WorldModelNode & {
  score: number;
  activation_reason: string;
  depth: number;
};

export type TensionNode = {
  id: string;
  type: "identity" | "timeline" | "relation" | "support" | "source" | "narrative" | "cluster" | "expectation" | "assumption";
  description: string;
  involved_node_ids: string[];
  severity: "low" | "medium" | "high" | "critical";
  status: "open" | "escalated" | "resolved";
};

export type FrontierItem = {
  id: string;
  tension_id?: string;
  description: string;
  priority: number;
  recommended_query?: string;
  recommended_agent?: string;
};

export type MeaningMetrics = {
  total_entities: number;
  total_claims: number;
  unresolved_tensions: number;
  high_confidence_relations: number;
  total_beliefs: number;
  missing_expected_evidence: number;
  activated_world_model_nodes: number;
};

export interface MeaningState {
  entities: Record<string, EntityNode>;
  claims: Record<string, ClaimNode>;
  relations: Record<string, RelationEdge>;
  events: Record<string, EventNode>;
  hypotheses: Record<string, HypothesisNode>;
  assumptions: Record<string, AssumptionNode>;
  beliefs: Record<string, BeliefNode>;
  expectedEvidence: Record<string, ExpectedEvidenceNode>;
  activatedWorldModelNodes: Record<string, ActivatedWorldModelNode>;
  tensions: Record<string, TensionNode>;
  evidence: Record<string, EvidenceNode>;
  frontier: FrontierItem[];
  metrics: MeaningMetrics;
}

export type SkillMemory = {
  id: string;
  name: string;
  domain: string;
  triggerPatterns: string[];
  prerequisites: string[];
  procedure: string[];
  expectedArtifacts: string[];
  failureModes: string[];
  confidence: number;
  examples: string[];
  lastConfirmed?: string;
};

export type AgentRole = string;

export interface SearchPolicy {
  focus_terms: string;
  exclude_terms: string;
  source_priority: string;
}

export type StateContribution = {
  summary: string;
  observedFacts: string[];
  inferences: string[];
  entities?: Array<{
    canonicalName: string;
    aliases?: string[];
    type?: EntityNode["type"];
    attributes?: Record<string, string | number | boolean>;
    confidence?: number;
  }>;
  claims?: Array<{
    canonicalText: string;
    subject?: string;
    predicate?: string;
    object?: string;
    confidence?: number;
    status?: ClaimNode["status"];
    claimType?: string;
    sourceRefs?: string[];
    citationIds?: string[];
  }>;
  expectedEvidence?: string[];
  assumptions: Array<{
    statement: string;
    basis: string;
    falsifier: string;
    confidence: number;
  }>;
  hypotheses: Array<{
    statement: string;
    support: string[];
    opposition: string[];
    missingEvidence: string[];
    nextTest: string;
    confidence: number;
    strongestRival?: string;
  }>;
  contradictions: string[];
  frontierTasks: string[];
  jepaFocus?: {
    taskFocus: string;
    rationale: string;
    expectedEvidence: string[];
    falsifier: string;
    priority: "STANDARD" | "HIGH" | "CRITICAL";
  };
};

export type AlcoMonitorReport = {
  status: 'ACCEPTED' | 'ACCEPTED_WITH_WARNINGS';
  warnings: string[];
  downgradedObservedFacts: string[];
  contradictionCount: number;
};

export type InvestigationEventType =
  | 'tool_result'
  | 'agent_prose'
  | 'expert_briefing'
  | 'sub_agent_complete'
  | 'sub_agent_failed'
  | 'state_contribution'
  | 'alco_monitor'
  | 'system_status';

export interface InvestigationEvent {
  type: InvestigationEventType;
  source: string;
  timestamp: string;
  content: string;
  metadata?: any;
}

export interface StateSnapshot {
  blackboard: BlackboardState;
  meaningState: MeaningState;
}

export interface ChatMessage {
  id: string;
  role: AgentRole;
  content: string;
  timestamp: Date;
  isThinking?: boolean;
  thinking?: string;
  thinkingStatus?: 'idle' | 'streaming' | 'done';
  thinkingSource?: 'native' | 'prompted' | 'none';
  runtime?: {
    runId: string;
    kind: 'plan_review' | 'run_status' | 'artifact';
    planVersion?: number;
    runtimeSystem?: 'v3' | 'v4' | 'alco_v5';
    modelRoute?: string;
    modelFallbackFrom?: string | null;
    latencyMs?: number;
    route?: string[];
    taskKind?: string;
    fallbackFrom?: 'v4' | null;
    benchmarkPairId?: string | null;
    /** INTEL-010: distinguishes empty-executive failures from provider failures. */
    failureClass?: 'empty_executive' | string;
  };
}
