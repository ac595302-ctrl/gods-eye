import type {
  SwarmCompilationResult,
  SwarmConditionExpression,
  SwarmEdge,
  SwarmNodeKind,
} from '../../../../types/swarm';

export type SwarmGraphNodeStatus =
  | 'pending'
  | 'ready'
  | 'completed'
  | 'skipped'
  | 'blocked'
  | 'awaiting_approval';

export interface SwarmGraphMetrics {
  requirementCoverage?: number;
  evidenceCoverage?: number;
  unresolvedContradictions?: number;
}

export interface SwarmGraphRuntimeNodeResult {
  status: 'completed' | 'blocked';
  output?: unknown;
}

export interface SwarmGraphRuntimeContext {
  fields?: Record<string, unknown>;
  metrics?: SwarmGraphMetrics;
  approvedNodeIds?: string[];
  rejectedNodeIds?: string[];
  /**
   * Completed host-owned node results. Supplying this map enables incremental
   * runtime planning: agent nodes remain ready until the host records a result,
   * and downstream routing is evaluated from validated upstream outputs.
   */
  nodeResults?: Record<string, SwarmGraphRuntimeNodeResult>;
  /** Preview mode shows the complete authored path without granting approval. */
  preview?: boolean;
}

export interface SwarmGraphNodeDecision {
  nodeId: string;
  kind: SwarmNodeKind;
  status: SwarmGraphNodeStatus;
  reason: string;
  selectedEdgeIds: string[];
  reachedByEdgeIds: string[];
}

export interface SwarmGraphExecutionPlan {
  nodeDecisions: SwarmGraphNodeDecision[];
  activeNodeIds: string[];
  activeAgentNodeIds: string[];
  readyAgentNodeIds: string[];
  pendingNodeIds: string[];
  pendingApprovalNodeIds: string[];
  blockedNodeIds: string[];
  selectedEdgeIds: string[];
  executionLayers: string[][];
  complete: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readPath(source: Record<string, unknown>, path: string): unknown {
  const normalized = path.replace(/^\$\.?/, '').trim();
  if (!normalized) return undefined;
  return normalized.split('.').reduce<unknown>((current, segment) => {
    if (['__proto__', 'prototype', 'constructor'].includes(segment)) return undefined;
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    return (current as Record<string, unknown>)[segment];
  }, source);
}

function comparable(value: unknown): string | number | boolean | null {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value === null) return null;
  return String(value ?? '');
}

function normalizeMetricRecord(value: unknown): SwarmGraphMetrics {
  if (!isRecord(value)) return {};
  const normalized: SwarmGraphMetrics = {};
  for (const key of ['requirementCoverage', 'evidenceCoverage', 'unresolvedContradictions'] as const) {
    const numeric = Number(value[key]);
    if (!Number.isFinite(numeric)) continue;
    if (key !== 'unresolvedContradictions' && (numeric < 0 || numeric > 1)) continue;
    if (key === 'unresolvedContradictions' && numeric < 0) continue;
    normalized[key] = numeric;
  }
  return normalized;
}

function safeShallowFields(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [key, fieldValue] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) continue;
    fields[key] = fieldValue;
  }
  return fields;
}

/** Deterministic condition evaluator shared by quantity and graph routing. */
export function evaluateSwarmCondition(
  expression: SwarmConditionExpression | undefined,
  fields: Record<string, unknown> = {},
): boolean {
  if (!expression) return true;
  const actual = readPath(fields, expression.field);
  const expected = expression.value;
  switch (expression.operator) {
    case 'exists': return actual !== undefined && actual !== null && actual !== '';
    case 'equals': return comparable(actual) === comparable(expected);
    case 'not_equals': return comparable(actual) !== comparable(expected);
    case 'contains': {
      if (Array.isArray(actual)) return actual.map(comparable).includes(comparable(expected));
      return String(actual ?? '').toLocaleLowerCase().includes(String(expected ?? '').toLocaleLowerCase());
    }
    case 'greater_than': return Number(actual) > Number(expected);
    case 'less_than': return Number(actual) < Number(expected);
    case 'at_least': return Number(actual) >= Number(expected);
    case 'in': return Array.isArray(expected) && expected.map(comparable).includes(comparable(actual));
    default: return false;
  }
}

function isStateEdge(edge: SwarmEdge, kinds: Map<string, SwarmNodeKind>): boolean {
  return kinds.get(edge.source) === 'state_bus'
    || kinds.get(edge.target) === 'state_bus'
    || ['blackboard_state', 'meaning_state', 'jepa_state'].includes(edge.dataContract?.dataType || '');
}

function edgeMatchesStatus(edge: SwarmEdge, sourceStatus: SwarmGraphNodeStatus): boolean {
  if (sourceStatus === 'pending' || sourceStatus === 'ready') return false;
  if (edge.kind === 'always') return sourceStatus === 'completed' || sourceStatus === 'skipped';
  if (edge.kind === 'success' || edge.kind === 'artifact_created' || edge.kind === 'budget_remaining') return sourceStatus === 'completed';
  if (edge.kind === 'failure') return sourceStatus === 'blocked';
  if (edge.kind === 'blocked') return sourceStatus === 'blocked' || sourceStatus === 'awaiting_approval';
  return true;
}

function outputRulePasses(
  config: Record<string, unknown>,
  metrics: SwarmGraphMetrics,
): { passed: boolean; reason: string } {
  const requirementMinimum = Number(config.minimumRequirementCoverage ?? 0);
  const evidenceMinimum = Number(config.minimumEvidenceCoverage ?? 0);
  const requirementCoverage = Number(metrics.requirementCoverage ?? 1);
  const evidenceCoverage = Number(metrics.evidenceCoverage ?? 1);
  const unresolved = Number(metrics.unresolvedContradictions ?? 0);
  if (requirementCoverage < requirementMinimum) {
    return { passed: false, reason: `requirement coverage ${requirementCoverage} is below ${requirementMinimum}` };
  }
  if (evidenceCoverage < evidenceMinimum) {
    return { passed: false, reason: `evidence coverage ${evidenceCoverage} is below ${evidenceMinimum}` };
  }
  if (config.blockOnUnresolvedContradictions === true && unresolved > 0) {
    return { passed: false, reason: `${unresolved} unresolved contradiction(s) remain` };
  }
  return { passed: true, reason: 'deterministic validation rules passed' };
}

function collectMetricCandidates(
  value: unknown,
  candidates: Record<keyof SwarmGraphMetrics, number[]>,
  depth = 0,
  seen = new Set<unknown>(),
) {
  if (depth > 4 || !value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 100)) collectMetricCandidates(item, candidates, depth + 1, seen);
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of ['requirementCoverage', 'evidenceCoverage', 'unresolvedContradictions'] as const) {
    const numeric = Number(record[key]);
    if (!Number.isFinite(numeric)) continue;
    if (key !== 'unresolvedContradictions' && (numeric < 0 || numeric > 1)) continue;
    if (key === 'unresolvedContradictions' && numeric < 0) continue;
    candidates[key].push(numeric);
  }
  for (const child of Object.values(record).slice(0, 100)) {
    collectMetricCandidates(child, candidates, depth + 1, seen);
  }
}

function deriveMetrics(values: unknown[], context: SwarmGraphRuntimeContext): SwarmGraphMetrics {
  const candidates: Record<keyof SwarmGraphMetrics, number[]> = {
    requirementCoverage: [],
    evidenceCoverage: [],
    unresolvedContradictions: [],
  };
  for (const value of values) collectMetricCandidates(value, candidates);
  const derived: SwarmGraphMetrics = {};
  if (candidates.requirementCoverage.length) derived.requirementCoverage = Math.min(...candidates.requirementCoverage);
  if (candidates.evidenceCoverage.length) derived.evidenceCoverage = Math.min(...candidates.evidenceCoverage);
  if (candidates.unresolvedContradictions.length) derived.unresolvedContradictions = Math.max(...candidates.unresolvedContradictions);

  const declared: SwarmGraphMetrics = {
    ...normalizeMetricRecord(context.fields?.metrics),
    ...normalizeMetricRecord(context.metrics),
  };

  // Preview callers may deliberately supply authoritative metrics. During an
  // incremental run, validated selected-path outputs are newer and must win.
  return context.nodeResults === undefined
    ? { ...derived, ...declared }
    : { ...declared, ...derived };
}

/**
 * Compile an immutable graph into an explicit execution decision set.
 *
 * Without `context.nodeResults`, this remains the authoring/preview planner used
 * by legacy routing. With `nodeResults`, agent nodes are host-executed barriers:
 * downstream routes, joins, evaluators, and gates are recomputed only after the
 * corresponding validated outputs are available.
 */
export function planSwarmGraphExecution(
  compilation: SwarmCompilationResult,
  context: SwarmGraphRuntimeContext = {},
): SwarmGraphExecutionPlan {
  const nodes = compilation.executionGraph.nodes;
  const nodeById = new Map(nodes.map((node) => [node.nodeId, node]));
  const kinds = new Map(nodes.map((node) => [node.nodeId, node.kind]));
  const controlEdges = compilation.executionGraph.edges
    .filter((edge) => edge.enabled && !isStateEdge(edge, kinds))
    .sort((left, right) => right.priority - left.priority || left.id.localeCompare(right.id));
  const incoming = new Map<string, SwarmEdge[]>();
  const outgoing = new Map<string, SwarmEdge[]>();
  for (const edge of controlEdges) {
    incoming.set(edge.target, [...(incoming.get(edge.target) || []), edge]);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) || []), edge]);
  }
  const incremental = context.nodeResults !== undefined;
  const nodeResults = context.nodeResults || {};
  const approved = new Set(context.approvedNodeIds || []);
  const rejected = new Set(context.rejectedNodeIds || []);
  const baseFields = context.fields || {};
  const reached = new Map<string, Set<string>>();
  const selectedEdges = new Set<string>();
  const decisions = new Map<string, SwarmGraphNodeDecision>();
  const nodeOutputs = new Map<string, unknown>(
    Object.entries(nodeResults)
      .filter(([, result]) => result && 'output' in result)
      .map(([nodeId, result]) => [nodeId, result.output]),
  );
  const queue = [...compilation.executionGraph.entryNodeIds];
  for (const entry of queue) reached.set(entry, new Set());

  const upstreamEntries = (nodeId: string) => (incoming.get(nodeId) || [])
    .filter((edge) => selectedEdges.has(edge.id))
    .flatMap((edge) => nodeOutputs.has(edge.source) ? [[edge.source, nodeOutputs.get(edge.source)] as const] : []);

  const selectedAncestorEntries = (nodeId: string) => {
    const collected = new Map<string, unknown>();
    const seen = new Set<string>();
    const queue = (incoming.get(nodeId) || [])
      .filter((edge) => selectedEdges.has(edge.id))
      .map((edge) => edge.source);
    while (queue.length) {
      const current = queue.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      if (nodeOutputs.has(current)) collected.set(current, nodeOutputs.get(current));
      for (const edge of incoming.get(current) || []) {
        if (selectedEdges.has(edge.id)) queue.push(edge.source);
      }
    }
    return [...collected.entries()] as Array<[string, unknown]>;
  };

  const fieldsForNode = (nodeId: string): Record<string, unknown> => {
    const entries = upstreamEntries(nodeId);
    const ancestorEntries = selectedAncestorEntries(nodeId);
    const flattened: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [, output] of entries) Object.assign(flattened, safeShallowFields(output));
    const upstream = Object.fromEntries(entries);
    const handoffs = Object.fromEntries(ancestorEntries);
    return {
      ...baseFields,
      ...flattened,
      upstream,
      handoffs,
      nodes: handoffs,
      metrics: deriveMetrics(ancestorEntries.map(([, output]) => output), context),
    };
  };

  const propagatedOutput = (nodeId: string, handles?: Set<string>) => {
    const entries = upstreamEntries(nodeId);
    const upstream = Object.fromEntries(entries);
    if (entries.length === 0) return handles?.size ? { selectedOutputPortIds: [...handles] } : undefined;
    if (entries.length === 1) {
      const output = entries[0][1];
      if (isRecord(output) && handles?.size) return { ...output, selectedOutputPortIds: [...handles] };
      return output;
    }
    return {
      inputs: upstream,
      ...(handles?.size ? { selectedOutputPortIds: [...handles] } : {}),
    };
  };

  const fieldsForEdgeSource = (nodeId: string): Record<string, unknown> => {
    const upstreamFields = fieldsForNode(nodeId);
    const output = nodeOutputs.get(nodeId);
    const outputFields = safeShallowFields(output);
    return {
      ...upstreamFields,
      ...outputFields,
      output,
      current: output,
      metrics: deriveMetrics([
        ...selectedAncestorEntries(nodeId).map(([, value]) => value),
        output,
      ], context),
    };
  };

  const selectEdges = (nodeId: string, status: SwarmGraphNodeStatus, chosenHandles?: Set<string>) => {
    const edges = outgoing.get(nodeId) || [];
    const localFields = fieldsForEdgeSource(nodeId);
    for (const edge of edges) {
      if (chosenHandles && !chosenHandles.has(edge.sourceHandle)) continue;
      if (!edgeMatchesStatus(edge, status)) continue;
      if (edge.kind === 'approval_granted' && !approved.has(nodeId) && !context.preview) continue;
      if (edge.kind === 'approval_rejected' && !rejected.has(nodeId)) continue;
      if (edge.condition && !evaluateSwarmCondition(edge.condition, localFields)) continue;
      selectedEdges.add(edge.id);
      const targetReached = reached.get(edge.target) || new Set<string>();
      targetReached.add(edge.id);
      reached.set(edge.target, targetReached);
      if (!queue.includes(edge.target) && !decisions.has(edge.target)) queue.push(edge.target);
    }
  };

  let safety = Math.max(20, nodes.length * 6);
  while (queue.length && safety-- > 0) {
    const nodeId = queue.shift()!;
    if (decisions.has(nodeId)) continue;
    const node = nodeById.get(nodeId);
    if (!node) continue;
    const reachedBy = reached.get(nodeId) || new Set<string>();
    const inbound = incoming.get(nodeId) || [];
    const isEntry = compilation.executionGraph.entryNodeIds.includes(nodeId);
    const joinConfig = node.kind === 'join' ? node.config as { minimumInputs?: number } : null;
    const requiredInputs = node.kind === 'join'
      ? Math.max(1, Number(joinConfig?.minimumInputs || inbound.length || 1))
      : inbound.length > 0 ? 1 : 0;
    if (!isEntry && reachedBy.size < requiredInputs) {
      if (node.kind === 'join') queue.push(nodeId);
      continue;
    }

    let status: SwarmGraphNodeStatus = 'completed';
    let reason = isEntry ? 'entry node activated' : 'selected upstream route satisfied';
    let handles: Set<string> | undefined;

    if (node.kind === 'agent' && incremental) {
      const result = nodeResults[nodeId];
      if (!result) {
        status = 'ready';
        reason = isEntry ? 'entry agent is ready for host execution' : 'validated upstream route made agent ready';
      } else {
        status = result.status;
        reason = result.status === 'completed'
          ? 'host recorded a validated agent handoff'
          : 'host recorded an agent execution failure';
      }
    } else if (node.kind === 'human_approval') {
      if (rejected.has(nodeId)) {
        status = 'blocked';
        reason = 'human approval rejected';
        handles = new Set(['rejected']);
      } else if (!approved.has(nodeId) && !context.preview) {
        status = 'awaiting_approval';
        reason = 'human approval is required before downstream execution';
        handles = new Set();
      } else {
        reason = context.preview ? 'approval path included for preview only' : 'human approval granted';
        handles = new Set(['approved']);
      }
    } else if (node.kind === 'condition' || node.kind === 'router') {
      const config = node.config as {
        expression?: SwarmConditionExpression;
        routes?: Array<{ outputPortId: string; expression: SwarmConditionExpression }>;
        defaultOutputPortId?: string;
      };
      const localFields = fieldsForNode(nodeId);
      const matched = (config.routes || []).filter((route) => evaluateSwarmCondition(route.expression, localFields));
      if (matched.length) handles = new Set(matched.map((route) => route.outputPortId));
      else if (node.kind === 'condition' && config.expression) handles = new Set([evaluateSwarmCondition(config.expression, localFields) ? 'true' : 'false']);
      else if (config.defaultOutputPortId) handles = new Set([config.defaultOutputPortId]);
      else if (config.expression) handles = new Set([evaluateSwarmCondition(config.expression, localFields) ? 'true' : 'false']);
      reason = handles?.size ? `selected output ${[...handles].join(', ')}` : 'no route condition matched';
      if (!handles?.size) status = 'skipped';
    } else if (node.kind === 'completion_gate' || node.kind === 'evaluator') {
      const result = outputRulePasses(
        node.config as Record<string, unknown>,
        deriveMetrics(upstreamEntries(nodeId).map(([, output]) => output), context),
      );
      status = result.passed ? 'completed' : 'blocked';
      reason = result.reason;
      handles = new Set([result.passed ? 'out' : 'blocked']);
    }

    if (status === 'completed' && !nodeOutputs.has(nodeId)) {
      nodeOutputs.set(nodeId, propagatedOutput(nodeId, handles));
    }

    const decision: SwarmGraphNodeDecision = {
      nodeId,
      kind: node.kind,
      status,
      reason,
      selectedEdgeIds: [],
      reachedByEdgeIds: [...reachedBy].sort(),
    };
    decisions.set(nodeId, decision);
    selectEdges(nodeId, status, handles);
    decision.selectedEdgeIds = (outgoing.get(nodeId) || []).filter((edge) => selectedEdges.has(edge.id)).map((edge) => edge.id);
  }

  for (const node of nodes) {
    if (decisions.has(node.nodeId)) continue;
    const inbound = incoming.get(node.nodeId) || [];
    const allSourcesSettled = inbound.length > 0 && inbound.every((edge) => {
      const source = decisions.get(edge.source);
      return Boolean(source && !['pending', 'ready'].includes(source.status));
    });
    decisions.set(node.nodeId, {
      nodeId: node.nodeId,
      kind: node.kind,
      status: incremental && !allSourcesSettled ? 'pending' : 'skipped',
      reason: incremental && !allSourcesSettled
        ? 'awaiting validated upstream output'
        : 'no selected upstream route reached this node',
      selectedEdgeIds: [],
      reachedByEdgeIds: [...(reached.get(node.nodeId) || [])].sort(),
    });
  }

  const orderedDecisions = nodes.map((node) => decisions.get(node.nodeId)!);
  const active = orderedDecisions.filter((decision) => decision.status === 'completed' || decision.status === 'awaiting_approval');
  const activeIds = new Set(active.map((decision) => decision.nodeId));
  const layers = compilation.executionGraph.layers
    .map((layer) => layer.filter((nodeId) => activeIds.has(nodeId)))
    .filter((layer) => layer.length > 0);
  const terminalComplete = compilation.executionGraph.terminalNodeIds.every((nodeId) => decisions.get(nodeId)?.status === 'completed');
  return {
    nodeDecisions: orderedDecisions,
    activeNodeIds: active.map((decision) => decision.nodeId),
    activeAgentNodeIds: active.filter((decision) => decision.kind === 'agent').map((decision) => decision.nodeId),
    readyAgentNodeIds: orderedDecisions.filter((decision) => decision.kind === 'agent' && decision.status === 'ready').map((decision) => decision.nodeId),
    pendingNodeIds: orderedDecisions.filter((decision) => decision.status === 'pending' || decision.status === 'ready').map((decision) => decision.nodeId),
    pendingApprovalNodeIds: orderedDecisions.filter((decision) => decision.status === 'awaiting_approval').map((decision) => decision.nodeId),
    blockedNodeIds: orderedDecisions.filter((decision) => decision.status === 'blocked').map((decision) => decision.nodeId),
    selectedEdgeIds: [...selectedEdges].sort(),
    executionLayers: layers,
    complete: terminalComplete,
  };
}
