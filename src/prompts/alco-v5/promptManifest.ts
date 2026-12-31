import type { CompiledSwarmTask } from '../../types/swarm';
import { ALCO_V41_ROLE_PROMPT_BUDGETS } from '../alco-v4-1';

export const ALCO_V5_PROMPT_SYSTEM_VERSION = 'alco-v5-prompt-system.1' as const;
export const ALCO_V5_AGENT_PROFILE_VERSION = 'alco-v5-agent-profile.1' as const;
export const ALCO_V5_STATIC_PROFILE_VERSION = 'alco-v5-static-profile.1' as const;
export const ALCO_V5_DYNAMIC_CONTRACT_VERSION = 'alco-v5-dynamic-contract.1' as const;

export type AlcoV5StaticLayerId =
  | 'agent_soul'
  | 'role_reasoning'
  | 'memory_policy'
  | 'pro_contract'
  | 'universal_tool_boundary'
  | 'temporal_authority'
  | 'static_blueprint_policy';

export const ALCO_V5_STATIC_LAYER_ORDER: readonly AlcoV5StaticLayerId[] = Object.freeze([
  'agent_soul',
  'role_reasoning',
  'memory_policy',
  'pro_contract',
  'universal_tool_boundary',
  'temporal_authority',
  'static_blueprint_policy',
]);

export const ALCO_V5_STATIC_LAYER_MARKERS: Readonly<Record<AlcoV5StaticLayerId, string>> = Object.freeze({
  agent_soul: '[ALCO V5 AGENT SOUL',
  role_reasoning: '[AGENT REASONING',
  memory_policy: '[AGENT MEMORY CONTRACT]',
  pro_contract: '[ALCO V5 PRO CONTRACT',
  universal_tool_boundary: '[ALCO V5 UNIVERSAL TOOL CONTRACT',
  temporal_authority: '[ALCO V5 TEMPORAL AUTHORITY',
  static_blueprint_policy: '[ALCO V5 STATIC BLUEPRINT POLICY]',
});

export const ALCO_V5_ROLE_PROMPT_BUDGETS: Readonly<Record<CompiledSwarmTask['roleClass'], {
  minimumCombinedTokens: number;
  maximumCombinedTokens: number;
}>> = Object.freeze(
  Object.fromEntries(
    Object.entries(ALCO_V41_ROLE_PROMPT_BUDGETS).map(([role, budget]) => [role, {
      minimumCombinedTokens: Math.max(6_000, budget.minimumCombinedTokens - 1_500),
      maximumCombinedTokens: 22_000,
    }]),
  ) as Record<CompiledSwarmTask['roleClass'], { minimumCombinedTokens: number; maximumCombinedTokens: number }>,
);
