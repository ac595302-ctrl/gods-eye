import type { CompiledSwarmTask } from '../../../types/swarm';
import { ALCO_V41_ORCHESTRATOR_REASONING } from './alcoExecutiveOrchestrator';
import { ALCO_V41_DISCOVERY_REASONING } from './discoverySearchScout';
import { ALCO_V41_VERIFIER_REASONING } from './sourceEvidenceVerifier';
import { ALCO_V41_DOCUMENT_ANALYST_REASONING } from './dataDocumentAnalyst';
import { ALCO_V41_ENTITY_MAPPER_REASONING } from './entityRelationshipMapper';
import { ALCO_V41_CHRONOLOGY_REASONING } from './chronologyCausalityAnalyst';
import { ALCO_V41_DOMAIN_SPECIALIST_REASONING } from './adaptiveDomainSpecialist';
import { ALCO_V41_BUILDER_REASONING } from './builderToolOperator';
import { ALCO_V41_RED_TEAM_REASONING } from './redTeamFailureAuditor';
import { ALCO_V41_SYNTHESIS_REASONING } from './synthesisDeliverableCompiler';

export {
  ALCO_V41_ORCHESTRATOR_REASONING,
  ALCO_V41_DISCOVERY_REASONING,
  ALCO_V41_VERIFIER_REASONING,
  ALCO_V41_DOCUMENT_ANALYST_REASONING,
  ALCO_V41_ENTITY_MAPPER_REASONING,
  ALCO_V41_CHRONOLOGY_REASONING,
  ALCO_V41_DOMAIN_SPECIALIST_REASONING,
  ALCO_V41_BUILDER_REASONING,
  ALCO_V41_RED_TEAM_REASONING,
  ALCO_V41_SYNTHESIS_REASONING,
};

const REASONING_BY_BLUEPRINT: Readonly<Record<string, string>> = Object.freeze({
  'alco-executive-orchestrator': ALCO_V41_ORCHESTRATOR_REASONING,
  'discovery-search-scout': ALCO_V41_DISCOVERY_REASONING,
  'source-evidence-verifier': ALCO_V41_VERIFIER_REASONING,
  'data-document-analyst': ALCO_V41_DOCUMENT_ANALYST_REASONING,
  'entity-relationship-mapper': ALCO_V41_ENTITY_MAPPER_REASONING,
  'chronology-causality-analyst': ALCO_V41_CHRONOLOGY_REASONING,
  'adaptive-domain-specialist': ALCO_V41_DOMAIN_SPECIALIST_REASONING,
  'builder-tool-operator': ALCO_V41_BUILDER_REASONING,
  'red-team-failure-auditor': ALCO_V41_RED_TEAM_REASONING,
  'synthesis-deliverable-compiler': ALCO_V41_SYNTHESIS_REASONING,
});

const ROLE_FALLBACK: Readonly<Record<CompiledSwarmTask['roleClass'], string>> = Object.freeze({
  orchestrator: ALCO_V41_ORCHESTRATOR_REASONING,
  discovery: ALCO_V41_DISCOVERY_REASONING,
  verification: ALCO_V41_VERIFIER_REASONING,
  analysis: ALCO_V41_DOCUMENT_ANALYST_REASONING,
  mapping: ALCO_V41_ENTITY_MAPPER_REASONING,
  chronology: ALCO_V41_CHRONOLOGY_REASONING,
  domain_specialist: ALCO_V41_DOMAIN_SPECIALIST_REASONING,
  builder: ALCO_V41_BUILDER_REASONING,
  red_team: ALCO_V41_RED_TEAM_REASONING,
  synthesis: ALCO_V41_SYNTHESIS_REASONING,
});

export function getAlcoV41AgentReasoningPrompt(
  task: Pick<CompiledSwarmTask, 'blueprintId' | 'roleClass'>,
) {
  return REASONING_BY_BLUEPRINT[task.blueprintId] || ROLE_FALLBACK[task.roleClass];
}

/** Stable compatibility name used by audits and future prompt consumers. */
export const getAlcoV41ReasoningPrompt = getAlcoV41AgentReasoningPrompt;

export const ALCO_V41_REASONING_PROMPT_IDS = Object.freeze(Object.keys(REASONING_BY_BLUEPRINT));
