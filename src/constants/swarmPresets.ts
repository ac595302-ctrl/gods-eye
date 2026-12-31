import { AGENT_BLUEPRINT_BY_ID, SWARM_DATA_SOURCE_CATALOG, SWARM_TOOL_CATALOG } from './swarmAgentBlueprints';
import type {
  AgentBlueprint,
  SwarmAgentNode,
  SwarmBudgetPolicy,
  SwarmDataReference,
  SwarmDataSourceNode,
  SwarmEdge,
  SwarmGovernancePolicy,
  SwarmHumanApprovalNode,
  SwarmJoinNode,
  SwarmManifest,
  SwarmNode,
  SwarmOutputNode,
  SwarmPort,
  SwarmStateBusNode,
  SwarmToolNode,
} from '../types/swarm';

const PRESET_DATE = '2026-07-17T00:00:00.000Z';

const DEFAULT_BUDGET: SwarmBudgetPolicy = {
  tokenBudget: 80_000,
  searchBudget: 40,
  dollarBudgetUsd: 10,
  wallClockSec: 1_800,
  browserSec: 600,
  modelCallBudget: 48,
  toolCallBudget: 120,
  maxConcurrency: 4,
  maxAgentInstances: 18,
  maxGraphDepth: 24,
  maxRetries: 2,
};

const DEFAULT_GOVERNANCE: SwarmGovernancePolicy = {
  privacyClass: 'internal',
  safetyClass: 'standard',
  humanApproval: 'on_external_action',
  allowedWorkspaces: ['current'],
  exportPolicy: 'manifest_only',
  auditRequired: true,
  provenanceRequired: true,
  publicationStatus: 'published',
  evaluationStatus: 'benchmarked',
};

const input = (id: string, label: string, dataType: SwarmPort['dataType'] = 'any', multiple = true): SwarmPort => ({
  id,
  label,
  direction: 'input',
  dataType,
  multiple,
});

const output = (id: string, label: string, dataType: SwarmPort['dataType'] = 'any', multiple = true): SwarmPort => ({
  id,
  label,
  direction: 'output',
  dataType,
  multiple,
});

const AGENT_PORTS: SwarmPort[] = [
  input('in', 'Mission', 'task'),
  input('evidence-in', 'Evidence', 'evidence'),
  input('state-in', 'State', 'any'),
  output('out', 'Handoff', 'artifact'),
  output('evidence-out', 'Evidence', 'evidence'),
  output('state-out', 'State contribution', 'any'),
  output('error', 'Failure', 'error'),
];

const STATE_BUS_PORTS: Record<SwarmStateBusNode['config']['bus'], SwarmPort[]> = {
  blackboard: [
    input('contribution', 'Contribution', 'blackboard_state'),
    input('evidence', 'Evidence update', 'evidence'),
    input('checkpoint', 'Checkpoint', 'artifact'),
    output('snapshot', 'Blackboard snapshot', 'blackboard_state'),
    output('requirements', 'Requirement ledger', 'requirement_ledger'),
    output('alerts', 'Contradictions and gaps', 'control'),
  ],
  meaning_state: [
    input('contribution', 'Semantic contribution', 'meaning_state'),
    input('evidence', 'Claim/evidence update', 'evidence'),
    input('checkpoint', 'Checkpoint', 'artifact'),
    output('snapshot', 'Meaning snapshot', 'meaning_state'),
    output('claim-graph', 'Claim graph', 'claim_graph'),
    output('entity-graph', 'Entity graph', 'entity_graph'),
  ],
  jepa: [
    input('contribution', 'Prediction update', 'jepa_state'),
    input('evidence', 'Observed evidence', 'evidence'),
    input('checkpoint', 'Checkpoint', 'artifact'),
    output('snapshot', 'JEPA snapshot', 'jepa_state'),
    output('frontier', 'Expected evidence frontier', 'hypothesis'),
    output('falsifiers', 'Falsifiers and rivals', 'control'),
  ],
};

function cloneBlueprint<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function blueprint(id: string): AgentBlueprint {
  const match = AGENT_BLUEPRINT_BY_ID.get(id);
  if (!match) throw new Error(`Unknown swarm blueprint ${id}`);
  return cloneBlueprint(match);
}

function makeAgent(
  id: string,
  blueprintId: string,
  x: number,
  y: number,
  stageId: SwarmAgentNode['stageId'],
  options: {
    label?: string;
    objective?: string;
    legacyMethodRefs?: string[];
    modelDepth?: SwarmAgentNode['config']['modelPolicy']['reasoningDepth'];
    quantity?: SwarmAgentNode['config']['quantity'];
  } = {},
): SwarmAgentNode {
  const source = blueprint(blueprintId);
  return {
    id,
    kind: 'agent',
    label: options.label || source.name,
    description: source.description,
    position: { x, y },
    width: 300,
    height: 168,
    enabled: true,
    ports: cloneBlueprint(AGENT_PORTS),
    stageId,
    config: {
      blueprintId,
      missionOverride: options.objective ? { goal: options.objective } : undefined,
      quantity: options.quantity || source.defaultQuantity,
      modelPolicy: {
        ...source.defaultModelPolicy,
        reasoningDepth: options.modelDepth || source.defaultModelPolicy.reasoningDepth,
      },
      tools: source.defaultTools,
      data: source.defaultData,
      worldModelMethodRefs: source.worldModelMethodRefs,
      legacyMethodRefs: options.legacyMethodRefs || source.legacyMethodRefs,
      executionPolicy: source.executionPolicy,
      handoff: source.handoff,
    },
  };
}

function makeStateBus(bus: SwarmStateBusNode['config']['bus'], y: number): SwarmStateBusNode {
  const label = bus === 'blackboard' ? 'Blackboard State Bus' : bus === 'meaning_state' ? 'Meaning State Bus' : 'JEPA World-Model Bus';
  return {
    id: `state-${bus.replace('_', '-')}`,
    kind: 'state_bus',
    label,
    description: 'Versioned shared state with typed multi-agent read and contribution ports.',
    position: { x: 340, y },
    width: 820,
    height: 126,
    enabled: true,
    ports: cloneBlueprint(STATE_BUS_PORTS[bus]),
    config: {
      bus,
      access: 'read_write',
      retention: 'run',
      mergeStrategy: bus === 'blackboard' ? 'append_only' : bus === 'meaning_state' ? 'claim_aware_merge' : 'versioned_merge',
    },
  };
}

function makeDataNode(): SwarmDataSourceNode {
  const data = cloneBlueprint(SWARM_DATA_SOURCE_CATALOG.find((item) => item.id === 'data.unified-memory')) as SwarmDataReference | undefined;
  if (!data) throw new Error('Unified Memory data catalog entry is required.');
  return {
    id: 'data-unified-memory',
    kind: 'data_source',
    label: 'Unified Memory + App Packets',
    description: 'Scoped graph, evidence, app packets, user datasets, and run memory. Data remains retrievable rather than prompt-injected.',
    position: { x: 0, y: 0 },
    width: 300,
    height: 150,
    enabled: true,
    ports: [output('out', 'Scoped evidence', 'evidence')],
    config: { data, queryTemplate: 'Retrieve only evidence and context relevant to the owned requirements.' },
  };
}

function makeToolNode(id: string, toolId: string, label: string, x: number, y: number): SwarmToolNode {
  const match = SWARM_TOOL_CATALOG.find((item) => item.id === toolId);
  if (!match) throw new Error(`Unknown swarm tool ${toolId}`);
  return {
    id,
    kind: 'tool',
    label,
    description: `Runtime-resolved capability reference: ${match.label}.`,
    position: { x, y },
    width: 240,
    height: 112,
    enabled: true,
    ports: [input('in', 'Bounded request or evidence', 'any'), output('out', 'Tool receipt', 'any'), output('error', 'Tool failure', 'error')],
    config: { tool: cloneBlueprint(match) },
  };
}

function makeJoin(id: string, label: string, x: number, y: number, strategy: SwarmJoinNode['config']['strategy']): SwarmJoinNode {
  return {
    id,
    kind: 'join',
    label,
    description: `Deterministic ${strategy.replaceAll('_', ' ')} join.`,
    position: { x, y },
    width: 270,
    height: 136,
    enabled: true,
    ports: [input('in', 'Branch results', 'artifact'), output('out', 'Joined result', 'artifact'), output('error', 'Join failure', 'error')],
    config: { strategy, minimumInputs: 2, timeoutSec: 300, onTimeout: 'continue_partial' },
  };
}

function makeApproval(x: number, y: number): SwarmHumanApprovalNode {
  return {
    id: 'approval-plan',
    kind: 'human_approval',
    label: 'Plan Approval',
    description: 'Pause after evidence-grounded planning; approval cannot expand the validated permission or budget ceiling.',
    position: { x, y },
    width: 260,
    height: 140,
    enabled: true,
    ports: [input('in', 'Plan', 'artifact'), output('approved', 'Approved', 'approval'), output('rejected', 'Rejected', 'approval')],
    config: { prompt: 'Review and approve the evidence-grounded swarm plan.', timeoutSec: 86_400, onTimeout: 'pause', requiredRole: 'workspace-operator' },
  };
}

function makeOutput(
  id: string,
  kind: SwarmOutputNode['kind'],
  label: string,
  x: number,
  y: number,
): SwarmOutputNode {
  return {
    id,
    kind,
    label,
    description: kind === 'final_answer' ? 'Publishes only after deterministic completion validation.' : 'Validates requirement, evidence, schema, and contradiction state.',
    position: { x, y },
    width: 280,
    height: 140,
    enabled: true,
    ports: [input('in', 'Candidate artifact', 'artifact'), output('out', 'Validated artifact', 'artifact'), output('blocked', 'Blocked', 'control')],
    stageId: kind === 'final_answer' ? 'alco_final' : kind === 'completion_gate' ? 'synthesis' : 'red_team',
    config: {
      outputSchemaId: kind === 'final_answer' ? 'gods-eye.v4.1.final-answer.v1' : 'gods-eye.v4.1.validation.v1',
      validationRules: ['Preserve the requirement ledger.', 'Resolve citations to source-bound evidence.', 'Keep contested claims explicit.'],
      minimumRequirementCoverage: kind === 'completion_gate' ? 1 : undefined,
      minimumEvidenceCoverage: kind === 'completion_gate' ? 0.9 : undefined,
      blockOnUnresolvedContradictions: kind === 'completion_gate',
    },
  };
}

function edge(
  id: string,
  source: string,
  target: string,
  options: Partial<SwarmEdge> & { sourceHandle?: string; targetHandle?: string } = {},
): SwarmEdge {
  return {
    id,
    source,
    sourceHandle: options.sourceHandle || 'out',
    target,
    targetHandle: options.targetHandle || 'in',
    kind: options.kind || 'success',
    enabled: options.enabled ?? true,
    priority: options.priority ?? 0,
    condition: options.condition,
    dataContract: options.dataContract,
    loopPolicy: options.loopPolicy,
  };
}

function stateEdges(agentIds: string[]): SwarmEdge[] {
  const buses: Array<{ id: string; out: string; type: 'blackboard_state' | 'meaning_state' | 'jepa_state' }> = [
    { id: 'state-blackboard', out: 'snapshot', type: 'blackboard_state' },
    { id: 'state-meaning-state', out: 'snapshot', type: 'meaning_state' },
    { id: 'state-jepa', out: 'snapshot', type: 'jepa_state' },
  ];
  const result: SwarmEdge[] = [];
  for (const agentId of agentIds) {
    for (const bus of buses) {
      result.push(edge(`state-read-${bus.id}-${agentId}`, bus.id, agentId, {
        sourceHandle: bus.out,
        targetHandle: 'state-in',
        kind: 'always',
        dataContract: { dataType: bus.type },
      }));
      result.push(edge(`state-write-${agentId}-${bus.id}`, agentId, bus.id, {
        sourceHandle: 'state-out',
        targetHandle: 'contribution',
        kind: 'success',
        dataContract: { dataType: bus.type },
      }));
    }
  }
  return result;
}

function baseNodes(): SwarmNode[] {
  return [makeDataNode(), makeStateBus('blackboard', 620), makeStateBus('meaning_state', 770), makeStateBus('jepa', 920)];
}

function makeManifest(input: Omit<SwarmManifest, 'schemaVersion' | 'createdAt' | 'updatedAt' | 'governance'> & {
  governance?: SwarmGovernancePolicy;
}): SwarmManifest {
  return {
    ...input,
    schemaVersion: '4.1',
    createdAt: PRESET_DATE,
    updatedAt: PRESET_DATE,
    governance: input.governance || cloneBlueprint(DEFAULT_GOVERNANCE),
  };
}

function standardPreset(): SwarmManifest {
  const agents = [
    makeAgent('agent-orchestrator', 'alco-executive-orchestrator', 420, 0, 'intake'),
  ];
  const nodes: SwarmNode[] = [
    ...baseNodes(),
    ...agents,
    makeToolNode('tool-search', 'runtime.search-web', 'Bounded Tool Calls', 800, 0),
    makeOutput('gate-completion', 'completion_gate', 'Completion Gate', 1_180, 0),
    makeOutput('final-answer', 'final_answer', 'ALCO Final Answer', 1_520, 0),
  ];
  const flow = [
    edge('flow-data-orchestrator', 'data-unified-memory', 'agent-orchestrator', { sourceHandle: 'out', targetHandle: 'evidence-in', dataContract: { dataType: 'evidence' } }),
    edge('flow-orchestrator-tools', 'agent-orchestrator', 'tool-search'),
    edge('flow-tools-gate', 'tool-search', 'gate-completion'),
    edge('flow-gate-final', 'gate-completion', 'final-answer'),
  ];
  return makeManifest({
    id: 'swarm-preset-standard',
    name: 'Standard',
    description: 'Direct ALCO V5 investigation with bounded tool calls, shared Blackboard, Meaning, and JEPA state, plus deterministic completion.',
    version: 1,
    presetKind: 'standard',
    runtimeMode: 'standard',
    entryNodeIds: ['data-unified-memory', 'state-blackboard', 'state-meaning-state', 'state-jepa'],
    terminalNodeIds: ['final-answer'],
    nodes,
    edges: [...flow, ...stateEdges(agents.map((item) => item.id))],
    budget: cloneBlueprint(DEFAULT_BUDGET),
    metadata: { author: 'God\'s Eye', tags: ['standard', 'evidence-first', 'v4.1'] },
  });
}

function deepThinkPreset(extended: boolean): SwarmManifest {
  const agents = [
    makeAgent('agent-orchestrator', 'alco-executive-orchestrator', 340, 0, 'intake', { modelDepth: extended ? 'extended' : 'deep' }),
    makeAgent('agent-scout', 'discovery-search-scout', 680, 0, 'vanguard_recon'),
    makeAgent('agent-documents', 'data-document-analyst', 1_450, -320, 'specialist_swarm'),
    makeAgent('agent-entities', 'entity-relationship-mapper', 1_450, -100, 'specialist_swarm'),
    makeAgent('agent-chronology', 'chronology-causality-analyst', 1_450, 120, 'specialist_swarm'),
    makeAgent('agent-domain', 'adaptive-domain-specialist', 1_450, 340, 'specialist_swarm', { modelDepth: extended ? 'extended' : 'deep' }),
    ...(extended ? [makeAgent('agent-builder', 'builder-tool-operator', 1_450, 560, 'specialist_swarm')] : []),
    makeAgent('agent-verifier', 'source-evidence-verifier', 2_110, 0, 'reinforcement'),
    makeAgent('agent-red-team', 'red-team-failure-auditor', 2_450, 0, 'red_team', {
      quantity: extended ? { mode: 'competitive', count: 3, selection: 'verifier', maxConcurrency: 3 } : { mode: 'quorum', count: 2, quorum: 1 },
      modelDepth: extended ? 'extended' : 'deep',
    }),
    makeAgent('agent-synthesis', 'synthesis-deliverable-compiler', 2_790, 0, 'synthesis', { modelDepth: extended ? 'extended' : 'deep' }),
  ];
  const split: SwarmNode = {
    id: 'split-specialists',
    kind: 'parallel_split',
    label: 'Specialist Fan-Out',
    description: 'Runs distinct owned requirements concurrently within the global concurrency ceiling.',
    position: { x: 1_100, y: 0 },
    width: 260,
    height: 132,
    enabled: true,
    ports: [input('in', 'Approved plan', 'artifact'), output('documents', 'Documents', 'task'), output('entities', 'Entities', 'task'), output('chronology', 'Chronology', 'task'), output('domain', 'Domain', 'task'), ...(extended ? [output('builder', 'Builder', 'task')] : [])],
    config: { maxParallelism: extended ? 5 : 4 },
  };
  const join = makeJoin('join-specialists', 'Evidence Join', 1_790, 0, extended ? 'merge_non_conflicting' : 'requirement_coverage');
  const searchTool = makeToolNode('tool-search', 'runtime.search-web', 'Search + Extract', 1_000, -300);
  const browserTool = makeToolNode('tool-browser', 'runtime.rendered-browser', 'Read-Only Browser', 1_000, -470);
  const approval = extended ? makeApproval(1_020, 0) : null;
  const nodes: SwarmNode[] = [
    ...baseNodes(), ...agents, searchTool, browserTool, split, join,
    ...(approval ? [approval] : []),
    makeOutput('evaluator-final', 'evaluator', 'Evidence + Schema Evaluator', 3_130, 0),
    makeOutput('gate-completion', 'completion_gate', 'V4.1 Completion Gate', 3_470, 0),
    makeOutput('final-answer', 'final_answer', 'ALCO Final Answer', 3_810, 0),
  ];
  const planningTarget = approval ? approval.id : split.id;
  const planningHandle = approval ? 'in' : 'in';
  const flow: SwarmEdge[] = [
    edge('flow-data-orchestrator', 'data-unified-memory', 'agent-orchestrator', { sourceHandle: 'out', targetHandle: 'evidence-in', dataContract: { dataType: 'evidence' } }),
    edge('flow-orchestrator-scout', 'agent-orchestrator', 'agent-scout'),
    edge('flow-scout-search', 'agent-scout', 'tool-search'),
    edge('flow-search-browser', 'tool-search', 'tool-browser', { dataContract: { dataType: 'evidence' } }),
    edge('flow-browser-planning', 'tool-browser', planningTarget, { targetHandle: planningHandle, dataContract: { dataType: approval ? 'artifact' : 'task' } }),
    ...(approval ? [edge('flow-approval-split', approval.id, split.id, { sourceHandle: 'approved', targetHandle: 'in', kind: 'approval_granted', dataContract: { dataType: 'approval' } })] : []),
    edge('flow-split-documents', split.id, 'agent-documents', { sourceHandle: 'documents' }),
    edge('flow-split-entities', split.id, 'agent-entities', { sourceHandle: 'entities' }),
    edge('flow-split-chronology', split.id, 'agent-chronology', { sourceHandle: 'chronology' }),
    edge('flow-split-domain', split.id, 'agent-domain', { sourceHandle: 'domain' }),
    ...(extended ? [edge('flow-split-builder', split.id, 'agent-builder', { sourceHandle: 'builder' })] : []),
    edge('flow-documents-join', 'agent-documents', join.id),
    edge('flow-entities-join', 'agent-entities', join.id),
    edge('flow-chronology-join', 'agent-chronology', join.id),
    edge('flow-domain-join', 'agent-domain', join.id),
    ...(extended ? [edge('flow-builder-join', 'agent-builder', join.id)] : []),
    edge('flow-join-verifier', join.id, 'agent-verifier'),
    edge('flow-verifier-red-team', 'agent-verifier', 'agent-red-team'),
    edge('flow-red-team-synthesis', 'agent-red-team', 'agent-synthesis'),
    edge('flow-synthesis-evaluator', 'agent-synthesis', 'evaluator-final'),
    edge('flow-evaluator-gate', 'evaluator-final', 'gate-completion'),
    edge('flow-gate-final', 'gate-completion', 'final-answer'),
  ];
  const budget = cloneBlueprint(DEFAULT_BUDGET);
  if (extended) {
    budget.tokenBudget = 160_000;
    budget.searchBudget = 90;
    budget.dollarBudgetUsd = 28;
    budget.wallClockSec = 3_600;
    budget.browserSec = 1_200;
    budget.modelCallBudget = 96;
    budget.toolCallBudget = 240;
    budget.maxConcurrency = 6;
    budget.maxAgentInstances = 30;
  } else {
    budget.tokenBudget = 110_000;
    budget.searchBudget = 60;
    budget.maxAgentInstances = 24;
  }
  return makeManifest({
    id: extended ? 'swarm-preset-deep-think-extended' : 'swarm-preset-deep-think',
    name: extended ? 'Deep Think Extended' : 'Deep Think',
    description: extended
      ? 'Approval-gated, long-running multi-specialist workflow with browser research, bounded building, competitive red team, and extended reasoning.'
      : 'Evidence-first reconnaissance, parallel specialist analysis, verification, red team, and synthesis.',
    version: 1,
    presetKind: extended ? 'deep_think_extended' : 'deep_think',
    runtimeMode: extended ? 'deep_think_extended' : 'deep_think',
    entryNodeIds: ['data-unified-memory', 'state-blackboard', 'state-meaning-state', 'state-jepa'],
    terminalNodeIds: ['final-answer'],
    nodes,
    edges: [...flow, ...stateEdges(agents.map((item) => item.id))],
    budget,
    metadata: { author: 'God\'s Eye', tags: [extended ? 'deep-think-extended' : 'deep-think', 'browser', 'multi-agent', 'v4.1'] },
  });
}

function legacyV3Preset(): SwarmManifest {
  const agents = [
    makeAgent('agent-orchestrator', 'alco-executive-orchestrator', 340, 0, 'intake', { label: 'V3 Pro Orchestrator' }),
    makeAgent('agent-scout', 'discovery-search-scout', 680, 0, 'vanguard_recon', { label: 'Vanguard Compatibility Scout' }),
    makeAgent('agent-legacy-specialist', 'adaptive-domain-specialist', 1_020, 0, 'specialist_swarm', {
      label: 'Legacy Expert Method Adapter',
      legacyMethodRefs: ['expertrag:legacy-corpus:auto-route'],
    }),
    makeAgent('agent-synthesis', 'synthesis-deliverable-compiler', 1_360, 0, 'synthesis', { label: 'V3-Compatible Synthesizer' }),
  ];
  return makeManifest({
    id: 'swarm-preset-v3-pro',
    name: 'V3 Pro',
    description: 'Compatibility preset that preserves V3 behavior while routing historical ExpertRAG content through legacy method references instead of prompt injection.',
    version: 1,
    presetKind: 'v3_pro',
    runtimeMode: 'standard',
    entryNodeIds: ['data-unified-memory', 'state-blackboard', 'state-meaning-state', 'state-jepa'],
    terminalNodeIds: ['final-answer'],
    nodes: [...baseNodes(), ...agents, makeOutput('gate-completion', 'completion_gate', 'Compatibility Gate', 1_700, 0), makeOutput('final-answer', 'final_answer', 'ALCO Final Answer', 2_040, 0)],
    edges: [
      edge('flow-data-orchestrator', 'data-unified-memory', 'agent-orchestrator', { sourceHandle: 'out', targetHandle: 'evidence-in', dataContract: { dataType: 'evidence' } }),
      edge('flow-orchestrator-scout', 'agent-orchestrator', 'agent-scout'),
      edge('flow-scout-specialist', 'agent-scout', 'agent-legacy-specialist'),
      edge('flow-specialist-synthesis', 'agent-legacy-specialist', 'agent-synthesis'),
      edge('flow-synthesis-gate', 'agent-synthesis', 'gate-completion'),
      edge('flow-gate-final', 'gate-completion', 'final-answer'),
      ...stateEdges(agents.map((item) => item.id)),
    ],
    budget: cloneBlueprint(DEFAULT_BUDGET),
    metadata: { author: 'God\'s Eye', tags: ['legacy', 'v3-pro', 'compatibility'], legacyMode: 'v3_pro' },
  });
}

function v4PreviewPreset(): SwarmManifest {
  const agents = [
    makeAgent('agent-orchestrator', 'alco-executive-orchestrator', 340, 0, 'intake', { label: 'V4 Task Compiler' }),
    makeAgent('agent-entities', 'entity-relationship-mapper', 980, -220, 'specialist_swarm'),
    makeAgent('agent-chronology', 'chronology-causality-analyst', 980, 0, 'specialist_swarm'),
    makeAgent('agent-verifier', 'source-evidence-verifier', 980, 220, 'specialist_swarm'),
    makeAgent('agent-red-team', 'red-team-failure-auditor', 1_640, 0, 'red_team'),
    makeAgent('agent-synthesis', 'synthesis-deliverable-compiler', 1_980, 0, 'synthesis'),
  ];
  const split: SwarmNode = {
    id: 'split-v4', kind: 'parallel_split', label: 'V4 Requirement Router', description: 'Routes owned requirements to typed specialists.', position: { x: 680, y: 0 }, width: 250, height: 130, enabled: true,
    ports: [input('in', 'Task profile', 'task'), output('entities', 'Entities', 'task'), output('chronology', 'Chronology', 'task'), output('verification', 'Verification', 'task')], config: { maxParallelism: 3 },
  };
  const join = makeJoin('join-v4', 'V4 Claim Graph Join', 1_320, 0, 'merge_non_conflicting');
  return makeManifest({
    id: 'swarm-preset-v4-preview',
    name: 'V4 Preview',
    description: 'Typed V4 task profile, claim graph, world-model state buses, adversarial validation, and monitored finalization.',
    version: 1,
    presetKind: 'v4_preview',
    runtimeMode: 'v4_preview',
    entryNodeIds: ['data-unified-memory', 'state-blackboard', 'state-meaning-state', 'state-jepa'],
    terminalNodeIds: ['final-answer'],
    nodes: [...baseNodes(), ...agents, split, join, makeOutput('gate-completion', 'completion_gate', 'V4 Completion Engine', 2_320, 0), makeOutput('final-answer', 'final_answer', 'ALCO Final Answer', 2_660, 0)],
    edges: [
      edge('flow-data-orchestrator', 'data-unified-memory', 'agent-orchestrator', { sourceHandle: 'out', targetHandle: 'evidence-in', dataContract: { dataType: 'evidence' } }),
      edge('flow-orchestrator-split', 'agent-orchestrator', split.id),
      edge('flow-split-entities', split.id, 'agent-entities', { sourceHandle: 'entities' }),
      edge('flow-split-chronology', split.id, 'agent-chronology', { sourceHandle: 'chronology' }),
      edge('flow-split-verifier', split.id, 'agent-verifier', { sourceHandle: 'verification' }),
      edge('flow-entities-join', 'agent-entities', join.id),
      edge('flow-chronology-join', 'agent-chronology', join.id),
      edge('flow-verifier-join', 'agent-verifier', join.id),
      edge('flow-join-red', join.id, 'agent-red-team'),
      edge('flow-red-synthesis', 'agent-red-team', 'agent-synthesis'),
      edge('flow-synthesis-gate', 'agent-synthesis', 'gate-completion'),
      edge('flow-gate-final', 'gate-completion', 'final-answer'),
      ...stateEdges(agents.map((item) => item.id)),
    ],
    budget: { ...cloneBlueprint(DEFAULT_BUDGET), tokenBudget: 100_000, modelCallBudget: 64 },
    metadata: { author: 'God\'s Eye', tags: ['v4-preview', 'claim-graph', 'world-model'], legacyMode: 'v4_preview' },
  });
}

function compareShadowPreset(): SwarmManifest {
  const agents = [
    makeAgent('agent-orchestrator', 'alco-executive-orchestrator', 340, 0, 'intake'),
    makeAgent('agent-v3-shadow', 'adaptive-domain-specialist', 1_000, -190, 'specialist_swarm', { label: 'V3 Pro Shadow', legacyMethodRefs: ['expertrag:legacy-corpus:auto-route'] }),
    makeAgent('agent-v4-shadow', 'adaptive-domain-specialist', 1_000, 190, 'specialist_swarm', { label: 'V4 Preview Shadow' }),
    makeAgent('agent-verifier', 'source-evidence-verifier', 1_650, 0, 'reinforcement', { label: 'Shadow Comparator' }),
    makeAgent('agent-red-team', 'red-team-failure-auditor', 1_990, 0, 'red_team'),
    makeAgent('agent-synthesis', 'synthesis-deliverable-compiler', 2_330, 0, 'synthesis'),
  ];
  const split: SwarmNode = {
    id: 'split-shadow', kind: 'parallel_split', label: 'V3 / V4 Shadow Split', description: 'Runs equivalent bounded tasks through both architectures.', position: { x: 680, y: 0 }, width: 260, height: 130, enabled: true,
    ports: [input('in', 'Task', 'task'), output('v3', 'V3 Pro', 'task'), output('v4', 'V4 Preview', 'task')], config: { maxParallelism: 2 },
  };
  const join = makeJoin('join-shadow', 'Verifier Selection', 1_330, 0, 'verifier_selection');
  return makeManifest({
    id: 'swarm-preset-compare-shadow',
    name: 'Compare / Shadow',
    description: 'Runs V3-compatible and V4 paths in parallel, compares evidence coverage and failure modes, and publishes only the verifier-accepted result.',
    version: 1,
    presetKind: 'compare_shadow',
    runtimeMode: 'compare_shadow_gates',
    entryNodeIds: ['data-unified-memory', 'state-blackboard', 'state-meaning-state', 'state-jepa'],
    terminalNodeIds: ['final-answer'],
    nodes: [...baseNodes(), ...agents, split, join, makeOutput('evaluator-shadow', 'evaluator', 'Benchmark + Gate Report', 2_670, 0), makeOutput('gate-completion', 'completion_gate', 'Shadow Completion Gate', 3_010, 0), makeOutput('final-answer', 'final_answer', 'ALCO Final Answer', 3_350, 0)],
    edges: [
      edge('flow-data-orchestrator', 'data-unified-memory', 'agent-orchestrator', { sourceHandle: 'out', targetHandle: 'evidence-in', dataContract: { dataType: 'evidence' } }),
      edge('flow-orchestrator-split', 'agent-orchestrator', split.id),
      edge('flow-split-v3', split.id, 'agent-v3-shadow', { sourceHandle: 'v3' }),
      edge('flow-split-v4', split.id, 'agent-v4-shadow', { sourceHandle: 'v4' }),
      edge('flow-v3-join', 'agent-v3-shadow', join.id),
      edge('flow-v4-join', 'agent-v4-shadow', join.id),
      edge('flow-join-verifier', join.id, 'agent-verifier'),
      edge('flow-verifier-red', 'agent-verifier', 'agent-red-team'),
      edge('flow-red-synthesis', 'agent-red-team', 'agent-synthesis'),
      edge('flow-synthesis-evaluator', 'agent-synthesis', 'evaluator-shadow'),
      edge('flow-evaluator-gate', 'evaluator-shadow', 'gate-completion'),
      edge('flow-gate-final', 'gate-completion', 'final-answer'),
      ...stateEdges(agents.map((item) => item.id)),
    ],
    budget: { ...cloneBlueprint(DEFAULT_BUDGET), tokenBudget: 140_000, modelCallBudget: 88, maxConcurrency: 5, maxAgentInstances: 24 },
    metadata: { author: 'God\'s Eye', tags: ['compare', 'shadow', 'v3', 'v4'], legacyMode: 'compare_shadow_gates' },
  });
}

export const SWARM_PRESETS: readonly SwarmManifest[] = [
  standardPreset(),
  deepThinkPreset(false),
  deepThinkPreset(true),
  legacyV3Preset(),
  v4PreviewPreset(),
  compareShadowPreset(),
] as const;

export const SWARM_PRESET_BY_ID: ReadonlyMap<string, SwarmManifest> = new Map(
  SWARM_PRESETS.map((preset) => [preset.id, preset]),
);

export function cloneSwarmPreset(id: string): SwarmManifest {
  const preset = SWARM_PRESET_BY_ID.get(id);
  if (!preset) throw new Error(`Unknown swarm preset: ${id}`);
  return cloneBlueprint(preset);
}
