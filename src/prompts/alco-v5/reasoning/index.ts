import type { CompiledSwarmTask } from '../../../types/swarm';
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
  getAlcoV41AgentReasoningPrompt,
} from '../../alco-v4-1';
import { rebrandAlcoV41Text } from '../legacySource';

export const ALCO_V5_ORCHESTRATOR_REASONING = rebrandAlcoV41Text(ALCO_V41_ORCHESTRATOR_REASONING);
export const ALCO_V5_DISCOVERY_REASONING = rebrandAlcoV41Text(ALCO_V41_DISCOVERY_REASONING);
export const ALCO_V5_VERIFIER_REASONING = rebrandAlcoV41Text(ALCO_V41_VERIFIER_REASONING);
export const ALCO_V5_DOCUMENT_ANALYST_REASONING = rebrandAlcoV41Text(ALCO_V41_DOCUMENT_ANALYST_REASONING);
export const ALCO_V5_ENTITY_MAPPER_REASONING = rebrandAlcoV41Text(ALCO_V41_ENTITY_MAPPER_REASONING);
export const ALCO_V5_CHRONOLOGY_REASONING = rebrandAlcoV41Text(ALCO_V41_CHRONOLOGY_REASONING);
export const ALCO_V5_DOMAIN_SPECIALIST_REASONING = rebrandAlcoV41Text(ALCO_V41_DOMAIN_SPECIALIST_REASONING);
export const ALCO_V5_BUILDER_REASONING = rebrandAlcoV41Text(ALCO_V41_BUILDER_REASONING);
export const ALCO_V5_RED_TEAM_REASONING = rebrandAlcoV41Text(ALCO_V41_RED_TEAM_REASONING);
export const ALCO_V5_SYNTHESIS_REASONING = rebrandAlcoV41Text(ALCO_V41_SYNTHESIS_REASONING);

export function getAlcoV5AgentReasoningPrompt(
  task: Pick<CompiledSwarmTask, 'blueprintId' | 'roleClass'>,
): string {
  return rebrandAlcoV41Text(getAlcoV41AgentReasoningPrompt(task));
}

export const ALCO_V5_REASONING_PROFILE_IDS = Object.freeze([
  'alco-executive-orchestrator',
  'discovery-search-scout',
  'source-evidence-verifier',
  'data-document-analyst',
  'entity-relationship-mapper',
  'chronology-causality-analyst',
  'adaptive-domain-specialist',
  'builder-tool-operator',
  'red-team-failure-auditor',
  'synthesis-deliverable-compiler',
] as const);
