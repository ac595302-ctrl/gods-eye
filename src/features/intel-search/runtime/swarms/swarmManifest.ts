import { AGENT_BLUEPRINTS, AGENT_BLUEPRINT_BY_ID } from '../../../../constants/swarmAgentBlueprints';
import { cloneSwarmPreset } from '../../../../constants/swarmPresets';
import type { IntelBudget, IntelStageId, InvestigationPlanTask } from '../../../../types/intelRuntime';
import { evaluateSwarmCondition } from './swarmGraphRuntime';
import {
  SWARM_SCHEMA_VERSION,
  SwarmManifestValidationError,
  type AgentBlueprint,
  type CompiledSwarmTask,
  type LegacySwarmConfig,
  type SwarmAgentNode,
  type SwarmBudgetPolicy,
  type SwarmCompilationResult,
  type SwarmCompileOptions,
  type SwarmEdge,
  type SwarmManifest,
  type SwarmMigrationResult,
  type SwarmNode,
  type SwarmPort,
  type SwarmQuantityPolicy,
  type SwarmToolReference,
  type SwarmDataReference,
  type SwarmValidationIssue,
  type SwarmValidationOptions,
  type SwarmValidationResult,
} from '../../../../types/swarm';

const ID_PATTERN = /^[a-z0-9][a-z0-9._:-]{1,127}$/;
const STATE_TYPES = new Set(['blackboard_state', 'meaning_state', 'jepa_state']);
const CONTROL_FLOW_TYPES = new Set(['task', 'artifact', 'approval', 'control']);
const DEFAULT_MAX_NODES = 240;
const DEFAULT_MAX_EDGES = 1_500;
const STATE_BINDING_KEY_PATTERN = /^[a-z0-9][a-z0-9._:/-]{0,255}$/i;
const MAX_TIMER_DELAY_MS = 365 * 24 * 60 * 60 * 1_000;
const NODE_KINDS = new Set([
  'agent', 'tool', 'data_source', 'router', 'condition', 'parallel_split', 'join',
  'human_approval', 'memory_read', 'state_bus', 'artifact_writer', 'evaluator',
  'completion_gate', 'final_answer', 'timer', 'planning', 'stage_transition',
  'subworkflow',
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function positiveInteger(value: unknown): value is number {
  return finiteNumber(value) && Number.isInteger(value) && value > 0;
}

function nonNegativeNumber(value: unknown): value is number {
  return finiteNumber(value) && value >= 0;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stableValue(value[key])]),
  );
}

/** Browser-safe deterministic FNV-1a hash used for manifest identity and plan replay. */
export function hashSwarmManifest(manifest: SwarmManifest): string {
  const serialized = JSON.stringify(stableValue(manifest));
  let hash = 0x811c9dc5;
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `swarm-fnv1a-${hash.toString(16).padStart(8, '0')}`;
}

function issue(
  severity: SwarmValidationIssue['severity'],
  code: SwarmValidationIssue['code'],
  path: string,
  message: string,
  context: Pick<SwarmValidationIssue, 'nodeId' | 'edgeId'> = {},
): SwarmValidationIssue {
  return { severity, code, path, message, ...context };
}

function quantityMaximum(policy: SwarmQuantityPolicy): number {
  switch (policy.mode) {
    case 'fixed':
    case 'quorum':
    case 'competitive':
      return policy.count;
    case 'bounded_adaptive':
    case 'fan_out_per_item':
    case 'conditional':
    case 'recursive_bounded':
      return 'max' in policy ? policy.max : policy.maxInstances;
  }
}

function validateQuantity(
  policy: unknown,
  path: string,
  errors: SwarmValidationIssue[],
  maxAgentInstances: number,
  nodeId?: string,
): void {
  if (!isObject(policy) || typeof policy.mode !== 'string') {
    errors.push(issue('error', 'invalid_quantity', path, 'Quantity policy must be a typed policy object.', { nodeId }));
    return;
  }
  const mode = policy.mode;
  if (mode === 'fixed') {
    if (!positiveInteger(policy.count)) errors.push(issue('error', 'invalid_quantity', `${path}.count`, 'Fixed quantity must be a positive integer.', { nodeId }));
  } else if (mode === 'bounded_adaptive') {
    if (!positiveInteger(policy.min) || !positiveInteger(policy.max) || Number(policy.min) > Number(policy.max)) {
      errors.push(issue('error', 'invalid_quantity', path, 'Bounded adaptive quantity requires positive min <= max.', { nodeId }));
    }
  } else if (mode === 'fan_out_per_item') {
    if (!positiveInteger(policy.max) || !positiveInteger(policy.maxConcurrency) || Number(policy.maxConcurrency) > Number(policy.max)) {
      errors.push(issue('error', 'invalid_quantity', path, 'Fan-out requires positive max and maxConcurrency <= max.', { nodeId }));
    }
  } else if (mode === 'quorum') {
    if (!positiveInteger(policy.count) || !positiveInteger(policy.quorum) || Number(policy.quorum) > Number(policy.count)) {
      errors.push(issue('error', 'invalid_quantity', path, 'Quorum quantity requires positive quorum <= count.', { nodeId }));
    }
  } else if (mode === 'competitive') {
    if (!positiveInteger(policy.count) || !positiveInteger(policy.maxConcurrency) || Number(policy.maxConcurrency) > Number(policy.count)) {
      errors.push(issue('error', 'invalid_quantity', path, 'Competitive quantity requires positive maxConcurrency <= count.', { nodeId }));
    }
  } else if (mode === 'conditional') {
    if (!isObject(policy.expression) || !positiveInteger(policy.maxInstances)) {
      errors.push(issue('error', 'invalid_quantity', path, 'Conditional quantity requires an expression and positive maxInstances.', { nodeId }));
    }
  } else if (mode === 'recursive_bounded') {
    if (!positiveInteger(policy.min) || !positiveInteger(policy.max) || Number(policy.min) > Number(policy.max)
      || !positiveInteger(policy.maxDepth) || !positiveInteger(policy.maxChildrenPerAgent)) {
      errors.push(issue('error', 'invalid_quantity', path, 'Recursive quantity requires positive min <= max, maxDepth, and maxChildrenPerAgent.', { nodeId }));
    }
  } else {
    errors.push(issue('error', 'invalid_quantity', `${path}.mode`, `Unsupported quantity mode: ${mode}.`, { nodeId }));
    return;
  }

  try {
    if (quantityMaximum(policy as unknown as SwarmQuantityPolicy) > maxAgentInstances) {
      errors.push(issue('error', 'invalid_quantity', path, `Quantity exceeds manifest maxAgentInstances (${maxAgentInstances}).`, { nodeId }));
    }
  } catch {
    // The structural issue above is the actionable validation result.
  }
}

function validateBudget(budget: unknown, errors: SwarmValidationIssue[]): budget is SwarmBudgetPolicy {
  if (!isObject(budget)) {
    errors.push(issue('error', 'invalid_budget', 'budget', 'Manifest budget is required.'));
    return false;
  }
  const positive = ['tokenBudget', 'wallClockSec', 'maxConcurrency', 'maxAgentInstances', 'maxGraphDepth'];
  const nonNegative = ['searchBudget', 'dollarBudgetUsd', 'browserSec', 'modelCallBudget', 'toolCallBudget', 'maxRetries'];
  for (const key of positive) {
    if (!positiveInteger(budget[key])) errors.push(issue('error', 'invalid_budget', `budget.${key}`, `${key} must be a positive integer.`));
  }
  for (const key of nonNegative) {
    if (budget[key] !== undefined && !nonNegativeNumber(budget[key])) {
      errors.push(issue('error', 'invalid_budget', `budget.${key}`, `${key} must be a finite non-negative number.`));
    }
  }
  return true;
}

function portsCompatible(source: SwarmPort, target: SwarmPort, edge: SwarmEdge): boolean {
  const declared = edge.dataContract?.dataType;
  const sourceType = declared || source.dataType;
  const targetType = target.dataType;
  if (sourceType === 'any' || targetType === 'any') return true;
  if (sourceType === targetType) return true;
  if (CONTROL_FLOW_TYPES.has(sourceType) && CONTROL_FLOW_TYPES.has(targetType)) return true;
  return false;
}

function isStateEdge(edge: SwarmEdge, nodeById: Map<string, SwarmNode>): boolean {
  return nodeById.get(edge.source)?.kind === 'state_bus'
    || nodeById.get(edge.target)?.kind === 'state_bus'
    || Boolean(edge.dataContract && STATE_TYPES.has(edge.dataContract.dataType));
}

function graphAnalysis(
  nodes: SwarmNode[],
  edges: SwarmEdge[],
  entryNodeIds: string[],
): {
  topologicalOrder: string[];
  executionLayers: string[][];
  reachableNodeIds: string[];
  cyclicNodeIds: string[];
} {
  const enabledNodeIds = new Set(nodes.filter((node) => node.enabled).map((node) => node.id));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const enabledEdges = edges.filter((edge) => edge.enabled && enabledNodeIds.has(edge.source) && enabledNodeIds.has(edge.target));

  // State-bus links grant scoped read/write access; they do not make a node
  // executable or reconnect a broken control-flow path. Bounded loop edges may
  // still establish reachability even though they are removed from the one-pass DAG.
  const reachabilityEdges = enabledEdges.filter((edge) => !isStateEdge(edge, nodeById));

  const reachable = new Set<string>();
  const allOutgoing = new Map<string, string[]>();
  for (const edge of reachabilityEdges) {
    const list = allOutgoing.get(edge.source) || [];
    list.push(edge.target);
    allOutgoing.set(edge.source, list);
  }
  const queue = entryNodeIds.filter((id) => enabledNodeIds.has(id));
  while (queue.length) {
    const current = queue.shift()!;
    if (reachable.has(current)) continue;
    reachable.add(current);
    for (const next of allOutgoing.get(current) || []) if (!reachable.has(next)) queue.push(next);
  }

  // Shared state links represent read/write data bindings, not scheduler dependencies.
  // Explicit bounded loop edges are also removed from the one-pass execution DAG.
  const controlEdges = reachabilityEdges.filter((edge) => !edge.loopPolicy);
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const id of enabledNodeIds) indegree.set(id, 0);
  for (const edge of controlEdges) {
    indegree.set(edge.target, (indegree.get(edge.target) || 0) + 1);
    const list = outgoing.get(edge.source) || [];
    list.push(edge.target);
    outgoing.set(edge.source, list);
  }

  let ready = [...enabledNodeIds].filter((id) => (indegree.get(id) || 0) === 0).sort();
  const order: string[] = [];
  const layers: string[][] = [];
  while (ready.length) {
    const layer = [...ready];
    layers.push(layer);
    ready = [];
    for (const id of layer) {
      order.push(id);
      for (const next of outgoing.get(id) || []) {
        const remaining = (indegree.get(next) || 0) - 1;
        indegree.set(next, remaining);
        if (remaining === 0) ready.push(next);
      }
    }
    ready.sort();
  }
  const cyclicNodeIds = [...enabledNodeIds].filter((id) => !order.includes(id)).sort();
  return {
    topologicalOrder: order,
    executionLayers: layers,
    reachableNodeIds: [...reachable].sort(),
    cyclicNodeIds,
  };
}

export function validateSwarmManifest(
  manifest: unknown,
  options: SwarmValidationOptions = {},
): SwarmValidationResult {
  const errors: SwarmValidationIssue[] = [];
  const warnings: SwarmValidationIssue[] = [];
  const empty: SwarmValidationResult = {
    valid: false,
    errors,
    warnings,
    topologicalOrder: [],
    executionLayers: [],
    reachableNodeIds: [],
  };

  if (!isObject(manifest)) {
    errors.push(issue('error', 'invalid_manifest', '', 'Manifest must be an object.'));
    return empty;
  }
  if (manifest.schemaVersion !== SWARM_SCHEMA_VERSION) {
    errors.push(issue('error', 'unsupported_schema', 'schemaVersion', `Expected schemaVersion ${SWARM_SCHEMA_VERSION}.`));
  }
  for (const key of ['id', 'name', 'description'] as const) {
    if (typeof manifest[key] !== 'string' || !manifest[key].trim()) {
      errors.push(issue('error', 'missing_required_field', key, `${key} is required.`));
    }
  }
  if (typeof manifest.id === 'string' && !ID_PATTERN.test(manifest.id)) {
    errors.push(issue('error', 'invalid_id', 'id', 'Manifest id must be a stable lowercase slug.'));
  }
  if (!positiveInteger(manifest.version)) errors.push(issue('error', 'missing_required_field', 'version', 'Manifest version must be a positive integer.'));
  const nodes = Array.isArray(manifest.nodes) ? manifest.nodes as SwarmNode[] : [];
  const edges = Array.isArray(manifest.edges) ? manifest.edges as SwarmEdge[] : [];
  const stages = Array.isArray(manifest.stages) ? manifest.stages : [];
  const stageTransitions = Array.isArray(manifest.stageTransitions) ? manifest.stageTransitions : [];
  const entryNodeIds = Array.isArray(manifest.entryNodeIds) ? manifest.entryNodeIds.filter((id): id is string => typeof id === 'string') : [];
  const terminalNodeIds = Array.isArray(manifest.terminalNodeIds) ? manifest.terminalNodeIds.filter((id): id is string => typeof id === 'string') : [];
  if (!Array.isArray(manifest.nodes)) errors.push(issue('error', 'missing_required_field', 'nodes', 'Manifest nodes must be an array.'));
  if (!Array.isArray(manifest.edges)) errors.push(issue('error', 'missing_required_field', 'edges', 'Manifest edges must be an array.'));
  if (manifest.stages !== undefined && !Array.isArray(manifest.stages)) {
    errors.push(issue('error', 'invalid_stage', 'stages', 'Manifest stages must be an array when supplied.'));
  }
  if (manifest.stageTransitions !== undefined && !Array.isArray(manifest.stageTransitions)) {
    errors.push(issue('error', 'invalid_stage_transition', 'stageTransitions', 'Manifest stage transitions must be an array when supplied.'));
  }
  if (nodes.length > (options.maxNodes ?? DEFAULT_MAX_NODES)) errors.push(issue('error', 'invalid_manifest', 'nodes', 'Manifest exceeds the node limit.'));
  if (edges.length > (options.maxEdges ?? DEFAULT_MAX_EDGES)) errors.push(issue('error', 'invalid_manifest', 'edges', 'Manifest exceeds the edge limit.'));
  const budgetValid = validateBudget(manifest.budget, errors);
  const maxAgentInstances = budgetValid && isObject(manifest.budget) && positiveInteger(manifest.budget.maxAgentInstances)
    ? manifest.budget.maxAgentInstances
    : 1;

  if (entryNodeIds.length === 0) errors.push(issue('error', 'missing_entry', 'entryNodeIds', 'At least one entry node is required.'));
  if (terminalNodeIds.length === 0) errors.push(issue('error', 'missing_terminal', 'terminalNodeIds', 'At least one terminal node is required.'));

  const nodeById = new Map<string, SwarmNode>();
  const allIds = new Set<string>();
  const customBlueprints = Array.isArray(manifest.agentBlueprints) ? manifest.agentBlueprints : [];
  if (manifest.agentBlueprints !== undefined && !Array.isArray(manifest.agentBlueprints)) {
    errors.push(issue('error', 'invalid_manifest', 'agentBlueprints', 'Custom agent blueprints must be an array.'));
  }
  const builtInBlueprintIds = new Set(AGENT_BLUEPRINTS.map((item) => item.id));
  const customBlueprintIds = new Set<string>();
  customBlueprints.forEach((blueprint, index) => {
    const path = `agentBlueprints[${index}]`;
    if (!isObject(blueprint) || typeof blueprint.id !== 'string' || !ID_PATTERN.test(blueprint.id)) {
      errors.push(issue('error', 'missing_blueprint', `${path}.id`, 'Custom blueprint id must be a stable lowercase slug.'));
      return;
    }
    if (builtInBlueprintIds.has(blueprint.id) || customBlueprintIds.has(blueprint.id)) {
      errors.push(issue('error', 'duplicate_id', `${path}.id`, `Custom blueprint id ${blueprint.id} must be unique and cannot shadow a built-in blueprint.`));
    }
    customBlueprintIds.add(blueprint.id);
    if (!positiveInteger(blueprint.version) || typeof blueprint.name !== 'string' || !blueprint.name.trim()
      || !isObject(blueprint.mission) || !Array.isArray(blueprint.staticInstructions)
      || !isObject(blueprint.governance) || !isObject(blueprint.executionPolicy) || !isObject(blueprint.handoff)) {
      errors.push(issue('error', 'missing_blueprint', path, 'Custom blueprints require a version, name, mission, instructions, governance, execution policy, and handoff contract.'));
    }
    if (blueprint.promotion && !['draft', 'review', 'approved', 'retired'].includes(String((blueprint.promotion as { status?: unknown }).status || ''))) {
      errors.push(issue('error', 'missing_blueprint', `${path}.promotion.status`, 'Custom blueprint promotion status is invalid.'));
    }
  });
  const knownBlueprintIds = new Set(options.knownBlueprintIds || [...builtInBlueprintIds, ...customBlueprintIds]);
  let aggregateAgentCeiling = 0;
  const stateBuses = new Map<string, number>();
  nodes.forEach((node, index) => {
    const path = `nodes[${index}]`;
    if (!isObject(node) || typeof node.id !== 'string') {
      errors.push(issue('error', 'invalid_manifest', path, 'Every node must be an object with an id.'));
      return;
    }
    if (!ID_PATTERN.test(node.id)) errors.push(issue('error', 'invalid_id', `${path}.id`, 'Node id must be a stable lowercase slug.', { nodeId: node.id }));
    if (!NODE_KINDS.has(String(node.kind || ''))) errors.push(issue('error', 'invalid_manifest', `${path}.kind`, `Unsupported node kind: ${String(node.kind || '')}.`, { nodeId: node.id }));
    if (allIds.has(node.id)) errors.push(issue('error', 'duplicate_id', `${path}.id`, `Duplicate graph id: ${node.id}.`, { nodeId: node.id }));
    allIds.add(node.id);
    nodeById.set(node.id, node as SwarmNode);
    if (!Array.isArray(node.ports)) {
      errors.push(issue('error', 'missing_required_field', `${path}.ports`, 'Node ports must be an array.', { nodeId: node.id }));
      return;
    }
    const portIds = new Set<string>();
    node.ports.forEach((port, portIndex) => {
      if (!isObject(port) || typeof port.id !== 'string') {
        errors.push(issue('error', 'invalid_manifest', `${path}.ports[${portIndex}]`, 'Port id is required.', { nodeId: node.id }));
        return;
      }
      if (portIds.has(port.id)) errors.push(issue('error', 'duplicate_id', `${path}.ports[${portIndex}].id`, `Duplicate port ${port.id}.`, { nodeId: node.id }));
      portIds.add(port.id);
    });
    if (node.sharedStateBindings !== undefined && !Array.isArray(node.sharedStateBindings)) {
      errors.push(issue('error', 'invalid_state_binding', `${path}.sharedStateBindings`, 'Node state bindings must be an array.', { nodeId: node.id }));
    }
    const bindingIds = new Set<string>();
    const bindings = Array.isArray(node.sharedStateBindings) ? node.sharedStateBindings : [];
    for (const [bindingIndex, binding] of bindings.entries()) {
      const bindingPath = `${path}.sharedStateBindings[${bindingIndex}]`;
      if (!isObject(binding) || typeof binding.id !== 'string' || !ID_PATTERN.test(binding.id)) {
        errors.push(issue('error', 'invalid_state_binding', `${bindingPath}.id`, 'State binding id must be a stable lowercase slug.', { nodeId: node.id }));
        continue;
      }
      if (bindingIds.has(binding.id)) {
        errors.push(issue('error', 'duplicate_id', `${bindingPath}.id`, `Duplicate state binding ${binding.id}.`, { nodeId: node.id }));
      }
      bindingIds.add(binding.id);
      if (!['blackboard', 'meaning_state', 'jepa'].includes(String(binding.bus || ''))
        || !['read', 'write', 'read_write'].includes(String(binding.access || ''))
        || typeof binding.key !== 'string' || !STATE_BINDING_KEY_PATTERN.test(binding.key)) {
        errors.push(issue('error', 'invalid_state_binding', bindingPath, 'State bindings require a known bus, access mode, and stable namespaced key.', { nodeId: node.id }));
      }
      if ((binding.access === 'write' || binding.access === 'read_write')
        && !['append_only', 'versioned_merge', 'claim_aware_merge', 'replace'].includes(String(binding.mergeStrategy || ''))) {
        errors.push(issue('error', 'invalid_state_binding', `${bindingPath}.mergeStrategy`, 'Writable state bindings require an explicit merge strategy.', { nodeId: node.id }));
      }
      if (binding.channels !== undefined && (!Array.isArray(binding.channels) || binding.channels.some((channel) => typeof channel !== 'string' || !channel.trim()))) {
        errors.push(issue('error', 'invalid_state_binding', `${bindingPath}.channels`, 'State channels must be non-empty strings.', { nodeId: node.id }));
      }
      if (binding.readTiming !== undefined && !['on_start', 'before_model', 'on_change', 'explicit'].includes(String(binding.readTiming))) {
        errors.push(issue('error', 'invalid_state_binding', `${bindingPath}.readTiming`, 'State read timing is invalid.', { nodeId: node.id }));
      }
      if (binding.writeTiming !== undefined && !['streaming_delta', 'checkpoint', 'on_completion', 'explicit'].includes(String(binding.writeTiming))) {
        errors.push(issue('error', 'invalid_state_binding', `${bindingPath}.writeTiming`, 'State write timing is invalid.', { nodeId: node.id }));
      }
      if (binding.retention !== undefined && !['run', 'session', 'workspace'].includes(String(binding.retention))) {
        errors.push(issue('error', 'invalid_state_binding', `${bindingPath}.retention`, 'State retention is invalid.', { nodeId: node.id }));
      }
      if (binding.conflictPolicy !== undefined && !['reject', 'latest_version', 'claim_aware_merge', 'request_approval'].includes(String(binding.conflictPolicy))) {
        errors.push(issue('error', 'invalid_state_binding', `${bindingPath}.conflictPolicy`, 'State conflict policy is invalid.', { nodeId: node.id }));
      }
    }
    if (node.kind === 'agent') {
      const agent = node as SwarmAgentNode;
      if (!isObject(agent.config) || typeof agent.config.blueprintId !== 'string' || !knownBlueprintIds.has(agent.config.blueprintId)) {
        errors.push(issue('error', 'missing_blueprint', `${path}.config.blueprintId`, `Unknown agent blueprint: ${String(agent.config?.blueprintId || '')}.`, { nodeId: node.id }));
      }
      validateQuantity(agent.config?.quantity, `${path}.config.quantity`, errors, maxAgentInstances, node.id);
      if (agent.enabled && agent.config?.quantity && isObject(agent.config.quantity)) {
        try {
          aggregateAgentCeiling += quantityMaximum(agent.config.quantity as SwarmQuantityPolicy);
        } catch {
          // Structural quantity errors are emitted by validateQuantity.
        }
      }
      const execution = agent.config?.executionPolicy;
      if (!isObject(execution) || !positiveInteger(execution.timeoutSec) || !positiveInteger(execution.maxCalls)
        || !positiveInteger(execution.maxConcurrency) || execution.maxConcurrency > maxAgentInstances) {
        errors.push(issue('error', 'invalid_budget', `${path}.config.executionPolicy`, 'Agent execution policy requires positive timeout, call, and concurrency bounds.', { nodeId: node.id }));
      }
      const modelPolicy = agent.config?.modelPolicy;
      if (!isObject(modelPolicy) || typeof modelPolicy.profile !== 'string' || !Array.isArray(modelPolicy.requiredCapabilities)
        || !Array.isArray(modelPolicy.fallbackProfiles)) {
        errors.push(issue('error', 'missing_required_field', `${path}.config.modelPolicy`, 'Agent model policy must declare a capability profile and fallbacks.', { nodeId: node.id }));
      }
      for (const [instructionIndex, instruction] of (agent.config?.instructionOverrides || []).entries()) {
        if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 2_000) {
          errors.push(issue('error', 'missing_required_field', `${path}.config.instructionOverrides[${instructionIndex}]`, 'Custom instructions must be non-empty and no longer than 2,000 characters each.', { nodeId: node.id }));
        }
      }
      for (const [methodIndex, method] of (agent.config?.worldModelMethodRefs || []).entries()) {
        if (/^expertrag:/i.test(method)) {
          errors.push(issue('error', 'legacy_prompt_injection', `${path}.config.worldModelMethodRefs[${methodIndex}]`, 'ExpertRAG references must be stored only in legacyMethodRefs.', { nodeId: node.id }));
        }
      }
      for (const [methodIndex, method] of (agent.config?.legacyMethodRefs || []).entries()) {
        if (typeof method !== 'string' || !/^expertrag:[a-z0-9._:/-]+$/i.test(method) || method.length > 180 || /\n/.test(method)) {
          errors.push(issue('error', 'legacy_prompt_injection', `${path}.config.legacyMethodRefs[${methodIndex}]`, 'Legacy ExpertRAG values must be compact `expertrag:` method references, never prompt bodies.', { nodeId: node.id }));
        }
      }
      const manifestApproval = isObject(manifest.governance) ? manifest.governance.humanApproval : undefined;
      for (const [toolIndex, tool] of (agent.config?.tools || []).entries()) {
        if (tool?.access === 'action_requires_approval' && manifestApproval === 'never') {
          errors.push(issue('error', 'permission_escalation', `${path}.config.tools[${toolIndex}]`, `Tool ${tool.id} requires approval but manifest governance forbids approvals.`, { nodeId: node.id }));
        }
      }
    }
    if (node.kind === 'state_bus') {
      const bus = String(node.config?.bus || '');
      if (node.enabled) stateBuses.set(bus, (stateBuses.get(bus) || 0) + 1);
      const inputs = node.ports.filter((port) => port.direction === 'input');
      const outputs = node.ports.filter((port) => port.direction === 'output');
      if ((node.width || 0) < 520 || inputs.length < 3 || outputs.length < 3) {
        errors.push(issue('error', 'invalid_state_bus', path, 'JEPA, Meaning State, and Blackboard must be long multi-connection nodes with at least three typed input and output ports.', { nodeId: node.id }));
      }
    }
    if (node.kind === 'timer') {
      const schedule = node.config?.schedule;
      const minDelayMs = node.config?.minDelayMs;
      const maxDelayMs = node.config?.maxDelayMs;
      const validDuration = isObject(schedule) && schedule.kind === 'duration'
        && positiveInteger(schedule.durationMs) && schedule.durationMs <= MAX_TIMER_DELAY_MS;
      const validAbsolute = isObject(schedule) && schedule.kind === 'absolute'
        && typeof schedule.wakeAt === 'string' && Number.isFinite(Date.parse(schedule.wakeAt));
      const validInputTimestamp = isObject(schedule) && schedule.kind === 'input_timestamp'
        && typeof schedule.inputPath === 'string' && STATE_BINDING_KEY_PATTERN.test(schedule.inputPath);
      const validBoundedModelDuration = isObject(schedule) && schedule.kind === 'bounded_model_duration'
        && typeof schedule.inputPath === 'string' && STATE_BINDING_KEY_PATTERN.test(schedule.inputPath)
        && positiveInteger(schedule.defaultDurationMs) && schedule.defaultDurationMs <= MAX_TIMER_DELAY_MS;
      if (!validDuration && !validAbsolute && !validInputTimestamp && !validBoundedModelDuration) {
        errors.push(issue('error', 'invalid_timer', `${path}.config.schedule`, 'Timer schedule must declare a bounded duration, ISO timestamp, stable input timestamp, or bounded model duration.', { nodeId: node.id }));
      }
      if (minDelayMs !== undefined && (!nonNegativeNumber(minDelayMs) || minDelayMs > MAX_TIMER_DELAY_MS)) {
        errors.push(issue('error', 'invalid_timer', `${path}.config.minDelayMs`, 'Timer minDelayMs must be a non-negative duration no greater than one year.', { nodeId: node.id }));
      }
      if (maxDelayMs !== undefined && (!positiveInteger(maxDelayMs) || maxDelayMs > MAX_TIMER_DELAY_MS)) {
        errors.push(issue('error', 'invalid_timer', `${path}.config.maxDelayMs`, 'Timer maxDelayMs must be a positive duration no greater than one year.', { nodeId: node.id }));
      }
      if (finiteNumber(minDelayMs) && finiteNumber(maxDelayMs) && minDelayMs > maxDelayMs) {
        errors.push(issue('error', 'invalid_timer', `${path}.config`, 'Timer minimum delay cannot exceed its maximum delay.', { nodeId: node.id }));
      }
      if (validDuration && finiteNumber(maxDelayMs) && schedule.durationMs > maxDelayMs) {
        errors.push(issue('error', 'invalid_timer', `${path}.config.schedule.durationMs`, 'Timer duration exceeds its frozen maximum delay.', { nodeId: node.id }));
      }
      if (validBoundedModelDuration && finiteNumber(maxDelayMs) && schedule.defaultDurationMs > maxDelayMs) {
        errors.push(issue('error', 'invalid_timer', `${path}.config.schedule.defaultDurationMs`, 'Timer model-duration fallback exceeds its frozen maximum delay.', { nodeId: node.id }));
      }
      const alternateTransitions = node.config?.alternateTransitionIds;
      if (alternateTransitions !== undefined && (!isObject(alternateTransitions)
        || Object.values(alternateTransitions).some((value) => typeof value !== 'string' || !ID_PATTERN.test(value)))) {
        errors.push(issue('error', 'invalid_timer', `${path}.config.alternateTransitionIds`, 'Timer alternate transitions must contain stable transition ids.', { nodeId: node.id }));
      }
    }
    if (node.kind === 'planning') {
      const config = node.config;
      if (!isObject(config) || !['initial_plan', 'replan', 'wrap_up'].includes(String(config.mode || ''))
        || typeof config.prompt !== 'string' || !config.prompt.trim() || config.prompt.length > 8_000
        || typeof config.outputSchemaId !== 'string' || !ID_PATTERN.test(config.outputSchemaId)
        || !positiveInteger(config.timeoutSec)) {
        errors.push(issue('error', 'invalid_planning', `${path}.config`, 'Planning nodes require a bounded mode, prompt, output schema, and positive timeout.', { nodeId: node.id }));
      }
      if (isObject(config)) {
        if (positiveInteger(config.timeoutSec) && isObject(manifest.budget) && config.timeoutSec > Number(manifest.budget.wallClockSec || 0)) {
          errors.push(issue('error', 'invalid_planning', `${path}.config.timeoutSec`, 'Planning timeout cannot exceed the workflow wall-clock budget.', { nodeId: node.id }));
        }
        if (config.wrapUpLeadSec !== undefined && (!nonNegativeNumber(config.wrapUpLeadSec)
          || (positiveInteger(config.timeoutSec) && config.wrapUpLeadSec > config.timeoutSec))) {
          errors.push(issue('error', 'invalid_planning', `${path}.config.wrapUpLeadSec`, 'Planning wrap-up lead must be non-negative and no greater than its timeout.', { nodeId: node.id }));
        }
        if (config.participants !== undefined && !Array.isArray(config.participants)) {
          errors.push(issue('error', 'invalid_planning', `${path}.config.participants`, 'Planning participants must be an array.', { nodeId: node.id }));
        }
        const participants = Array.isArray(config.participants) ? config.participants : [];
        const participantIds = new Set<string>();
        for (const [participantIndex, participant] of participants.entries()) {
          const participantPath = `${path}.config.participants[${participantIndex}]`;
          if (!isObject(participant) || typeof participant.id !== 'string' || !ID_PATTERN.test(participant.id)
            || typeof participant.blueprintId !== 'string' || !knownBlueprintIds.has(participant.blueprintId)
            || typeof participant.role !== 'string' || !participant.role.trim()) {
            errors.push(issue('error', 'invalid_planning', participantPath, 'Planning participants require a stable id, known blueprint, and non-empty role.', { nodeId: node.id }));
            continue;
          }
          if (participantIds.has(participant.id)) errors.push(issue('error', 'duplicate_id', `${participantPath}.id`, `Duplicate planning participant ${participant.id}.`, { nodeId: node.id }));
          participantIds.add(participant.id);
        }
        if (participants.filter((participant) => isObject(participant) && participant.chair === true).length > 1) {
          errors.push(issue('error', 'invalid_planning', `${path}.config.participants`, 'Planning nodes may declare at most one chair.', { nodeId: node.id }));
        }
        const parents = new Map(participants.filter(isObject).map((participant) => [String(participant.id || ''), String(participant.parentParticipantId || '')]));
        for (const [participantId, parentId] of parents) {
          if (parentId && (!participantIds.has(parentId) || parentId === participantId)) {
            errors.push(issue('error', 'invalid_planning', `${path}.config.participants`, `Planning participant ${participantId} has an invalid parent.`, { nodeId: node.id }));
          }
          const visited = new Set<string>();
          let cursor = participantId;
          while (parents.get(cursor)) {
            if (visited.has(cursor)) {
              errors.push(issue('error', 'invalid_planning', `${path}.config.participants`, `Planning participant hierarchy contains a cycle at ${participantId}.`, { nodeId: node.id }));
              break;
            }
            visited.add(cursor);
            cursor = parents.get(cursor)!;
          }
        }
        if (config.limits !== undefined && (!isObject(config.limits)
          || !positiveInteger(config.limits.maxRounds) || !positiveInteger(config.limits.maxModelCalls)
          || !positiveInteger(config.limits.maxConcurrency) || !finiteNumber(config.limits.maxCostUsd) || config.limits.maxCostUsd < 0
          || !positiveInteger(config.limits.maxTokens)
          || config.limits.maxConcurrency > maxAgentInstances
          || config.limits.maxModelCalls > Number((manifest.budget as SwarmBudgetPolicy)?.modelCallBudget || 0)
          || config.limits.maxTokens > Number((manifest.budget as SwarmBudgetPolicy)?.tokenBudget || 0))) {
          errors.push(issue('error', 'invalid_planning', `${path}.config.limits`, 'Planning limits must be positive and stay within frozen workflow budgets.', { nodeId: node.id }));
        }
        for (const field of ['allowedToolIds', 'allowedDataIds'] as const) {
          const values = config[field];
          if (values !== undefined && (!Array.isArray(values) || values.some((value) => typeof value !== 'string' || !ID_PATTERN.test(value)))) {
            errors.push(issue('error', 'invalid_planning', `${path}.config.${field}`, `${field} must contain stable ids.`, { nodeId: node.id }));
          }
        }
      }
    }
    if (node.kind === 'stage_transition') {
      if (!isObject(node.config) || typeof node.config.transitionId !== 'string' || !ID_PATTERN.test(node.config.transitionId)) {
        errors.push(issue('error', 'invalid_stage_transition', `${path}.config.transitionId`, 'Stage transition nodes require a stable transition id.', { nodeId: node.id }));
      }
    }
    if (node.kind === 'subworkflow') {
      const config = node.config;
      if (!isObject(config) || typeof config.manifestId !== 'string' || !ID_PATTERN.test(config.manifestId)
        || (config.manifestVersion !== undefined && !positiveInteger(config.manifestVersion))
        || !positiveInteger(config.maxDepth) || !finiteNumber(config.budgetFractionLimit)
        || config.budgetFractionLimit <= 0 || config.budgetFractionLimit > 1
        || typeof config.awaitCompletion !== 'boolean'
        || !['fail', 'continue', 'request_approval'].includes(String(config.onChildFailure || ''))) {
        errors.push(issue('error', 'invalid_subworkflow', `${path}.config`, 'Subworkflow nodes require a stable manifest reference, bounded depth and budget, completion policy, and failure policy.', { nodeId: node.id }));
      }
      if (isObject(config)) {
        if (positiveInteger(config.maxDepth) && config.maxDepth > Number((manifest.budget as SwarmBudgetPolicy)?.maxGraphDepth || 0)) {
          errors.push(issue('error', 'invalid_subworkflow', `${path}.config.maxDepth`, 'Child workflow depth cannot exceed the parent graph-depth budget.', { nodeId: node.id }));
        }
        for (const field of ['maxIterations', 'maxChildren', 'maxConcurrency'] as const) {
          const value = config[field];
          if (value !== undefined && (!positiveInteger(value) || value > 100)) {
            errors.push(issue('error', 'invalid_subworkflow', `${path}.config.${field}`, `${field} must be a positive bounded integer no greater than 100.`, { nodeId: node.id }));
          }
        }
        if (positiveInteger(config.maxConcurrency) && config.maxConcurrency > Number((manifest.budget as SwarmBudgetPolicy)?.maxConcurrency || 0)) {
          errors.push(issue('error', 'invalid_subworkflow', `${path}.config.maxConcurrency`, 'Child concurrency cannot exceed the parent workflow concurrency budget.', { nodeId: node.id }));
        }
        if (config.statePolicy !== undefined && !['isolated', 'inherit_read_only', 'inherit_bound'].includes(String(config.statePolicy))) {
          errors.push(issue('error', 'invalid_subworkflow', `${path}.config.statePolicy`, 'Subworkflow state policy is not supported.', { nodeId: node.id }));
        }
        if (config.terminationCriteria !== undefined && (!Array.isArray(config.terminationCriteria)
          || config.terminationCriteria.some((criterion) => typeof criterion !== 'string' || !criterion.trim() || criterion.length > 500))) {
          errors.push(issue('error', 'invalid_subworkflow', `${path}.config.terminationCriteria`, 'Termination criteria must be non-empty bounded strings.', { nodeId: node.id }));
        }
        if (positiveInteger(config.maxIterations) && (!Array.isArray(config.terminationCriteria) || config.terminationCriteria.length === 0)) {
          errors.push(issue('error', 'invalid_subworkflow', `${path}.config.terminationCriteria`, 'Iterative subworkflows require explicit termination criteria.', { nodeId: node.id }));
        }
      }
      for (const mappingField of ['inputMapping', 'outputMapping'] as const) {
        const mapping = isObject(config) ? config[mappingField] : undefined;
        if (mapping !== undefined && (!isObject(mapping)
          || Object.entries(mapping).some(([key, value]) => !STATE_BINDING_KEY_PATTERN.test(key)
            || typeof value !== 'string' || !STATE_BINDING_KEY_PATTERN.test(value)))) {
          errors.push(issue('error', 'invalid_subworkflow', `${path}.config.${mappingField}`, `${mappingField} must map stable field paths to stable field paths.`, { nodeId: node.id }));
        }
      }
    }
  });

  const stageIds = new Set<string>();
  for (const [index, stage] of stages.entries()) {
    const path = `stages[${index}]`;
    if (!isObject(stage) || typeof stage.id !== 'string' || !ID_PATTERN.test(stage.id)
      || typeof stage.label !== 'string' || !stage.label.trim()) {
      errors.push(issue('error', 'invalid_stage', path, 'Stages require a stable id and non-empty label.'));
      continue;
    }
    if (stageIds.has(stage.id)) errors.push(issue('error', 'duplicate_id', `${path}.id`, `Duplicate workflow stage ${stage.id}.`));
    stageIds.add(stage.id);
    if (stage.maxConcurrency !== undefined && !positiveInteger(stage.maxConcurrency)) {
      errors.push(issue('error', 'invalid_stage', `${path}.maxConcurrency`, 'Stage concurrency must be a positive integer.'));
    }
    if (positiveInteger(stage.maxConcurrency) && stage.maxConcurrency > Number((manifest.budget as SwarmBudgetPolicy)?.maxConcurrency || 0)) {
      errors.push(issue('error', 'invalid_stage', `${path}.maxConcurrency`, 'Stage concurrency cannot exceed the workflow concurrency budget.'));
    }
    if (stage.timeoutSec !== undefined && !positiveInteger(stage.timeoutSec)) {
      errors.push(issue('error', 'invalid_stage', `${path}.timeoutSec`, 'Stage timeout must be a positive integer.'));
    }
    for (const [field, references] of [['entryNodeIds', stage.entryNodeIds], ['terminalNodeIds', stage.terminalNodeIds]] as const) {
      if (references !== undefined && !Array.isArray(references)) {
        errors.push(issue('error', 'invalid_stage', `${path}.${field}`, `${field} must be an array.`));
        continue;
      }
      const nodeReferences = Array.isArray(references) ? references : [];
      for (const [referenceIndex, nodeId] of nodeReferences.entries()) {
        if (typeof nodeId !== 'string' || !nodeById.has(nodeId)) {
          errors.push(issue('error', 'unknown_node', `${path}.${field}[${referenceIndex}]`, `Unknown stage node: ${String(nodeId)}.`));
        } else if (!nodeById.get(nodeId)?.enabled) {
          errors.push(issue('error', 'invalid_stage', `${path}.${field}[${referenceIndex}]`, `Stage ${field === 'entryNodeIds' ? 'entry' : 'terminal'} node ${nodeId} must be enabled.`));
        }
      }
    }
    if (stage.ownedNodeIds !== undefined && !Array.isArray(stage.ownedNodeIds)) {
      errors.push(issue('error', 'invalid_stage', `${path}.ownedNodeIds`, 'ownedNodeIds must be an array.'));
    }
    const ownedNodeIds = Array.isArray(stage.ownedNodeIds) ? stage.ownedNodeIds : [];
    for (const [ownedIndex, nodeId] of ownedNodeIds.entries()) {
      if (typeof nodeId !== 'string' || !nodeById.has(nodeId)) errors.push(issue('error', 'unknown_node', `${path}.ownedNodeIds[${ownedIndex}]`, `Unknown owned stage node: ${String(nodeId)}.`));
    }
    if (ownedNodeIds.length) {
      for (const [field, references] of [['entryNodeIds', stage.entryNodeIds], ['terminalNodeIds', stage.terminalNodeIds]] as const) {
        for (const nodeId of Array.isArray(references) ? references : []) {
          if (!ownedNodeIds.includes(nodeId)) errors.push(issue('error', 'invalid_stage', `${path}.${field}`, `${nodeId} must be owned by stage ${stage.id}.`));
        }
      }
    }
    for (const [portIndex, port] of (Array.isArray(stage.inputs) ? stage.inputs : []).entries()) {
      if (!isObject(port) || port.direction !== 'input') errors.push(issue('error', 'invalid_stage', `${path}.inputs[${portIndex}]`, 'Stage inputs must contain input ports.'));
    }
    for (const [portIndex, port] of (Array.isArray(stage.outputs) ? stage.outputs : []).entries()) {
      if (!isObject(port) || port.direction !== 'output') errors.push(issue('error', 'invalid_stage', `${path}.outputs[${portIndex}]`, 'Stage outputs must contain output ports.'));
    }
  }
  const stageParent = new Map(stages.filter(isObject).map((stage) => [String(stage.id || ''), String(stage.parentStageId || '')]));
  for (const [stageId, parentStageId] of stageParent) {
    if (parentStageId && (!stageIds.has(parentStageId) || parentStageId === stageId)) {
      errors.push(issue('error', 'invalid_stage', 'stages', `Stage ${stageId} has an invalid parent stage.`));
      continue;
    }
    const visited = new Set<string>();
    let cursor = stageId;
    while (stageParent.get(cursor)) {
      if (visited.has(cursor)) {
        errors.push(issue('error', 'invalid_stage', 'stages', `Stage hierarchy contains a cycle at ${stageId}.`));
        break;
      }
      visited.add(cursor);
      cursor = stageParent.get(cursor)!;
    }
  }
  for (const node of nodes) {
    if (node.workflowStageId && !stageIds.has(node.workflowStageId)) {
      errors.push(issue('error', 'invalid_stage', `nodes.${node.id}.workflowStageId`, `Unknown workflow stage: ${node.workflowStageId}.`, { nodeId: node.id }));
    }
    if (node.workflowStageId) {
      const owningStage = stages.find((stage) => isObject(stage) && stage.id === node.workflowStageId);
      if (owningStage && Array.isArray(owningStage.ownedNodeIds) && !owningStage.ownedNodeIds.includes(node.id)) {
        errors.push(issue('error', 'invalid_stage', `nodes.${node.id}.workflowStageId`, `Node ${node.id} is not declared in the owned node set for ${node.workflowStageId}.`, { nodeId: node.id }));
      }
    }
  }

  const transitionIds = new Set<string>();
  for (const [index, transition] of stageTransitions.entries()) {
    const path = `stageTransitions[${index}]`;
    if (!isObject(transition) || typeof transition.id !== 'string' || !ID_PATTERN.test(transition.id)) {
      errors.push(issue('error', 'invalid_stage_transition', path, 'Stage transitions require a stable id.'));
      continue;
    }
    if (transitionIds.has(transition.id)) errors.push(issue('error', 'duplicate_id', `${path}.id`, `Duplicate stage transition ${transition.id}.`));
    transitionIds.add(transition.id);
    if (!stageIds.has(String(transition.fromStageId || '')) || !stageIds.has(String(transition.toStageId || ''))
      || transition.fromStageId === transition.toStageId) {
      errors.push(issue('error', 'invalid_stage_transition', path, 'Stage transitions require distinct, declared source and target stages.'));
    }
    if (!['entered', 'completed', 'failed', 'wrap_requested', 'approval_granted', 'approval_rejected', 'condition_matched'].includes(String(transition.trigger || ''))) {
      errors.push(issue('error', 'invalid_stage_transition', `${path}.trigger`, 'Stage transition trigger is not supported.'));
    }
    if (transition.trigger === 'condition_matched' && !isObject(transition.condition)) {
      errors.push(issue('error', 'invalid_stage_transition', `${path}.condition`, 'Condition-matched transitions require a condition expression.'));
    }
    if (transition.actions !== undefined && (!Array.isArray(transition.actions)
      || transition.actions.some((action) => ![
        'checkpoint', 'emit_event', 'clear_stage_state', 'request_approval',
        'invoke_tool', 'validate_artifact', 'transform_artifact', 'write_state',
        'create_packet', 'start_timer', 'start_planning', 'evaluate_condition',
      ].includes(String(action))))) {
      errors.push(issue('error', 'invalid_stage_transition', `${path}.actions`, 'Stage transition actions contain an unsupported action.'));
    }
  }
  for (const node of nodes) {
    if (node.kind === 'stage_transition') {
      const transitionId = isObject(node.config) && typeof node.config.transitionId === 'string'
        ? node.config.transitionId
        : '';
      if (transitionId && !transitionIds.has(transitionId)) {
        errors.push(issue('error', 'invalid_stage_transition', `nodes.${node.id}.config.transitionId`, `Unknown stage transition: ${transitionId}.`, { nodeId: node.id }));
      }
    }
  }

  if (aggregateAgentCeiling > maxAgentInstances) {
    errors.push(issue('error', 'invalid_budget', 'budget.maxAgentInstances', `Agent quantity ceilings total ${aggregateAgentCeiling}, exceeding maxAgentInstances ${maxAgentInstances}.`));
  }
  for (const bus of ['blackboard', 'meaning_state', 'jepa']) {
    if (!stateBuses.has(bus)) errors.push(issue('error', 'invalid_state_bus', 'nodes', `Production manifests require a ${bus} state-bus node.`));
    if ((stateBuses.get(bus) || 0) > 1) warnings.push(issue('warning', 'invalid_state_bus', 'nodes', `Multiple ${bus} state buses require an explicit runtime merge strategy.`));
  }

  const edgeIds = new Set<string>();
  edges.forEach((edge, index) => {
    const path = `edges[${index}]`;
    if (!isObject(edge) || typeof edge.id !== 'string') {
      errors.push(issue('error', 'invalid_edge', path, 'Every edge must be an object with an id.'));
      return;
    }
    if (!ID_PATTERN.test(edge.id)) errors.push(issue('error', 'invalid_id', `${path}.id`, 'Edge id must be a stable lowercase slug.', { edgeId: edge.id }));
    if (edgeIds.has(edge.id) || allIds.has(edge.id)) errors.push(issue('error', 'duplicate_id', `${path}.id`, `Duplicate graph id: ${edge.id}.`, { edgeId: edge.id }));
    edgeIds.add(edge.id);
    allIds.add(edge.id);
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    if (!sourceNode) errors.push(issue('error', 'unknown_node', `${path}.source`, `Unknown source node: ${edge.source}.`, { edgeId: edge.id }));
    if (!targetNode) errors.push(issue('error', 'unknown_node', `${path}.target`, `Unknown target node: ${edge.target}.`, { edgeId: edge.id }));
    if (edge.source === edge.target && !edge.loopPolicy) errors.push(issue('error', 'cycle_without_bound', path, 'Self-loops require an explicit bounded loop policy.', { edgeId: edge.id }));
    if (edge.loopPolicy && (!positiveInteger(edge.loopPolicy.maxIterations) || !finiteNumber(edge.loopPolicy.budgetFractionLimit)
      || edge.loopPolicy.budgetFractionLimit <= 0 || edge.loopPolicy.budgetFractionLimit > 1)) {
      errors.push(issue('error', 'cycle_without_bound', `${path}.loopPolicy`, 'Loop policy requires positive maxIterations and 0 < budgetFractionLimit <= 1.', { edgeId: edge.id }));
    }
    if (!sourceNode || !targetNode) return;
    const sourcePort = sourceNode.ports.find((port) => port.id === edge.sourceHandle);
    const targetPort = targetNode.ports.find((port) => port.id === edge.targetHandle);
    if (!sourcePort) errors.push(issue('error', 'unknown_port', `${path}.sourceHandle`, `Unknown source port ${edge.sourceHandle}.`, { edgeId: edge.id }));
    if (!targetPort) errors.push(issue('error', 'unknown_port', `${path}.targetHandle`, `Unknown target port ${edge.targetHandle}.`, { edgeId: edge.id }));
    if (sourcePort?.direction !== 'output') errors.push(issue('error', 'invalid_port_direction', `${path}.sourceHandle`, 'Edge source must be an output port.', { edgeId: edge.id }));
    if (targetPort?.direction !== 'input') errors.push(issue('error', 'invalid_port_direction', `${path}.targetHandle`, 'Edge target must be an input port.', { edgeId: edge.id }));
    if (sourcePort && targetPort && !portsCompatible(sourcePort, targetPort, edge)) {
      errors.push(issue('error', 'incompatible_port_type', path, `Cannot connect ${sourcePort.dataType} to ${targetPort.dataType}.`, { edgeId: edge.id }));
    }
  });

  if (isObject(manifest.governance) && manifest.governance.humanApproval === 'never') {
    for (const node of nodes) {
      if (node.kind !== 'agent' || !node.enabled) continue;
      const connected = connectedAgentResources(node.id, nodeById, edges);
      for (const tool of connected.tools) {
        if (tool.access === 'action_requires_approval' || tool.requiresHumanApproval) {
          errors.push(issue(
            'error',
            'permission_escalation',
            `nodes.${node.id}.connectedTools`,
            `Connected tool ${tool.id} requires approval but manifest governance forbids approvals.`,
            { nodeId: node.id },
          ));
        }
      }
    }
  }

  for (const [index, id] of entryNodeIds.entries()) {
    const entryNode = nodeById.get(id);
    if (!entryNode) errors.push(issue('error', 'unknown_node', `entryNodeIds[${index}]`, `Unknown entry node: ${id}.`));
    else if (!entryNode.enabled) errors.push(issue('error', 'missing_entry', `entryNodeIds[${index}]`, `Entry node ${id} must be enabled.`, { nodeId: id }));
  }
  for (const [index, id] of terminalNodeIds.entries()) {
    const terminalNode = nodeById.get(id);
    if (!terminalNode) errors.push(issue('error', 'unknown_node', `terminalNodeIds[${index}]`, `Unknown terminal node: ${id}.`));
    else if (!terminalNode.enabled) errors.push(issue('error', 'missing_terminal', `terminalNodeIds[${index}]`, `Terminal node ${id} must be enabled.`, { nodeId: id }));
    else if (terminalNode.kind !== 'final_answer') errors.push(issue('error', 'missing_terminal', `terminalNodeIds[${index}]`, 'Terminal nodes must be final_answer nodes.'));
  }

  if (!isObject(manifest.governance)) {
    errors.push(issue('error', 'invalid_governance', 'governance', 'Manifest governance is required.'));
  } else {
    if (manifest.governance.auditRequired !== true || manifest.governance.provenanceRequired !== true) {
      errors.push(issue('error', 'invalid_governance', 'governance', 'Production swarms require audit and provenance enforcement.'));
    }
  }

  const analysis = graphAnalysis(nodes, edges, entryNodeIds);
  if (analysis.cyclicNodeIds.length > 0) {
    errors.push(issue('error', 'cycle_without_bound', 'edges', `Unbounded control-flow cycle includes: ${analysis.cyclicNodeIds.join(', ')}.`));
  }
  const reachable = new Set(analysis.reachableNodeIds);
  for (const node of nodes) {
    if (node.enabled && !reachable.has(node.id)) {
      const finding = issue(options.allowDraft ? 'warning' : 'error', 'unreachable_node', 'nodes', `Enabled node ${node.id} is not reachable from an entry node.`, { nodeId: node.id });
      (options.allowDraft ? warnings : errors).push(finding);
    }
  }

  const typed = manifest as unknown as SwarmManifest;
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    topologicalOrder: analysis.topologicalOrder,
    executionLayers: analysis.executionLayers,
    reachableNodeIds: analysis.reachableNodeIds,
    manifestHash: errors.length === 0 ? hashSwarmManifest(typed) : undefined,
  };
}

function mergeBudget(base: SwarmBudgetPolicy, override: Partial<SwarmBudgetPolicy> | undefined): SwarmBudgetPolicy {
  return { ...base, ...(override || {}) };
}

function taskBudget(total: SwarmBudgetPolicy, instanceCeiling: number): IntelBudget {
  const divisor = Math.max(1, instanceCeiling);
  return {
    tokenBudget: Math.max(1, Math.floor(total.tokenBudget / divisor)),
    searchBudget: Math.max(0, Math.floor(total.searchBudget / divisor)),
    dollarBudgetUsd: Math.max(0, Number((total.dollarBudgetUsd / divisor).toFixed(4))),
    wallClockSec: Math.max(1, Math.floor(total.wallClockSec / divisor)),
    browserSec: Math.max(0, Math.floor((total.browserSec || 0) / divisor)),
    modelCallBudget: Math.max(0, Math.floor((total.modelCallBudget || 0) / divisor)),
    toolCallBudget: Math.max(0, Math.floor((total.toolCallBudget || 0) / divisor)),
  };
}

function directAgentDependencies(
  nodeId: string,
  nodesById: Map<string, SwarmNode>,
  incoming: Map<string, string[]>,
): string[] {
  const dependencies = new Set<string>();
  const seen = new Set<string>();
  const queue = [...(incoming.get(nodeId) || [])];
  while (queue.length) {
    const current = queue.shift()!;
    if (seen.has(current)) continue;
    seen.add(current);
    const node = nodesById.get(current);
    if (!node || node.kind === 'state_bus') continue;
    if (node.kind === 'agent' && node.enabled) dependencies.add(current);
    else queue.push(...(incoming.get(current) || []));
  }
  return [...dependencies].sort();
}

/**
 * Resolve capability/data nodes that are explicitly wired to an agent.
 *
 * Resource nodes may be chained (for example Search -> Rendered Browser), so
 * traversal continues only through tool/data nodes and stops before crossing
 * another agent or control node. This makes the canvas topology executable
 * without accidentally granting every downstream agent the same capability.
 */
function connectedAgentResources(
  agentId: string,
  nodesById: Map<string, SwarmNode>,
  edges: SwarmEdge[],
): { tools: SwarmToolReference[]; data: SwarmDataReference[] } {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    if (!edge.enabled) continue;
    const source = nodesById.get(edge.source);
    const target = nodesById.get(edge.target);
    if (!source?.enabled || !target?.enabled || isStateEdge(edge, nodesById)) continue;
    adjacency.set(edge.source, [...(adjacency.get(edge.source) || []), edge.target]);
    adjacency.set(edge.target, [...(adjacency.get(edge.target) || []), edge.source]);
  }

  const tools = new Map<string, SwarmToolReference>();
  const data = new Map<string, SwarmDataReference>();
  const seen = new Set<string>([agentId]);
  const queue = [...(adjacency.get(agentId) || [])];
  while (queue.length) {
    const currentId = queue.shift()!;
    if (seen.has(currentId)) continue;
    seen.add(currentId);
    const node = nodesById.get(currentId);
    if (!node?.enabled) continue;
    if (node.kind === 'tool') {
      tools.set(node.config.tool.id, clone(node.config.tool));
      queue.push(...(adjacency.get(currentId) || []));
      continue;
    }
    if (node.kind === 'data_source' || node.kind === 'memory_read') {
      data.set(node.config.data.id, clone(node.config.data));
      queue.push(...(adjacency.get(currentId) || []));
    }
  }
  return { tools: [...tools.values()], data: [...data.values()] };
}

function mergeReferencesById<T extends { id: string }>(base: T[], connected: T[]): T[] {
  const merged = new Map<string, T>();
  for (const item of base) merged.set(item.id, clone(item));
  for (const item of connected) merged.set(item.id, clone(item));
  return [...merged.values()].sort((left, right) => left.id.localeCompare(right.id));
}

function stageForAgent(node: SwarmAgentNode, blueprint: AgentBlueprint): IntelStageId {
  if (node.stageId) return node.stageId;
  switch (blueprint.roleClass) {
    case 'orchestrator': return 'specialist_planning';
    case 'discovery': return 'vanguard_recon';
    case 'red_team': return 'red_team';
    case 'synthesis': return 'synthesis';
    case 'verification': return 'reinforcement';
    default: return 'specialist_swarm';
  }
}

function boundedCount(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, Math.floor(value)));
}

/**
 * Resolve authoring-time quantity policies into a finite run-scoped count.
 * The result is persisted in the frozen compilation so a later UI edit or a
 * different browser cannot silently change how many agents execute.
 */
export function resolveSwarmQuantityCount(
  policy: SwarmQuantityPolicy,
  context: {
    objective?: string;
    rootEvidenceGap?: string;
    quantityContext?: SwarmCompileOptions['quantityContext'];
  } = {},
): number {
  const objective = String(context.objective || '');
  const evidenceGap = String(context.rootEvidenceGap || '');
  const combined = `${objective}\n${evidenceGap}`.trim();
  const listItemCount = combined
    ? Math.max(1, combined.split(/\n|;|\.(?:\s|$)/).map((item) => item.trim()).filter((item) => item.length >= 12).length)
    : 1;
  const namedEntityCount = new Set(combined.match(/\b[A-Z][A-Za-z0-9&.'’-]*(?:\s+[A-Z][A-Za-z0-9&.'’-]*)*/g) || []).size;
  const explicitCounts = context.quantityContext?.itemCounts || {};
  const inferredTaskFields: Record<string, unknown> = {
    task: {
      requiresArtifact: /\b(build|create|generate|write|export|implement|code|script|dashboard|dataset|spreadsheet|report|artifact|prototype)\b/i.test(objective),
    },
  };
  const conditionFields = {
    ...inferredTaskFields,
    ...(context.quantityContext?.fields || {}),
  };
  switch (policy.mode) {
    case 'fixed': return policy.count;
    case 'quorum': return policy.count;
    case 'competitive': return policy.count;
    case 'fan_out_per_item': {
      const explicitCount = explicitCounts[policy.itemType];
      // Document workers are authorized from actual intake metadata, never from
      // sentence punctuation in the objective. Other item types retain a bounded
      // deterministic fallback for legacy callers that do not send intake counts.
      const fallback = policy.itemType === 'document'
        ? 1
        : policy.itemType === 'entity'
          ? namedEntityCount || 1
          : policy.itemType === 'requirement'
            ? listItemCount
            : 1;
      return boundedCount(Number.isFinite(explicitCount) ? Number(explicitCount) : fallback, 1, policy.max);
    }
    case 'bounded_adaptive': {
      const signal = policy.scaleBy === 'entities'
        ? namedEntityCount
        : policy.scaleBy === 'risk'
          ? (/\b(critical|urgent|high[- ]risk|threat|harm|failure)\b/i.test(combined) ? policy.max : policy.min)
          : listItemCount;
      return boundedCount(signal || policy.min, policy.min, policy.max);
    }
    case 'conditional':
      return evaluateSwarmCondition(policy.expression, conditionFields) ? 1 : 0;
    case 'recursive_bounded':
      // Recursive children require an explicit runtime escalation. The frozen
      // plan starts at the declared minimum and retains max/depth as hard caps.
      return policy.min;
    default:
      return 1;
  }
}

function createEffectiveSwarmManifest(
  manifest: SwarmManifest,
  options: SwarmCompileOptions,
): { manifest: SwarmManifest; unknownDisabledNodeIds: string[] } {
  const effectiveManifest = clone(manifest);
  effectiveManifest.budget = mergeBudget(effectiveManifest.budget, options.runBudgetOverride);
  const disabledNodeIds = new Set(
    (options.runOverrides?.disabledNodeIds || [])
      .map((nodeId) => String(nodeId || '').trim())
      .filter(Boolean),
  );
  const knownNodeIds = new Set(effectiveManifest.nodes.map((node) => node.id));
  const unknownDisabledNodeIds = [...disabledNodeIds].filter((nodeId) => !knownNodeIds.has(nodeId)).sort();

  for (const node of effectiveManifest.nodes) {
    if (disabledNodeIds.has(node.id)) node.enabled = false;
    if (node.kind !== 'agent') continue;
    if (options.runOverrides?.defaultModelProfile) {
      node.config.modelPolicy.profile = options.runOverrides.defaultModelProfile;
    }
    if (options.runOverrides?.browserEnabled === false) {
      node.config.tools = node.config.tools.filter((tool) => tool.kind !== 'browser');
    }
  }

  return { manifest: effectiveManifest, unknownDisabledNodeIds };
}

export function compileSwarmManifest(
  manifest: SwarmManifest,
  options: SwarmCompileOptions = {},
): SwarmCompilationResult {
  const effective = createEffectiveSwarmManifest(manifest, options);
  const compiledManifest = effective.manifest;
  const validation = validateSwarmManifest(compiledManifest);
  for (const nodeId of effective.unknownDisabledNodeIds) {
    validation.errors.push(issue('error', 'unknown_node', 'runOverrides.disabledNodeIds', `Unknown disabled Swarm node: ${nodeId}.`, { nodeId }));
  }
  if (effective.unknownDisabledNodeIds.length) {
    validation.valid = false;
    validation.manifestHash = undefined;
  }
  if (!validation.valid) {
    const disabledNodeIds = new Set(
      (options.runOverrides?.disabledNodeIds || [])
        .map((nodeId) => String(nodeId || '').trim())
        .filter(Boolean),
    );
    const disabledRequiredNode = [
      ...compiledManifest.entryNodeIds,
      ...compiledManifest.terminalNodeIds,
    ].some((nodeId) => disabledNodeIds.has(nodeId));
    throw new SwarmManifestValidationError(
      validation,
      disabledRequiredNode ? 'Swarm run overrides cannot disable a required entry or terminal node.' : undefined,
    );
  }

  const activeNodes = compiledManifest.nodes.filter((node) => node.enabled);
  const nodes = options.includeDisabled ? compiledManifest.nodes : activeNodes;
  const blueprintById = new Map([
    ...AGENT_BLUEPRINTS.map((blueprint) => [blueprint.id, blueprint] as const),
    ...(compiledManifest.agentBlueprints || []).map((blueprint) => [blueprint.id, blueprint] as const),
  ]);
  const nodesById = new Map(compiledManifest.nodes.map((node) => [node.id, node]));
  const activeNodeIds = new Set(activeNodes.map((node) => node.id));
  const enabledEdges = compiledManifest.edges.filter((edge) => (
    edge.enabled && activeNodeIds.has(edge.source) && activeNodeIds.has(edge.target)
  ));
  const incoming = new Map<string, string[]>();
  for (const edge of enabledEdges) {
    if (isStateEdge(edge, nodesById)) continue;
    const list = incoming.get(edge.target) || [];
    list.push(edge.source);
    incoming.set(edge.target, list);
  }

  const agentNodes = activeNodes.filter((node): node is SwarmAgentNode => node.kind === 'agent');
  const agentIdSet = new Set(agentNodes.map((node) => node.id));
  const parallelAgentNodeIds = new Set(
    validation.executionLayers
      .flatMap((layer) => {
        const agentsInLayer = layer.filter((nodeId) => agentIdSet.has(nodeId));
        return agentsInLayer.length > 1 ? agentsInLayer : [];
      }),
  );
  const totalInstanceCeiling = Math.max(1, agentNodes.reduce((sum, node) => sum + quantityMaximum(node.config.quantity), 0));
  const perTaskBudget = taskBudget(compiledManifest.budget, totalInstanceCeiling);
  const objectivePrefix = String(options.objective || '').trim();
  const runtimeTasks: CompiledSwarmTask[] = [];
  const tasks: InvestigationPlanTask[] = [];

  for (const node of agentNodes) {
    const source = blueprintById.get(node.config.blueprintId);
    if (!source) continue; // Already impossible after validation; defensive for future custom registries.
    const connectedResources = connectedAgentResources(node.id, nodesById, enabledEdges);
    const effectiveTools = mergeReferencesById(node.config.tools, connectedResources.tools)
      .filter((tool) => options.runOverrides?.browserEnabled !== false || tool.kind !== 'browser');
    const effectiveData = mergeReferencesById(node.config.data, connectedResources.data);
    const mission = { ...source.mission, ...(node.config.missionOverride || {}) };
    const objective = [objectivePrefix, mission.goal].filter(Boolean).join('\n\n');
    const dependencies = directAgentDependencies(node.id, nodesById, incoming);
    const stageId = stageForAgent(node, source);
    const proposedQueries = effectiveTools.some((tool) => tool.operations.some((operation) => operation.includes('search')))
      ? [`Resolve the named evidence gaps for: ${mission.goal}`]
      : [];
    const allowedTools = [...new Set(effectiveTools.flatMap((tool) => tool.operations))].sort();
    runtimeTasks.push({
      nodeId: node.id,
      blueprintId: source.id,
      agentName: node.label,
      roleClass: source.roleClass,
      staticInstructions: [
        ...(node.config.instructionMode === 'replace' ? [] : source.staticInstructions),
        ...(node.config.instructionOverrides || []).map((instruction) => instruction.trim()).filter(Boolean),
      ],
      stageId,
      objective,
      expectedArtifact: mission.expectedArtifact,
      dependencies,
      quantity: clone(node.config.quantity),
      resolvedInstanceCount: resolveSwarmQuantityCount(node.config.quantity, options),
      modelPolicy: clone(node.config.modelPolicy),
      toolReferences: effectiveTools,
      dataReferences: effectiveData,
      worldModelMethodRefs: [...node.config.worldModelMethodRefs],
      legacyMethodRefs: [...node.config.legacyMethodRefs],
      executionPolicy: clone(node.config.executionPolicy),
      handoff: clone(node.config.handoff),
      governance: clone(source.governance),
    });
    tasks.push({
      id: node.id,
      agentName: node.label,
      stageId,
      objective,
      evidenceGap: String(options.rootEvidenceGap || mission.requirementsOwned.join('; ')),
      expectedArtifact: mission.expectedArtifact,
      proposedQueries,
      allowedTools,
      dependencies,
      parallelSafe: parallelAgentNodeIds.has(node.id)
        || node.config.executionPolicy.maxConcurrency > 1
        || node.config.quantity.mode !== 'fixed'
        || (node.config.quantity.mode === 'fixed' && node.config.quantity.count > 1),
      budget: { ...perTaskBudget },
      stopConditions: [...new Set([...mission.completionCriteria, ...node.config.executionPolicy.stopConditions])],
    });
  }

  const executionOrder = validation.executionLayers
    .map((layer) => layer.filter((nodeId) => agentIdSet.has(nodeId) && activeNodeIds.has(nodeId)))
    .filter((layer) => layer.length > 0);
  const executionRank = new Map(executionOrder.flat().map((nodeId, index) => [nodeId, index]));
  runtimeTasks.sort((left, right) => (executionRank.get(left.nodeId) ?? Number.MAX_SAFE_INTEGER) - (executionRank.get(right.nodeId) ?? Number.MAX_SAFE_INTEGER));
  tasks.sort((left, right) => (executionRank.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (executionRank.get(right.id) ?? Number.MAX_SAFE_INTEGER));
  return {
    manifestId: compiledManifest.id,
    manifestVersion: compiledManifest.version,
    manifestHash: validation.manifestHash || hashSwarmManifest(compiledManifest),
    mode: compiledManifest.runtimeMode,
    planSummary: `${compiledManifest.name}: ${runtimeTasks.length} typed agent tasks across ${executionOrder.length} execution layers. ${compiledManifest.description}`,
    tasks,
    runtimeTasks,
    executionOrder,
    executionGraph: {
      entryNodeIds: [...compiledManifest.entryNodeIds],
      terminalNodeIds: [...compiledManifest.terminalNodeIds],
      layers: validation.executionLayers.map((layer) => [...layer]),
      nodes: nodes.map((node) => ({
        nodeId: node.id,
        kind: node.kind,
        label: node.label,
        stageId: node.stageId,
        workflowStageId: node.workflowStageId,
        sharedStateBindings: clone(node.sharedStateBindings || []),
        runtimePolicy: node.runtimePolicy ? clone(node.runtimePolicy) : undefined,
        dependencies: (incoming.get(node.id) || []).slice().sort(),
        inputEdgeIds: enabledEdges.filter((edge) => edge.target === node.id).map((edge) => edge.id).sort(),
        outputEdgeIds: enabledEdges.filter((edge) => edge.source === node.id).map((edge) => edge.id).sort(),
        config: clone(node.config),
      })),
      edges: clone(enabledEdges),
      stages: clone(compiledManifest.stages || []),
      stageTransitions: clone(compiledManifest.stageTransitions || []),
    },
    warnings: validation.warnings,
  };
}

const LEGACY_AGENT_BLUEPRINT: Readonly<Record<string, string>> = {
  'the nexus': 'alco-executive-orchestrator',
  'data ingestion': 'data-document-analyst',
  vanguard: 'discovery-search-scout',
  'public records & registry specialist': 'source-evidence-verifier',
  'chronology engine': 'chronology-causality-analyst',
  'macro-scout matrix': 'adaptive-domain-specialist',
  'platform native hunter': 'discovery-search-scout',
  'digital footprint hunter': 'discovery-search-scout',
  'relational tracker & cluster spider': 'entity-relationship-mapper',
  'financial forensics expert': 'adaptive-domain-specialist',
  'psychological profiler': 'adaptive-domain-specialist',
  'dialectical synthesizer': 'synthesis-deliverable-compiler',
  'red team': 'red-team-failure-auditor',
  'expert analysis': 'adaptive-domain-specialist',
};

const LEGACY_METHOD_AGENT_NAMES = new Set([
  'public records & registry specialist',
  'macro-scout matrix',
  'platform native hunter',
  'digital footprint hunter',
  'relational tracker & cluster spider',
  'financial forensics expert',
  'psychological profiler',
  'expert analysis',
]);

function legacyPresetId(config: LegacySwarmConfig): string {
  const deepThinkMode = config.deepThinkMode || (config.isDeepThink ? 'standard' : 'off');
  if (deepThinkMode === 'extended') return 'swarm-preset-deep-think-extended';
  if (deepThinkMode === 'standard') return 'swarm-preset-deep-think';
  if (config.v4Mode === 'v4_preview') return 'swarm-preset-v4-preview';
  if (config.v4Mode === 'compare_shadow_gates') return 'swarm-preset-compare-shadow';
  if (config.v4Mode === 'v3_pro') return 'swarm-preset-v3-pro';
  return 'swarm-preset-standard';
}

function slug(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72) || 'legacy-agent';
}

function makeLegacyAdapterNode(
  manifest: SwarmManifest,
  blueprintId: string,
  label: string,
  index: number,
  legacyReference?: string,
): SwarmAgentNode {
  const source = AGENT_BLUEPRINT_BY_ID.get(blueprintId)!;
  return {
    id: `agent-migrated-${slug(label)}-${index + 1}`,
    kind: 'agent',
    label,
    description: `Migrated from legacy selected agent “${label}” into the V4.1 execution contract.`,
    position: { x: 1_260, y: 650 + index * 190 },
    width: 300,
    height: 168,
    enabled: true,
    ports: clone(manifest.nodes.find((node) => node.kind === 'agent')?.ports || []),
    stageId: 'specialist_swarm',
    metadata: { migrated: true, legacyAgentName: label },
    config: {
      blueprintId,
      missionOverride: { goal: `Preserve the bounded mission formerly assigned to ${label} using reviewed V4.1 methods.` },
      quantity: clone(source.defaultQuantity),
      modelPolicy: clone(source.defaultModelPolicy),
      tools: clone(source.defaultTools),
      data: clone(source.defaultData),
      worldModelMethodRefs: [...source.worldModelMethodRefs],
      legacyMethodRefs: legacyReference ? [legacyReference] : [],
      executionPolicy: clone(source.executionPolicy),
      handoff: clone(source.handoff),
    },
  };
}

function attachMigratedNode(manifest: SwarmManifest, node: SwarmAgentNode): void {
  manifest.nodes.push(node);
  const source = manifest.nodes.find((item) => item.kind === 'agent' && (item as SwarmAgentNode).config.blueprintId === 'discovery-search-scout')
    || manifest.nodes.find((item) => item.kind === 'agent' && (item as SwarmAgentNode).config.blueprintId === 'alco-executive-orchestrator');
  const target = manifest.nodes.find((item) => item.kind === 'agent' && (item as SwarmAgentNode).config.blueprintId === 'source-evidence-verifier')
    || manifest.nodes.find((item) => item.kind === 'agent' && (item as SwarmAgentNode).config.blueprintId === 'red-team-failure-auditor')
    || manifest.nodes.find((item) => item.kind === 'agent' && (item as SwarmAgentNode).config.blueprintId === 'synthesis-deliverable-compiler');
  if (source) {
    manifest.edges.push({ id: `flow-${source.id}-${node.id}`, source: source.id, sourceHandle: 'out', target: node.id, targetHandle: 'in', kind: 'success', enabled: true, priority: 0 });
  }
  if (target) {
    manifest.edges.push({ id: `flow-${node.id}-${target.id}`, source: node.id, sourceHandle: 'out', target: target.id, targetHandle: 'in', kind: 'success', enabled: true, priority: 0 });
  }
  const buses = manifest.nodes.filter((item) => item.kind === 'state_bus');
  for (const bus of buses) {
    const busType = bus.config.bus === 'blackboard' ? 'blackboard_state' : bus.config.bus === 'meaning_state' ? 'meaning_state' : 'jepa_state';
    manifest.edges.push({ id: `state-read-${bus.id}-${node.id}`, source: bus.id, sourceHandle: 'snapshot', target: node.id, targetHandle: 'state-in', kind: 'always', enabled: true, priority: 0, dataContract: { dataType: busType } });
    manifest.edges.push({ id: `state-write-${node.id}-${bus.id}`, source: node.id, sourceHandle: 'state-out', target: bus.id, targetHandle: 'contribution', kind: 'success', enabled: true, priority: 0, dataContract: { dataType: busType } });
  }
}

export function migrateLegacySwarmConfig(config: LegacySwarmConfig): SwarmMigrationResult {
  const presetId = legacyPresetId(config);
  const manifest = cloneSwarmPreset(presetId);
  const sourceMode = `${config.deepThinkMode || (config.isDeepThink ? 'standard' : 'off')}:${config.v4Mode || 'v3_pro'}`;
  const selectedAgents = [...new Set((config.selectedAgents || []).map((name) => String(name || '').trim()).filter(Boolean))];
  const migratedAgentIds: string[] = [];
  const unresolvedLegacyAgentNames: string[] = [];
  const warnings: string[] = [];
  const existingBlueprintIds = new Set(
    manifest.nodes.filter((node): node is SwarmAgentNode => node.kind === 'agent').map((node) => node.config.blueprintId),
  );

  selectedAgents.forEach((name, index) => {
    const normalizedName = name.toLowerCase();
    const mapped = LEGACY_AGENT_BLUEPRINT[normalizedName];
    const blueprintId = mapped || 'adaptive-domain-specialist';
    const legacyReference = `expertrag:legacy-agent/${slug(name)}`;
    migratedAgentIds.push(blueprintId);
    if (!mapped) {
      unresolvedLegacyAgentNames.push(name);
      warnings.push(`Legacy agent “${name}” has no one-to-one V4.1 blueprint; it was preserved through a scoped Adaptive Domain Specialist and a legacy method reference.`);
    }
    const existingNode = manifest.nodes.find((node): node is SwarmAgentNode => node.kind === 'agent' && node.config.blueprintId === blueprintId);
    if (existingNode && mapped && LEGACY_METHOD_AGENT_NAMES.has(normalizedName)) {
      existingNode.config.legacyMethodRefs = [...new Set([...existingNode.config.legacyMethodRefs, legacyReference])];
    } else if (!existingBlueprintIds.has(blueprintId) || !mapped) {
      const node = makeLegacyAdapterNode(manifest, blueprintId, name, index, legacyReference);
      attachMigratedNode(manifest, node);
      if (mapped) existingBlueprintIds.add(blueprintId);
    }
  });

  if (positiveInteger(config.braveSearchBudget)) manifest.budget.searchBudget = config.braveSearchBudget;
  if (config.searchDepth === 'advanced') {
    manifest.budget.searchBudget = Math.max(manifest.budget.searchBudget, 40);
    manifest.budget.browserSec = Math.max(manifest.budget.browserSec || 0, 300);
  }
  manifest.id = `swarm-migrated-${slug(sourceMode)}-${hashSwarmManifest(manifest).slice(-8)}`;
  manifest.name = `${manifest.name} · Migrated`;
  manifest.presetKind = 'custom';
  manifest.sourcePresetId = presetId;
  manifest.version = 1;
  manifest.updatedAt = new Date().toISOString();
  manifest.metadata = {
    ...manifest.metadata,
    legacyMode: sourceMode,
    legacySelectedAgents: selectedAgents,
    tags: [...new Set([...manifest.metadata.tags, 'migrated'])],
  };

  const validation = validateSwarmManifest(manifest);
  if (!validation.valid) {
    warnings.push(...validation.errors.map((entry) => `Migration validation: ${entry.message}`));
  }
  return {
    manifest,
    sourceMode,
    migratedAgentIds: [...new Set(migratedAgentIds)],
    unresolvedLegacyAgentNames,
    warnings,
  };
}
