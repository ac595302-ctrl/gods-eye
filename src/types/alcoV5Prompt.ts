import type {
  CompiledSwarmTask,
  SwarmDataReference,
  SwarmExecutionPolicy,
  SwarmGovernancePolicy,
  SwarmHandoffContract,
  SwarmModelPolicy,
  SwarmToolReference,
} from './swarm';
import type { AlcoV5PromptTextMetrics } from '../prompts/alco-v5/promptMetrics';
import type { AlcoV5StaticLayerId } from '../prompts/alco-v5/promptManifest';

export interface AlcoV5TemporalContext {
  currentUtc: string;
  currentLocal: string;
  localDate: string;
  timezone: string;
  source: 'host_clock';
}

export interface AlcoV5StaticLayerRecord {
  id: AlcoV5StaticLayerId;
  content: string;
  contentHash: string;
  metrics: AlcoV5PromptTextMetrics;
}

export interface AlcoV5StaticProfile {
  systemId: 'alco_v5';
  promptSystemVersion: string;
  agentProfileVersion: string;
  staticProfileVersion: string;
  blueprintId: string;
  roleClass: CompiledSwarmTask['roleClass'];
  orderedLayers: readonly AlcoV5StaticLayerId[];
  layers: Readonly<Record<AlcoV5StaticLayerId, string>>;
  layerManifest: readonly AlcoV5StaticLayerRecord[];
  stablePrefix: string;
  staticPrefixHash: string;
  metrics: AlcoV5PromptTextMetrics;
}

export interface AlcoV5WorldModelProjection {
  id: string;
  sourceHash?: string;
  prompt: string;
  estimatedTokens?: number;
  source?: 'native' | 'migrated';
}

export interface AlcoV5DynamicRunContract {
  version: string;
  runId: string;
  nodeExecutionId: string;
  manifestId: string;
  manifestVersion: number;
  manifestHash: string;
  temporal: AlcoV5TemporalContext;
  task: CompiledSwarmTask;
  objective: string;
  governance: SwarmGovernancePolicy;
  modelPolicy: SwarmModelPolicy;
  executionPolicy: SwarmExecutionPolicy;
  toolReferences: readonly SwarmToolReference[];
  dataReferences: readonly SwarmDataReference[];
  selectedWorldModelMethods: readonly AlcoV5WorldModelProjection[];
  upstreamHandoffs: readonly unknown[];
  runtimeState: unknown;
  selectedMemories: readonly unknown[];
  evidencePacket: readonly unknown[];
  recentConversation: readonly unknown[];
  currentUserMessage: string;
  searchSteering?: unknown;
  outputContract: SwarmHandoffContract;
}

export interface AlcoV5AssembledDynamicContract {
  contract: AlcoV5DynamicRunContract;
  dynamicSuffix: string;
  dynamicSuffixHash: string;
  metrics: AlcoV5PromptTextMetrics;
}

export type AlcoV5PromptCacheStrategy =
  | 'implicit_prefix'
  | 'explicit_prefix'
  | 'provider_cached_content'
  | 'none';

export interface AlcoV5PromptCachePlan {
  version: string;
  provider: string;
  model: string;
  blueprintId: string;
  staticPrefixHash: string;
  stableToolSchemaHash: string;
  cacheKey: string;
  cacheableTokenEstimate: number;
  privacyClass: 'global_code_owned';
  strategy: AlcoV5PromptCacheStrategy;
  retention: 'request_window' | 'five_minutes' | 'one_hour' | 'twenty_four_hours';
  allowCrossUserReuse: true;
}

export interface AlcoV5PromptEnvelope {
  staticProfile: AlcoV5StaticProfile;
  dynamicContract: AlcoV5AssembledDynamicContract;
  stablePrefix: string;
  dynamicSuffix: string;
  staticPrefixHash: string;
  dynamicSuffixHash: string;
  fullPromptHash: string;
  cachePlan: AlcoV5PromptCachePlan;
}

export interface AlcoV5PromptCacheUsage {
  cacheKey: string;
  inputTokens: number;
  cachedInputTokens: number;
  uncachedInputTokens: number;
  cacheWriteTokens: number;
  cacheHit: boolean;
  providerReported: boolean;
}
