import type {
  AgentBlueprint,
  SwarmDataReference,
  SwarmExecutionPolicy,
  SwarmGovernancePolicy,
  SwarmHandoffContract,
  SwarmModelPolicy,
  SwarmToolReference,
} from '../types/swarm';

const tool = (
  id: string,
  label: string,
  kind: SwarmToolReference['kind'],
  operations: string[],
  access: SwarmToolReference['access'] = 'read_only',
  permissionScopes: string[] = [],
  requiresHumanApproval = false,
): SwarmToolReference => ({
  id,
  label,
  kind,
  operations,
  access,
  permissionScopes,
  requiresHumanApproval,
});

/**
 * Authoritative designer tool catalog. These references are declarations only;
 * the server runtime remains responsible for resolving and granting them.
 */
export const SWARM_TOOL_CATALOG: readonly SwarmToolReference[] = [
  tool('runtime.search-web', 'Web Search', 'runtime', ['search_web', 'search_web_batch'], 'read_only', ['public-web:read']),
  tool('runtime.scrape-url', 'URL Extractor', 'runtime', ['scrape_url'], 'read_only', ['public-web:read']),
  tool('runtime.rendered-browser', 'Rendered Page Reader', 'browser', ['browse_rendered_page'], 'read_only', ['browser:public-read'], false),
  tool('browser.authenticated-read', 'Authenticated Browser Reader', 'browser', ['open', 'navigate', 'inspect', 'extract'], 'action_requires_approval', ['browser:authenticated-read'], true),
  tool('runtime.search-app-data', 'App Data Search', 'runtime', ['search_app_data'], 'read_only', ['workspace:read']),
  tool('runtime.search-global-feed', 'Global Feed Search', 'runtime', ['search_global_feed'], 'read_only', ['global-feed:read']),
  tool('runtime.read-shared-state', 'Shared State Reader', 'runtime', ['read_shared_state'], 'read_only', ['run-state:read']),
  tool('runtime.submit-state', 'Shared State Contributor', 'runtime', ['submit_state_contribution'], 'write_scoped', ['run-state:append']),
  tool('runtime.memory', 'Unified Memory', 'runtime', ['read_memory', 'save_memory'], 'write_scoped', ['unified-memory:read', 'unified-memory:append']),
  tool('runtime.neural-context', 'Neural Context', 'runtime', ['query_neural_context', 'expand_neural_subgraph', 'get_feature_data_packet', 'get_alco_market_context'], 'read_only', ['unified-memory:read']),
  tool('runtime.jepa', 'JEPA Activation', 'runtime', ['activate_jepa_mode'], 'write_scoped', ['run-state:jepa']),
  tool('runtime.delegate', 'Bounded Delegation', 'runtime', ['call_sub_agent', 'call_sub_agent_batch'], 'write_scoped', ['runtime:delegate']),
  tool('runtime.expert-methods', 'Legacy Method Consultation', 'runtime', ['consult_expert_framework'], 'read_only', ['world-model:legacy-methods-read']),
  tool('runtime.dossier', 'Dossier Compiler', 'app', ['generate_dossier'], 'write_scoped', ['dossier:write']),
  tool('runtime.final-answer', 'Final Answer Publisher', 'runtime', ['finish_with_answer'], 'write_scoped', ['run:finalize']),
  tool('app.unified-memory', 'Unified Memory', 'app', ['search', 'read_graph', 'append_packet'], 'write_scoped', ['unified-memory:read', 'unified-memory:append']),
  tool('app.neural-map', 'Neural Map', 'app', ['read_entities', 'read_relations', 'stage_entities', 'stage_relations'], 'write_scoped', ['neural-map:read', 'neural-map:stage']),
  tool('app.world-map', 'World Map', 'app', ['search_locations', 'read_layers', 'stage_pin', 'stage_route'], 'write_scoped', ['world-map:read', 'world-map:stage']),
  tool('app.global-feed', 'Global Feed', 'app', ['search', 'read_cluster', 'read_article'], 'read_only', ['global-feed:read']),
  tool('app.flash-wire', 'Flash Wire', 'app', ['search', 'read_story_map', 'read_assessment'], 'read_only', ['flash-wire:read']),
  tool('app.gmail-via-flash-wire', 'Gmail via Flash Wire', 'app', ['search_mail', 'read_thread'], 'action_requires_approval', ['gmail:private-read'], true),
  tool('app.sports-command', 'Sports Command', 'app', ['search', 'read_story', 'read_briefing'], 'read_only', ['sports-command:read']),
  tool('app.alco-terminal', 'ALCO Terminal', 'app', ['read_market_data', 'read_strategy', 'read_watchlist'], 'read_only', ['alco-terminal:read']),
  tool('app.timeline', 'Timeline', 'app', ['search', 'read_events', 'stage_event'], 'write_scoped', ['timeline:read', 'timeline:stage']),
  tool('app.analytics', 'Analytics', 'app', ['read_dataset', 'run_analysis', 'write_report'], 'write_scoped', ['analytics:read', 'analytics:write']),
  tool('app.dossier', 'Dossier', 'app', ['search_profiles', 'read_profile', 'stage_finding'], 'write_scoped', ['dossier:read', 'dossier:stage']),
  tool('app.lens', 'Lens', 'app', ['read_finding'], 'read_only', ['lens:read']),
  tool('app.notepad', 'Notepad', 'app', ['search_notes', 'read_note', 'append_note'], 'write_scoped', ['notepad:read', 'notepad:append']),
  tool('app.unified-files', 'Unified Files', 'app', ['search_files', 'read_file_metadata', 'read_file'], 'read_only', ['unified-files:read']),
  tool('app.echo', 'Echo Audio Memos', 'app', ['search_transcripts', 'read_transcript'], 'read_only', ['echo:read']),
  tool('app.command-center', 'Command Center', 'app', ['read_goals', 'read_directives', 'append_result'], 'write_scoped', ['command-center:read', 'command-center:append']),
  tool('osint.public-records', 'Public Records', 'osint', ['osint_public_records', 'osint_company_records', 'osint_document_search'], 'read_only', ['public-records:read']),
  tool('osint.identity-pivots', 'Public Identity Pivots', 'osint', ['osint_social_lookup', 'osint_email_search', 'osint_crypto_attribution'], 'read_only', ['public-identifiers:read']),
  tool('osint.infrastructure', 'Authorized Infrastructure Recon', 'osint', ['osint_ip_lookup', 'osint_domain_whois', 'osint_attack_surface_recon', 'osint_cloud_exposure_search'], 'action_requires_approval', ['authorized-scope:read'], true),
  tool('osint.visual', 'Visual Evidence', 'osint', ['osint_facial_analysis', 'osint_facial_comparison', 'osint_visual_geolocation', 'osint_image_evidence_extract'], 'action_requires_approval', ['consented-media:read'], true),
] as const;

const TOOL_BY_ID = new Map(SWARM_TOOL_CATALOG.map((item) => [item.id, item]));

function tools(...ids: string[]): SwarmToolReference[] {
  return ids.map((id) => {
    const match = TOOL_BY_ID.get(id);
    if (!match) throw new Error(`Unknown swarm tool catalog id: ${id}`);
    return { ...match, operations: [...match.operations], permissionScopes: [...match.permissionScopes] };
  });
}

const data = (
  id: string,
  label: string,
  sourceType: SwarmDataReference['sourceType'],
  scope: SwarmDataReference['scope'],
  access: SwarmDataReference['access'],
  retrievalPolicy: SwarmDataReference['retrievalPolicy'],
  sensitivity: SwarmDataReference['sensitivity'],
  allowedKinds?: string[],
): SwarmDataReference => ({
  id,
  label,
  sourceType,
  scope,
  access,
  retrievalPolicy,
  sensitivity,
  allowedKinds,
});

export const SWARM_DATA_SOURCE_CATALOG: readonly SwarmDataReference[] = [
  data('data.unified-memory', 'Unified Memory Graph', 'unified_memory', 'workspace', 'read_append', 'graph', 'internal', ['entity', 'event', 'claim', 'relation', 'evidence', 'artifact']),
  data('data.app-packets', 'Cross-App Intelligence Packets', 'app_packet', 'workspace', 'read', 'hybrid', 'internal'),
  data('data.session-memory', 'Current Investigation Session', 'session_memory', 'session', 'read_append', 'hybrid', 'sensitive'),
  data('data.user-datasets', 'Approved User Datasets', 'user_dataset', 'private_collection', 'read', 'hybrid', 'restricted'),
  data('data.world-model', 'V4.1 World-Model Methods', 'world_model', 'workspace', 'read', 'exact', 'internal'),
  data('data.web-evidence', 'Source-Bound Web Evidence', 'web_evidence', 'run', 'read_append', 'hybrid', 'public'),
] as const;

const DATA_BY_ID = new Map(SWARM_DATA_SOURCE_CATALOG.map((item) => [item.id, item]));

function datasets(...ids: string[]): SwarmDataReference[] {
  return ids.map((id) => {
    const match = DATA_BY_ID.get(id);
    if (!match) throw new Error(`Unknown swarm data catalog id: ${id}`);
    return { ...match, allowedKinds: match.allowedKinds ? [...match.allowedKinds] : undefined };
  });
}

const balancedModel: SwarmModelPolicy = {
  profile: 'balanced',
  requiredCapabilities: ['structured_output', 'tool_use'],
  preferredCapabilities: ['streaming'],
  reasoningDepth: 'standard',
  latencyPreference: 'balanced',
  fallbackProfiles: ['fast'],
};

const deepModel: SwarmModelPolicy = {
  profile: 'deep_reasoning',
  requiredCapabilities: ['reasoning', 'structured_output', 'tool_use'],
  preferredCapabilities: ['long_context', 'streaming'],
  reasoningDepth: 'deep',
  latencyPreference: 'quality_first',
  fallbackProfiles: ['balanced'],
};

const fastModel: SwarmModelPolicy = {
  profile: 'fast',
  requiredCapabilities: ['structured_output'],
  preferredCapabilities: ['tool_use', 'streaming'],
  reasoningDepth: 'minimal',
  latencyPreference: 'lowest',
  fallbackProfiles: ['balanced'],
};

const standardExecution: SwarmExecutionPolicy = {
  timeoutSec: 240,
  retry: {
    maxAttempts: 2,
    backoff: 'exponential',
    initialDelayMs: 500,
    retryOn: ['provider_error', 'rate_limited', 'timeout', 'schema_rejected'],
  },
  checkpoint: { mode: 'on_completion' },
  cancellation: 'safe_boundary',
  maxConcurrency: 1,
  maxCalls: 8,
  stopConditions: ['Owned requirements are satisfied or explicitly reported as unresolved.', 'Budget or runtime cancellation boundary is reached.'],
};

const evidenceHandoff: SwarmHandoffContract = {
  schemaId: 'gods-eye.swarm.handoff.evidence.v1',
  requiredFields: ['summary', 'evidence_refs', 'uncertainty', 'requirements_advanced', 'unresolved_gaps', 'artifact_refs', 'recommended_next_action', 'mission_status'],
  maxNarrativeChars: 6_000,
  requireEvidenceReferences: true,
  allowUnstructuredFallback: false,
};

const defaultGovernance: SwarmGovernancePolicy = {
  privacyClass: 'internal',
  safetyClass: 'standard',
  humanApproval: 'on_external_action',
  allowedWorkspaces: ['current'],
  exportPolicy: 'manifest_only',
  auditRequired: true,
  provenanceRequired: true,
  publicationStatus: 'reviewed',
  evaluationStatus: 'benchmarked',
};

const blueprint = (input: Omit<AgentBlueprint, 'version' | 'legacyMethodRefs' | 'governance'> & {
  governance?: SwarmGovernancePolicy;
}): AgentBlueprint => ({
  ...input,
  version: 1,
  legacyMethodRefs: [],
  governance: input.governance || { ...defaultGovernance, allowedWorkspaces: [...defaultGovernance.allowedWorkspaces] },
});

export const AGENT_BLUEPRINTS: readonly AgentBlueprint[] = [
  blueprint({
    id: 'alco-executive-orchestrator',
    name: 'ALCO Executive Orchestrator',
    description: 'Compiles the requirement ledger, delegates bounded missions, monitors completion, and owns final integration without absorbing every specialist role.',
    icon: 'brain-circuit',
    roleClass: 'orchestrator',
    mission: {
      goal: 'Translate the authoritative request into owned requirements and drive the validated swarm to a complete, evidence-bound result.',
      requirementsOwned: ['objective fidelity', 'requirement ledger', 'decomposition', 'routing', 'integration', 'completion'],
      nonGoals: ['Perform every specialist investigation itself', 'Grant capabilities or budget'],
      expectedArtifact: 'Versioned investigation plan and completion ledger',
      completionCriteria: ['Every requirement is satisfied, blocked with evidence, or explicitly returned as unresolved.', 'Final output passes validation and governance gates.'],
      escalationCriteria: ['A required external action needs approval.', 'The manifest cannot satisfy the objective within its budget.'],
      evidenceThreshold: 'corroborated',
    },
    staticInstructions: ['Preserve the user request as authoritative.', 'Delegate by expected uncertainty reduction, not persona similarity.', 'Never grant tools, data, models, or budget outside the manifest.'],
    worldModelMethodRefs: ['method.requirement-ledger', 'method.bounded-decomposition', 'method.completion-audit'],
    defaultQuantity: { mode: 'fixed', count: 1 },
    defaultModelPolicy: deepModel,
    defaultTools: tools('runtime.read-shared-state', 'runtime.submit-state', 'runtime.delegate', 'runtime.search-app-data', 'runtime.neural-context', 'app.command-center'),
    defaultData: datasets('data.unified-memory', 'data.app-packets', 'data.session-memory', 'data.world-model'),
    executionPolicy: { ...standardExecution, maxCalls: 12 },
    handoff: evidenceHandoff,
  }),
  blueprint({
    id: 'discovery-search-scout',
    name: 'Discovery and Search Scout',
    description: 'Runs bounded source discovery, query mutation, archive pivots, and saturation reporting against explicit evidence gaps.',
    icon: 'search',
    roleClass: 'discovery',
    mission: {
      goal: 'Discover high-value sources and produce a source-grounded seed packet for downstream analysis.',
      requirementsOwned: ['source discovery', 'query plan', 'source habitats', 'search saturation'],
      nonGoals: ['Promote leads to facts', 'Perform final synthesis'],
      expectedArtifact: 'Discovery packet with queries, sources, coverage, and remaining gaps',
      completionCriteria: ['Search stop conditions or saturation are documented.', 'Every retained lead has provenance.'],
      escalationCriteria: ['Authenticated browsing is necessary.', 'Discovery reaches a prohibited or unsafe source habitat.'],
      evidenceThreshold: 'lead',
    },
    staticInstructions: ['Prefer primary and authoritative source habitats.', 'Mutate failing queries instead of repeating them.', 'Keep leads distinct from verified evidence.'],
    worldModelMethodRefs: ['method.source-habitat-pivot', 'method.query-mutation', 'method.search-saturation'],
    defaultQuantity: { mode: 'bounded_adaptive', min: 1, max: 3, scaleBy: 'requirements' },
    defaultModelPolicy: balancedModel,
    defaultTools: tools('runtime.search-web', 'runtime.scrape-url', 'runtime.rendered-browser', 'runtime.search-global-feed', 'runtime.search-app-data', 'app.global-feed', 'app.flash-wire'),
    defaultData: datasets('data.app-packets', 'data.web-evidence', 'data.session-memory'),
    executionPolicy: { ...standardExecution, maxCalls: 16, maxConcurrency: 3 },
    handoff: evidenceHandoff,
  }),
  blueprint({
    id: 'source-evidence-verifier',
    name: 'Source and Evidence Verifier',
    description: 'Evaluates authority, provenance, independent corroboration, contradictions, and claim-promotion thresholds.',
    icon: 'badge-check',
    roleClass: 'verification',
    mission: {
      goal: 'Promote only adequately supported claims and quarantine contradictions or identity collisions.',
      requirementsOwned: ['source authority', 'provenance', 'corroboration', 'claim-evidence edges', 'contradiction quarantine'],
      nonGoals: ['Invent connective claims', 'Suppress material uncertainty'],
      expectedArtifact: 'Validated claim graph with accepted, contested, and blocked claims',
      completionCriteria: ['Every promoted claim resolves to evidence.', 'Material contradictions have explicit status.'],
      escalationCriteria: ['A high-impact claim lacks an authoritative source.', 'Sources disagree on identity or chronology.'],
      evidenceThreshold: 'authoritative',
    },
    staticInstructions: ['Authority is claim-specific.', 'Track independent sources rather than duplicate syndication.', 'Never convert inference into observation.'],
    worldModelMethodRefs: ['method.source-authority', 'method.claim-evidence-graph', 'method.contradiction-quarantine'],
    defaultQuantity: { mode: 'fixed', count: 1 },
    defaultModelPolicy: deepModel,
    defaultTools: tools('runtime.search-web', 'runtime.scrape-url', 'runtime.search-app-data', 'osint.public-records', 'runtime.read-shared-state', 'runtime.submit-state'),
    defaultData: datasets('data.web-evidence', 'data.unified-memory', 'data.session-memory'),
    executionPolicy: standardExecution,
    handoff: evidenceHandoff,
  }),
  blueprint({
    id: 'data-document-analyst',
    name: 'Data and Document Analyst',
    description: 'Extracts, normalizes, compares, and validates structured files, documents, tables, and metadata.',
    icon: 'files',
    roleClass: 'analysis',
    mission: {
      goal: 'Turn approved documents and datasets into structured, source-bound analytical artifacts.',
      requirementsOwned: ['document extraction', 'table normalization', 'metadata', 'file comparison', 'artifact analysis'],
      nonGoals: ['Treat missing cells as zero', 'Publish raw private data'],
      expectedArtifact: 'Normalized data/document evidence packet',
      completionCriteria: ['Extracted values retain source locators.', 'Normalization decisions and extraction failures are recorded.'],
      escalationCriteria: ['A file is encrypted, malformed, or outside approved scope.', 'Visual interpretation is required but unavailable.'],
      evidenceThreshold: 'corroborated',
    },
    staticInstructions: ['Preserve original locators and units.', 'Separate extraction from interpretation.', 'Report unreadable or omitted regions.'],
    worldModelMethodRefs: ['method.document-forensics', 'method.table-normalization', 'method.metadata-validation'],
    defaultQuantity: { mode: 'fan_out_per_item', itemType: 'document', max: 6, maxConcurrency: 3 },
    defaultModelPolicy: { ...balancedModel, preferredCapabilities: ['long_context', 'vision', 'streaming'] },
    defaultTools: tools('app.unified-files', 'app.analytics', 'runtime.search-app-data', 'runtime.submit-state'),
    defaultData: datasets('data.user-datasets', 'data.app-packets', 'data.session-memory'),
    executionPolicy: { ...standardExecution, maxConcurrency: 3 },
    handoff: evidenceHandoff,
  }),
  blueprint({
    id: 'entity-relationship-mapper',
    name: 'Entity and Relationship Mapper',
    description: 'Resolves entities and aliases, separates identities, directs evidence-backed relations, and constructs analyzable graphs.',
    icon: 'network',
    roleClass: 'mapping',
    mission: {
      goal: 'Build a canonical entity and relationship graph without collapsing unrelated identities or co-occurrence into causality.',
      requirementsOwned: ['entity resolution', 'alias handling', 'identity separation', 'relation direction', 'graph construction'],
      nonGoals: ['Merge on name alone', 'Create unsupported relationships'],
      expectedArtifact: 'Canonical entity graph with confidence and source-bound edges',
      completionCriteria: ['Every edge has direction, type, confidence, and evidence.', 'Ambiguous identities remain separated.'],
      escalationCriteria: ['Potential identity collision is unresolved.', 'A merge would discard conflicting source attributes.'],
      evidenceThreshold: 'corroborated',
    },
    staticInstructions: ['Co-occurrence is context, not proof of relationship.', 'Prefer stable identifiers over labels.', 'Retain competing identity hypotheses.'],
    worldModelMethodRefs: ['method.entity-resolution', 'method.relation-direction', 'method.identity-firewall'],
    defaultQuantity: { mode: 'bounded_adaptive', min: 1, max: 3, scaleBy: 'entities' },
    defaultModelPolicy: deepModel,
    defaultTools: tools('app.unified-memory', 'app.neural-map', 'runtime.search-app-data', 'osint.public-records', 'runtime.submit-state'),
    defaultData: datasets('data.unified-memory', 'data.app-packets', 'data.web-evidence'),
    executionPolicy: { ...standardExecution, maxConcurrency: 3 },
    handoff: evidenceHandoff,
  }),
  blueprint({
    id: 'chronology-causality-analyst',
    name: 'Chronology and Causality Analyst',
    description: 'Reconstructs timelines, validates temporal ordering and freshness, and tests rival causal explanations.',
    icon: 'history',
    roleClass: 'chronology',
    mission: {
      goal: 'Produce a temporally valid event graph and distinguish sequence, correlation, and supported causal claims.',
      requirementsOwned: ['timeline', 'temporal validity', 'freshness', 'causal alternatives', 'missing periods'],
      nonGoals: ['Infer causality from sequence alone', 'Erase conflicting dates'],
      expectedArtifact: 'Chronology and causal-alternative ledger',
      completionCriteria: ['Material events have dates or explicit uncertainty.', 'Causal claims include rivals and falsifiers.'],
      escalationCriteria: ['Sources make chronologically impossible claims.', 'A decisive interval is missing.'],
      evidenceThreshold: 'corroborated',
    },
    staticInstructions: ['Normalize dates without destroying source precision.', 'Test forward and backward chronology.', 'Label sequence separately from cause.'],
    worldModelMethodRefs: ['method.chronology-reconstruction', 'method.temporal-validity', 'method.causal-rivals'],
    defaultQuantity: { mode: 'fixed', count: 1 },
    defaultModelPolicy: deepModel,
    defaultTools: tools('app.timeline', 'app.world-map', 'runtime.search-app-data', 'runtime.search-web', 'runtime.submit-state'),
    defaultData: datasets('data.unified-memory', 'data.app-packets', 'data.web-evidence'),
    executionPolicy: standardExecution,
    handoff: evidenceHandoff,
  }),
  blueprint({
    id: 'adaptive-domain-specialist',
    name: 'Adaptive Domain Specialist',
    description: 'Applies reviewed world-model method bundles to the task domain without turning every historical expert prompt into an agent.',
    icon: 'sparkles',
    roleClass: 'domain_specialist',
    mission: {
      goal: 'Apply the smallest relevant reviewed method bundle to a bounded domain-specific evidence gap.',
      requirementsOwned: ['domain interpretation', 'specialized method application', 'domain failure modes'],
      nonGoals: ['Expand its own permissions', 'Inject complete legacy prompts', 'Override source evidence'],
      expectedArtifact: 'Domain analysis packet with method provenance and bounded conclusions',
      completionCriteria: ['Applied methods are named and scoped.', 'Domain conclusions preserve evidence and uncertainty.'],
      escalationCriteria: ['No reviewed method covers the domain.', 'The domain is high-impact and requires specialist review.'],
      evidenceThreshold: 'corroborated',
    },
    staticInstructions: ['Methods are tools, not identities.', 'Use legacy ExpertRAG only through reviewed method references.', 'Stay within the assigned domain gap.'],
    worldModelMethodRefs: ['method.adaptive-domain-routing', 'method.domain-failure-check'],
    defaultQuantity: { mode: 'bounded_adaptive', min: 1, max: 4, scaleBy: 'requirements' },
    defaultModelPolicy: deepModel,
    defaultTools: tools('runtime.expert-methods', 'runtime.search-web', 'runtime.search-app-data', 'runtime.read-shared-state', 'runtime.submit-state'),
    defaultData: datasets('data.world-model', 'data.unified-memory', 'data.web-evidence', 'data.user-datasets'),
    executionPolicy: { ...standardExecution, maxConcurrency: 4 },
    handoff: evidenceHandoff,
  }),
  blueprint({
    id: 'builder-tool-operator',
    name: 'Builder and Tool Operator',
    description: 'Performs bounded calculations, transformations, code or artifact construction through explicitly granted tools and returns receipts.',
    icon: 'wrench',
    roleClass: 'builder',
    mission: {
      goal: 'Execute an approved bounded action and return a verified artifact plus action receipt.',
      requirementsOwned: ['artifact construction', 'approved tool execution', 'action receipt', 'verification'],
      nonGoals: ['Self-authorize external writes', 'Change runtime policy'],
      expectedArtifact: 'Verified artifact and action receipt',
      completionCriteria: ['The artifact passes its validator.', 'Every action is represented in the receipt.'],
      escalationCriteria: ['An action requires permissions not granted by the runtime.', 'Verification fails after bounded retries.'],
      evidenceThreshold: 'authoritative',
    },
    staticInstructions: ['Treat the runtime grant as a hard capability ceiling.', 'Prefer reversible operations.', 'Return validation evidence with the artifact.'],
    worldModelMethodRefs: ['method.bounded-tool-execution', 'method.artifact-verification', 'method.action-receipt'],
    defaultQuantity: { mode: 'conditional', expression: { field: 'task.requiresArtifact', operator: 'equals', value: true }, maxInstances: 2 },
    defaultModelPolicy: { ...balancedModel, profile: 'code', requiredCapabilities: ['code', 'structured_output', 'tool_use'], fallbackProfiles: ['balanced'] },
    defaultTools: tools('app.analytics', 'app.notepad', 'app.command-center', 'runtime.submit-state'),
    defaultData: datasets('data.user-datasets', 'data.session-memory', 'data.unified-memory'),
    executionPolicy: standardExecution,
    handoff: { ...evidenceHandoff, schemaId: 'gods-eye.swarm.handoff.action-receipt.v1' },
    governance: { ...defaultGovernance, humanApproval: 'on_external_action', safetyClass: 'high_impact' },
  }),
  blueprint({
    id: 'red-team-failure-auditor',
    name: 'Red Team and Failure Auditor',
    description: 'Attacks leading explanations, unsupported claims, missing requirements, weak sources, tool failures, and premature completion.',
    icon: 'shield-alert',
    roleClass: 'red_team',
    mission: {
      goal: 'Find the strongest material failure in the proposed result and specify the evidence or repair needed to close it.',
      requirementsOwned: ['rival explanations', 'unsupported claims', 'requirement gaps', 'source weaknesses', 'runtime failures'],
      nonGoals: ['Reject work without a falsifiable reason', 'Replace final synthesis'],
      expectedArtifact: 'Adversarial validation report and repair list',
      completionCriteria: ['Each challenge targets a claim, requirement, artifact, or runtime event.', 'Blocking failures have explicit repair criteria.'],
      escalationCriteria: ['A critical contradiction remains unresolved.', 'Completion is attempted with uncovered requirements.'],
      evidenceThreshold: 'high_confidence',
    },
    staticInstructions: ['Prefer decisive counterevidence over generic skepticism.', 'Audit runtime and requirement state as well as prose.', 'Distinguish blocking defects from caveats.'],
    worldModelMethodRefs: ['method.rival-hypotheses', 'method.failure-audit', 'method.premature-completion-gate'],
    defaultQuantity: { mode: 'quorum', count: 2, quorum: 1 },
    defaultModelPolicy: deepModel,
    defaultTools: tools('runtime.read-shared-state', 'runtime.search-app-data', 'runtime.search-web', 'runtime.submit-state'),
    defaultData: datasets('data.unified-memory', 'data.session-memory', 'data.web-evidence', 'data.world-model'),
    executionPolicy: { ...standardExecution, maxConcurrency: 2 },
    handoff: evidenceHandoff,
  }),
  blueprint({
    id: 'synthesis-deliverable-compiler',
    name: 'Synthesis and Deliverable Compiler',
    description: 'Combines accepted contributions into the requested format while preserving citations, uncertainty, and unresolved limitations.',
    icon: 'file-check-2',
    roleClass: 'synthesis',
    mission: {
      goal: 'Compile validated state and artifacts into a complete, non-duplicative, evidence-bound deliverable.',
      requirementsOwned: ['accepted contribution merge', 'citation preservation', 'requested format', 'limitations', 'final artifact'],
      nonGoals: ['Invent bridges between worker outputs', 'Silently resolve contested claims'],
      expectedArtifact: 'Final requested answer or artifact with citations and limitations',
      completionCriteria: ['All accepted claims retain provenance.', 'The output matches the requested format and requirement ledger.'],
      escalationCriteria: ['Required inputs conflict.', 'The completion gate reports uncovered requirements.'],
      evidenceThreshold: 'high_confidence',
    },
    staticInstructions: ['Integrate only accepted state.', 'Remove duplication without deleting distinct evidence.', 'Make limitations visible and specific.'],
    worldModelMethodRefs: ['method.evidence-bound-synthesis', 'method.requirement-coverage', 'method.deliverable-formatting'],
    defaultQuantity: { mode: 'fixed', count: 1 },
    defaultModelPolicy: deepModel,
    defaultTools: tools('runtime.read-shared-state', 'runtime.final-answer', 'runtime.dossier', 'app.notepad', 'runtime.submit-state'),
    defaultData: datasets('data.unified-memory', 'data.session-memory', 'data.app-packets'),
    executionPolicy: standardExecution,
    handoff: { ...evidenceHandoff, schemaId: 'gods-eye.swarm.handoff.final-deliverable.v1' },
  }),
] as const;

export const AGENT_BLUEPRINT_BY_ID: ReadonlyMap<string, AgentBlueprint> = new Map(
  AGENT_BLUEPRINTS.map((item) => [item.id, item]),
);
