import type {
  AlcoHarnessMode,
  HarnessBindingDefinition,
  HarnessBindingKind,
  HarnessModePolicy,
  HarnessNodeDefinition,
  HarnessNodeKind,
  HarnessResourceDefinition,
  HarnessResourceKind,
} from './types';

const node = (
  kind: HarnessNodeKind,
  displayName: string,
  category: HarnessNodeDefinition['category'],
  executor: HarnessNodeDefinition['executor'],
  description: string,
  options: Partial<Pick<HarnessNodeDefinition, 'suspendable' | 'cancellable' | 'defaultPermissionScopes'>> = {},
): HarnessNodeDefinition => Object.freeze({
  kind,
  displayName,
  category,
  executor,
  description,
  suspendable: options.suspendable ?? false,
  cancellable: options.cancellable ?? true,
  defaultPermissionScopes: Object.freeze([...(options.defaultPermissionScopes || [])]) as unknown as string[],
});

export const HARNESS_NODE_DEFINITIONS: readonly HarnessNodeDefinition[] = Object.freeze([
  node('agent', 'Agent', 'intelligence', 'model', 'Runs a bounded model/tool loop under a typed agent contract.', { defaultPermissionScopes: ['models:invoke'] }),
  node('tool_action', 'Tool Action', 'action', 'effect', 'Executes one declared host tool operation.', { defaultPermissionScopes: ['tools:execute'] }),
  node('app_read', 'App Read', 'action', 'effect', 'Reads a typed packet through a registered God’s Eye feature adapter.', { defaultPermissionScopes: ['apps:read:*'] }),
  node('app_write', 'App Write', 'action', 'effect', 'Writes an idempotent typed packet through a registered God’s Eye feature adapter.', { defaultPermissionScopes: ['apps:write:*'] }),
  node('router', 'Router', 'control', 'host', 'Deterministically selects output branches from typed runtime fields.'),
  node('condition', 'Condition', 'control', 'host', 'Evaluates a deterministic condition against node input and run state.'),
  node('parallel', 'Parallel', 'control', 'host', 'Activates multiple branches under the run concurrency policy.'),
  node('join', 'Join', 'control', 'suspension', 'Waits for required branches and applies an explicit timeout policy.', { suspendable: true }),
  node('loop', 'Loop', 'control', 'host', 'Repeats a bounded body with no-progress detection and explicit stop conditions.'),
  node('timer', 'Timer', 'control', 'suspension', 'Suspends durably until a host-owned wake time.', { suspendable: true }),
  node('planning', 'Planning', 'intelligence', 'suspension', 'Runs a bounded planning session with wrap-up and optional approval.', { suspendable: true }),
  node('approval', 'Approval', 'control', 'suspension', 'Suspends until an authorized user approves or rejects the requested action.', { suspendable: true }),
  node('spawn', 'Spawn', 'intelligence', 'host', 'Creates validated temporary specialists or child teams.'),
  node('team_coordinator', 'Team Coordinator', 'intelligence', 'host', 'Creates a shared task board and direct worker communication topology.'),
  node('verifier', 'Verifier', 'intelligence', 'model', 'Evaluates a claim or artifact under a declared rubric.', { defaultPermissionScopes: ['models:invoke'] }),
  node('state_commit', 'State Commit', 'state', 'host', 'Validates and commits a typed Investigation State delta.'),
  node('state_audit', 'State Audit', 'state', 'host', 'Runs deterministic red-team checks and creates challenges or verification tasks.'),
  node('artifact_writer', 'Artifact Writer', 'artifact', 'effect', 'Creates a durable versioned artifact.', { defaultPermissionScopes: ['artifacts:write:local'] }),
  node('synthesizer', 'Synthesizer', 'intelligence', 'model', 'Produces a user-answer candidate from evidence, state, and worker handoffs.', { defaultPermissionScopes: ['models:invoke'] }),
  node('completion_gate', 'Completion Gate', 'control', 'host', 'Checks required outputs, citations, unresolved gaps, and run invariants.'),
  node('final_publisher', 'Final Publisher', 'artifact', 'host', 'Validates and publishes the one authoritative user-facing answer.'),
  node('subworkflow', 'Subworkflow', 'control', 'effect', 'Starts a frozen child workflow under depth, permission, and budget limits.', { defaultPermissionScopes: ['workflows:start'] }),
  node('stage_transition', 'Stage Transition', 'control', 'host', 'Moves a workflow between declared stages after quiescing stale work.'),
]);

const binding = (kind: HarnessBindingKind, displayName: string, description: string): HarnessBindingDefinition => Object.freeze({
  kind,
  displayName,
  description,
});

export const HARNESS_BINDING_DEFINITIONS: readonly HarnessBindingDefinition[] = Object.freeze([
  binding('tool_grant', 'Tool Grant', 'Grants declared tool operations to connected intelligence nodes; it never executes by itself.'),
  binding('app_capability', 'App Capability', 'Grants scoped read/write operations for one registered God’s Eye feature.'),
  binding('data_scope', 'Data Scope', 'Defines the evidence or dataset boundary available to connected nodes.'),
  binding('memory_scope', 'Memory Scope', 'Defines permitted memory files, Unified Memory folders, and read/write policy.'),
  binding('world_model_expert', 'World Model Expert', 'Pins or permits a reviewed reasoning method, domain pack, or evaluation rubric.'),
  binding('skill', 'Skill', 'Attaches a reusable procedure with versioned instructions and tool expectations.'),
  binding('model_policy', 'Model Policy', 'Defines locked, preferred, automatic, and fallback model routes.'),
  binding('permission_policy', 'Permission Policy', 'Defines allowed, denied, and approval-required effect scopes.'),
  binding('budget_policy', 'Budget Policy', 'Defines visible effort limits and host emergency circuit breakers.'),
  binding('output_contract', 'Output Contract', 'Defines the typed schema that a node must return.'),
]);

const resource = (kind: HarnessResourceKind, displayName: string, description: string): HarnessResourceDefinition => Object.freeze({
  kind,
  displayName,
  description,
});

export const HARNESS_RESOURCE_DEFINITIONS: readonly HarnessResourceDefinition[] = Object.freeze([
  resource('investigation_state', 'Investigation State', 'Canonical Notes, Meaning, and Prediction records with provenance and audit history.'),
  resource('evidence_library', 'Evidence Library', 'Original sources, extracts, citations, and source lineage.'),
  resource('artifact_store', 'Artifact Store', 'Versioned reports, answers, files, datasets, graphs, and map layers.'),
  resource('session_context', 'Session Context', 'Recent conversation, compacted summaries, and user requirements.'),
  resource('team_board', 'Team Board', 'Shared assignments, messages, findings, and worker status.'),
]);

const basePolicies: Record<AlcoHarnessMode, Omit<HarnessModePolicy, 'maxThinking'>> = {
  standard: {
    mode: 'standard',
    reasoningEffort: 'balanced',
    maximumModelTurns: 8,
    maximumWorkers: 3,
    maximumRecursionDepth: 1,
    maximumParallelism: 4,
    verification: 'risk_based',
    curiosity: {
      breadth: 5,
      depth: 5,
      noveltyTarget: 4,
      sourceDiversity: 5,
      contradictionSeeking: 4,
      crossLanguage: false,
      unknownUnknownExploration: true,
    },
    visibleSearchLimit: null,
    hostEmergency: {
      maximumModelCalls: 48,
      maximumToolCalls: 120,
      maximumSearches: 120,
      maximumWorkers: 12,
      maximumRuntimeMs: 30 * 60_000,
    },
  },
  deep_think: {
    mode: 'deep_think',
    reasoningEffort: 'deep',
    maximumModelTurns: 16,
    maximumWorkers: 6,
    maximumRecursionDepth: 2,
    maximumParallelism: 6,
    verification: 'standard',
    curiosity: {
      breadth: 8,
      depth: 8,
      noveltyTarget: 7,
      sourceDiversity: 8,
      contradictionSeeking: 8,
      crossLanguage: true,
      unknownUnknownExploration: true,
    },
    visibleSearchLimit: null,
    hostEmergency: {
      maximumModelCalls: 120,
      maximumToolCalls: 300,
      maximumSearches: 300,
      maximumWorkers: 32,
      maximumRuntimeMs: 2 * 60 * 60_000,
    },
  },
  custom: {
    mode: 'custom',
    reasoningEffort: 'balanced',
    maximumModelTurns: 12,
    maximumWorkers: 8,
    maximumRecursionDepth: 3,
    maximumParallelism: 8,
    verification: 'standard',
    curiosity: {
      breadth: 6,
      depth: 6,
      noveltyTarget: 6,
      sourceDiversity: 6,
      contradictionSeeking: 6,
      crossLanguage: true,
      unknownUnknownExploration: true,
    },
    visibleSearchLimit: null,
    hostEmergency: {
      maximumModelCalls: 160,
      maximumToolCalls: 400,
      maximumSearches: 400,
      maximumWorkers: 48,
      maximumRuntimeMs: 3 * 60 * 60_000,
    },
  },
};

export function resolveHarnessModePolicy(mode: AlcoHarnessMode = 'standard', maxThinking = false): HarnessModePolicy {
  const base = basePolicies[mode] || basePolicies.standard;
  if (!maxThinking) return Object.freeze({ ...base, maxThinking: false });
  return Object.freeze({
    ...base,
    maxThinking: true,
    reasoningEffort: 'maximum',
    maximumModelTurns: Math.max(base.maximumModelTurns + 8, Math.ceil(base.maximumModelTurns * 1.75)),
    maximumWorkers: Math.max(base.maximumWorkers + 3, Math.ceil(base.maximumWorkers * 1.5)),
    maximumRecursionDepth: Math.max(base.maximumRecursionDepth + 1, 2),
    maximumParallelism: Math.max(base.maximumParallelism + 2, 6),
    verification: 'adversarial',
    curiosity: {
      ...base.curiosity,
      breadth: Math.min(10, base.curiosity.breadth + 2),
      depth: Math.min(10, base.curiosity.depth + 2),
      noveltyTarget: Math.min(10, base.curiosity.noveltyTarget + 2),
      sourceDiversity: Math.min(10, base.curiosity.sourceDiversity + 2),
      contradictionSeeking: 10,
      crossLanguage: true,
      unknownUnknownExploration: true,
    },
    hostEmergency: {
      maximumModelCalls: Math.ceil(base.hostEmergency.maximumModelCalls * 2),
      maximumToolCalls: Math.ceil(base.hostEmergency.maximumToolCalls * 2),
      maximumSearches: Math.ceil(base.hostEmergency.maximumSearches * 2),
      maximumWorkers: Math.ceil(base.hostEmergency.maximumWorkers * 1.5),
      maximumRuntimeMs: Math.ceil(base.hostEmergency.maximumRuntimeMs * 2),
    },
  });
}

export function assertHarnessRegistryComplete(kinds: readonly HarnessNodeKind[]) {
  const defined = new Set(HARNESS_NODE_DEFINITIONS.map((entry) => entry.kind));
  const missing = kinds.filter((kind) => !defined.has(kind));
  if (missing.length) throw new Error(`Missing ALCO harness node definitions: ${missing.join(', ')}`);
  const duplicates = HARNESS_NODE_DEFINITIONS.filter((entry, index, list) => list.findIndex((candidate) => candidate.kind === entry.kind) !== index);
  if (duplicates.length) throw new Error(`Duplicate ALCO harness node definitions: ${duplicates.map((entry) => entry.kind).join(', ')}`);
}
