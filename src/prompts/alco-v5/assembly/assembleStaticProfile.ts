import type { CompiledSwarmTask } from '../../../types/swarm';
import type { AlcoV5StaticLayerRecord, AlcoV5StaticProfile } from '../../../types/alcoV5Prompt';
import { stableHash } from '../../../utils/stableHash';
import {
  ALCO_V5_AGENT_SOUL,
  ALCO_V5_PRO_CONTRACT,
  ALCO_V5_TEMPORAL_AUTHORITY,
  ALCO_V5_UNIVERSAL_TOOL_BOUNDARY,
  getAlcoV5SearchCuriosityContract,
} from '../contracts';
import { getAlcoV5AgentMemoryContract } from '../memory/agentMemoryContracts';
import { getAlcoV5AgentReasoningPrompt } from '../reasoning';
import {
  ALCO_V5_AGENT_PROFILE_VERSION,
  ALCO_V5_PROMPT_SYSTEM_VERSION,
  ALCO_V5_ROLE_PROMPT_BUDGETS,
  ALCO_V5_STATIC_LAYER_MARKERS,
  ALCO_V5_STATIC_LAYER_ORDER,
  ALCO_V5_STATIC_PROFILE_VERSION,
  type AlcoV5StaticLayerId,
} from '../promptManifest';
import { measureAlcoV5PromptText } from '../promptMetrics';

function staticBlueprintPolicy(task: Pick<CompiledSwarmTask, 'blueprintId' | 'roleClass'>): string {
  return `[ALCO V5 STATIC BLUEPRINT POLICY]\nBlueprint: ${task.blueprintId}\nRole class: ${task.roleClass}\n\nThis static profile defines durable role cognition only. The host-owned dynamic run contract supplies the exact node mission, permissions, budgets, dependencies, state, evidence, World Model selection, and output contract after the prompt-cache boundary. Never infer those dynamic grants from this static role profile.\n\n[END ALCO V5 STATIC BLUEPRINT POLICY]`;
}

function layerRecord(id: AlcoV5StaticLayerId, content: string): AlcoV5StaticLayerRecord {
  return Object.freeze({
    id,
    content,
    contentHash: stableHash({ id, content }),
    metrics: measureAlcoV5PromptText(content),
  });
}

function assertStaticProfile(
  task: Pick<CompiledSwarmTask, 'blueprintId' | 'roleClass'>,
  manifest: readonly AlcoV5StaticLayerRecord[],
  body: string,
): void {
  for (const id of ALCO_V5_STATIC_LAYER_ORDER) {
    const layer = manifest.find((entry) => entry.id === id);
    if (!layer?.content.trim()) throw new Error(`ALCO V5 static profile is missing ${id}.`);
    const marker = ALCO_V5_STATIC_LAYER_MARKERS[id];
    if (!body.includes(marker)) throw new Error(`ALCO V5 static profile is missing marker ${marker}.`);
  }
  const metrics = measureAlcoV5PromptText(body);
  const budget = ALCO_V5_ROLE_PROMPT_BUDGETS[task.roleClass];
  if (metrics.estimatedTokens < budget.minimumCombinedTokens) {
    throw new Error(`ALCO V5 ${task.blueprintId} static profile is ${metrics.estimatedTokens} tokens; minimum is ${budget.minimumCombinedTokens}.`);
  }
  if (metrics.estimatedTokens > budget.maximumCombinedTokens) {
    throw new Error(`ALCO V5 ${task.blueprintId} static profile is ${metrics.estimatedTokens} tokens; maximum is ${budget.maximumCombinedTokens}.`);
  }
}

export function assembleAlcoV5StaticProfile(
  task: Pick<CompiledSwarmTask, 'blueprintId' | 'roleClass'>,
  options: { transformLayers?: (source: Record<AlcoV5StaticLayerId, string>) => Record<AlcoV5StaticLayerId, string>; staticProfileVersion?: string } = {},
): AlcoV5StaticProfile {
  const roleReasoning = [
    getAlcoV5AgentReasoningPrompt(task),
    getAlcoV5SearchCuriosityContract(task),
  ].filter(Boolean).join('\n\n');

  const sourceLayers: Record<AlcoV5StaticLayerId, string> = {
    agent_soul: ALCO_V5_AGENT_SOUL,
    role_reasoning: roleReasoning,
    memory_policy: getAlcoV5AgentMemoryContract(task),
    pro_contract: ALCO_V5_PRO_CONTRACT,
    universal_tool_boundary: ALCO_V5_UNIVERSAL_TOOL_BOUNDARY,
    temporal_authority: ALCO_V5_TEMPORAL_AUTHORITY,
    static_blueprint_policy: staticBlueprintPolicy(task),
  };
  const layers = options.transformLayers ? options.transformLayers(sourceLayers) : sourceLayers;
  const staticProfileVersion = options.staticProfileVersion ?? ALCO_V5_STATIC_PROFILE_VERSION;

  const layerManifest = ALCO_V5_STATIC_LAYER_ORDER.map((id) => layerRecord(id, layers[id]));
  const body = layerManifest.map((layer) => layer.content).join('\n\n');
  assertStaticProfile(task, layerManifest, body);

  const staticPrefixHash = stableHash({
    systemId: 'alco_v5',
    promptSystemVersion: ALCO_V5_PROMPT_SYSTEM_VERSION,
    agentProfileVersion: ALCO_V5_AGENT_PROFILE_VERSION,
    staticProfileVersion,
    blueprintId: task.blueprintId,
    roleClass: task.roleClass,
    layerHashes: layerManifest.map(({ id, contentHash }) => ({ id, contentHash })),
  });

  const stablePrefix = [
    `[ALCO V5 STATIC ROLE PROFILE · ${task.blueprintId} · ${staticPrefixHash}]`,
    body,
    '[END ALCO V5 STATIC ROLE PROFILE]',
  ].join('\n\n');

  return Object.freeze({
    systemId: 'alco_v5',
    promptSystemVersion: ALCO_V5_PROMPT_SYSTEM_VERSION,
    agentProfileVersion: ALCO_V5_AGENT_PROFILE_VERSION,
    staticProfileVersion,
    blueprintId: task.blueprintId,
    roleClass: task.roleClass,
    orderedLayers: Object.freeze([...ALCO_V5_STATIC_LAYER_ORDER]),
    layers: Object.freeze({ ...layers }),
    layerManifest: Object.freeze([...layerManifest]),
    stablePrefix,
    staticPrefixHash,
    metrics: measureAlcoV5PromptText(stablePrefix),
  });
}
