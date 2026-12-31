import type { CompiledSwarmTask } from '../types/swarm';
import type { AlcoV5CognitionBinding, AlcoV5CompiledSwarmTask } from '../types/alcoV5Runtime';
import {
  ALCO_V5_AGENT_PROFILE_VERSION,
  ALCO_V5_PROMPT_SYSTEM_VERSION,
} from '../prompts/alco-v5/promptManifest';

const ROLE_BY_BLUEPRINT: Readonly<Record<string, CompiledSwarmTask['roleClass']>> = Object.freeze({
  'alco-executive-orchestrator': 'orchestrator',
  'discovery-search-scout': 'discovery',
  'source-evidence-verifier': 'verification',
  'data-document-analyst': 'analysis',
  'entity-relationship-mapper': 'mapping',
  'chronology-causality-analyst': 'chronology',
  'adaptive-domain-specialist': 'domain_specialist',
  'builder-tool-operator': 'builder',
  'red-team-failure-auditor': 'red_team',
  'synthesis-deliverable-compiler': 'synthesis',
});

export const ALCO_V5_COGNITION_BINDINGS: Readonly<Record<string, AlcoV5CognitionBinding>> = Object.freeze(
  Object.fromEntries(
    Object.entries(ROLE_BY_BLUEPRINT).map(([profileId, roleClass]) => [profileId, Object.freeze({
      systemId: 'alco_v5' as const,
      profileId,
      profileVersion: ALCO_V5_AGENT_PROFILE_VERSION,
      roleClass,
      promptAssemblerVersion: ALCO_V5_PROMPT_SYSTEM_VERSION,
      cachePolicy: 'global_role_prefix' as const,
    })]),
  ),
);

export function getAlcoV5CognitionBinding(
  task: Pick<CompiledSwarmTask, 'blueprintId' | 'roleClass'>,
): AlcoV5CognitionBinding {
  const directBinding = ALCO_V5_COGNITION_BINDINGS[task.blueprintId];
  const roleFallback = Object.values(ALCO_V5_COGNITION_BINDINGS).find((candidate) => candidate.roleClass === task.roleClass);
  const binding = directBinding || roleFallback;
  if (!binding) throw new Error(`No ALCO V5 cognition profile exists for role ${task.roleClass}.`);
  if (directBinding && binding.roleClass !== task.roleClass) {
    throw new Error(`ALCO V5 cognition role mismatch for ${task.blueprintId}: expected ${binding.roleClass}, received ${task.roleClass}.`);
  }
  return binding;
}

export function bindAlcoV5Cognition(task: CompiledSwarmTask): AlcoV5CompiledSwarmTask {
  return Object.freeze({
    ...task,
    cognition: getAlcoV5CognitionBinding(task),
  });
}
