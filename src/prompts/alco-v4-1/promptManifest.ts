import type { CompiledSwarmTask } from '../../types/swarm';
import { stableHash } from '../../utils/stableHash';
import {
  ALCO_V41_AGENT_SOUL,
  ALCO_V41_AGENT_SOUL_VERSION,
} from './contracts/agentSoul';
import {
  ALCO_V41_COGNITIVE_MODES_CONTRACT,
  ALCO_V41_COGNITIVE_MODES_VERSION,
} from './contracts/cognitiveModes';
import {
  ALCO_V41_PRO_CONTRACT,
  ALCO_V41_PRO_CONTRACT_VERSION,
} from './contracts/proContract';
import {
  ALCO_V41_SEARCH_CURIOSITY_CONTRACT,
  ALCO_V41_SEARCH_CURIOSITY_VERSION,
} from './contracts/searchCuriosity';
import {
  ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT,
  ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT_VERSION,
} from './contracts/universalToolContractSlot';
import {
  ALCO_V41_SHARED_MEMORY_CONTRACT,
  ALCO_V41_SHARED_MEMORY_CONTRACT_VERSION,
} from './memory/agentMemoryContracts';
import {
  ALCO_V41_BUILDER_REASONING,
  ALCO_V41_CHRONOLOGY_REASONING,
  ALCO_V41_DISCOVERY_REASONING,
  ALCO_V41_DOCUMENT_ANALYST_REASONING,
  ALCO_V41_DOMAIN_SPECIALIST_REASONING,
  ALCO_V41_ENTITY_MAPPER_REASONING,
  ALCO_V41_ORCHESTRATOR_REASONING,
  ALCO_V41_RED_TEAM_REASONING,
  ALCO_V41_SYNTHESIS_REASONING,
  ALCO_V41_VERIFIER_REASONING,
} from './reasoning';
import {
  estimatePromptTokens,
  measureAlcoV41PromptText,
} from './promptMetrics';

export const ALCO_V41_PROMPT_SYSTEM_VERSION = 'alco-v4.1-prompt-system.7' as const;
export const ALCO_V41_AGENT_PROFILE_VERSION = 'alco-v4.1-agent-profile.6' as const;

export type AlcoV41PromptLayerId =
  | 'agent_soul'
  | 'agent_reasoning'
  | 'agent_memory'
  | 'pro_contract'
  | 'universal_tool_contract'
  | 'world_model'
  | 'blueprint_invariants';

export const ALCO_V41_PROMPT_LAYER_ORDER: readonly AlcoV41PromptLayerId[] = Object.freeze([
  'agent_soul',
  'agent_reasoning',
  'agent_memory',
  'pro_contract',
  'universal_tool_contract',
  'world_model',
  'blueprint_invariants',
]);

export const ALCO_V41_PROMPT_LAYER_MARKERS: Readonly<Record<AlcoV41PromptLayerId, string>> = Object.freeze({
  agent_soul: '[ALCO V4.1 AGENT SOUL',
  agent_reasoning: '[AGENT REASONING',
  agent_memory: '[AGENT MEMORY CONTRACT]',
  pro_contract: '[ALCO V4.1 PRO CONTRACT',
  universal_tool_contract: '[ALCO V4.1 UNIVERSAL TOOL CONTRACT',
  world_model: '[ALCO V4.1 WORLD MODEL]',
  blueprint_invariants: '[IMMUTABLE BLUEPRINT INVARIANTS]',
});

export interface AlcoV41PromptBudget {
  minimumCombinedTokens: number;
  maximumCombinedTokens: number;
  minimumReasoningTokens: number;
  minimumMemoryTokens: number;
  minimumReasoningHeadings: number;
  minimumProcedureSteps: number;
}

const DEFAULT_BUDGET: AlcoV41PromptBudget = Object.freeze({
  minimumCombinedTokens: 7_500,
  maximumCombinedTokens: 24_000,
  minimumReasoningTokens: 1_650,
  minimumMemoryTokens: 1_250,
  minimumReasoningHeadings: 10,
  minimumProcedureSteps: 10,
});

export const ALCO_V41_ROLE_PROMPT_BUDGETS: Readonly<Record<CompiledSwarmTask['roleClass'], AlcoV41PromptBudget>> = Object.freeze({
  orchestrator: { ...DEFAULT_BUDGET, minimumCombinedTokens: 8_200, minimumReasoningTokens: 2_200, minimumReasoningHeadings: 12, minimumProcedureSteps: 12 },
  discovery: { ...DEFAULT_BUDGET, minimumCombinedTokens: 8_000, minimumReasoningTokens: 2_000, minimumReasoningHeadings: 12, minimumProcedureSteps: 12 },
  verification: { ...DEFAULT_BUDGET, minimumCombinedTokens: 8_000, minimumReasoningTokens: 2_000, minimumReasoningHeadings: 11, minimumProcedureSteps: 11 },
  analysis: { ...DEFAULT_BUDGET, minimumCombinedTokens: 7_800, minimumReasoningTokens: 1_850, minimumReasoningHeadings: 11, minimumProcedureSteps: 11 },
  mapping: { ...DEFAULT_BUDGET, minimumCombinedTokens: 8_000, minimumReasoningTokens: 1_950, minimumReasoningHeadings: 11, minimumProcedureSteps: 11 },
  chronology: { ...DEFAULT_BUDGET, minimumCombinedTokens: 8_000, minimumReasoningTokens: 1_950, minimumReasoningHeadings: 11, minimumProcedureSteps: 11 },
  domain_specialist: { ...DEFAULT_BUDGET, minimumCombinedTokens: 8_000, minimumReasoningTokens: 1_950, minimumReasoningHeadings: 11, minimumProcedureSteps: 11 },
  builder: { ...DEFAULT_BUDGET, minimumCombinedTokens: 7_800, minimumReasoningTokens: 1_850, minimumReasoningHeadings: 11, minimumProcedureSteps: 11 },
  red_team: { ...DEFAULT_BUDGET, minimumCombinedTokens: 8_000, minimumReasoningTokens: 1_950, minimumReasoningHeadings: 11, minimumProcedureSteps: 11 },
  synthesis: { ...DEFAULT_BUDGET, minimumCombinedTokens: 8_000, minimumReasoningTokens: 1_950, minimumReasoningHeadings: 11, minimumProcedureSteps: 11 },
});

export const ALCO_V41_SHARED_CONTRACT_FLOORS = Object.freeze({
  soulTokens: 3_300,
  proContractTokens: 1_900,
  universalToolBoundaryTokens: 240,
  maximumRepeatedParagraphRatio: 0.08,
  minimumLexicalDiversity: 0.24,
  minimumWindowedLexicalDiversity: 0.62,
  maximumReasoningNgramOverlap: 0.34,
});

export function countAlcoV41PromptWords(value: string): number {
  return measureAlcoV41PromptText(value).words;
}

export function estimateAlcoV41PromptTokens(value: string): number {
  return estimatePromptTokens(value);
}

interface PromptManifestInput {
  moduleId: string;
  version: string;
  kind: 'contract' | 'reasoning';
  blueprintId?: string;
  sourcePath: string;
  content: string;
}

function manifestEntry(input: PromptManifestInput) {
  const metrics = measureAlcoV41PromptText(input.content);
  return Object.freeze({
    moduleId: input.moduleId,
    version: input.version,
    kind: input.kind,
    blueprintId: input.blueprintId ?? null,
    sourcePath: input.sourcePath,
    ...metrics,
    contentHash: stableHash({
      moduleId: input.moduleId,
      version: input.version,
      content: input.content,
    }),
  });
}

const REASONING_MODULES: readonly PromptManifestInput[] = [
  { moduleId: 'v4.1.reasoning.orchestrator', version: '3.0.0', kind: 'reasoning', blueprintId: 'alco-executive-orchestrator', sourcePath: 'src/prompts/alco-v4-1/reasoning/alcoExecutiveOrchestrator.ts', content: ALCO_V41_ORCHESTRATOR_REASONING },
  { moduleId: 'v4.1.reasoning.discovery', version: '3.0.0', kind: 'reasoning', blueprintId: 'discovery-search-scout', sourcePath: 'src/prompts/alco-v4-1/reasoning/discoverySearchScout.ts', content: ALCO_V41_DISCOVERY_REASONING },
  { moduleId: 'v4.1.reasoning.verification', version: '3.0.0', kind: 'reasoning', blueprintId: 'source-evidence-verifier', sourcePath: 'src/prompts/alco-v4-1/reasoning/sourceEvidenceVerifier.ts', content: ALCO_V41_VERIFIER_REASONING },
  { moduleId: 'v4.1.reasoning.documents', version: '3.0.0', kind: 'reasoning', blueprintId: 'data-document-analyst', sourcePath: 'src/prompts/alco-v4-1/reasoning/dataDocumentAnalyst.ts', content: ALCO_V41_DOCUMENT_ANALYST_REASONING },
  { moduleId: 'v4.1.reasoning.entities', version: '3.0.0', kind: 'reasoning', blueprintId: 'entity-relationship-mapper', sourcePath: 'src/prompts/alco-v4-1/reasoning/entityRelationshipMapper.ts', content: ALCO_V41_ENTITY_MAPPER_REASONING },
  { moduleId: 'v4.1.reasoning.chronology', version: '3.0.0', kind: 'reasoning', blueprintId: 'chronology-causality-analyst', sourcePath: 'src/prompts/alco-v4-1/reasoning/chronologyCausalityAnalyst.ts', content: ALCO_V41_CHRONOLOGY_REASONING },
  { moduleId: 'v4.1.reasoning.domain', version: '3.0.0', kind: 'reasoning', blueprintId: 'adaptive-domain-specialist', sourcePath: 'src/prompts/alco-v4-1/reasoning/adaptiveDomainSpecialist.ts', content: ALCO_V41_DOMAIN_SPECIALIST_REASONING },
  { moduleId: 'v4.1.reasoning.builder', version: '3.0.0', kind: 'reasoning', blueprintId: 'builder-tool-operator', sourcePath: 'src/prompts/alco-v4-1/reasoning/builderToolOperator.ts', content: ALCO_V41_BUILDER_REASONING },
  { moduleId: 'v4.1.reasoning.red-team', version: '3.0.0', kind: 'reasoning', blueprintId: 'red-team-failure-auditor', sourcePath: 'src/prompts/alco-v4-1/reasoning/redTeamFailureAuditor.ts', content: ALCO_V41_RED_TEAM_REASONING },
  { moduleId: 'v4.1.reasoning.synthesis', version: '3.0.0', kind: 'reasoning', blueprintId: 'synthesis-deliverable-compiler', sourcePath: 'src/prompts/alco-v4-1/reasoning/synthesisDeliverableCompiler.ts', content: ALCO_V41_SYNTHESIS_REASONING },
];

export const ALCO_V41_PROMPT_MODULE_MANIFEST = Object.freeze([
  manifestEntry({ moduleId: 'v4.1.contract.cognitive-modes', version: ALCO_V41_COGNITIVE_MODES_VERSION, kind: 'contract', sourcePath: 'src/prompts/alco-v4-1/contracts/cognitiveModes.ts', content: ALCO_V41_COGNITIVE_MODES_CONTRACT }),
  manifestEntry({ moduleId: 'v4.1.contract.agent-soul', version: ALCO_V41_AGENT_SOUL_VERSION, kind: 'contract', sourcePath: 'src/prompts/alco-v4-1/contracts/agentSoul.ts', content: ALCO_V41_AGENT_SOUL }),
  manifestEntry({ moduleId: 'v4.1.contract.search-curiosity', version: ALCO_V41_SEARCH_CURIOSITY_VERSION, kind: 'contract', sourcePath: 'src/prompts/alco-v4-1/contracts/searchCuriosity.ts', content: ALCO_V41_SEARCH_CURIOSITY_CONTRACT }),
  manifestEntry({ moduleId: 'v4.1.contract.memory', version: ALCO_V41_SHARED_MEMORY_CONTRACT_VERSION, kind: 'contract', sourcePath: 'src/prompts/alco-v4-1/memory/agentMemoryContracts.ts', content: ALCO_V41_SHARED_MEMORY_CONTRACT }),
  manifestEntry({ moduleId: 'v4.1.contract.pro', version: ALCO_V41_PRO_CONTRACT_VERSION, kind: 'contract', sourcePath: 'src/prompts/alco-v4-1/contracts/proContract.ts', content: ALCO_V41_PRO_CONTRACT }),
  manifestEntry({ moduleId: 'v4.1.contract.universal-tool-slot', version: ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT_VERSION, kind: 'contract', sourcePath: 'src/prompts/alco-v4-1/contracts/universalToolContractSlot.ts', content: ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT }),
  ...REASONING_MODULES.map(manifestEntry),
]);

export function getAlcoV41PromptModuleEntry(moduleId: string) {
  return ALCO_V41_PROMPT_MODULE_MANIFEST.find((entry) => entry.moduleId === moduleId) ?? null;
}

export function getAlcoV41PromptModuleForBlueprint(blueprintId: string) {
  return ALCO_V41_PROMPT_MODULE_MANIFEST.find((entry) => entry.blueprintId === blueprintId) ?? null;
}
