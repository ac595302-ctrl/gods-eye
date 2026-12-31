import type { CompiledSwarmTask } from '../../../types/swarm';
import { stableHash } from '../../../utils/stableHash';
import {
  ALCO_V41_AGENT_SOUL,
} from '../contracts/agentSoul';
import {
  ALCO_V41_PRO_CONTRACT,
} from '../contracts/proContract';
import { getAlcoV41SearchCuriosityContract } from '../contracts/searchCuriosity';
import {
  ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT,
} from '../contracts/universalToolContractSlot';
import { getAlcoV41AgentMemoryContract } from '../memory/agentMemoryContracts';
import { getAlcoV41AgentReasoningPrompt } from '../reasoning';
import {
  ALCO_V41_AGENT_PROFILE_VERSION,
  ALCO_V41_PROMPT_LAYER_MARKERS,
  ALCO_V41_PROMPT_LAYER_ORDER,
  ALCO_V41_PROMPT_SYSTEM_VERSION,
  ALCO_V41_ROLE_PROMPT_BUDGETS,
  ALCO_V41_SHARED_CONTRACT_FLOORS,
  type AlcoV41PromptLayerId,
} from '../promptManifest';
import {
  countPromptMarker,
  measureAlcoV41PromptText,
  type AlcoV41PromptTextMetrics,
} from '../promptMetrics';

export interface AlcoV41PromptAssemblyInput {
  task: CompiledSwarmTask;
  worldModelPrompt: string;
  blueprintInvariants: string;
  universalToolContract?: string;
}

export interface AlcoV41PromptLayerRecord {
  id: AlcoV41PromptLayerId;
  content: string;
  metrics: AlcoV41PromptTextMetrics;
  contentHash: string;
}

export interface AlcoV41PromptAssemblyIssue {
  code:
    | 'missing_layer'
    | 'duplicate_layer_marker'
    | 'layer_order_violation'
    | 'shared_contract_below_floor'
    | 'reasoning_below_floor'
    | 'memory_below_floor'
    | 'reasoning_structure_below_floor'
    | 'combined_below_floor'
    | 'combined_above_ceiling'
    | 'excessive_repetition'
    | 'low_lexical_diversity';
  layerId?: AlcoV41PromptLayerId;
  message: string;
}

export interface AlcoV41AssembledAgentPrompt {
  profileVersion: typeof ALCO_V41_AGENT_PROFILE_VERSION;
  promptSystemVersion: typeof ALCO_V41_PROMPT_SYSTEM_VERSION;
  blueprintId: string;
  roleClass: CompiledSwarmTask['roleClass'];
  layers: Readonly<Record<AlcoV41PromptLayerId, string>>;
  layerManifest: readonly AlcoV41PromptLayerRecord[];
  combinedPrompt: string;
  combinedMetrics: AlcoV41PromptTextMetrics;
  issues: readonly AlcoV41PromptAssemblyIssue[];
  valid: boolean;
  deterministicHash: string;
}

export class AlcoV41PromptAssemblyError extends Error {
  readonly issues: readonly AlcoV41PromptAssemblyIssue[];

  constructor(issues: readonly AlcoV41PromptAssemblyIssue[]) {
    super(`ALCO V4.1 prompt assembly failed with ${issues.length} issue(s).`);
    this.name = 'AlcoV41PromptAssemblyError';
    this.issues = issues;
  }
}

function layerRecord(id: AlcoV41PromptLayerId, content: string): AlcoV41PromptLayerRecord {
  return Object.freeze({
    id,
    content,
    metrics: measureAlcoV41PromptText(content),
    contentHash: stableHash({ id, content }),
  });
}

function validateAssembly(
  task: CompiledSwarmTask,
  layerManifest: readonly AlcoV41PromptLayerRecord[],
  combinedPrompt: string,
  combinedMetrics: AlcoV41PromptTextMetrics,
): AlcoV41PromptAssemblyIssue[] {
  const issues: AlcoV41PromptAssemblyIssue[] = [];
  const budget = ALCO_V41_ROLE_PROMPT_BUDGETS[task.roleClass];
  const byId = new Map(layerManifest.map((layer) => [layer.id, layer]));

  for (const layerId of ALCO_V41_PROMPT_LAYER_ORDER) {
    const layer = byId.get(layerId);
    if (!layer || !layer.content.trim()) {
      issues.push({ code: 'missing_layer', layerId, message: `Required prompt layer ${layerId} is empty or missing.` });
      continue;
    }
    const marker = ALCO_V41_PROMPT_LAYER_MARKERS[layerId];
    const count = countPromptMarker(combinedPrompt, marker);
    if (count !== 1) {
      issues.push({ code: 'duplicate_layer_marker', layerId, message: `Expected exactly one ${layerId} marker; found ${count}.` });
    }
  }

  let previousIndex = -1;
  for (const layerId of ALCO_V41_PROMPT_LAYER_ORDER) {
    const marker = ALCO_V41_PROMPT_LAYER_MARKERS[layerId];
    const index = combinedPrompt.indexOf(marker);
    if (index <= previousIndex) {
      issues.push({ code: 'layer_order_violation', layerId, message: `Prompt layer ${layerId} is out of the canonical assembly order.` });
    }
    previousIndex = index;
  }

  const soul = byId.get('agent_soul')!;
  const pro = byId.get('pro_contract')!;
  const tool = byId.get('universal_tool_contract')!;
  const reasoning = byId.get('agent_reasoning')!;
  const memory = byId.get('agent_memory')!;

  const sharedFloors: Array<[AlcoV41PromptLayerId, number, number]> = [
    ['agent_soul', soul.metrics.estimatedTokens, ALCO_V41_SHARED_CONTRACT_FLOORS.soulTokens],
    ['pro_contract', pro.metrics.estimatedTokens, ALCO_V41_SHARED_CONTRACT_FLOORS.proContractTokens],
    ['universal_tool_contract', tool.metrics.estimatedTokens, ALCO_V41_SHARED_CONTRACT_FLOORS.universalToolBoundaryTokens],
  ];
  for (const [layerId, actual, floor] of sharedFloors) {
    if (actual < floor) {
      issues.push({ code: 'shared_contract_below_floor', layerId, message: `${layerId} is ${actual} estimated tokens; floor is ${floor}.` });
    }
  }

  if (reasoning.metrics.estimatedTokens < budget.minimumReasoningTokens) {
    issues.push({ code: 'reasoning_below_floor', layerId: 'agent_reasoning', message: `Reasoning is ${reasoning.metrics.estimatedTokens} estimated tokens; role floor is ${budget.minimumReasoningTokens}.` });
  }
  if (memory.metrics.estimatedTokens < budget.minimumMemoryTokens) {
    issues.push({ code: 'memory_below_floor', layerId: 'agent_memory', message: `Memory contract is ${memory.metrics.estimatedTokens} estimated tokens; role floor is ${budget.minimumMemoryTokens}.` });
  }
  if (reasoning.metrics.headings < budget.minimumReasoningHeadings || reasoning.metrics.numberedProcedureSteps < budget.minimumProcedureSteps) {
    issues.push({
      code: 'reasoning_structure_below_floor',
      layerId: 'agent_reasoning',
      message: `Reasoning structure has ${reasoning.metrics.headings} headings and ${reasoning.metrics.numberedProcedureSteps} numbered steps; floors are ${budget.minimumReasoningHeadings} and ${budget.minimumProcedureSteps}.`,
    });
  }
  if (combinedMetrics.estimatedTokens < budget.minimumCombinedTokens) {
    issues.push({ code: 'combined_below_floor', message: `Assembled prompt is ${combinedMetrics.estimatedTokens} estimated tokens; role floor is ${budget.minimumCombinedTokens}.` });
  }
  if (combinedMetrics.estimatedTokens > budget.maximumCombinedTokens) {
    issues.push({ code: 'combined_above_ceiling', message: `Assembled prompt is ${combinedMetrics.estimatedTokens} estimated tokens; ceiling is ${budget.maximumCombinedTokens}.` });
  }

  for (const layer of layerManifest) {
    if (layer.id === 'world_model' || layer.id === 'blueprint_invariants') continue;
    if (layer.metrics.repeatedParagraphRatio > ALCO_V41_SHARED_CONTRACT_FLOORS.maximumRepeatedParagraphRatio) {
      issues.push({ code: 'excessive_repetition', layerId: layer.id, message: `${layer.id} repeated-paragraph ratio ${layer.metrics.repeatedParagraphRatio} exceeds ${ALCO_V41_SHARED_CONTRACT_FLOORS.maximumRepeatedParagraphRatio}.` });
    }
    if (layer.metrics.lexicalDiversity < ALCO_V41_SHARED_CONTRACT_FLOORS.minimumLexicalDiversity) {
      issues.push({ code: 'low_lexical_diversity', layerId: layer.id, message: `${layer.id} lexical diversity ${layer.metrics.lexicalDiversity} is below ${ALCO_V41_SHARED_CONTRACT_FLOORS.minimumLexicalDiversity}.` });
    }
  }

  return issues;
}

export function assembleAlcoV41AgentPrompt(input: AlcoV41PromptAssemblyInput): AlcoV41AssembledAgentPrompt {
  const baseReasoning = getAlcoV41AgentReasoningPrompt(input.task);
  const curiosity = getAlcoV41SearchCuriosityContract(input.task);
  const reasoning = [baseReasoning, curiosity].filter(Boolean).join('\n\n');
  const memory = getAlcoV41AgentMemoryContract(input.task);
  const toolContract = input.universalToolContract ?? ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT;
  const layers: Record<AlcoV41PromptLayerId, string> = {
    agent_soul: ALCO_V41_AGENT_SOUL,
    agent_reasoning: reasoning,
    agent_memory: memory,
    pro_contract: ALCO_V41_PRO_CONTRACT,
    universal_tool_contract: toolContract,
    world_model: input.worldModelPrompt,
    blueprint_invariants: input.blueprintInvariants,
  };
  const layerManifest = ALCO_V41_PROMPT_LAYER_ORDER.map((id) => layerRecord(id, layers[id]));
  const preliminary = layerManifest.map((layer) => layer.content).join('\n\n');
  const preHash = stableHash({
    profileVersion: ALCO_V41_AGENT_PROFILE_VERSION,
    promptSystemVersion: ALCO_V41_PROMPT_SYSTEM_VERSION,
    nodeId: input.task.nodeId,
    blueprintId: input.task.blueprintId,
    layerHashes: layerManifest.map((layer) => ({ id: layer.id, hash: layer.contentHash })),
  });
  const combinedPrompt = [
    `[ALCO V4.1 AGENT PROMPT PROFILE · ${input.task.blueprintId} · ${preHash}]`,
    preliminary,
    '[END ALCO V4.1 AGENT PROMPT PROFILE]',
  ].join('\n\n');
  const combinedMetrics = measureAlcoV41PromptText(combinedPrompt);
  const issues = validateAssembly(input.task, layerManifest, combinedPrompt, combinedMetrics);
  const deterministicHash = stableHash({
    preHash,
    combinedMetrics,
    issues,
  });

  if (issues.length) throw new AlcoV41PromptAssemblyError(issues);

  return Object.freeze({
    profileVersion: ALCO_V41_AGENT_PROFILE_VERSION,
    promptSystemVersion: ALCO_V41_PROMPT_SYSTEM_VERSION,
    blueprintId: input.task.blueprintId,
    roleClass: input.task.roleClass,
    layers: Object.freeze({ ...layers }),
    layerManifest: Object.freeze([...layerManifest]),
    combinedPrompt,
    combinedMetrics,
    issues: Object.freeze([]),
    valid: true,
    deterministicHash,
  });
}
